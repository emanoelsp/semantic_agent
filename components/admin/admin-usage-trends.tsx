"use client"

import { useCallback, useId, useMemo, useState } from "react"
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Layers,
  RefreshCw,
  Table2,
  TrendingDown,
  TrendingUp,
} from "lucide-react"
import { exportUsageTrendsToCsv } from "@/utils/export"

export interface MonthlyUsageTrendPoint {
  monthKey: string
  label: string
  fullLabel: string
  monthlyCredits: number
  cumulativeCredits: number
  operationsCount: number
  activeOrganizations: number
  mappingCredits: number
  datasheetCredits: number
  aasxCredits: number
  telemetryCredits: number
  momGrowthPercent: number | null
}

export interface AdminUsageTrendsData {
  totalCumulativeCredits: number
  currentMonthCredits: number
  previousMonthCredits: number
  momDeltaPercent: number | null
  avgMonthlyCredits: number
  peakMonth: {
    monthKey: string
    label: string
    credits: number
  } | null
  contractedMonthlyCapacity: number
  months: MonthlyUsageTrendPoint[]
  sampledAt: string
}

type TrendWindowMonths = 3 | 6 | 12
type TrendChartMode = "cumulative" | "monthly" | "operations"

interface TrendsTooltipPayloadEntry {
  dataKey?: string
  name?: string
  value?: number
  color?: string
  payload?: MonthlyUsageTrendPoint
}

const OP_SERIES = [
  { key: "mappingCredits", label: "Mapping (CLP/API)", color: "#6fe4d4" },
  { key: "datasheetCredits", label: "Datasheet PDF", color: "#f59e0b" },
  { key: "aasxCredits", label: "Exportação AASX", color: "#38bdf8" },
  { key: "telemetryCredits", label: "Edge Telemetry", color: "#34d399" },
] as const

function formatCompactCredits(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`
  }
  if (Math.abs(value) >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`
  }
  return String(Math.round(value))
}

function UsageTrendsTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean
  payload?: TrendsTooltipPayloadEntry[]
  mode: TrendChartMode
}) {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0]?.payload
  if (!point) return null

  return (
    <div className="border border-white/15 bg-[#091217] px-3.5 py-2.5 text-xs shadow-xl">
      <p className="font-medium capitalize text-white">{point.fullLabel}</p>
      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#8fa19e]">
        {point.activeOrganizations}{" "}
        {point.activeOrganizations === 1 ? "organização ativa" : "organizações ativas"} ·{" "}
        {point.operationsCount.toLocaleString("pt-BR")} ops
      </p>

      <div className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
        {mode === "operations" ? (
          <>
            {OP_SERIES.map((series) => {
              const val = point[series.key]
              return (
                <div
                  key={series.key}
                  className="flex items-center justify-between gap-5"
                >
                  <span className="flex items-center gap-1.5 text-[#d4e1de]">
                    <span
                      className="h-2 w-2 shrink-0"
                      style={{ backgroundColor: series.color }}
                    />
                    {series.label}
                  </span>
                  <span className="font-mono font-medium tabular-nums text-white">
                    {val.toLocaleString("pt-BR")} cr
                  </span>
                </div>
              )
            })}
            <div className="flex items-center justify-between gap-5 border-t border-white/10 pt-1.5">
              <span className="text-[#8fa19e]">Total do mês</span>
              <span className="font-mono font-semibold tabular-nums text-[#6fe4d4]">
                {point.monthlyCredits.toLocaleString("pt-BR")} cr
              </span>
            </div>
          </>
        ) : mode === "monthly" ? (
          <>
            <div className="flex items-center justify-between gap-5">
              <span className="flex items-center gap-1.5 text-[#d4e1de]">
                <span className="h-2 w-2 shrink-0 bg-[#6fe4d4]" />
                Consumo no mês
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#6fe4d4]">
                {point.monthlyCredits.toLocaleString("pt-BR")} cr
              </span>
            </div>
            <div className="flex items-center justify-between gap-5">
              <span className="flex items-center gap-1.5 text-[#d4e1de]">
                <span className="h-2 w-2 shrink-0 bg-[#f59e0b]" />
                Organizações ativas
              </span>
              <span className="font-mono font-medium tabular-nums text-amber-300">
                {point.activeOrganizations.toLocaleString("pt-BR")}
              </span>
            </div>
            <div className="flex items-center justify-between gap-5 border-t border-white/10 pt-1.5">
              <span className="text-[#8fa19e]">Acumulado até o mês</span>
              <span className="font-mono font-medium tabular-nums text-white">
                {point.cumulativeCredits.toLocaleString("pt-BR")} cr
              </span>
            </div>
            {point.momGrowthPercent !== null && (
              <div className="flex items-center justify-between gap-5">
                <span className="text-[#8fa19e]">Variação mensal (MoM)</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    point.momGrowthPercent >= 0 ? "text-emerald-300" : "text-amber-300"
                  }`}
                >
                  {point.momGrowthPercent > 0 ? "+" : ""}
                  {point.momGrowthPercent}%
                </span>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-5">
              <span className="flex items-center gap-1.5 text-[#d4e1de]">
                <span className="h-2 w-2 shrink-0 bg-[#6fe4d4]" />
                Consumo cumulativo
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#6fe4d4]">
                {point.cumulativeCredits.toLocaleString("pt-BR")} cr
              </span>
            </div>
            <div className="flex items-center justify-between gap-5">
              <span className="flex items-center gap-1.5 text-[#d4e1de]">
                <span className="h-2 w-2 shrink-0 bg-[#60a5fa]" />
                Consumo no mês
              </span>
              <span className="font-mono font-medium tabular-nums text-white">
                {point.monthlyCredits.toLocaleString("pt-BR")} cr
              </span>
            </div>
            {point.momGrowthPercent !== null && (
              <div className="flex items-center justify-between gap-5 border-t border-white/10 pt-1.5">
                <span className="text-[#8fa19e]">Variação mensal (MoM)</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    point.momGrowthPercent >= 0 ? "text-emerald-300" : "text-amber-300"
                  }`}
                >
                  {point.momGrowthPercent > 0 ? "+" : ""}
                  {point.momGrowthPercent}%
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export interface UsageTrendFallbackEvent {
  uid: string
  userEmail?: string
  userCompany?: string
  operation: string
  creditsConsumed?: number
  createdAt: string
}

const MONTH_SHORT_PT = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
]

const MONTH_FULL_PT = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
]

function buildFallbackTrends(events: UsageTrendFallbackEvent[]): AdminUsageTrendsData {
  const now = new Date()
  const buckets: Array<{
    monthKey: string
    label: string
    fullLabel: string
    monthlyCredits: number
    operationsCount: number
    orgs: Set<string>
    mappingCredits: number
    datasheetCredits: number
    aasxCredits: number
    telemetryCredits: number
  }> = []
  const bucketMap = new Map<string, (typeof buckets)[number]>()

  for (let offset = 11; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1))
    const yyyy = d.getUTCFullYear()
    const mm = d.getUTCMonth()
    const monthKey = `${yyyy}-${String(mm + 1).padStart(2, "0")}`
    const bucket = {
      monthKey,
      label: `${MONTH_SHORT_PT[mm]}/${String(yyyy).slice(-2)}`,
      fullLabel: `${MONTH_FULL_PT[mm]} de ${yyyy}`,
      monthlyCredits: 0,
      operationsCount: 0,
      orgs: new Set<string>(),
      mappingCredits: 0,
      datasheetCredits: 0,
      aasxCredits: 0,
      telemetryCredits: 0,
    }
    buckets.push(bucket)
    bucketMap.set(monthKey, bucket)
  }

  const oldestKey = buckets[0]?.monthKey ?? ""
  let priorCredits = 0
  for (const evt of events) {
    const credits = evt.creditsConsumed ?? 0
    const evtMonthKey = typeof evt.createdAt === "string" ? evt.createdAt.slice(0, 7) : ""
    const bucket = bucketMap.get(evtMonthKey)
    if (bucket) {
      const orgKey = (evt.userCompany || evt.userEmail || evt.uid).trim().toLowerCase()
      bucket.monthlyCredits += credits
      bucket.operationsCount += 1
      bucket.orgs.add(orgKey)
      if (evt.operation === "mapping") bucket.mappingCredits += credits
      else if (evt.operation === "datasheet") bucket.datasheetCredits += credits
      else if (evt.operation === "aasx") bucket.aasxCredits += credits
      else if (evt.operation === "telemetry") bucket.telemetryCredits += credits
    } else if (evtMonthKey && oldestKey && evtMonthKey < oldestKey) {
      priorCredits += credits
    }
  }

  let runningCumulative = priorCredits
  const months: MonthlyUsageTrendPoint[] = buckets.map((b, idx) => {
    runningCumulative += b.monthlyCredits
    const prevMonthly = idx > 0 ? buckets[idx - 1]!.monthlyCredits : 0
    const momGrowthPercent =
      idx > 0 && prevMonthly > 0
        ? Number((((b.monthlyCredits - prevMonthly) / prevMonthly) * 100).toFixed(1))
        : null
    return {
      monthKey: b.monthKey,
      label: b.label,
      fullLabel: b.fullLabel,
      monthlyCredits: b.monthlyCredits,
      cumulativeCredits: runningCumulative,
      operationsCount: b.operationsCount,
      activeOrganizations: b.orgs.size,
      mappingCredits: b.mappingCredits,
      datasheetCredits: b.datasheetCredits,
      aasxCredits: b.aasxCredits,
      telemetryCredits: b.telemetryCredits,
      momGrowthPercent,
    }
  })

  const cur = months[months.length - 1]
  const prev = months[months.length - 2]
  const currentMonthCredits = cur?.monthlyCredits ?? 0
  const previousMonthCredits = prev?.monthlyCredits ?? 0
  const momDeltaPercent =
    previousMonthCredits > 0
      ? Number(
          (((currentMonthCredits - previousMonthCredits) / previousMonthCredits) * 100).toFixed(1)
        )
      : null
  const active = months.filter((m) => m.monthlyCredits > 0)
  const avgMonthlyCredits =
    active.length > 0
      ? Math.round(active.reduce((s, m) => s + m.monthlyCredits, 0) / active.length)
      : 0
  const peak = active.reduce<MonthlyUsageTrendPoint | null>(
    (best, m) => (!best || m.monthlyCredits > best.monthlyCredits ? m : best),
    null
  )

  return {
    totalCumulativeCredits: runningCumulative,
    currentMonthCredits,
    previousMonthCredits,
    momDeltaPercent,
    avgMonthlyCredits,
    peakMonth: peak
      ? { monthKey: peak.monthKey, label: peak.label, credits: peak.monthlyCredits }
      : null,
    contractedMonthlyCapacity: 0,
    months,
    sampledAt: now.toISOString(),
  }
}

