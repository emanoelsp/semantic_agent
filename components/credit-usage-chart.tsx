"use client"

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  FileDown,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BudgetAlertSettings } from "@/components/budget-alert-settings"
import { useBudgetAlerts } from "@/components/budget-alerts-provider"
import { CreditAlertHistory } from "@/components/credit-alert-history"
import { CreditUnitCostTable } from "@/components/credit-unit-cost-table"
import {
  BUDGET_VISUAL_THEMES,
  CreditUsageBudget,
  evaluateBudgetStatus,
  isSameBudgetAlerts,
  isSameBudgetConfig,
  type BudgetAlertItem,
  type EvaluatedBudgetStatus,
  type MonthlyBudgetConfig,
} from "@/components/credit-usage-budget"
import { exportMonthlyCreditReportPDF } from "@/lib/pdf-credit-report"
import type { PricingCatalog } from "@/lib/pricing"

export type CreditOperationKey = "mapping" | "datasheet" | "aasx"

export interface MonthlyCreditUsage {
  monthKey: string
  label: string
  fullLabel: string
  mapping: number
  datasheet: number
  aasx: number
  monthlyTotal: number
  cumulativeMapping?: number
  cumulativeDatasheet?: number
  cumulativeAasx?: number
  cumulativeTotal: number
}

export interface CreditUsageResponse {
  monthsCount: number
  creditsBalance: number
  accountEmail?: string
  emailAlertsProviderConfigured?: boolean
  budgetAlerts?: BudgetAlertItem[]
  monthlyBudget?: {
    limitCredits: number | null
    warningThresholdPercent: number
    emailAlertsEnabled?: boolean
    alertEmail?: string
    notifyAt80?: boolean
    notifyAt90?: boolean
    updatedAt?: string
  }
  totals: {
    accumulated: number
    windowTotal: number
    mapping: number
    datasheet: number
    aasx: number
    allTime?: {
      mapping: number
      datasheet: number
      aasx: number
    }
  }
  monthly: MonthlyCreditUsage[]
  pricing?: PricingCatalog
}

export interface CreditUsageChartProps {
  /** Optional externally supplied monthly series. When omitted, fetches `/api/usage`. */
  data?: MonthlyCreditUsage[]
  /** Optional current balance displayed alongside the accumulated total when using external `data`. */
  creditsBalance?: number
  /** Optional externally supplied pricing catalog. When omitted, loaded from the backend API. */
  pricing?: PricingCatalog
  /** Optional default monthly budget limit in credits when using external `data`. */
  defaultMonthlyBudgetLimit?: number | null
  /** Optional percentage threshold (50–95) at which to show the approaching-limit warning. */
  defaultWarningThresholdPercent?: number
  /** Optional callback fired whenever the user updates the monthly budget limit. */
  onMonthlyBudgetChange?: (budget: MonthlyBudgetConfig) => void
  /** Change this value to trigger an automatic refetch after a new Agent operation completes. */
  refreshKey?: number | string
  /** Default number of months displayed (3, 6, or 12). */
  defaultMonths?: 3 | 6 | 12
  /** Optional callback invoked after inline authentication succeeds. */
  onAuthenticated?: () => void
}

const OPERATIONS: Array<{
  key: CreditOperationKey
  label: string
  color: string
  description: string
}> = [
  {
    key: "mapping",
    label: "Mapping",
    color: "#6fe4d4",
    description: "Mapeamento semântico de tags e endpoints",
  },
  {
    key: "datasheet",
    label: "Datasheet",
    color: "#f0c674",
    description: "Extração e alinhamento de datasheets PDF",
  },
  {
    key: "aasx",
    label: "AASX",
    color: "#7aa2f7",
    description: "Empacotamento binário IDTA AASX v3.0",
  },
]

const PERIOD_OPTIONS: Array<3 | 6 | 12> = [3, 6, 12]

function formatCredits(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value)
}

function formatShare(part: number, total: number): string {
  if (total <= 0) return "0%"
  return `${Math.round((part / total) * 100)}%`
}

interface ChartPoint extends MonthlyCreditUsage {
  displayMapping: number
  displayDatasheet: number
  displayAasx: number
}

const CHART_MARGIN = { top: 8, right: 12, left: -12, bottom: 4 }
const AXIS_TICK_STYLE = { fill: "#8fa19e", fontSize: 11 }
const TOOLTIP_CURSOR = { fill: "rgba(111, 228, 212, 0.06)" }
const BAR_RADIUS_TOP: [number, number, number, number] = [3, 3, 0, 0]
const BAR_RADIUS_FLAT: [number, number, number, number] = [0, 0, 0, 0]

function isSameUsageSeries(
  a: MonthlyCreditUsage[] | undefined,
  b: MonthlyCreditUsage[] | undefined
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!
    const right = b[i]!
    if (
      left.monthKey !== right.monthKey ||
      left.mapping !== right.mapping ||
      left.datasheet !== right.datasheet ||
      left.aasx !== right.aasx ||
      left.monthlyTotal !== right.monthlyTotal ||
      left.cumulativeTotal !== right.cumulativeTotal
    ) {
      return false
    }
  }
  return true
}

function isSameUsageResponse(a: CreditUsageResponse, b: CreditUsageResponse): boolean {
  return (
    a.monthsCount === b.monthsCount &&
    a.creditsBalance === b.creditsBalance &&
    a.accountEmail === b.accountEmail &&
    a.emailAlertsProviderConfigured === b.emailAlertsProviderConfigured &&
    a.totals.accumulated === b.totals.accumulated &&
    a.totals.windowTotal === b.totals.windowTotal &&
    a.totals.mapping === b.totals.mapping &&
    a.totals.datasheet === b.totals.datasheet &&
    a.totals.aasx === b.totals.aasx &&
    a.totals.allTime?.mapping === b.totals.allTime?.mapping &&
    a.totals.allTime?.datasheet === b.totals.allTime?.datasheet &&
    a.totals.allTime?.aasx === b.totals.allTime?.aasx &&
    isSameUsageSeries(a.monthly, b.monthly)
  )
}

interface CustomTooltipProps {
  active?: boolean
  seriesMode: "cumulative" | "monthly"
  budgetLimit: number | null
  warningThresholdPercent: number
  payload?: Array<{
    dataKey?: string
    value?: number
    color?: string
    payload?: ChartPoint
  }>
}

