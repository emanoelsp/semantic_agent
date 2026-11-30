"use client"

import { useEffect, useMemo, useState } from "react"
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Loader2,
  Pause,
  Play,
  Radio,
  TrendingDown,
  TrendingUp,
} from "lucide-react"

export type SystemServiceKey = "gemini" | "pinecone" | "cohere"

export interface SystemServiceHealthMetric {
  key: SystemServiceKey
  name: string
  configured: boolean
  thresholdMs: number
  samplesCount: number
  avgMs: number | null
  p95Ms: number | null
  latestMs: number | null
  deltaPercent: number | null
  status: "healthy" | "degraded" | "critical" | "unconfigured" | "idle"
}

export interface SystemLatencyPoint {
  id: string
  timestamp: string
  label: string
  operation: string
  geminiMs: number | null
  pineconeMs: number | null
  cohereMs: number | null
}

export interface SystemDegradationAlert {
  serviceKey: SystemServiceKey
  serviceName: string
  severity: "warning" | "critical"
  message: string
}

export interface AdminSystemHealthData {
  overallStatus: "healthy" | "degraded" | "critical"
  services: SystemServiceHealthMetric[]
  series: SystemLatencyPoint[]
  degradationAlerts: SystemDegradationAlert[]
  sampledAt: string
}

const SERVICE_COLORS: Record<SystemServiceKey, { stroke: string; fill: string; label: string }> = {
  gemini: { stroke: "#6fe4d4", fill: "rgba(111, 228, 212, 0.22)", label: "Gemini" },
  pinecone: { stroke: "#60a5fa", fill: "rgba(96, 165, 250, 0.22)", label: "Pinecone" },
  cohere: { stroke: "#f59e0b", fill: "rgba(245, 158, 11, 0.22)", label: "Cohere" },
}

type SampleWindow = 12 | 24 | 48
type ChartMode = "line" | "stacked"

interface ChartTooltipPayloadItem {
  dataKey?: string
  name?: string
  value?: number | null
  color?: string
  payload?: SystemLatencyPoint
}

function LatencyTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: ChartTooltipPayloadItem[]
}) {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0]?.payload
  const validEntries = payload.filter(
    (entry) => typeof entry.value === "number" && Number.isFinite(entry.value)
  )
  if (validEntries.length === 0) return null

  const combinedTotal = validEntries.reduce((sum, entry) => sum + (entry.value ?? 0), 0)

  return (
    <div className="border border-white/15 bg-[#091217] px-3.5 py-2.5 text-xs shadow-xl">
      <p className="font-mono text-[11px] text-[#8fa19e]">
        {point ? new Date(point.timestamp).toLocaleString("pt-BR") : ""}
      </p>
      {point && (
        <p className="mt-0.5 text-[10px] uppercase tracking-[0.12em] text-[#6fe4d4]">
          {point.operation}
        </p>
      )}
      <div className="mt-2 space-y-1 border-t border-white/10 pt-2">
        {validEntries.map((entry) => (
          <div
            key={String(entry.dataKey)}
            className="flex items-center justify-between gap-4"
          >
            <span className="flex items-center gap-1.5 text-[#d4e1de]">
              <span
                className="h-2 w-2 shrink-0"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-mono font-medium tabular-nums text-white">
              {entry.value}ms
            </span>
          </div>
        ))}
        {validEntries.length > 1 && (
          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-1.5 text-[11px]">
            <span className="text-[#8fa19e]">Latência Combinada</span>
            <span className="font-mono font-semibold tabular-nums text-[#6fe4d4]">
              {combinedTotal}ms
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

export function AdminSystemHealthPanel({
  systemHealth,
  onProbeCompleted,
}: {
  systemHealth: AdminSystemHealthData
  onProbeCompleted: () => void
}) {
  const [visibleServices, setVisibleServices] = useState<Record<SystemServiceKey, boolean>>({
    gemini: true,
    pinecone: true,
    cohere: true,
  })
  const [sampleWindow, setSampleWindow] = useState<SampleWindow>(24)
  const [chartMode, setChartMode] = useState<ChartMode>("line")
  const [livePolling, setLivePolling] = useState(false)
  const [probing, setProbing] = useState(false)
  const [probeMessage, setProbeMessage] = useState<string | null>(null)
  const [probeError, setProbeError] = useState<string | null>(null)

  useEffect(() => {
    if (!livePolling) return
    const timer = window.setInterval(() => {
      onProbeCompleted()
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [livePolling, onProbeCompleted])

  const windowedSeries = useMemo(() => {
    return systemHealth.series.slice(-sampleWindow)
  }, [systemHealth.series, sampleWindow])

  const activeServiceKeys = useMemo(() => {
    return (Object.keys(visibleServices) as SystemServiceKey[]).filter(
      (k) => visibleServices[k]
    )
  }, [visibleServices])

  const focusedSlaService = useMemo(() => {
    if (activeServiceKeys.length !== 1) return null
    return systemHealth.services.find((s) => s.key === activeServiceKeys[0]) ?? null
  }, [activeServiceKeys, systemHealth.services])

  const bottleneckSummary = useMemo(() => {
    const withData = systemHealth.services.filter((s) => s.avgMs !== null && s.samplesCount > 0)
    if (withData.length === 0) return null

    const combinedAvgMs = withData.reduce((sum, s) => sum + (s.avgMs ?? 0), 0)
    const rankedByImpact = [...withData].sort((a, b) => {
      const ratioA = (a.p95Ms ?? a.avgMs ?? 0) / Math.max(1, a.thresholdMs)
      const ratioB = (b.p95Ms ?? b.avgMs ?? 0) / Math.max(1, b.thresholdMs)
      if (ratioB !== ratioA) return ratioB - ratioA
      return (b.avgMs ?? 0) - (a.avgMs ?? 0)
    })

    const primary = rankedByImpact[0]!
    const sharePercent =
      combinedAvgMs > 0 ? Math.round(((primary.avgMs ?? 0) / combinedAvgMs) * 100) : 0
    const slaSaturationPercent = Math.round(
      ((primary.p95Ms ?? primary.avgMs ?? 0) / Math.max(1, primary.thresholdMs)) * 100
    )

    let peak: { service: SystemServiceKey; ms: number; label: string } | null = null
    for (const pt of windowedSeries) {
      const pairs: Array<[SystemServiceKey, number | null]> = [
        ["gemini", pt.geminiMs],
        ["pinecone", pt.pineconeMs],
        ["cohere", pt.cohereMs],
      ]
      for (const [svc, val] of pairs) {
        if (typeof val === "number" && (peak === null || val > peak.ms)) {
          peak = { service: svc, ms: val, label: pt.label }
        }
      }
    }

    return {
      primary,
      combinedAvgMs,
      sharePercent,
      slaSaturationPercent,
      peak,
    }
  }, [systemHealth.services, windowedSeries])

  function toggleService(key: SystemServiceKey) {
    setVisibleServices((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      if (!next.gemini && !next.pinecone && !next.cohere) {
        return prev
      }
      return next
    })
  }

  async function handleRunLiveProbe() {
    setProbing(true)
    setProbeError(null)
    setProbeMessage(null)
    try {
      const res = await fetch("/api/admin/health-probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      })
      const data = (await res.json()) as {
        ok?: boolean
        error?: string
        results?: Record<
          SystemServiceKey,
          { configured: boolean; ok: boolean; latencyMs: number | null; error?: string }
        >
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Não foi possível executar a sonda de latência.")
      }
      const measured = data.results
        ? (Object.entries(data.results) as Array<
            [SystemServiceKey, { configured: boolean; ok: boolean; latencyMs: number | null }]
          >)
            .filter(([, r]) => r.configured && r.latencyMs !== null)
            .map(([k, r]) => `${SERVICE_COLORS[k].label}: ${r.latencyMs}ms`)
        : []

      if (measured.length === 0) {
        setProbeMessage(
          "Nenhuma chave de API externa (Gemini, Pinecone ou Cohere) configurada no ambiente."
        )
      } else {
        setProbeMessage(`Sonda concluída — ${measured.join(" · ")}`)
      }
      onProbeCompleted()
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "Erro ao sondar APIs.")
    } finally {
      setProbing(false)
    }
  }

  const overallBadge =
    systemHealth.overallStatus === "critical"
      ? {
          label: "Degradação Crítica",
          className: "border-red-500/40 bg-red-500/10 text-red-300",
          icon: AlertOctagon,
        }
      : systemHealth.overallStatus === "degraded"
        ? {
            label: "Latência Elevada",
            className: "border-amber-500/40 bg-amber-500/10 text-amber-200",
            icon: AlertTriangle,
          }
        : {
            label: "APIs Estáveis",
            className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
            icon: CheckCircle2,
          }

  const OverallIcon = overallBadge.icon

  return (
    <section aria-label="System Health" className="border border-white/10 bg-[#101e25]">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <Activity className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Saúde do Sistema (System Health)
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[11px] font-medium ${overallBadge.className}`}
              >
                <OverallIcon className="h-3 w-3" />
                {overallBadge.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Tendências de latência (ms) das APIs Google Gemini, Pinecone e Cohere para detecção de gargalos de performance em tempo real.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <div className="flex items-center border border-white/15 bg-[#0c151b]">
            <button
              type="button"
              onClick={() => setChartMode("line")}
              className={`h-8 px-2.5 text-[11px] transition whitespace-nowrap ${
                chartMode === "line"
                  ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                  : "text-[#8fa19e] hover:text-white"
              }`}
            >
              Linhas
            </button>
            <button
              type="button"
              onClick={() => setChartMode("stacked")}
              className={`h-8 px-2.5 text-[11px] transition whitespace-nowrap ${
                chartMode === "stacked"
                  ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                  : "text-[#8fa19e] hover:text-white"
              }`}
            >
              Área Empilhada
            </button>
          </div>

          <div className="flex items-center border border-white/15 bg-[#0c151b]">
            {([12, 24, 48] as SampleWindow[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setSampleWindow(w)}
                className={`h-8 px-2.5 font-mono text-[11px] transition ${
                  sampleWindow === w
                    ? "bg-[#6fe4d4]/15 text-[#6fe4d4]"
                    : "text-[#8fa19e] hover:text-white"
                }`}
              >
                {w} pts
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setLivePolling((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition whitespace-nowrap ${
              livePolling
                ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                : "border-white/15 bg-[#0c151b] text-[#9fb1ae] hover:border-[#6fe4d4] hover:text-white"
            }`}
          >
            {livePolling ? (
              <Pause className="h-3 w-3" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            {livePolling ? "Ao Vivo (30s)" : "Tempo Real"}
          </button>

          <button
            type="button"
            disabled={probing}
            onClick={() => void handleRunLiveProbe()}
            className="inline-flex h-8 items-center gap-1.5 bg-[#6fe4d4] px-3 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50 whitespace-nowrap"
          >
            {probing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Radio className="h-3.5 w-3.5" />
            )}
            Sondar APIs agora
          </button>
        </div>
      </div>

      {/* Feedback / Proactive Degradation Alerts */}
      {probeError && (
        <div className="border-b border-red-500/30 bg-red-500/10 px-5 py-3 text-xs text-red-200">
          {probeError}
        </div>
      )}
      {probeMessage && (
        <div className="border-b border-[#6fe4d4]/30 bg-[#10252b] px-5 py-3 text-xs text-[#c7d9d6]">
          {probeMessage}
        </div>
      )}

      {systemHealth.degradationAlerts.length > 0 && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-3 space-y-1.5">
          {systemHealth.degradationAlerts.map((alert) => (
            <div
              key={alert.serviceKey}
              className="flex items-center gap-2 text-xs text-amber-100"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span>{alert.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Real-Time Bottleneck Diagnostic Strip */}
      {bottleneckSummary && (
        <div className="grid divide-y divide-white/10 border-b border-white/10 bg-[#0c151b]/50 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="flex items-center gap-3 px-5 py-3">
            <Gauge className="h-4 w-4 shrink-0 text-amber-300" />
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-[0.12em] text-[#718481]">
                Principal Gargalo (SLA)
              </p>
              <p className="truncate text-xs font-medium text-white">
                {bottleneckSummary.primary.name}{" "}
                <span className="font-mono tabular-nums text-amber-200">
                  ({bottleneckSummary.slaSaturationPercent}% do SLA · {bottleneckSummary.sharePercent}% do total)
                </span>
              </p>
            </div>
          </div>

          <div className="px-5 py-3">
            <p className="text-[10px] uppercase tracking-[0.12em] text-[#718481]">
              Latência Combinada Média (Pipeline)
            </p>
            <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#6fe4d4]">
              {bottleneckSummary.combinedAvgMs}ms{" "}
              <span className="font-sans font-normal text-[#8fa19e]">
                (soma dos provedores ativos)
              </span>
            </p>
          </div>

          <div className="px-5 py-3">
            <p className="text-[10px] uppercase tracking-[0.12em] text-[#718481]">
              Pico Detectado na Janela ({sampleWindow} pts)
            </p>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-white">
              {bottleneckSummary.peak ? (
                <>
                  {bottleneckSummary.peak.ms}ms{" "}
                  <span className="font-sans text-[#8fa19e]">
                    em {SERVICE_COLORS[bottleneckSummary.peak.service].label} ({bottleneckSummary.peak.label})
                  </span>
                </>
              ) : (
                "—"
              )}
            </p>
          </div>
        </div>
      )}

      {/* Per-Service Latency Cards */}
      <div className="grid divide-y divide-white/10 border-b border-white/10 md:grid-cols-3 md:divide-x md:divide-y-0">
        {systemHealth.services.map((svc) => {
          const isVisible = visibleServices[svc.key]
          const color = SERVICE_COLORS[svc.key].stroke
          const statusLabel =
            svc.status === "critical"
              ? "Crítico"
              : svc.status === "degraded"
                ? "Degradado"
                : svc.status === "healthy"
                  ? "Estável"
                  : svc.status === "idle"
                    ? "Sem amostras"
                    : "Não configurado"

          const statusTone =
            svc.status === "critical"
              ? "text-red-300"
              : svc.status === "degraded"
                ? "text-amber-300"
                : svc.status === "healthy"
                  ? "text-emerald-300"
                  : "text-[#718481]"

          return (
            <button
              key={svc.key}
              type="button"
              onClick={() => toggleService(svc.key)}
              className={`p-5 text-left transition ${
                isVisible
                  ? "bg-[#101e25] hover:bg-white/[0.02]"
                  : "bg-[#0b141a] opacity-55 hover:opacity-80"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium text-white">
                  <span
                    className="h-2.5 w-2.5 shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  {svc.name}
                </span>
                <span className={`text-[11px] font-medium ${statusTone}`}>
                  {statusLabel}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-[#718481]">
                    Média
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                    {svc.avgMs !== null ? `${svc.avgMs}ms` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-[#718481]">
                    P95
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                    {svc.p95Ms !== null ? `${svc.p95Ms}ms` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.12em] text-[#718481]">
                    Última
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#6fe4d4]">
                    {svc.latestMs !== null ? `${svc.latestMs}ms` : "—"}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-2.5 text-[11px] text-[#718481]">
                <span className="font-mono tabular-nums">SLA &lt; {svc.thresholdMs}ms</span>
                {svc.deltaPercent !== null ? (
                  <span
                    className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                      svc.deltaPercent >= 25
                        ? "text-amber-300"
                        : svc.deltaPercent <= -10
                          ? "text-emerald-300"
                          : "text-[#9fb1ae]"
                    }`}
                  >
                    {svc.deltaPercent >= 0 ? (
                      <TrendingUp className="h-3 w-3" />
                    ) : (
                      <TrendingDown className="h-3 w-3" />
                    )}
                    {svc.deltaPercent > 0 ? `+${svc.deltaPercent}%` : `${svc.deltaPercent}%`}
                  </span>
                ) : (
                  <span>{svc.samplesCount} amostra(s)</span>
                )}
              </div>
            </button>
          )
        })}
      </div>

      {/* Recharts Latency Trend Chart */}
      <div className="bg-[#0c151b]/70 p-5">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-[#8fa19e]">
            Clique nos cartões acima para isolar ou comparar séries ·{" "}
            {focusedSlaService
              ? `Linha de referência SLA ativa para ${focusedSlaService.name} (${focusedSlaService.thresholdMs}ms)`
              : chartMode === "stacked"
                ? "Visualização empilhada para identificar a parcela de cada provedor no tempo total"
                : "Exibindo latência individual em milissegundos (ms)"}
          </p>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#9fb1ae]">
            {(["gemini", "pinecone", "cohere"] as SystemServiceKey[]).map((key) => (
              <span
                key={key}
                className={`inline-flex items-center gap-1.5 ${
                  visibleServices[key] ? "opacity-100" : "opacity-35"
                }`}
              >
                <span
                  className="h-2 w-2"
                  style={{ backgroundColor: SERVICE_COLORS[key].stroke }}
                />
                {SERVICE_COLORS[key].label}
              </span>
            ))}
            <span className="font-mono text-[10px] tabular-nums text-[#718481]">
              Amostra:{" "}
              {new Date(systemHealth.sampledAt).toLocaleTimeString("pt-BR", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </span>
          </div>
        </div>

        {windowedSeries.length === 0 ? (
          <div className="flex flex-col items-center justify-center border border-white/10 bg-[#101e25] px-6 py-14 text-center">
            <Activity className="h-7 w-7 text-[#6fe4d4]" />
            <p className="mt-3 text-sm font-medium text-white">
              Nenhuma amostra de latência registrada ainda
            </p>
            <p className="mt-1 max-w-md text-xs text-[#8fa19e]">
              Execute um mapeamento no Agente Semântico ou clique em &ldquo;Sondar APIs agora&rdquo; para coletar a primeira leitura real de latência dos provedores configurados.
            </p>
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === "stacked" ? (
                <AreaChart
                  data={windowedSeries}
                  margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    stroke="#718481"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                  />
                  <YAxis
                    stroke="#718481"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                    tickFormatter={(value: number) => `${value}ms`}
                    width={56}
                  />
                  <Tooltip content={<LatencyTooltip />} />

                  {focusedSlaService && (
                    <ReferenceLine
                      y={focusedSlaService.thresholdMs}
                      stroke="#f59e0b"
                      strokeDasharray="5 5"
                      label={{
                        value: `SLA ${focusedSlaService.thresholdMs}ms`,
                        position: "insideTopRight",
                        fill: "#fbbf24",
                        fontSize: 11,
                      }}
                    />
                  )}

                  {visibleServices.gemini && (
                    <Area
                      type="monotone"
                      stackId="latency"
                      dataKey="geminiMs"
                      name="Google Gemini"
                      stroke={SERVICE_COLORS.gemini.stroke}
                      fill={SERVICE_COLORS.gemini.fill}
                      strokeWidth={2}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}

                  {visibleServices.pinecone && (
                    <Area
                      type="monotone"
                      stackId="latency"
                      dataKey="pineconeMs"
                      name="Pinecone Vector DB"
                      stroke={SERVICE_COLORS.pinecone.stroke}
                      fill={SERVICE_COLORS.pinecone.fill}
                      strokeWidth={2}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}

                  {visibleServices.cohere && (
                    <Area
                      type="monotone"
                      stackId="latency"
                      dataKey="cohereMs"
                      name="Cohere Rerank"
                      stroke={SERVICE_COLORS.cohere.stroke}
                      fill={SERVICE_COLORS.cohere.fill}
                      strokeWidth={2}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}
                </AreaChart>
              ) : (
                <LineChart
                  data={windowedSeries}
                  margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    stroke="#718481"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                  />
                  <YAxis
                    stroke="#718481"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                    tickFormatter={(value: number) => `${value}ms`}
                    width={56}
                  />
                  <Tooltip content={<LatencyTooltip />} />

                  {focusedSlaService && (
                    <ReferenceLine
                      y={focusedSlaService.thresholdMs}
                      stroke="#f59e0b"
                      strokeDasharray="5 5"
                      label={{
                        value: `SLA ${focusedSlaService.thresholdMs}ms`,
                        position: "insideTopRight",
                        fill: "#fbbf24",
                        fontSize: 11,
                      }}
                    />
                  )}

                  {visibleServices.gemini && (
                    <Line
                      type="monotone"
                      dataKey="geminiMs"
                      name="Google Gemini"
                      stroke={SERVICE_COLORS.gemini.stroke}
                      strokeWidth={2}
                      dot={{ r: 3, fill: SERVICE_COLORS.gemini.stroke, strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}

                  {visibleServices.pinecone && (
                    <Line
                      type="monotone"
                      dataKey="pineconeMs"
                      name="Pinecone Vector DB"
                      stroke={SERVICE_COLORS.pinecone.stroke}
                      strokeWidth={2}
                      dot={{ r: 3, fill: SERVICE_COLORS.pinecone.stroke, strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}

                  {visibleServices.cohere && (
                    <Line
                      type="monotone"
                      dataKey="cohereMs"
                      name="Cohere Rerank"
                      stroke={SERVICE_COLORS.cohere.stroke}
                      strokeWidth={2}
                      dot={{ r: 3, fill: SERVICE_COLORS.cohere.stroke, strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  )
}