export function AdminUsageTrends({
  trends,
  fallbackEvents,
  isLoading = false,
  onRefresh,
}: {
  trends?: AdminUsageTrendsData | null
  fallbackEvents?: UsageTrendFallbackEvent[]
  isLoading?: boolean
  onRefresh?: () => void
}) {
  const rawGradientId = useId()
  const cumulativeFillId = `admin-cumulative-fill-${rawGradientId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  const [windowMonths, setWindowMonths] = useState<TrendWindowMonths>(12)
  const [chartMode, setChartMode] = useState<TrendChartMode>("cumulative")
  const [showTable, setShowTable] = useState(false)
  const [exportedCsv, setExportedCsv] = useState(false)

  const resolvedTrends = useMemo<AdminUsageTrendsData | null>(() => {
    if (trends && trends.months.length > 0) return trends
    if (fallbackEvents && fallbackEvents.length > 0) {
      return buildFallbackTrends(fallbackEvents)
    }
    return trends ?? null
  }, [trends, fallbackEvents])

  const handleExportCsv = useCallback(() => {
    if (!resolvedTrends || resolvedTrends.months.length === 0) return
    exportUsageTrendsToCsv(resolvedTrends, windowMonths)
    setExportedCsv(true)
    window.setTimeout(() => setExportedCsv(false), 2000)
  }, [resolvedTrends, windowMonths])

  const visibleSeries = useMemo(() => {
    const all = resolvedTrends?.months ?? []
    if (all.length <= windowMonths) return all
    return all.slice(all.length - windowMonths)
  }, [resolvedTrends?.months, windowMonths])

  const windowStats = useMemo(() => {
    const windowMonthlyTotal = visibleSeries.reduce((sum, m) => sum + m.monthlyCredits, 0)
    const activeMonths = visibleSeries.filter((m) => m.monthlyCredits > 0)
    const avgMonthly =
      activeMonths.length > 0 ? Math.round(windowMonthlyTotal / activeMonths.length) : 0
    const latest = visibleSeries[visibleSeries.length - 1] ?? null
    const peak = visibleSeries.reduce<MonthlyUsageTrendPoint | null>(
      (best, cur) => (!best || cur.monthlyCredits > best.monthlyCredits ? cur : best),
      null
    )
    const maxMonthly = peak?.monthlyCredits ?? 0
    const totalWindowOps = visibleSeries.reduce((sum, m) => sum + m.operationsCount, 0)

    return {
      windowMonthlyTotal,
      activeMonthsCount: activeMonths.length,
      avgMonthly,
      latest,
      peak: peak && peak.monthlyCredits > 0 ? peak : null,
      maxMonthly,
      totalWindowOps,
      hasData: (resolvedTrends?.totalCumulativeCredits ?? 0) > 0 || windowMonthlyTotal > 0,
    }
  }, [visibleSeries, resolvedTrends?.totalCumulativeCredits])

  const totalCumulative = resolvedTrends?.totalCumulativeCredits ?? 0
  const currentMonthCredits = resolvedTrends?.currentMonthCredits ?? 0
  const previousMonthCredits = resolvedTrends?.previousMonthCredits ?? 0
  const momDelta = resolvedTrends?.momDeltaPercent ?? null
  const contractedCapacity = resolvedTrends?.contractedMonthlyCapacity ?? 0

  const showCapacityReference =
    chartMode === "monthly" &&
    contractedCapacity > 0 &&
    windowStats.maxMonthly > 0 &&
    contractedCapacity <= windowStats.maxMonthly * 4

  return (
    <section
      aria-label="Admin Usage Trends — Tendências de Consumo Cumulativo"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-white/10 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <TrendingUp className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-medium tracking-[-0.01em] text-white">
              Tendências de Consumo da Plataforma
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8fa19e]">
              <span>Consumo cumulativo mensal de créditos entre todas as organizações</span>
              <span aria-hidden="true" className="text-[#4c615f]">
                ·
              </span>
              <span className="font-mono tabular-nums text-[#c7d9d6]">
                {windowStats.activeMonthsCount}/{visibleSeries.length}{" "}
                {visibleSeries.length === 1 ? "mês" : "meses"} com atividade
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          {/* Chart Mode Segmented Control */}
          <div
            role="group"
            aria-label="Modo de visualização do gráfico"
            className="flex items-center border border-white/15 bg-[#0c151b]"
          >
            {(
              [
                { id: "cumulative", label: "Cumulativo", icon: TrendingUp },
                { id: "monthly", label: "Mensal", icon: BarChart3 },
                { id: "operations", label: "Por Operação", icon: Layers },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon
              const active = chartMode === mode.id
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setChartMode(mode.id)}
                  aria-pressed={active}
                  className={`inline-flex h-8 items-center gap-1.5 px-2.5 text-xs transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                      : "text-[#8fa19e] hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {mode.label}
                </button>
              )
            })}
          </div>

          {/* Window Range Selector */}
          <div
            role="group"
            aria-label="Janela de meses"
            className="flex items-center border border-white/15 bg-[#0c151b]"
          >
            {([3, 6, 12] as const).map((months) => {
              const active = windowMonths === months
              return (
                <button
                  key={months}
                  type="button"
                  onClick={() => setWindowMonths(months)}
                  aria-pressed={active}
                  className={`h-8 px-2.5 font-mono text-xs tabular-nums transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-[#6fe4d4]/15 font-semibold text-[#6fe4d4]"
                      : "text-[#8fa19e] hover:text-white"
                  }`}
                >
                  {months}M
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!resolvedTrends || visibleSeries.length === 0}
            aria-label="Export Usage Trends to CSV"
            title="Export Usage Trends to CSV"
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-40 whitespace-nowrap shrink-0 ${
              exportedCsv
                ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300"
                : "border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
            }`}
          >
            {exportedCsv ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Download className="h-3.5 w-3.5 shrink-0" />
            )}
            {exportedCsv ? "CSV Exportado" : "Exportar CSV"}
          </button>
        </div>
      </div>

      {/* Growth KPI Strip */}
      <div className="grid divide-y divide-white/10 border-b border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <div className="p-4">
          <p className="text-xs text-[#718481]">Consumo cumulativo total</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {totalCumulative.toLocaleString("pt-BR")}
            <span className="ml-1.5 text-xs font-normal text-[#718481]">cr</span>
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">
            <span className="font-mono tabular-nums text-[#6fe4d4]">
              +{windowStats.windowMonthlyTotal.toLocaleString("pt-BR")} cr
            </span>{" "}
            ·{" "}
            <span className="font-mono tabular-nums text-[#c7d9d6]">
              {windowStats.totalWindowOps.toLocaleString("pt-BR")}
            </span>{" "}
            ops ({windowMonths}M)
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#718481]">Mês atual vs. mês anterior</p>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="font-mono text-2xl font-semibold tabular-nums text-white">
              {currentMonthCredits.toLocaleString("pt-BR")}
              <span className="ml-1 text-xs font-normal text-[#718481]">cr</span>
            </p>
            {momDelta !== null && (
              <span
                className={`inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums ${
                  momDelta >= 0 ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {momDelta >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                )}
                {momDelta > 0 ? "+" : ""}
                {momDelta}%
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[#8fa19e]">
            Mês anterior:{" "}
            <span className="font-mono tabular-nums text-[#c7d9d6]">
              {previousMonthCredits.toLocaleString("pt-BR")} cr
            </span>
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#718481]">Média mensal ({windowMonths}M ativos)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {windowStats.avgMonthly.toLocaleString("pt-BR")}
            <span className="ml-1.5 text-xs font-normal text-[#718481]">cr/mês</span>
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">
            <span className="font-mono tabular-nums text-[#c7d9d6]">
              {windowStats.latest?.activeOrganizations ?? 0}
            </span>{" "}
            {(windowStats.latest?.activeOrganizations ?? 0) === 1
              ? "organização ativa"
              : "organizações ativas"}{" "}
            neste mês
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#718481]">Pico mensal na janela</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#6fe4d4]">
            {windowStats.peak ? windowStats.peak.monthlyCredits.toLocaleString("pt-BR") : "0"}
            <span className="ml-1.5 text-xs font-normal text-[#718481]">cr</span>
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">
            <span className="capitalize">
              {windowStats.peak ? windowStats.peak.fullLabel : "Sem pico registrado"}
            </span>
          </p>
        </div>
      </div>

      {/* Chart Area */}
      <div className="px-5 py-5">
        {isLoading || (!resolvedTrends && visibleSeries.length === 0) ? (
          <div
            aria-busy="true"
            aria-label="Carregando tendências de consumo"
            className="flex h-[300px] flex-col justify-between border border-white/10 bg-[#0c151b]/60 p-5"
          >
            <div className="flex items-end gap-3 h-[220px] pt-6">
              {[24, 38, 32, 52, 46, 68, 60, 76, 70, 88, 82, 95].map((heightPct, index) => (
                <div
                  key={index}
                  className="flex-1 bg-white/[0.06] animate-pulse"
                  style={{ height: `${heightPct}%` }}
                />
              ))}
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-3">
              <div className="h-3 w-48 bg-white/[0.06] animate-pulse" />
              <div className="h-3 w-28 bg-white/[0.06] animate-pulse" />
            </div>
          </div>
        ) : !windowStats.hasData ? (
          <div className="flex h-[300px] flex-col items-center justify-center border border-white/10 bg-[#0c151b]/60 px-6 text-center">
            <TrendingUp className="h-6 w-6 text-[#6fe4d4]" />
            <p className="mt-3 text-sm font-medium text-white">
              Nenhum consumo de créditos registrado ainda
            </p>
            <p className="mt-1 max-w-md text-xs text-[#8fa19e]">
              A curva cumulativa de crescimento mensal será populada automaticamente conforme as
              organizações executarem mapeamentos semânticos, extrações de datasheet ou exportações
              AASX.
            </p>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="mt-4 inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                Atualizar série
              </button>
            )}
          </div>
        ) : (
          <div className="h-[300px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              {chartMode === "cumulative" ? (
                <ComposedChart
                  data={visibleSeries}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id={cumulativeFillId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6fe4d4" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#6fe4d4" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    stroke="rgba(255,255,255,0.07)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                    tickLine={false}
                    dy={6}
                  />
                  <YAxis
                    yAxisId="cumulative"
                    allowDecimals={false}
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={formatCompactCredits}
                    width={52}
                  />
                  <YAxis
                    yAxisId="monthly"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fill: "#60a5fa", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={formatCompactCredits}
                    width={46}
                  />
                  <Tooltip
                    content={<UsageTrendsTooltip mode={chartMode} />}
                    cursor={{ fill: "rgba(255,255,255,0.03)" }}
                  />
                  <Bar
                    yAxisId="monthly"
                    dataKey="monthlyCredits"
                    name="Consumo mensal"
                    fill="rgba(96, 165, 250, 0.35)"
                    stroke="#60a5fa"
                    strokeWidth={1}
                    barSize={18}
                  />
                  <Area
                    yAxisId="cumulative"
                    type="monotone"
                    dataKey="cumulativeCredits"
                    name="Consumo cumulativo"
                    stroke="#6fe4d4"
                    strokeWidth={2}
                    fill={`url(#${cumulativeFillId})`}
                    dot={{ r: 3, fill: "#0c151b", stroke: "#6fe4d4", strokeWidth: 1.5 }}
                    activeDot={{ r: 5, fill: "#6fe4d4", stroke: "#0c151b", strokeWidth: 2 }}
                  />
                </ComposedChart>
              ) : chartMode === "monthly" ? (
                <ComposedChart
                  data={visibleSeries}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke="rgba(255,255,255,0.07)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                    tickLine={false}
                    dy={6}
                  />
                  <YAxis
                    yAxisId="credits"
                    allowDecimals={false}
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={formatCompactCredits}
                    width={52}
                  />
                  <YAxis
                    yAxisId="orgs"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fill: "#f59e0b", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                  />
                  <Tooltip
                    content={<UsageTrendsTooltip mode={chartMode} />}
                    cursor={{ fill: "rgba(255,255,255,0.03)" }}
                  />
                  {showCapacityReference && (
                    <ReferenceLine
                      yAxisId="credits"
                      y={contractedCapacity}
                      stroke="#f59e0b"
                      strokeDasharray="4 4"
                      label={{
                        value: `Capacidade (${formatCompactCredits(contractedCapacity)})`,
                        fill: "#fbbf24",
                        fontSize: 10,
                        position: "insideTopRight",
                      }}
                    />
                  )}
                  <Bar
                    yAxisId="credits"
                    dataKey="monthlyCredits"
                    name="Consumo mensal"
                    fill="#6fe4d4"
                    fillOpacity={0.8}
                    maxBarSize={32}
                  />
                  <Line
                    yAxisId="orgs"
                    type="monotone"
                    dataKey="activeOrganizations"
                    name="Organizações ativas"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    dot={{ r: 3, fill: "#0c151b", stroke: "#f59e0b", strokeWidth: 1.5 }}
                    activeDot={{ r: 4.5, fill: "#f59e0b", stroke: "#0c151b", strokeWidth: 2 }}
                  />
                </ComposedChart>
              ) : (
                <AreaChart
                  data={visibleSeries}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke="rgba(255,255,255,0.07)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    axisLine={{ stroke: "rgba(255,255,255,0.12)" }}
                    tickLine={false}
                    dy={6}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: "#8fa19e", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={formatCompactCredits}
                    width={52}
                  />
                  <Tooltip
                    content={<UsageTrendsTooltip mode={chartMode} />}
                    cursor={{ stroke: "rgba(255,255,255,0.15)" }}
                  />
                  {OP_SERIES.map((series) => (
                    <Area
                      key={series.key}
                      type="monotone"
                      stackId="ops"
                      dataKey={series.key}
                      name={series.label}
                      stroke={series.color}
                      fill={series.color}
                      fillOpacity={0.25}
                      strokeWidth={1.75}
                    />
                  ))}
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Footer Legend & Metadata */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#0c151b]/55 px-5 py-2.5 text-[11px] text-[#8fa19e]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {chartMode === "cumulative" && (
            <>
              <span className="inline-flex items-center gap-1.5 text-[#c7d9d6]">
                <span className="h-2 w-2 shrink-0 bg-[#6fe4d4]" />
                Consumo cumulativo (eixo esquerdo)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#c7d9d6]">
                <span className="h-2 w-2 shrink-0 bg-[#60a5fa]" />
                Créditos no mês (eixo direito)
              </span>
            </>
          )}
          {chartMode === "monthly" && (
            <>
              <span className="inline-flex items-center gap-1.5 text-[#c7d9d6]">
                <span className="h-2 w-2 shrink-0 bg-[#6fe4d4]" />
                Créditos no mês (eixo esquerdo)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#c7d9d6]">
                <span className="h-2 w-2 shrink-0 bg-[#f59e0b]" />
                Organizações ativas (eixo direito)
              </span>
              {contractedCapacity > 0 && (
                <span className="font-mono tabular-nums text-[#8fa19e]">
                  Capacidade contratada: {contractedCapacity.toLocaleString("pt-BR")} cr/mês
                </span>
              )}
            </>
          )}
          {chartMode === "operations" &&
            OP_SERIES.map((series) => (
              <span
                key={series.key}
                className="inline-flex items-center gap-1.5 text-[#c7d9d6]"
              >
                <span
                  className="h-2 w-2 shrink-0"
                  style={{ backgroundColor: series.color }}
                />
                {series.label}
              </span>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {visibleSeries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTable((prev) => !prev)}
              aria-expanded={showTable}
              className="inline-flex items-center gap-1.5 px-1 py-0.5 text-[11px] font-medium text-[#6fe4d4] transition hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0"
            >
              <Table2 className="h-3.5 w-3.5 shrink-0" />
              {showTable ? "Ocultar tabela mensal" : "Ver tabela mensal"}
              {showTable ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>
          )}
          {resolvedTrends?.sampledAt && (
            <span className="font-mono tabular-nums text-[#718481]">
              Atualizado às{" "}
              {new Date(resolvedTrends.sampledAt).toLocaleTimeString("pt-BR", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          )}
        </div>
      </div>

      {/* Collapsible Monthly Ledger */}
      {showTable && visibleSeries.length > 0 && (
        <div className="overflow-x-auto border-t border-white/10 bg-[#0c151b]/40">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 bg-[#0c151b] text-[#718481]">
                <th className="px-4 py-2.5 font-medium">Mês</th>
                <th className="px-4 py-2.5 font-medium text-right">Organizações Ativas</th>
                <th className="px-4 py-2.5 font-medium text-right">Operações</th>
                <th className="px-4 py-2.5 font-medium text-right">Créditos no Mês</th>
                <th className="px-4 py-2.5 font-medium text-right">Variação MoM</th>
                <th className="px-4 py-2.5 font-medium text-right">Créditos Cumulativos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {[...visibleSeries].reverse().map((row) => (
                <tr key={row.monthKey} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-2.5 capitalize text-white">
                    {row.fullLabel}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#c7d9d6]">
                    {row.activeOrganizations}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#9fb1ae]">
                    {row.operationsCount.toLocaleString("pt-BR")}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-white">
                    {row.monthlyCredits.toLocaleString("pt-BR")}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {row.momGrowthPercent === null ? (
                      <span className="text-[#718481]">—</span>
                    ) : (
                      <span
                        className={
                          row.momGrowthPercent >= 0 ? "text-emerald-300" : "text-amber-300"
                        }
                      >
                        {row.momGrowthPercent > 0 ? "+" : ""}
                        {row.momGrowthPercent}%
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-[#6fe4d4]">
                    {row.cumulativeCredits.toLocaleString("pt-BR")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default AdminUsageTrends
