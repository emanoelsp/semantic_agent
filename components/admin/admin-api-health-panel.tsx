"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { motion, useReducedMotion } from "motion/react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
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
  Clock,
  HeartPulse,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  XCircle,
} from "lucide-react"
import type {
  ApiHealthFailureRatePoint,
  ApiHealthPayload,
  ApiHealthResponseTimePoint,
  ExternalApiServiceKey,
} from "@/app/api/admin/api-health/route"

type SampleWindow = 15 | 30 | 60
type ResponseChartMode = "line" | "area"

const SERVICE_META: Record<
  ExternalApiServiceKey,
  { stroke: string; fill: string; barFill: string; shortLabel: string; fullName: string }
> = {
  gemini: {
    stroke: "#6fe4d4",
    fill: "rgba(111, 228, 212, 0.18)",
    barFill: "#6fe4d4",
    shortLabel: "Gemini",
    fullName: "Google Gemini",
  },
  pinecone: {
    stroke: "#60a5fa",
    fill: "rgba(96, 165, 250, 0.18)",
    barFill: "#60a5fa",
    shortLabel: "Pinecone",
    fullName: "Pinecone Vector DB",
  },
  cohere: {
    stroke: "#f59e0b",
    fill: "rgba(245, 158, 11, 0.18)",
    barFill: "#f59e0b",
    shortLabel: "Cohere",
    fullName: "Cohere Rerank",
  },
}

interface ResponseTooltipEntry {
  dataKey?: string
  name?: string
  value?: number | null
  color?: string
  payload?: ApiHealthResponseTimePoint
}

function ResponseTimeTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: ResponseTooltipEntry[]
}) {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0]?.payload
  const validEntries = payload.filter(
    (entry) => typeof entry.value === "number" && Number.isFinite(entry.value)
  )
  if (validEntries.length === 0) return null

  const combinedMs = validEntries.reduce((sum, entry) => sum + (entry.value ?? 0), 0)

  return (
    <div className="border border-white/15 bg-[#081015] px-3.5 py-2.5 text-xs shadow-xl">
      <p className="font-mono text-[11px] tabular-nums text-[#8fa19e]">
        {point ? new Date(point.timestamp).toLocaleString("pt-BR") : ""}
      </p>
      {point && (
        <p className="mt-0.5 text-[11px] text-[#6fe4d4]">
          Origem: {point.source === "health_probe" ? "Sonda ativa" : point.source}
        </p>
      )}
      <div className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
        {validEntries.map((entry) => {
          const okFlag =
            entry.dataKey === "geminiMs"
              ? point?.geminiOk
              : entry.dataKey === "pineconeMs"
                ? point?.pineconeOk
                : point?.cohereOk
          return (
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
              <span className="inline-flex items-center gap-2 font-mono font-medium tabular-nums text-white">
                <span>{entry.value}ms</span>
                {okFlag === false && (
                  <span className="text-[10px] font-semibold text-red-300">FALHA</span>
                )}
              </span>
            </div>
          )
        })}
        {validEntries.length > 1 && (
          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-1.5 text-[11px]">
            <span className="text-[#8fa19e]">Latência combinada</span>
            <span className="font-mono font-semibold tabular-nums text-[#6fe4d4]">
              {combinedMs}ms
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

interface FailureTooltipEntry {
  dataKey?: string
  name?: string
  value?: number | null
  color?: string
  payload?: ApiHealthFailureRatePoint
}

function FailureRateTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: FailureTooltipEntry[]
}) {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0]?.payload
  const validEntries = payload.filter(
    (entry) => typeof entry.value === "number" && Number.isFinite(entry.value)
  )
  if (validEntries.length === 0) return null

  return (
    <div className="border border-white/15 bg-[#081015] px-3.5 py-2.5 text-xs shadow-xl">
      <p className="font-mono text-[11px] tabular-nums text-[#8fa19e]">
        Janela até {point ? new Date(point.timestamp).toLocaleTimeString("pt-BR") : ""}
      </p>
      {point && (
        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#9fb1ae]">
          {point.failedChecks} falha(s) em {point.totalChecks} verificação(ões)
        </p>
      )}
      <div className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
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
            <span
              className={`font-mono font-medium tabular-nums ${
                (entry.value ?? 0) >= 15
                  ? "text-red-300"
                  : (entry.value ?? 0) >= 5
                    ? "text-amber-300"
                    : "text-emerald-300"
              }`}
            >
              {(entry.value ?? 0).toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminApiHealthPanel({
  onHealthUpdated,
}: {
  onHealthUpdated?: () => void
}) {
  const [health, setHealth] = useState<ApiHealthPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [probing, setProbing] = useState(false)
  const [liveMode, setLiveMode] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [probeBanner, setProbeBanner] = useState<string | null>(null)
  const [sampleWindow, setSampleWindow] = useState<SampleWindow>(30)
  const [chartMode, setChartMode] = useState<ResponseChartMode>("line")
  const [visibleServices, setVisibleServices] = useState<Record<ExternalApiServiceKey, boolean>>({
    gemini: true,
    pinecone: true,
    cohere: true,
  })
  const prefersReducedMotion = useReducedMotion()
  const isProbingRef = useRef(false)

  const fetchHealth = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/api-health", { cache: "no-store" })
      const data = (await res.json()) as ApiHealthPayload & { error?: string }
      if (!res.ok) {
        throw new Error(data.error || "Falha ao carregar métricas de API Health.")
      }
      setHealth(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao consultar saúde das APIs.")
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  const runLiveProbe = useCallback(
    async (fromAutoPoll = false) => {
      if (isProbingRef.current) return
      isProbingRef.current = true
      setProbing(true)
      setError(null)
      if (!fromAutoPoll) setProbeBanner(null)

      try {
        const res = await fetch("/api/admin/api-health", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        })
        const data = (await res.json()) as {
          ok?: boolean
          error?: string
          health?: ApiHealthPayload
          probeResults?: Record<
            ExternalApiServiceKey,
            { configured: boolean; ok: boolean; latencyMs: number | null; error?: string }
          >
        }
        if (!res.ok || !data.ok || !data.health) {
          throw new Error(data.error || "Não foi possível sondar as integrações externas.")
        }

        setHealth(data.health)

        if (data.probeResults) {
          const summaryParts = (
            ["gemini", "pinecone", "cohere"] as ExternalApiServiceKey[]
          )
            .filter((k) => data.probeResults![k]?.configured)
            .map((k) => {
              const r = data.probeResults![k]!
              return r.ok
                ? `${SERVICE_META[k].shortLabel}: ${r.latencyMs ?? 0}ms (OK)`
                : `${SERVICE_META[k].shortLabel}: ${r.error || "Falha"} (${r.latencyMs ?? 0}ms)`
            })

          if (summaryParts.length === 0) {
            setProbeBanner(
              "Nenhuma credencial de API externa (Gemini, Pinecone ou Cohere) configurada no ambiente."
            )
          } else {
            setProbeBanner(`Leitura concluída · ${summaryParts.join(" · ")}`)
          }
        }

        onHealthUpdated?.()
      } catch (err) {
        setError(err instanceof Error ? err.message : "Falha ao executar sonda de APIs.")
      } finally {
        isProbingRef.current = false
        setProbing(false)
      }
    },
    [onHealthUpdated]
  )

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const res = await fetch("/api/admin/api-health", { cache: "no-store" })
        const data = (await res.json()) as ApiHealthPayload & { error?: string }
        if (!active) return
        if (!res.ok) {
          throw new Error(data.error || "Falha ao carregar métricas de API Health.")
        }
        setHealth(data)
      } catch (err) {
        if (!active) return
        setError(err instanceof Error ? err.message : "Erro ao consultar saúde das APIs.")
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!liveMode) return
    const timer = window.setInterval(() => {
      void runLiveProbe(true)
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [liveMode, runLiveProbe])

  const windowedResponseSeries = useMemo(() => {
    if (!health) return []
    return health.responseTimeSeries.slice(-sampleWindow)
  }, [health, sampleWindow])

  const activeKeys = useMemo(
    () =>
      (["gemini", "pinecone", "cohere"] as ExternalApiServiceKey[]).filter(
        (key) => visibleServices[key]
      ),
    [visibleServices]
  )

  const isolatedService = useMemo(() => {
    if (!health || activeKeys.length !== 1) return null
    return health.services.find((svc) => svc.key === activeKeys[0]) ?? null
  }, [health, activeKeys])

  const toggleService = useCallback((key: ExternalApiServiceKey) => {
    setVisibleServices((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      if (!next.gemini && !next.pinecone && !next.cohere) {
        return prev
      }
      return next
    })
  }, [])

  if (loading && !health) {
    return (
      <div className="space-y-6">
        <div className="border border-white/10 bg-[#101e25] p-6">
          <div className="flex items-center gap-3 text-sm text-[#9fb1ae]">
            <Loader2 className="h-4 w-4 animate-spin text-[#6fe4d4]" />
            Carregando monitoramento de API Health (Gemini, Pinecone e Cohere)...
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-36 animate-pulse border border-white/10 bg-[#0c151b]/70"
              />
            ))}
          </div>
          <div className="mt-6 h-72 animate-pulse border border-white/10 bg-[#0c151b]/70" />
        </div>
      </div>
    )
  }

  const overallTone =
    health?.overallStatus === "critical"
      ? {
          label: "Degradação Crítica",
          textClass: "text-red-300",
          borderClass: "border-red-500/40",
          Icon: AlertOctagon,
        }
      : health?.overallStatus === "degraded"
        ? {
            label: "Atenção Operacional",
            textClass: "text-amber-300",
            borderClass: "border-amber-500/35",
            Icon: AlertTriangle,
          }
        : {
            label: "Integrações Estáveis",
            textClass: "text-emerald-300",
            borderClass: "border-white/10",
            Icon: CheckCircle2,
          }

  const OverallIcon = overallTone.Icon

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-6"
    >
      {/* Top Control Header */}
      <section
        aria-label="Monitoramento API Health"
        className={`border bg-[#101e25] ${overallTone.borderClass}`}
      >
        <div className="flex flex-col gap-4 border-b border-white/10 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <HeartPulse className="h-5 w-5 shrink-0 text-[#6fe4d4]" />
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                API Health — Integrações Externas
              </h2>
              <span aria-hidden="true" className="text-[#718481]">
                ·
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-medium ${overallTone.textClass}`}
              >
                <OverallIcon className="h-3.5 w-3.5 shrink-0" />
                {overallTone.label}
              </span>
              {health && (
                <>
                  <span aria-hidden="true" className="text-[#718481]">
                    ·
                  </span>
                  <span className="font-mono text-xs tabular-nums text-[#8fa19e]">
                    Atualizado{" "}
                    {new Date(health.sampledAt).toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </span>
                </>
              )}
            </div>
            <p className="mt-1 text-xs text-[#8fa19e]">
              Tempo de resposta em tempo real (ms) e taxas de falha (%) para Google Gemini, Pinecone Vector DB e Cohere Rerank.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Janela de amostras"
              className="inline-flex items-center border border-white/15 bg-[#0c151b]"
            >
              {([15, 30, 60] as SampleWindow[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setSampleWindow(w)}
                  className={`h-8 whitespace-nowrap shrink-0 px-2.5 font-mono text-[11px] tabular-nums transition ${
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
              onClick={() => setLiveMode((v) => !v)}
              aria-pressed={liveMode}
              className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 border px-2.5 text-xs transition ${
                liveMode
                  ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                  : "border-white/15 bg-[#0c151b] text-[#9fb1ae] hover:border-[#6fe4d4] hover:text-white"
              }`}
            >
              {liveMode ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {liveMode ? "Ao Vivo (15s)" : "Auto-sonda"}
            </button>

            <button
              type="button"
              onClick={() => void fetchHealth(false)}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Atualizar
            </button>

            <button
              type="button"
              onClick={() => void runLiveProbe(false)}
              disabled={probing}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 bg-[#6fe4d4] px-3 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50"
            >
              {probing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Radio className="h-3.5 w-3.5" />
              )}
              Executar Sonda
            </button>
          </div>
        </div>

        {/* Feedback banners */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/35 bg-red-500/10 px-5 py-3 text-xs text-red-200"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
              {error}
            </span>
            <button
              type="button"
              onClick={() => void fetchHealth(false)}
              className="whitespace-nowrap border border-red-400/40 bg-red-950/50 px-2.5 py-1 text-[11px] font-medium text-red-100 hover:bg-red-900/60"
            >
              Tentar novamente
            </button>
          </div>
        )}

        {probeBanner && (
          <div className="border-b border-[#6fe4d4]/25 bg-[#0d1f26] px-5 py-2.5 font-mono text-xs tabular-nums text-[#c7d9d6]">
            {probeBanner}
          </div>
        )}

        {/* Executive Summary Strip */}
        {health && (
          <div className="grid divide-y divide-white/10 border-b border-white/10 bg-[#0c151b]/55 sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="px-5 py-3.5">
              <p className="text-[11px] text-[#718481]">Integrações Ativas</p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                {health.summary.activeIntegrationsCount} / 3
              </p>
              <p className="mt-0.5 text-[11px] text-[#8fa19e]">
                Gemini · Pinecone · Cohere
              </p>
            </div>

            <div className="px-5 py-3.5">
              <p className="text-[11px] text-[#718481]">Latência Combinada Média</p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#6fe4d4]">
                {health.summary.combinedAvgResponseMs !== null
                  ? `${health.summary.combinedAvgResponseMs}ms`
                  : "—"}
              </p>
              <p className="mt-0.5 text-[11px] text-[#8fa19e]">
                Soma média dos provedores medidos
              </p>
            </div>

            <div className="px-5 py-3.5">
              <p className="text-[11px] text-[#718481]">Taxa Global de Falha</p>
              <p
                className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                  health.summary.overallFailureRatePercent >= 15
                    ? "text-red-300"
                    : health.summary.overallFailureRatePercent >= 5
                      ? "text-amber-300"
                      : "text-emerald-300"
                }`}
              >
                {health.summary.overallFailureRatePercent.toFixed(1)}%
              </p>
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#8fa19e]">
                {health.summary.totalFailures} falha(s) em {health.summary.totalSamples} leitura(s)
              </p>
            </div>

            <div className="px-5 py-3.5">
              <p className="text-[11px] text-[#718481]">Disponibilidade Agregada</p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                {Math.max(0, 100 - health.summary.overallFailureRatePercent).toFixed(1)}%
              </p>
              <p className="mt-0.5 text-[11px] text-[#8fa19e]">
                Janela recente de até 60 eventos
              </p>
            </div>
          </div>
        )}

        {/* Per-Service Interactive Cards */}
        {health && (
          <div className="grid divide-y divide-white/10 md:grid-cols-3 md:divide-x md:divide-y-0">
            {health.services.map((svc) => {
              const isVisible = visibleServices[svc.key]
              const meta = SERVICE_META[svc.key]

              const statusDisplay =
                svc.status === "critical"
                  ? { label: "Crítico", className: "text-red-300", Icon: XCircle }
                  : svc.status === "degraded"
                    ? { label: "Degradado", className: "text-amber-300", Icon: AlertTriangle }
                    : svc.status === "healthy"
                      ? { label: "Estável", className: "text-emerald-300", Icon: CheckCircle2 }
                      : svc.status === "idle"
                        ? { label: "Sem leituras", className: "text-[#8fa19e]", Icon: Clock }
                        : { label: "Não configurado", className: "text-[#718481]", Icon: XCircle }

              const StatusIcon = statusDisplay.Icon

              return (
                <button
                  key={svc.key}
                  type="button"
                  onClick={() => toggleService(svc.key)}
                  aria-pressed={isVisible}
                  className={`p-5 text-left transition ${
                    isVisible
                      ? "bg-[#101e25] hover:bg-white/[0.02]"
                      : "bg-[#0a1318] opacity-50 hover:opacity-75"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="flex items-center gap-2 text-sm font-medium text-white">
                        <span
                          className="h-2.5 w-2.5 shrink-0"
                          style={{ backgroundColor: meta.stroke }}
                        />
                        <span className="truncate">{svc.name}</span>
                      </span>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[#718481]">
                        {svc.endpointLabel}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${statusDisplay.className}`}
                    >
                      <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                      {statusDisplay.label}
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-4 gap-2 text-xs">
                    <div>
                      <p className="text-[11px] text-[#718481]">Média</p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                        {svc.avgMs !== null ? `${svc.avgMs}ms` : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#718481]">P95</p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                        {svc.p95Ms !== null ? `${svc.p95Ms}ms` : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#718481]">Última</p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#6fe4d4]">
                        {svc.latestMs !== null ? `${svc.latestMs}ms` : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#718481]">Falhas</p>
                      <p
                        className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                          svc.failureRatePercent >= 15
                            ? "text-red-300"
                            : svc.failureRatePercent >= 5
                              ? "text-amber-300"
                              : "text-emerald-300"
                        }`}
                      >
                        {svc.samplesCount > 0 ? `${svc.failureRatePercent.toFixed(1)}%` : "—"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] text-[#8fa19e]">
                    <span className="font-mono tabular-nums">
                      SLA &lt; {svc.slaThresholdMs}ms · {svc.failedCount}/{svc.samplesCount} falhas
                    </span>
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
                      <span className="font-mono tabular-nums">
                        {svc.availabilityPercent.toFixed(1)}% disp.
                      </span>
                    )}
                  </div>

                  {svc.lastError && (
                    <p className="mt-2 truncate font-mono text-[11px] text-red-300/90">
                      Último erro: {svc.lastError}
                    </p>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </section>

      {/* Chart 1: Real-Time Response Time Monitoring (Recharts) */}
      {health && (
        <section
          aria-label="Tempo de Resposta em Tempo Real"
          className="border border-white/10 bg-[#101e25]"
        >
          <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-medium text-white">
                Monitoramento de Tempo de Resposta (ms)
              </h3>
              <p className="mt-0.5 text-xs text-[#8fa19e]">
                Clique nos cartões acima para isolar ou comparar séries ·{" "}
                {isolatedService
                  ? `SLA ativo para ${isolatedService.name} (${isolatedService.slaThresholdMs}ms)`
                  : "Latência real por chamada e sondas ativas em milissegundos"}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                role="group"
                aria-label="Modo do gráfico de tempo de resposta"
                className="inline-flex items-center border border-white/15 bg-[#0c151b]"
              >
                <button
                  type="button"
                  onClick={() => setChartMode("line")}
                  className={`h-8 whitespace-nowrap shrink-0 px-2.5 text-xs transition ${
                    chartMode === "line"
                      ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                      : "text-[#8fa19e] hover:text-white"
                  }`}
                >
                  Linhas
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode("area")}
                  className={`h-8 whitespace-nowrap shrink-0 px-2.5 text-xs transition ${
                    chartMode === "area"
                      ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                      : "text-[#8fa19e] hover:text-white"
                  }`}
                >
                  Área Empilhada
                </button>
              </div>
            </div>
          </div>

          <div className="bg-[#0c151b]/70 p-5">
            {windowedResponseSeries.length === 0 ? (
              <div className="flex flex-col items-center justify-center border border-white/10 bg-[#101e25] px-6 py-14 text-center">
                <Activity className="h-7 w-7 text-[#6fe4d4]" />
                <p className="mt-3 text-sm font-medium text-white">
                  Nenhuma leitura de tempo de resposta registrada
                </p>
                <p className="mt-1 max-w-md text-xs text-[#8fa19e]">
                  Execute uma sonda agora para medir em tempo real a latência e disponibilidade das APIs Google Gemini, Pinecone e Cohere.
                </p>
                <button
                  type="button"
                  onClick={() => void runLiveProbe(false)}
                  disabled={probing}
                  className="mt-4 inline-flex h-9 items-center gap-2 whitespace-nowrap bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50"
                >
                  {probing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Radio className="h-3.5 w-3.5" />
                  )}
                  Executar Primeira Sonda
                </button>
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {chartMode === "area" ? (
                    <AreaChart
                      data={windowedResponseSeries}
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
                        tickFormatter={(val: number) => `${val}ms`}
                        width={58}
                      />
                      <Tooltip content={<ResponseTimeTooltip />} />

                      {isolatedService && (
                        <ReferenceLine
                          y={isolatedService.slaThresholdMs}
                          stroke="#f59e0b"
                          strokeDasharray="5 5"
                          label={{
                            value: `SLA ${isolatedService.slaThresholdMs}ms`,
                            position: "insideTopRight",
                            fill: "#fbbf24",
                            fontSize: 11,
                          }}
                        />
                      )}

                      {visibleServices.gemini && (
                        <Area
                          type="monotone"
                          stackId="response"
                          dataKey="geminiMs"
                          name="Google Gemini"
                          stroke={SERVICE_META.gemini.stroke}
                          fill={SERVICE_META.gemini.fill}
                          strokeWidth={2}
                          connectNulls
                          isAnimationActive={false}
                        />
                      )}
                      {visibleServices.pinecone && (
                        <Area
                          type="monotone"
                          stackId="response"
                          dataKey="pineconeMs"
                          name="Pinecone Vector DB"
                          stroke={SERVICE_META.pinecone.stroke}
                          fill={SERVICE_META.pinecone.fill}
                          strokeWidth={2}
                          connectNulls
                          isAnimationActive={false}
                        />
                      )}
                      {visibleServices.cohere && (
                        <Area
                          type="monotone"
                          stackId="response"
                          dataKey="cohereMs"
                          name="Cohere Rerank"
                          stroke={SERVICE_META.cohere.stroke}
                          fill={SERVICE_META.cohere.fill}
                          strokeWidth={2}
                          connectNulls
                          isAnimationActive={false}
                        />
                      )}
                    </AreaChart>
                  ) : (
                    <LineChart
                      data={windowedResponseSeries}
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
                        tickFormatter={(val: number) => `${val}ms`}
                        width={58}
                      />
                      <Tooltip content={<ResponseTimeTooltip />} />

                      {isolatedService && (
                        <ReferenceLine
                          y={isolatedService.slaThresholdMs}
                          stroke="#f59e0b"
                          strokeDasharray="5 5"
                          label={{
                            value: `SLA ${isolatedService.slaThresholdMs}ms`,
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
                          stroke={SERVICE_META.gemini.stroke}
                          strokeWidth={2}
                          dot={{ r: 3, fill: SERVICE_META.gemini.stroke, strokeWidth: 0 }}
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
                          stroke={SERVICE_META.pinecone.stroke}
                          strokeWidth={2}
                          dot={{ r: 3, fill: SERVICE_META.pinecone.stroke, strokeWidth: 0 }}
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
                          stroke={SERVICE_META.cohere.stroke}
                          strokeWidth={2}
                          dot={{ r: 3, fill: SERVICE_META.cohere.stroke, strokeWidth: 0 }}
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
      )}

      {/* Chart 2: Failure Rate Monitoring (%) + Reliability Breakdown */}
      {health && (
        <div className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
          <section
            aria-label="Taxa de Falha por Janela"
            className="border border-white/10 bg-[#101e25]"
          >
            <div className="border-b border-white/10 px-5 py-4">
              <h3 className="text-sm font-medium text-white">
                Taxa de Falha por Integração (%)
              </h3>
              <p className="mt-0.5 text-xs text-[#8fa19e]">
                Percentual de falhas por janela de execução · linha de alerta em 5%
              </p>
            </div>

            <div className="bg-[#0c151b]/70 p-5">
              {health.failureRateSeries.length === 0 ? (
                <div className="flex h-64 flex-col items-center justify-center border border-white/10 bg-[#101e25] px-4 text-center">
                  <p className="text-xs text-[#8fa19e]">
                    Sem amostras suficientes para calcular a série histórica de falhas.
                  </p>
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={health.failureRateSeries}
                      margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="bucketLabel"
                        stroke="#718481"
                        tick={{ fill: "#8fa19e", fontSize: 11 }}
                        tickLine={false}
                        axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                      />
                      <YAxis
                        domain={[0, 100]}
                        stroke="#718481"
                        tick={{ fill: "#8fa19e", fontSize: 11 }}
                        tickLine={false}
                        axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                        tickFormatter={(val: number) => `${val}%`}
                        width={46}
                      />
                      <Tooltip content={<FailureRateTooltip />} />
                      <ReferenceLine
                        y={5}
                        stroke="#f59e0b"
                        strokeDasharray="4 4"
                        label={{
                          value: "Alerta 5%",
                          position: "insideTopRight",
                          fill: "#fbbf24",
                          fontSize: 10,
                        }}
                      />

                      {visibleServices.gemini && (
                        <Bar
                          dataKey="geminiFailureRate"
                          name="Google Gemini"
                          fill={SERVICE_META.gemini.barFill}
                          maxBarSize={22}
                          isAnimationActive={false}
                        />
                      )}
                      {visibleServices.pinecone && (
                        <Bar
                          dataKey="pineconeFailureRate"
                          name="Pinecone Vector DB"
                          fill={SERVICE_META.pinecone.barFill}
                          maxBarSize={22}
                          isAnimationActive={false}
                        />
                      )}
                      {visibleServices.cohere && (
                        <Bar
                          dataKey="cohereFailureRate"
                          name="Cohere Rerank"
                          fill={SERVICE_META.cohere.barFill}
                          maxBarSize={22}
                          isAnimationActive={false}
                        />
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </section>

          <section
            aria-label="Confiabilidade por Provedor"
            className="border border-white/10 bg-[#101e25] flex flex-col"
          >
            <div className="border-b border-white/10 px-5 py-4">
              <h3 className="text-sm font-medium text-white">
                Confiabilidade &amp; Faixa de Latência
              </h3>
              <p className="mt-0.5 text-xs text-[#8fa19e]">
                Disponibilidade acumulada e limites mínimo/máximo
              </p>
            </div>

            <div className="flex-1 divide-y divide-white/10">
              {health.services.map((svc) => {
                const meta = SERVICE_META[svc.key]
                return (
                  <div key={svc.key} className="p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 font-medium text-white">
                        <span
                          className="h-2 w-2 shrink-0"
                          style={{ backgroundColor: meta.stroke }}
                        />
                        {svc.name}
                      </span>
                      <span className="font-mono tabular-nums text-[#c7d9d6]">
                        {svc.samplesCount > 0 ? `${svc.availabilityPercent.toFixed(1)}%` : "—"}
                      </span>
                    </div>

                    <div className="mt-2 h-1.5 w-full bg-[#0c151b]">
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${svc.samplesCount > 0 ? svc.availabilityPercent : 0}%`,
                          backgroundColor:
                            svc.failureRatePercent >= 15
                              ? "#ef4444"
                              : svc.failureRatePercent >= 5
                                ? "#f59e0b"
                                : meta.stroke,
                        }}
                      />
                    </div>

                    <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#718481]">
                      <span>
                        Min/Máx:{" "}
                        {svc.minMs !== null && svc.maxMs !== null
                          ? `${svc.minMs}ms / ${svc.maxMs}ms`
                          : "—"}
                      </span>
                      <span>
                        Falha: {svc.samplesCount > 0 ? `${svc.failureRatePercent.toFixed(1)}%` : "—"}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      )}

      {/* Recent External Service Checks Table */}
      {health && health.recentChecks.length > 0 && (
        <section
          aria-label="Últimas Verificações de APIs Externas"
          className="border border-white/10 bg-[#101e25]"
        >
          <div className="border-b border-white/10 px-5 py-3.5">
            <h3 className="text-sm font-medium text-white">
              Histórico Recente de Leituras ({health.recentChecks.length})
            </h3>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Últimas medições individuais de latência e status por provedor externo.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-[#0c151b] text-[11px] text-[#718481]">
                  <th className="px-4 py-2.5 font-medium">Horário</th>
                  <th className="px-4 py-2.5 font-medium">Origem</th>
                  <th className="px-4 py-2.5 font-medium text-right">Gemini</th>
                  <th className="px-4 py-2.5 font-medium text-right">Pinecone</th>
                  <th className="px-4 py-2.5 font-medium text-right">Cohere</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {health.recentChecks.map((row) => (
                  <tr key={row.id} className="hover:bg-white/[0.02]">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono tabular-nums text-[#9fb1ae]">
                      {new Date(row.timestamp).toLocaleString("pt-BR")}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#c7d9d6]">
                      {row.source === "health_probe" ? "Sonda ativa" : row.source}
                    </td>
                    {(["gemini", "pinecone", "cohere"] as ExternalApiServiceKey[]).map((key) => {
                      const cell = row[key]
                      return (
                        <td
                          key={key}
                          className="whitespace-nowrap px-4 py-2.5 text-right font-mono tabular-nums"
                        >
                          {cell.latencyMs === null && cell.status === null ? (
                            <span className="text-[#566865]">—</span>
                          ) : cell.status === "error" ? (
                            <span className="text-red-300">
                              {cell.error ? `${cell.error} ` : "ERRO "}
                              ({cell.latencyMs ?? 0}ms)
                            </span>
                          ) : (
                            <span className="text-emerald-300">
                              {cell.latencyMs !== null ? `${cell.latencyMs}ms` : "OK"}
                            </span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </motion.div>
  )
}