function CreditUsageTooltip({
  active,
  payload,
  seriesMode,
  budgetLimit,
  warningThresholdPercent,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null
  const point = payload[0]?.payload
  if (!point) return null

  const valueForOp = (key: CreditOperationKey) => {
    if (seriesMode === "cumulative") {
      if (key === "mapping") return point.displayMapping
      if (key === "datasheet") return point.displayDatasheet
      return point.displayAasx
    }
    return point[key]
  }

  const pointBudgetStatus = evaluateBudgetStatus(
    point.monthlyTotal,
    budgetLimit,
    warningThresholdPercent
  )
  const pointTheme = BUDGET_VISUAL_THEMES[pointBudgetStatus.level]

  return (
    <div className="min-w-[260px] rounded-md border border-border bg-popover px-3.5 py-3 text-xs text-popover-foreground shadow-lg">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-foreground">{point.fullLabel}</p>
        <span className="text-[10px] text-muted-foreground">
          {seriesMode === "cumulative" ? "Acumulado" : "Mensal"}
        </span>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {OPERATIONS.map((op) => (
          <div key={op.key} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-muted-foreground">
              <span
                className="h-2 w-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: op.color }}
              />
              {op.label}
            </span>
            <span className="font-mono font-medium tabular-nums text-foreground">
              {formatCredits(valueForOp(op.key))} cr
            </span>
          </div>
        ))}
      </div>
      <div className="mt-2.5 space-y-1.5 border-t border-border pt-2">
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground">Total no mês</span>
          <span className="font-mono font-semibold tabular-nums text-foreground">
            {formatCredits(point.monthlyTotal)} cr
          </span>
        </div>
        {pointBudgetStatus.hasLimit && (
          <div className="space-y-1 pt-0.5">
            <div className="flex items-center justify-between gap-3">
              <span className={`font-medium ${pointTheme.textClass}`}>
                {pointTheme.shortLabel} · orçamento
              </span>
              <span className={`font-mono font-semibold tabular-nums ${pointTheme.textClass}`}>
                {pointBudgetStatus.displayPercent}% de {formatCredits(pointBudgetStatus.limitValue)} cr
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full w-full origin-left rounded-full"
                style={{
                  transform: `scaleX(${pointBudgetStatus.proximityRatio})`,
                  backgroundColor: pointTheme.hex,
                }}
              />
            </div>
            <p className="text-[10px] text-muted-foreground">
              {pointBudgetStatus.level === "exceeded"
                ? pointBudgetStatus.exceededCredits > 0
                  ? `Excedido em ${formatCredits(pointBudgetStatus.exceededCredits)} cr`
                  : "Limite mensal atingido"
                : `Restam ${formatCredits(pointBudgetStatus.remainingCredits)} cr até o limite`}
            </p>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground">Acumulado até o mês</span>
          <span className="font-mono font-semibold tabular-nums text-primary">
            {formatCredits(point.cumulativeTotal)} cr
          </span>
        </div>
      </div>
    </div>
  )
}

const BUDGET_STORAGE_KEY = "semantic_agent_monthly_budget_pref"

interface CreditUsageBarChartProps {
  series: ChartPoint[]
  layoutMode: "stacked" | "grouped"
  seriesMode: "cumulative" | "monthly"
  visibleOps: Record<CreditOperationKey, boolean>
  budgetLimit: number | null
  warningThresholdPercent: number
  selectedMonthKey: string | null
  onChartClick: (state: { activeTooltipIndex?: number } | null) => void
}

interface XAxisTickProps {
  x?: number
  y?: number
  payload?: { value?: string; index?: number }
}

const CreditUsageBarChart = memo(function CreditUsageBarChart({
  series,
  layoutMode,
  seriesMode,
  visibleOps,
  budgetLimit,
  warningThresholdPercent,
  selectedMonthKey,
  onChartClick,
}: CreditUsageBarChartProps) {
  const showBudgetZones = seriesMode === "monthly" && budgetLimit !== null && budgetLimit > 0

  const monthStatuses = useMemo<EvaluatedBudgetStatus[]>(() => {
    return series.map((point) =>
      evaluateBudgetStatus(point.monthlyTotal, budgetLimit, warningThresholdPercent)
    )
  }, [series, budgetLimit, warningThresholdPercent])

  const budgetThresholds = useMemo(() => {
    if (!showBudgetZones || budgetLimit === null) return null
    const sample = evaluateBudgetStatus(0, budgetLimit, warningThresholdPercent)
    return {
      warningPercent: sample.warningThresholdPercent,
      criticalPercent: sample.criticalThresholdPercent,
      warningCredits: sample.warningCredits,
      criticalCredits: sample.criticalCredits,
    }
  }, [showBudgetZones, budgetLimit, warningThresholdPercent])

  const chartYAxisMax = useMemo(() => {
    if (!showBudgetZones || budgetLimit === null) return null
    let maxBar = 0
    for (const point of series) {
      const value =
        layoutMode === "stacked"
          ? (visibleOps.mapping ? point.displayMapping : 0) +
            (visibleOps.datasheet ? point.displayDatasheet : 0) +
            (visibleOps.aasx ? point.displayAasx : 0)
          : Math.max(
              visibleOps.mapping ? point.displayMapping : 0,
              visibleOps.datasheet ? point.displayDatasheet : 0,
              visibleOps.aasx ? point.displayAasx : 0
            )
      if (value > maxBar) maxBar = value
    }
    return Math.max(Math.ceil(maxBar * 1.12), Math.ceil(budgetLimit * 1.15), 1)
  }, [showBudgetZones, budgetLimit, series, layoutMode, visibleOps])

  const yAxisDomain = useMemo<[number, number] | undefined>(() => {
    if (chartYAxisMax === null) return undefined
    return [0, chartYAxisMax]
  }, [chartYAxisMax])

  const limitLineColor = useMemo(() => {
    if (!showBudgetZones) return "#8fa19e"
    const hasRed = monthStatuses.some(
      (s) => s.level === "exceeded" || s.level === "critical"
    )
    if (hasRed) return "#ef4444"
    const hasYellow = monthStatuses.some((s) => s.level === "warning")
    if (hasYellow) return "#facc15"
    return "#ef4444"
  }, [showBudgetZones, monthStatuses])

  const warningLineLabel = useMemo(() => {
    if (!budgetThresholds) return undefined
    return {
      value: `Aviso ${budgetThresholds.warningPercent}%`,
      position: "insideTopLeft" as const,
      fill: "#facc15",
      fontSize: 10,
    }
  }, [budgetThresholds])

  const referenceLineLabel = useMemo(() => {
    if (!showBudgetZones || budgetLimit === null) return undefined
    return {
      value: `Limite 100% · ${formatCredits(budgetLimit)} cr`,
      position: "insideTopRight" as const,
      fill: limitLineColor,
      fontSize: 11,
    }
  }, [showBudgetZones, budgetLimit, limitLineColor])

  const tooltipContent = useMemo(
    () => (
      <CreditUsageTooltip
        seriesMode={seriesMode}
        budgetLimit={budgetLimit}
        warningThresholdPercent={warningThresholdPercent}
      />
    ),
    [seriesMode, budgetLimit, warningThresholdPercent]
  )

  const renderXAxisTick = useCallback(
    ({ x = 0, y = 0, payload }: XAxisTickProps) => {
      const idx = typeof payload?.index === "number" ? payload.index : -1
      const point = idx >= 0 ? series[idx] : undefined
      const status = idx >= 0 ? monthStatuses[idx] : undefined
      const isSelected = Boolean(point && selectedMonthKey && point.monthKey === selectedMonthKey)

      const pctFill =
        status && status.hasLimit
          ? status.level === "exceeded" || status.level === "critical"
            ? "#f87171"
            : status.level === "warning"
              ? "#facc15"
              : "#8fa19e"
          : "#8fa19e"

      const labelFill = isSelected
        ? "#f8fafc"
        : showBudgetZones && status && (status.level === "exceeded" || status.level === "critical")
          ? "#fca5a5"
          : showBudgetZones && status && status.level === "warning"
            ? "#fde047"
            : "#8fa19e"

      return (
        <g transform={`translate(${x},${y})`}>
          <text
            x={0}
            y={0}
            dy={12}
            textAnchor="middle"
            fill={labelFill}
            fontSize={11}
            fontWeight={isSelected ? 600 : 400}
          >
            {payload?.value ?? ""}
          </text>
          {showBudgetZones && status && status.hasLimit && (
            <text
              x={0}
              y={0}
              dy={26}
              textAnchor="middle"
              fill={pctFill}
              fontSize={10}
              fontWeight={status.level === "ok" ? 400 : 600}
              fontFamily="monospace"
            >
              {status.displayPercent}%
            </text>
          )}
        </g>
      )
    },
    [monthStatuses, selectedMonthKey, series, showBudgetZones]
  )

  const mappingRadius =
    layoutMode === "grouped" || (!visibleOps.datasheet && !visibleOps.aasx)
      ? BAR_RADIUS_TOP
      : BAR_RADIUS_FLAT
  const datasheetRadius =
    layoutMode === "grouped" || !visibleOps.aasx ? BAR_RADIUS_TOP : BAR_RADIUS_FLAT
  const stackId = layoutMode === "stacked" ? "credits" : undefined

  const getCellStroke = (idx: number): { stroke: string; strokeWidth: number } => {
    if (!showBudgetZones) return { stroke: "none", strokeWidth: 0 }
    const level = monthStatuses[idx]?.level
    if (level === "exceeded" || level === "critical") {
      return { stroke: "#ef4444", strokeWidth: 1.5 }
    }
    if (level === "warning") {
      return { stroke: "#facc15", strokeWidth: 1.5 }
    }
    return { stroke: "none", strokeWidth: 0 }
  }

  return (
    <div className="h-[312px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={series}
          margin={CHART_MARGIN}
          barCategoryGap={layoutMode === "stacked" ? "28%" : "20%"}
          onClick={onChartClick}
        >
          <CartesianGrid
            vertical={false}
            stroke="rgba(255, 255, 255, 0.08)"
            strokeDasharray="3 3"
          />
          {showBudgetZones && budgetThresholds && chartYAxisMax !== null && (
            <>
              <ReferenceArea
                y1={budgetThresholds.warningCredits}
                y2={budgetThresholds.criticalCredits}
                fill="rgba(250, 204, 21, 0.08)"
                strokeOpacity={0}
                ifOverflow="extendDomain"
              />
              <ReferenceArea
                y1={budgetThresholds.criticalCredits}
                y2={chartYAxisMax}
                fill="rgba(239, 68, 68, 0.09)"
                strokeOpacity={0}
                ifOverflow="extendDomain"
              />
            </>
          )}
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            height={showBudgetZones ? 40 : 28}
            tick={renderXAxisTick}
          />
          <YAxis
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
            tick={AXIS_TICK_STYLE}
            domain={yAxisDomain}
          />
          <Tooltip cursor={TOOLTIP_CURSOR} content={tooltipContent} />
          {showBudgetZones && budgetThresholds && (
            <ReferenceLine
              y={budgetThresholds.warningCredits}
              stroke="#eab308"
              strokeDasharray="3 3"
              strokeWidth={1}
              strokeOpacity={0.75}
              label={warningLineLabel}
            />
          )}
          {showBudgetZones && budgetLimit !== null && (
            <ReferenceLine
              y={budgetLimit}
              stroke={limitLineColor}
              strokeDasharray="4 4"
              strokeWidth={1.75}
              label={referenceLineLabel}
            />
          )}
          {visibleOps.mapping && (
            <Bar
              dataKey="displayMapping"
              name="Mapping"
              stackId={stackId}
              fill="#6fe4d4"
              radius={mappingRadius}
              maxBarSize={44}
            >
              {series.map((point, idx) => {
                const accent = getCellStroke(idx)
                return (
                  <Cell
                    key={`mapping-${point.monthKey}`}
                    fill="#6fe4d4"
                    stroke={accent.stroke}
                    strokeWidth={accent.strokeWidth}
                  />
                )
              })}
            </Bar>
          )}
          {visibleOps.datasheet && (
            <Bar
              dataKey="displayDatasheet"
              name="Datasheet"
              stackId={stackId}
              fill="#f0c674"
              radius={datasheetRadius}
              maxBarSize={44}
            >
              {series.map((point, idx) => {
                const accent = getCellStroke(idx)
                return (
                  <Cell
                    key={`datasheet-${point.monthKey}`}
                    fill="#f0c674"
                    stroke={accent.stroke}
                    strokeWidth={accent.strokeWidth}
                  />
                )
              })}
            </Bar>
          )}
          {visibleOps.aasx && (
            <Bar
              dataKey="displayAasx"
              name="AASX"
              stackId={stackId}
              fill="#7aa2f7"
              radius={BAR_RADIUS_TOP}
              maxBarSize={44}
            >
              {series.map((point, idx) => {
                const accent = getCellStroke(idx)
                return (
                  <Cell
                    key={`aasx-${point.monthKey}`}
                    fill="#7aa2f7"
                    stroke={accent.stroke}
                    strokeWidth={accent.strokeWidth}
                  />
                )
              })}
            </Bar>
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
})

export const CreditUsageChart = memo(function CreditUsageChart({
  data: externalData,
  creditsBalance: externalBalance,
  pricing: externalPricing,
  defaultMonthlyBudgetLimit = null,
  defaultWarningThresholdPercent = 80,
  onMonthlyBudgetChange,
  refreshKey = 0,
  defaultMonths = 6,
  onAuthenticated,
}: CreditUsageChartProps) {
  const globalBudget = useBudgetAlerts()
  const syncFromUsagePayload = globalBudget?.syncFromUsagePayload
  const refreshGlobalBudget = globalBudget?.refreshFromNotifyBudget
  const saveGlobalBudget = globalBudget?.saveBudgetSettings
  const notifyGlobalBudget = globalBudget?.notifyBudget
  const markGlobalAlertRead = globalBudget?.markAlertRead
  const markAllGlobalAlertsRead = globalBudget?.markAllAlertsRead

  const [months, setMonths] = useState<3 | 6 | 12>(defaultMonths)
  const [activeTab, setActiveTab] = useState<"usage" | "alerts" | "settings">("usage")
  const [seriesMode, setSeriesMode] = useState<"cumulative" | "monthly">("cumulative")
  const [layoutMode, setLayoutMode] = useState<"stacked" | "grouped">("stacked")
  const [visibleOps, setVisibleOps] = useState<Record<CreditOperationKey, boolean>>({
    mapping: true,
    datasheet: true,
    aasx: true,
  })

  const [fetched, setFetched] = useState<CreditUsageResponse | null>(null)
  const [fallbackPricing, setFallbackPricing] = useState<PricingCatalog | null>(null)
  const [localBudget, setLocalBudget] = useState<MonthlyBudgetConfig>({
    limitCredits: defaultMonthlyBudgetLimit,
    warningThresholdPercent: defaultWarningThresholdPercent,
    emailAlertsEnabled: true,
    notifyAt80: true,
    notifyAt90: true,
  })
  const [liveBudgetDraft, setLiveBudgetDraft] = useState<MonthlyBudgetConfig | null>(null)
  const [localBudgetAlerts, setLocalBudgetAlerts] = useState<BudgetAlertItem[]>([])
  const [localProviderConfigured, setLocalProviderConfigured] = useState(false)
  const [isLoading, setIsLoading] = useState<boolean>(!externalData)
  const [isUnauthenticated, setIsUnauthenticated] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [manualRefresh, setManualRefresh] = useState(0)
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null)
  const [isExporting, setIsExporting] = useState(false)

  const effectiveSavedBudget =
    !externalData && globalBudget ? globalBudget.budget : localBudget
  const budgetAlerts =
    !externalData && globalBudget ? globalBudget.alerts : localBudgetAlerts
  const emailAlertsProviderConfigured =
    !externalData && globalBudget ? globalBudget.providerConfigured : localProviderConfigured

  // Inline auth state when user is not yet signed in
  const [authMode, setAuthMode] = useState<"login" | "register">("login")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  const triggerRefresh = useCallback(() => {
    setIsLoading(true)
    setError(null)
    setManualRefresh((count) => count + 1)
  }, [])

  const handlePeriodChange = useCallback(
    (period: 3 | 6 | 12) => {
      if (!externalData && period !== months) {
        setIsLoading(true)
        setError(null)
      }
      setMonths(period)
    },
    [externalData, months]
  )

  useEffect(() => {
    if (externalData) return

    const controller = new AbortController()
    let active = true

    const fetchUsage = async () => {
      try {
        const response = await fetch(`/api/usage?months=${months}`, {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        })

        if (!active) return

        if (response.status === 401) {
          setIsUnauthenticated(true)
          setFetched(null)
          setError(null)
          return
        }

        const payload = await response.json().catch(() => null)
        if (!active) return

        if (!response.ok || !payload) {
          const message =
            typeof payload?.error === "string"
              ? payload.error
              : `Erro ${response.status} ao carregar consumo de créditos`
          setError(message)
          return
        }

        const usageData = payload as CreditUsageResponse
        setIsUnauthenticated(false)
        setError(null)
        setFetched((prev) =>
          prev && isSameUsageResponse(prev, usageData) ? prev : usageData
        )
        const normalizedUsageBudget = usageData.monthlyBudget
          ? {
              limitCredits: usageData.monthlyBudget.limitCredits,
              warningThresholdPercent: usageData.monthlyBudget.warningThresholdPercent,
              emailAlertsEnabled: usageData.monthlyBudget.emailAlertsEnabled ?? true,
              alertEmail: usageData.monthlyBudget.alertEmail ?? usageData.accountEmail,
              notifyAt80: usageData.monthlyBudget.notifyAt80 ?? true,
              notifyAt90: usageData.monthlyBudget.notifyAt90 ?? true,
            }
          : undefined
        if (normalizedUsageBudget) {
          setLocalBudget((prev) =>
            isSameBudgetConfig(prev, normalizedUsageBudget) ? prev : normalizedUsageBudget
          )
        }
        if (Array.isArray(usageData.budgetAlerts)) {
          const incomingAlerts = usageData.budgetAlerts
          setLocalBudgetAlerts((prev) =>
            isSameBudgetAlerts(prev, incomingAlerts) ? prev : incomingAlerts
          )
        }
        const nextProviderConfigured = Boolean(usageData.emailAlertsProviderConfigured)
        setLocalProviderConfigured((prev) =>
          prev === nextProviderConfigured ? prev : nextProviderConfigured
        )
        syncFromUsagePayload?.({
          accountEmail: usageData.accountEmail,
          monthlyBudget: normalizedUsageBudget,
          budgetAlerts: usageData.budgetAlerts,
          emailAlertsProviderConfigured: usageData.emailAlertsProviderConfigured,
        })
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) return
        setError(err instanceof Error ? err.message : "Falha de conexão ao consultar consumo")
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void fetchUsage()
    return () => {
      active = false
      controller.abort()
    }
  }, [externalData, months, refreshKey, manualRefresh, syncFromUsagePayload])

  const activePricing = externalPricing ?? fetched?.pricing ?? fallbackPricing

  useEffect(() => {
    if (activePricing) return

    const controller = new AbortController()
    let active = true

    const fetchPricing = async () => {
      try {
        const res = await fetch("/api/billing/quote", {
          cache: "no-store",
          signal: controller.signal,
        })
        if (!active || !res.ok) return
        const payload = (await res.json().catch(() => null)) as { pricing?: PricingCatalog } | null
        if (active && payload?.pricing) {
          setFallbackPricing(payload.pricing)
        }
      } catch {
        // Ignore abort or transient failures; table stays hidden gracefully
      }
    }

    void fetchPricing()
    return () => {
      active = false
      controller.abort()
    }
  }, [activePricing])

  useEffect(() => {
    if (!externalData || defaultMonthlyBudgetLimit !== null) return
    let active = true

    const hydrateStoredBudget = async () => {
      await Promise.resolve()
      if (!active) return
      try {
        const raw = window.localStorage.getItem(BUDGET_STORAGE_KEY)
        if (!raw) return
        const parsed = JSON.parse(raw) as Partial<MonthlyBudgetConfig>
        const limit =
          parsed.limitCredits === null
            ? null
            : typeof parsed.limitCredits === "number" &&
                Number.isInteger(parsed.limitCredits) &&
                parsed.limitCredits >= 1 &&
                parsed.limitCredits <= 1_000_000
              ? parsed.limitCredits
              : null
        const threshold =
          typeof parsed.warningThresholdPercent === "number" &&
          Number.isInteger(parsed.warningThresholdPercent) &&
          parsed.warningThresholdPercent >= 50 &&
          parsed.warningThresholdPercent <= 95
            ? parsed.warningThresholdPercent
            : 80
        if (active) {
          setLocalBudget({
            limitCredits: limit,
            warningThresholdPercent: threshold,
            emailAlertsEnabled:
              typeof parsed.emailAlertsEnabled === "boolean"
                ? parsed.emailAlertsEnabled
                : true,
            alertEmail:
              typeof parsed.alertEmail === "string" ? parsed.alertEmail : undefined,
            notifyAt80:
              typeof parsed.notifyAt80 === "boolean" ? parsed.notifyAt80 : true,
            notifyAt90:
              typeof parsed.notifyAt90 === "boolean" ? parsed.notifyAt90 : true,
          })
        }
      } catch {
        // Ignore unavailable or malformed localStorage preference
      }
    }

    void hydrateStoredBudget()
    return () => {
      active = false
    }
  }, [externalData, defaultMonthlyBudgetLimit])

  const handleSaveBudget = useCallback(
    async (next: MonthlyBudgetConfig) => {
      if (externalData) {
        setLocalBudget(next)
        setLiveBudgetDraft(null)
        try {
          window.localStorage.setItem(BUDGET_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // Ignore storage quota errors
        }
        if (next.limitCredits && next.limitCredits > 0 && externalData.length > 0) {
          const latest = externalData[externalData.length - 1]!
          const pct = (latest.monthlyTotal / next.limitCredits) * 100
          const triggered: BudgetAlertItem[] = []
          const thresholds: ReadonlyArray<80 | 90> = [80, 90]
          for (const t of thresholds) {
            const enabled = t === 80 ? next.notifyAt80 !== false : next.notifyAt90 !== false
            if (enabled && pct >= t) {
              triggered.push({
                id: `local_${latest.monthKey}_${t}`,
                monthKey: latest.monthKey,
                monthLabel: latest.fullLabel,
                thresholdPercent: t,
                consumedCredits: latest.monthlyTotal,
                limitCredits: next.limitCredits,
                usagePercent: Math.round(pct),
                recipientEmail: next.alertEmail || "",
                emailStatus: "not_configured",
                read: false,
                createdAt: new Date().toISOString(),
              })
            }
          }
          if (triggered.length > 0) {
            setLocalBudgetAlerts((prev) => {
              const existingIds = new Set(prev.map((item) => item.id))
              const additions = triggered.filter((item) => !existingIds.has(item.id))
              return additions.length > 0 ? [...additions, ...prev].slice(0, 20) : prev
            })
          }
        }
        onMonthlyBudgetChange?.(next)
        return
      }

      if (saveGlobalBudget) {
        const result = await saveGlobalBudget(next)
        setLocalBudget(result.monthlyBudget)
        setLiveBudgetDraft(null)
        setLocalBudgetAlerts(result.budgetAlerts)
        setLocalProviderConfigured(result.providerConfigured)
        setFetched((prev) =>
          prev ? { ...prev, monthlyBudget: result.monthlyBudget } : prev
        )
        onMonthlyBudgetChange?.(result.monthlyBudget)
        return
      }

      const response = await fetch("/api/notify-budget", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({
          limitCredits: next.limitCredits,
          warningThresholdPercent: next.warningThresholdPercent,
          emailAlertsEnabled: next.emailAlertsEnabled,
          alertEmail: next.alertEmail?.trim() ? next.alertEmail.trim().toLowerCase() : null,
          notifyAt80: next.notifyAt80,
          notifyAt90: next.notifyAt90,
        }),
      })

      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.monthlyBudget) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : `Erro ${response.status} ao salvar limite mensal.`
        )
      }

      const saved: MonthlyBudgetConfig = {
        limitCredits: payload.monthlyBudget.limitCredits,
        warningThresholdPercent: payload.monthlyBudget.warningThresholdPercent,
        emailAlertsEnabled: payload.monthlyBudget.emailAlertsEnabled ?? true,
        alertEmail: payload.monthlyBudget.alertEmail ?? fetched?.accountEmail,
        notifyAt80: payload.monthlyBudget.notifyAt80 ?? true,
        notifyAt90: payload.monthlyBudget.notifyAt90 ?? true,
      }
      setLocalBudget(saved)
      setLiveBudgetDraft(null)
      if (Array.isArray(payload.budgetAlerts)) {
        setLocalBudgetAlerts(payload.budgetAlerts)
      }
      if (typeof payload.emailAlertsProviderConfigured === "boolean") {
        setLocalProviderConfigured(payload.emailAlertsProviderConfigured)
      }
      setFetched((prev) => (prev ? { ...prev, monthlyBudget: payload.monthlyBudget } : prev))
      onMonthlyBudgetChange?.(saved)
    },
    [externalData, fetched?.accountEmail, onMonthlyBudgetChange, saveGlobalBudget]
  )

  const handleSendTestAlert = useCallback(
    async (recipientEmail?: string): Promise<BudgetAlertItem> => {
      if (externalData) {
        const latest = externalData[externalData.length - 1]
        const limit = localBudget.limitCredits ?? 100
        const consumed = latest?.monthlyTotal ?? 0
        const pct = limit > 0 ? Math.round((consumed / limit) * 100) : 0
        const localAlert: BudgetAlertItem = {
          id: `local_test_${Date.now()}`,
          monthKey: latest?.monthKey ?? "atual",
          monthLabel: latest?.fullLabel ?? "Mês atual",
          thresholdPercent: pct >= 100 ? 100 : pct >= 90 ? 90 : 80,
          consumedCredits: consumed,
          limitCredits: limit,
          usagePercent: pct,
          recipientEmail: recipientEmail || localBudget.alertEmail || "",
          emailStatus: "not_configured",
          isTest: true,
          read: false,
          createdAt: new Date().toISOString(),
        }
        setLocalBudgetAlerts((prev) => [localAlert, ...prev].slice(0, 20))
        return localAlert
      }

      if (notifyGlobalBudget) {
        const result = await notifyGlobalBudget({
          mode: "test",
          recipientEmail,
        })
        if (!result.alert) {
          throw new Error("Não foi possível registrar o alerta de teste.")
        }
        return result.alert
      }

      const response = await fetch("/api/notify-budget", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({
          isTest: true,
          ...(recipientEmail ? { recipientEmail } : {}),
        }),
      })
      const payload = await response.json().catch(() => null)
      if (!payload?.alert) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : `Erro ${response.status} ao enviar alerta de teste.`
        )
      }
      if (Array.isArray(payload.budgetAlerts)) {
        setLocalBudgetAlerts(payload.budgetAlerts)
      }
      if (typeof payload.emailAlertsProviderConfigured === "boolean") {
        setLocalProviderConfigured(payload.emailAlertsProviderConfigured)
      }
      return payload.alert as BudgetAlertItem
    },
    [externalData, localBudget.alertEmail, localBudget.limitCredits, notifyGlobalBudget]
  )

  const handleNotifyBudgetEmail = useCallback(
    async (
      thresholdPercent: 80 | 90 | 100,
      recipientEmail?: string
    ): Promise<BudgetAlertItem> => {
      if (externalData) {
        const latest = externalData[externalData.length - 1]
        const limit = localBudget.limitCredits ?? 100
        const consumed = latest?.monthlyTotal ?? 0
        const localAlert: BudgetAlertItem = {
          id: `local_notify_${thresholdPercent}_${Date.now()}`,
          monthKey: latest?.monthKey ?? "atual",
          monthLabel: latest?.fullLabel ?? "Mês atual",
          thresholdPercent,
          consumedCredits: consumed,
          limitCredits: limit,
          usagePercent: limit > 0 ? Math.round((consumed / limit) * 100) : thresholdPercent,
          recipientEmail: recipientEmail || localBudget.alertEmail || "",
          emailStatus: "not_configured",
          read: false,
          createdAt: new Date().toISOString(),
        }
        setLocalBudgetAlerts((prev) => [localAlert, ...prev].slice(0, 20))
        return localAlert
      }

      if (notifyGlobalBudget) {
        const result = await notifyGlobalBudget({
          mode: "threshold",
          thresholdPercent,
          monthKey: selectedMonthKey ?? undefined,
          recipientEmail,
        })
        if (!result.alert) {
          throw new Error(`Não foi possível enviar o alerta de orçamento (${thresholdPercent}%).`)
        }
        return result.alert
      }

      const response = await fetch("/api/notify-budget", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({
          ...(selectedMonthKey ? { monthKey: selectedMonthKey } : {}),
          thresholdPercent,
          ...(recipientEmail ? { recipientEmail } : {}),
        }),
      })
      const payload = await response.json().catch(() => null)
      if (!payload?.alert) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : `Erro ${response.status} ao enviar alerta de orçamento (${thresholdPercent}%).`
        )
      }
      if (Array.isArray(payload.budgetAlerts)) {
        setLocalBudgetAlerts(payload.budgetAlerts)
      }
      if (typeof payload.emailAlertsProviderConfigured === "boolean") {
        setLocalProviderConfigured(payload.emailAlertsProviderConfigured)
      }
      return payload.alert as BudgetAlertItem
    },
    [
      externalData,
      localBudget.alertEmail,
      localBudget.limitCredits,
      notifyGlobalBudget,
      selectedMonthKey,
    ]
  )

  const handleMarkAlertRead = useCallback(
    async (alertId: string) => {
      if (externalData) {
        setLocalBudgetAlerts((prev) =>
          prev.map((item) => (item.id === alertId ? { ...item, read: true } : item))
        )
        return
      }
      if (markGlobalAlertRead) {
        await markGlobalAlertRead(alertId)
        return
      }
      setLocalBudgetAlerts((prev) =>
        prev.map((item) => (item.id === alertId ? { ...item, read: true } : item))
      )
      await fetch("/api/usage/alerts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({ action: "mark_read", alertId }),
      }).catch(() => null)
    },
    [externalData, markGlobalAlertRead]
  )

  const handleMarkAllAlertsRead = useCallback(async () => {
    if (externalData) {
      setLocalBudgetAlerts((prev) => prev.map((item) => ({ ...item, read: true })))
      return
    }
    if (markAllGlobalAlertsRead) {
      await markAllGlobalAlertsRead()
      return
    }
    setLocalBudgetAlerts((prev) => prev.map((item) => ({ ...item, read: true })))
    await fetch("/api/usage/alerts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      credentials: "include",
      body: JSON.stringify({ action: "mark_all_read" }),
    }).catch(() => null)
  }, [externalData, markAllGlobalAlertsRead])

  const handleAuthSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      if (!email.trim() || !password) return

      setAuthLoading(true)
      setAuthError(null)
      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            action: authMode,
            email: email.trim(),
            password,
            ...(authMode === "register" && displayName.trim()
              ? { displayName: displayName.trim() }
              : {}),
          }),
        })
        const payload = await res.json().catch(() => null)
        if (!res.ok) {
          setAuthError(
            typeof payload?.error === "string"
              ? payload.error
              : "Não foi possível autenticar sua conta."
          )
          return
        }
        setPassword("")
        setIsUnauthenticated(false)
        triggerRefresh()
        void refreshGlobalBudget?.()
        onAuthenticated?.()
      } catch {
        setAuthError("Erro de conexão ao autenticar.")
      } finally {
        setAuthLoading(false)
      }
    },
    [authMode, displayName, email, onAuthenticated, password, refreshGlobalBudget, triggerRefresh]
  )

  const toggleOperation = useCallback((key: CreditOperationKey) => {
    setVisibleOps((prev) => {
      const activeCount = Object.values(prev).filter(Boolean).length
      if (prev[key] && activeCount <= 1) return prev
      return { ...prev, [key]: !prev[key] }
    })
  }, [])

  const handleSwitchToMonthly = useCallback(() => setSeriesMode("monthly"), [])
  const handleSwitchToCumulative = useCallback(() => setSeriesMode("cumulative"), [])
  const handleSetStackedLayout = useCallback(() => setLayoutMode("stacked"), [])
  const handleSetGroupedLayout = useCallback(() => setLayoutMode("grouped"), [])
  const handleOpenUsageTab = useCallback(() => setActiveTab("usage"), [])
  const handleOpenAlertsTab = useCallback(() => setActiveTab("alerts"), [])
  const handleOpenSettingsTab = useCallback(() => setActiveTab("settings"), [])
  const handleSelectMonthChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => setSelectedMonthKey(e.target.value),
    []
  )
  const handleAlertsSynced = useCallback(
    (alerts: BudgetAlertItem[], configured: boolean) => {
      setLocalBudgetAlerts((prev) => (isSameBudgetAlerts(prev, alerts) ? prev : alerts))
      setLocalProviderConfigured((prev) => (prev === configured ? prev : configured))
    },
    []
  )

  const handleDraftChange = useCallback(
    (draft: MonthlyBudgetConfig) => {
      setLiveBudgetDraft((prev) => {
        if (isSameBudgetConfig(draft, effectiveSavedBudget)) {
          return prev === null ? prev : null
        }
        return isSameBudgetConfig(prev, draft) ? prev : draft
      })
    },
    [effectiveSavedBudget]
  )

  const fetchedMonthly = fetched?.monthly
  const fetchedTotals = fetched?.totals
  const fetchedBalance = fetched?.creditsBalance

  const series = useMemo<ChartPoint[]>(() => {
    const raw = externalData ? externalData.slice(-months) : (fetchedMonthly ?? [])
    const points: ChartPoint[] = []
    let accMapping = 0
    let accDatasheet = 0
    let accAasx = 0

    for (const item of raw) {
      accMapping += item.mapping
      accDatasheet += item.datasheet
      accAasx += item.aasx

      const cumMapping = item.cumulativeMapping ?? accMapping
      const cumDatasheet = item.cumulativeDatasheet ?? accDatasheet
      const cumAasx = item.cumulativeAasx ?? accAasx

      points.push({
        ...item,
        displayMapping: seriesMode === "cumulative" ? cumMapping : item.mapping,
        displayDatasheet: seriesMode === "cumulative" ? cumDatasheet : item.datasheet,
        displayAasx: seriesMode === "cumulative" ? cumAasx : item.aasx,
      })
    }

    return points
  }, [externalData, fetchedMonthly, months, seriesMode])

  const summary = useMemo(() => {
    if (externalData) {
      const mapping =
        seriesMode === "cumulative"
          ? (series[series.length - 1]?.displayMapping ?? 0)
          : series.reduce((acc, item) => acc + item.mapping, 0)
      const datasheet =
        seriesMode === "cumulative"
          ? (series[series.length - 1]?.displayDatasheet ?? 0)
          : series.reduce((acc, item) => acc + item.datasheet, 0)
      const aasx =
        seriesMode === "cumulative"
          ? (series[series.length - 1]?.displayAasx ?? 0)
          : series.reduce((acc, item) => acc + item.aasx, 0)
      const windowTotal = series.reduce((acc, item) => acc + item.monthlyTotal, 0)
      const accumulated =
        series.length > 0 ? series[series.length - 1]!.cumulativeTotal : windowTotal
      return {
        accumulated,
        windowTotal,
        denominator: seriesMode === "cumulative" ? accumulated : windowTotal,
        mapping,
        datasheet,
        aasx,
        creditsBalance: externalBalance,
      }
    }

    const useAllTime = seriesMode === "cumulative" && Boolean(fetchedTotals?.allTime)
    const accumulated = fetchedTotals?.accumulated ?? 0
    const windowTotal = fetchedTotals?.windowTotal ?? 0

    return {
      accumulated,
      windowTotal,
      denominator: useAllTime ? accumulated : windowTotal,
      mapping: useAllTime ? (fetchedTotals?.allTime?.mapping ?? 0) : (fetchedTotals?.mapping ?? 0),
      datasheet: useAllTime
        ? (fetchedTotals?.allTime?.datasheet ?? 0)
        : (fetchedTotals?.datasheet ?? 0),
      aasx: useAllTime ? (fetchedTotals?.allTime?.aasx ?? 0) : (fetchedTotals?.aasx ?? 0),
      creditsBalance: fetchedBalance,
    }
  }, [externalData, externalBalance, fetchedTotals, fetchedBalance, series, seriesMode])

  const consumedByOperation = useMemo<Record<CreditOperationKey, number>>(
    () => ({
      mapping: summary.mapping,
      datasheet: summary.datasheet,
      aasx: summary.aasx,
    }),
    [summary.mapping, summary.datasheet, summary.aasx]
  )

  const hasAnyConsumption =
    seriesMode === "cumulative" ? summary.accumulated > 0 : summary.windowTotal > 0

  const selectedMonthPoint = useMemo(() => {
    if (series.length === 0) return null
    if (selectedMonthKey) {
      const match = series.find((item) => item.monthKey === selectedMonthKey)
      if (match) return match
    }
    return series[series.length - 1] ?? null
  }, [series, selectedMonthKey])

  const selectedMonthCredits = selectedMonthPoint?.monthlyTotal ?? 0
  const selectedMonthLabel = selectedMonthPoint?.fullLabel ?? "Mês atual"
  const activeBudget = liveBudgetDraft ?? effectiveSavedBudget
  const budgetLimit = activeBudget.limitCredits

  const budgetStatus = useMemo(
    () =>
      evaluateBudgetStatus(
        selectedMonthCredits,
        budgetLimit,
        activeBudget.warningThresholdPercent
      ),
    [selectedMonthCredits, budgetLimit, activeBudget.warningThresholdPercent]
  )

  const budgetTheme = BUDGET_VISUAL_THEMES[budgetStatus.level]

  // Defer Recharts SVG budget redraws during rapid numeric input typing so UI stays responsive
  const deferredBudgetLimit = useDeferredValue(budgetLimit)
  const deferredWarningThreshold = useDeferredValue(activeBudget.warningThresholdPercent)

  const windowRiskSummary = useMemo(() => {
    if (!budgetStatus.hasLimit || series.length === 0) {
      return {
        warningCount: 0,
        redCount: 0,
        highestRiskMonth: null as (ChartPoint & { status: EvaluatedBudgetStatus }) | null,
      }
    }
    let warningCount = 0
    let redCount = 0
    let highestRiskMonth: (ChartPoint & { status: EvaluatedBudgetStatus }) | null = null

    for (const point of series) {
      const pointStatus = evaluateBudgetStatus(
        point.monthlyTotal,
        budgetLimit,
        activeBudget.warningThresholdPercent
      )
      if (pointStatus.level === "warning") warningCount += 1
      if (pointStatus.level === "critical" || pointStatus.level === "exceeded") redCount += 1
      if (
        !highestRiskMonth ||
        pointStatus.rawPercent > highestRiskMonth.status.rawPercent
      ) {
        highestRiskMonth = { ...point, status: pointStatus }
      }
    }

    return { warningCount, redCount, highestRiskMonth }
  }, [series, budgetStatus.hasLimit, budgetLimit, activeBudget.warningThresholdPercent])

  const handleJumpToHighestRiskMonth = useCallback(() => {
    if (!windowRiskSummary.highestRiskMonth) return
    setSelectedMonthKey(windowRiskSummary.highestRiskMonth.monthKey)
    setSeriesMode("monthly")
  }, [windowRiskSummary.highestRiskMonth])

  const canExportReport =
    (Boolean(externalData) || !isUnauthenticated) &&
    !isLoading &&
    !error &&
    selectedMonthPoint !== null

  const handleExportReport = useCallback(() => {
    if (!selectedMonthPoint || isExporting) return
    setIsExporting(true)
    try {
      exportMonthlyCreditReportPDF({
        selectedMonth: selectedMonthPoint,
        windowSeries: series,
        monthsCount: months,
        totals: {
          accumulated: summary.accumulated,
          windowTotal: summary.windowTotal,
          creditsBalance: summary.creditsBalance,
        },
        budget: activeBudget,
        pricing: activePricing,
      })
    } finally {
      setIsExporting(false)
    }
  }, [
    selectedMonthPoint,
    isExporting,
    series,
    months,
    summary.accumulated,
    summary.windowTotal,
    summary.creditsBalance,
    activeBudget,
    activePricing,
  ])

  const handleChartClick = useCallback(
    (state: { activeTooltipIndex?: number } | null) => {
      const idx = typeof state?.activeTooltipIndex === "number" ? state.activeTooltipIndex : -1
      const clicked = idx >= 0 ? series[idx] : undefined
      if (clicked) {
        setSelectedMonthKey(clicked.monthKey)
      }
    },
    [series]
  )

  return (
    <section
      aria-label="Consumo de créditos acumulado por mês e operação"
      className={`overflow-hidden rounded-lg border bg-card text-card-foreground transition-colors duration-200 ${
        canExportReport && budgetStatus.hasLimit
          ? budgetTheme.containerBorderClass
          : "border-border"
      }`}
    >
      {/* Top proximity rail (compositor-only transform scaleX) */}
      {canExportReport && budgetStatus.hasLimit && (
        <div
          aria-hidden="true"
          className="h-1 w-full bg-secondary/70"
        >
          <div
            className="h-full w-full origin-left transition-[transform,background-color] duration-200 ease-out"
            style={{
              transform: `scaleX(${budgetStatus.proximityRatio})`,
              backgroundColor: budgetTheme.hex,
            }}
          />
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Consumo de créditos acumulado
            </h2>
            {canExportReport && budgetStatus.level === "ok" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${budgetTheme.badgeClass}`}
              >
                <ShieldCheck className={`h-3 w-3 ${budgetTheme.iconClass}`} />
                Dentro do orçamento ({budgetStatus.displayPercent}%)
              </Badge>
            )}
            {canExportReport && budgetStatus.level === "warning" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${budgetTheme.badgeClass}`}
              >
                <AlertTriangle className={`h-3 w-3 ${budgetTheme.iconClass}`} />
                Próximo do limite ({budgetStatus.displayPercent}%)
              </Badge>
            )}
            {canExportReport && budgetStatus.level === "critical" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${budgetTheme.badgeClass}`}
              >
                <AlertOctagon className={`h-3 w-3 ${budgetTheme.iconClass}`} />
                Zona crítica ({budgetStatus.displayPercent}%)
              </Badge>
            )}
            {canExportReport && budgetStatus.level === "exceeded" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${budgetTheme.badgeClass}`}
              >
                <AlertOctagon className={`h-3 w-3 ${budgetTheme.iconClass}`} />
                {budgetStatus.exceededCredits > 0
                  ? `Orçamento excedido (${budgetStatus.displayPercent}%)`
                  : "Limite atingido (100%)"}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Distribuição mensal por tipo de operação (mapping, datasheet e aasx)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period segmented control */}
          <div
            role="group"
            aria-label="Período exibido"
            className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
          >
            {PERIOD_OPTIONS.map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => handlePeriodChange(period)}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  months === period
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {period}M
              </button>
            ))}
          </div>

          {/* Cumulative vs Monthly segmented control */}
          <div
            role="group"
            aria-label="Modo de agregação"
            className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
          >
            <button
              type="button"
              onClick={handleSwitchToCumulative}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                seriesMode === "cumulative"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Acumulado
            </button>
            <button
              type="button"
              onClick={handleSwitchToMonthly}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                seriesMode === "monthly"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Mensal
            </button>
          </div>

          {/* Stacked vs Grouped segmented control */}
          <div
            role="group"
            aria-label="Formato das barras"
            className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
          >
            <button
              type="button"
              onClick={handleSetStackedLayout}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                layoutMode === "stacked"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Empilhado
            </button>
            <button
              type="button"
              onClick={handleSetGroupedLayout}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                layoutMode === "grouped"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Agrupado
            </button>
          </div>

          {canExportReport && selectedMonthPoint && (
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Selecionar mês para relatório"
                value={selectedMonthPoint.monthKey}
                onChange={handleSelectMonthChange}
                className="h-7 rounded-md border border-border bg-background/70 px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                {series.map((point) => (
                  <option
                    key={point.monthKey}
                    value={point.monthKey}
                    className="bg-popover text-popover-foreground"
                  >
                    {point.fullLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleExportReport}
                disabled={isExporting}
                className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" />
                {isExporting ? "Exportando..." : "Exportar Relatório"}
              </button>
            </div>
          )}

          {!externalData && !isUnauthenticated && (
            <button
              type="button"
              onClick={triggerRefresh}
              disabled={isLoading}
              aria-label="Atualizar consumo de créditos"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-background/70 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {/* Unauthenticated state */}
      {!externalData && isUnauthenticated ? (
        <div className="grid gap-6 px-5 py-6 lg:grid-cols-[1fr_340px] lg:items-center">
          <div>
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Lock className="h-4 w-4 text-primary" />
              <span>Entre para visualizar seu consumo real de créditos</span>
            </div>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">
              O histórico mensal de créditos consumidos em operações de mapping, extração de
              datasheet e exportação AASX é vinculado à sua conta. Faça login ou crie uma conta
              para carregar seus dados.
            </p>
          </div>

          <form
            onSubmit={handleAuthSubmit}
            className="flex flex-col gap-2.5 border-t border-border pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
          >
            <div className="inline-flex w-fit items-center rounded-md border border-border bg-background/70 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login")
                  setAuthError(null)
                }}
                className={`whitespace-nowrap shrink-0 rounded px-3 py-1 text-xs font-medium transition-colors ${
                  authMode === "login"
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("register")
                  setAuthError(null)
                }}
                className={`whitespace-nowrap shrink-0 rounded px-3 py-1 text-xs font-medium transition-colors ${
                  authMode === "register"
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Criar conta
              </button>
            </div>

            {authMode === "register" && (
              <Input
                type="text"
                placeholder="Nome"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={authLoading}
                className="h-9 bg-input text-xs"
              />
            )}
            <Input
              type="email"
              required
              placeholder="seu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={authLoading}
              className="h-9 bg-input text-xs"
            />
            <Input
              type="password"
              required
              minLength={6}
              placeholder="Senha (mín. 6 caracteres)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={authLoading}
              className="h-9 bg-input text-xs"
            />

            {authError && <p className="text-xs text-destructive">{authError}</p>}

            <Button
              type="submit"
              size="sm"
              disabled={authLoading}
              className="mt-0.5 w-full whitespace-nowrap bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {authLoading
                ? "Autenticando..."
                : authMode === "login"
                  ? "Entrar e ver consumo"
                  : "Criar conta"}
            </Button>
          </form>
        </div>
      ) : isLoading ? (
        /* Loading skeleton */
        <div className="px-5 py-5">
          <div className="grid grid-cols-2 gap-4 border-b border-border pb-5 lg:grid-cols-4">
            {[0, 1, 2, 3].map((slot) => (
              <div key={slot} className="space-y-2">
                <div className="h-3 w-20 animate-pulse rounded bg-secondary" />
                <div className="h-6 w-24 animate-pulse rounded bg-secondary" />
                <div className="h-2.5 w-28 animate-pulse rounded bg-secondary/70" />
              </div>
            ))}
          </div>
          <div className="mt-6 flex h-[280px] items-end justify-between gap-4 px-4 pb-4">
            {[42, 68, 55, 84, 62, 76].map((pct, index) => (
              <div
                key={index}
                className="w-full animate-pulse rounded-t bg-secondary/70"
                style={{ height: `${pct}%` }}
              />
            ))}
          </div>
        </div>
      ) : error ? (
        /* Error state */
        <div className="flex flex-col items-start justify-between gap-3 px-5 py-6 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm font-medium text-foreground">
              Não foi possível carregar o histórico de consumo
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{error}</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={triggerRefresh}
            className="whitespace-nowrap shrink-0"
          >
            Tentar novamente
          </Button>
        </div>
      ) : (
        /* Populated / Authenticated Empty state */
        <>
          {/* Summary KPI strip (flat hairline grid, tabular figures) */}
          <div className="grid grid-cols-2 divide-y divide-border border-b border-border lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="px-5 py-4">
              <p className="text-xs text-muted-foreground">Acumulado total</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCredits(summary.accumulated)}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">créditos</span>
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                <span>Últimos {months}m: </span>
                <span className="font-mono tabular-nums text-foreground">
                  {formatCredits(summary.windowTotal)}
                </span>
                {typeof summary.creditsBalance === "number" && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>Saldo: </span>
                    <span className="font-mono tabular-nums text-primary">
                      {formatCredits(summary.creditsBalance)}
                    </span>
                  </>
                )}
              </p>
            </div>

            {OPERATIONS.map((op) => {
              const value = summary[op.key]
              const isVisible = visibleOps[op.key]
              return (
                <div key={op.key} className="px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                        style={{
                          backgroundColor: op.color,
                          opacity: isVisible ? 1 : 0.3,
                        }}
                      />
                      {op.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatShare(value, summary.denominator)}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-xl font-semibold tracking-tight tabular-nums text-foreground">
                    {formatCredits(value)}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">cr</span>
                  </p>
                  <p className="mt-1 truncate text-[11px] text-muted-foreground">
                    {op.description}
                  </p>
                </div>
              )
            })}
          </div>

          {/* Monthly budget configuration, 80%/90% alerts & visual proximity warning */}
          <CreditUsageBudget
            currentMonthLabel={selectedMonthLabel}
            currentMonthCredits={selectedMonthCredits}
            budget={effectiveSavedBudget}
            accountEmail={fetched?.accountEmail ?? globalBudget?.accountEmail}
            alerts={budgetAlerts}
            emailAlertsProviderConfigured={emailAlertsProviderConfigured}
            creditValueBRL={activePricing?.creditValueBRL}
            currency={activePricing?.currency}
            seriesMode={seriesMode}
            onSwitchToMonthly={handleSwitchToMonthly}
            onDraftChange={handleDraftChange}
            onSaveBudget={handleSaveBudget}
            onSendTestAlert={handleSendTestAlert}
            onNotifyBudgetEmail={handleNotifyBudgetEmail}
            onMarkAlertRead={handleMarkAlertRead}
            onMarkAllAlertsRead={handleMarkAllAlertsRead}
            onOpenAlertHistory={handleOpenAlertsTab}
          />

          {/* Section navigation tabs: Consumo Mensal vs Histórico de Alertas */}
          <div
            role="tablist"
            aria-label="Seções do painel de consumo de créditos"
            className="flex items-center gap-1 border-b border-border bg-background/40 px-5"
          >
            <button
              id="credit-usage-tab-chart"
              type="button"
              role="tab"
              aria-selected={activeTab === "usage"}
              aria-controls="credit-usage-panel-chart"
              onClick={handleOpenUsageTab}
              className={`relative inline-flex items-center gap-2 whitespace-nowrap shrink-0 px-3 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                activeTab === "usage"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Consumo Mensal</span>
              {activeTab === "usage" && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary"
                />
              )}
            </button>

            <button
              id="credit-usage-tab-alerts"
              type="button"
              role="tab"
              aria-selected={activeTab === "alerts"}
              aria-controls="credit-usage-panel-alerts"
              onClick={handleOpenAlertsTab}
              className={`relative inline-flex items-center gap-2 whitespace-nowrap shrink-0 px-3 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                activeTab === "alerts"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              <span>Histórico de Alertas</span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                ({budgetAlerts.length})
              </span>
              {activeTab === "alerts" && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary"
                />
              )}
            </button>

            <button
              id="credit-usage-tab-settings"
              type="button"
              role="tab"
              aria-selected={activeTab === "settings"}
              aria-controls="credit-usage-panel-settings"
              onClick={handleOpenSettingsTab}
              className={`relative inline-flex items-center gap-2 whitespace-nowrap shrink-0 px-3 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                activeTab === "settings"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Configurar Alertas</span>
              {activeTab === "settings" && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary"
                />
              )}
            </button>
          </div>

          {activeTab === "settings" ? (
            <div
              id="credit-usage-panel-settings"
              role="tabpanel"
              aria-labelledby="credit-usage-tab-settings"
            >
              <BudgetAlertSettings
                budget={effectiveSavedBudget}
                accountEmail={fetched?.accountEmail ?? globalBudget?.accountEmail}
                currentMonthLabel={selectedMonthLabel}
                currentMonthCredits={selectedMonthCredits}
                selectedMonthKey={selectedMonthPoint?.monthKey}
                emailAlertsProviderConfigured={emailAlertsProviderConfigured}
                creditValueBRL={activePricing?.creditValueBRL}
                currency={activePricing?.currency}
                offlineMode={Boolean(externalData)}
                onSaveBudget={handleSaveBudget}
                onAlertsSynced={handleAlertsSynced}
                onOpenAlertHistory={handleOpenAlertsTab}
              />
            </div>
          ) : activeTab === "alerts" ? (
            <div
              id="credit-usage-panel-alerts"
              role="tabpanel"
              aria-labelledby="credit-usage-tab-alerts"
            >
              <CreditAlertHistory
                alerts={budgetAlerts}
                accountEmail={fetched?.accountEmail ?? globalBudget?.accountEmail}
                configuredAlertEmail={effectiveSavedBudget.alertEmail}
                hasBudgetLimit={budgetLimit !== null && budgetLimit > 0}
                emailAlertsProviderConfigured={emailAlertsProviderConfigured}
                isLoading={isLoading}
                onRefresh={!externalData ? triggerRefresh : undefined}
                onSendTestAlert={handleSendTestAlert}
                onMarkAlertRead={handleMarkAlertRead}
                onMarkAllAlertsRead={handleMarkAllAlertsRead}
              />
            </div>
          ) : (
            <div
              id="credit-usage-panel-chart"
              role="tabpanel"
              aria-labelledby="credit-usage-tab-chart"
            >
              {/* Series filter bar + Chart body */}
              <div className="px-5 py-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar operações">
                    {OPERATIONS.map((op) => {
                      const active = visibleOps[op.key]
                      return (
                        <button
                          key={op.key}
                          type="button"
                          onClick={() => toggleOperation(op.key)}
                          aria-pressed={active}
                          className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                            active
                              ? "border-border bg-secondary/80 text-foreground"
                              : "border-transparent bg-transparent text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                            style={{
                              backgroundColor: op.color,
                              opacity: active ? 1 : 0.3,
                            }}
                          />
                          {op.label}
                        </button>
                      )
                    })}
                  </div>

                  <span className="text-[11px] text-muted-foreground">
                    {seriesMode === "cumulative"
                      ? "Unidade: créditos acumulados até cada mês"
                      : "Unidade: créditos consumidos por mês"}
                    {selectedMonthPoint && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>Mês selecionado: </span>
                        <span className="font-medium text-foreground">
                          {selectedMonthPoint.label}
                        </span>
                      </>
                    )}
                  </span>
                </div>

                {/* Budget proximity visual strip directly above the chart */}
                {budgetStatus.hasLimit && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border px-3.5 py-2.5 text-xs transition-colors duration-200 ${budgetTheme.bannerClass}`}
                  >
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {budgetStatus.level === "ok" ? (
                        <ShieldCheck className={`h-3.5 w-3.5 shrink-0 ${budgetTheme.iconClass}`} />
                      ) : budgetStatus.level === "warning" ? (
                        <AlertTriangle className={`h-3.5 w-3.5 shrink-0 ${budgetTheme.iconClass}`} />
                      ) : (
                        <AlertOctagon className={`h-3.5 w-3.5 shrink-0 ${budgetTheme.iconClass}`} />
                      )}
                      <span className={`font-semibold ${budgetTheme.titleClass}`}>
                        {budgetTheme.label}
                      </span>
                      <span aria-hidden="true" className="text-muted-foreground">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-foreground">
                        {selectedMonthLabel}: {formatCredits(selectedMonthCredits)} /{" "}
                        {formatCredits(budgetStatus.limitValue)} cr ({budgetStatus.displayPercent}%)
                      </span>
                      <span aria-hidden="true" className="text-muted-foreground">
                        ·
                      </span>
                      <span className="text-muted-foreground">
                        {budgetStatus.level === "exceeded"
                          ? budgetStatus.exceededCredits > 0
                            ? `Excedido em ${formatCredits(budgetStatus.exceededCredits)} cr`
                            : "Teto mensal atingido"
                          : `Margem: ${formatCredits(budgetStatus.remainingCredits)} cr`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {windowRiskSummary.warningCount > 0 && (
                        <span className="font-mono tabular-nums text-yellow-300">
                          {windowRiskSummary.warningCount}{" "}
                          {windowRiskSummary.warningCount === 1 ? "mês" : "meses"} em atenção
                        </span>
                      )}
                      {windowRiskSummary.redCount > 0 && (
                        <span className="font-mono tabular-nums text-red-300">
                          {windowRiskSummary.redCount}{" "}
                          {windowRiskSummary.redCount === 1 ? "mês" : "meses"} crítico/excedido
                        </span>
                      )}
                      {windowRiskSummary.highestRiskMonth &&
                        windowRiskSummary.highestRiskMonth.status.level !== "ok" &&
                        windowRiskSummary.highestRiskMonth.monthKey !== selectedMonthPoint?.monthKey && (
                          <button
                            type="button"
                            onClick={handleJumpToHighestRiskMonth}
                            className={`whitespace-nowrap shrink-0 rounded border bg-background/75 px-2 py-0.5 font-medium transition-colors hover:bg-background ${
                              windowRiskSummary.highestRiskMonth.status.level === "warning"
                                ? "border-yellow-500/45 text-yellow-200"
                                : "border-red-500/45 text-red-200"
                            }`}
                          >
                            Ver {windowRiskSummary.highestRiskMonth.label} (
                            {windowRiskSummary.highestRiskMonth.status.displayPercent}%)
                          </button>
                        )}
                      {seriesMode === "cumulative" && (
                        <button
                          type="button"
                          onClick={handleSwitchToMonthly}
                          className="whitespace-nowrap shrink-0 rounded border border-border bg-background/75 px-2 py-0.5 font-medium text-foreground transition-colors hover:bg-background"
                        >
                          Ver faixas mensais
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!hasAnyConsumption ? (
                  <div className="flex h-[280px] flex-col items-center justify-center rounded-md border border-dashed border-border bg-background/40 px-6 text-center">
                    <BarChart3 className="h-7 w-7 text-muted-foreground/70" />
                    <p className="mt-3 text-sm font-medium text-foreground">
                      Nenhum consumo registrado nos últimos {months} meses
                    </p>
                    <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                      Execute um mapeamento de tag, extraia um datasheet PDF ou exporte um pacote AASX
                      para acompanhar a evolução mensal de créditos por tipo de operação.
                    </p>
                  </div>
                ) : (
                  <CreditUsageBarChart
                    series={series}
                    layoutMode={layoutMode}
                    seriesMode={seriesMode}
                    visibleOps={visibleOps}
                    budgetLimit={deferredBudgetLimit}
                    warningThresholdPercent={deferredWarningThreshold}
                    selectedMonthKey={selectedMonthPoint?.monthKey ?? null}
                    onChartClick={handleChartClick}
                  />
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Interactive detailed unit cost table configured by environment variables */}
      {activeTab === "usage" && (
        <CreditUnitCostTable
          pricing={activePricing}
          isLoading={isLoading}
          consumedByOperation={consumedByOperation}
          visibleOps={visibleOps}
          seriesMode={seriesMode}
          months={months}
          showUsageColumns={Boolean(externalData) || !isUnauthenticated}
        />
      )}
    </section>
  )
})
