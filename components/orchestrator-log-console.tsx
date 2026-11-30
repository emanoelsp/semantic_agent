"use client"

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from "react"
import {
  List,
  useDynamicRowHeight,
  useListRef,
  type RowComponentProps,
} from "react-window"
import { motion, useReducedMotion } from "motion/react"
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  Loader2,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react"
import type {
  OrchestratorLogEntry,
  OrchestratorLogStage,
  OrchestratorLogStatus,
} from "@/lib/orchestrator-logs"

export interface OrchestratorLogConsoleProps {
  logs: OrchestratorLogEntry[]
  isProcessing: boolean
  pipelineLabel?: string | null
  totalDurationMs?: number
  onClear?: () => void
}

type LogFilter = "all" | "warnings" | "errors"
type MilestoneState = "pending" | "running" | "success" | "warning" | "error"

interface VirtualizedLogRowData {
  logs: OrchestratorLogEntry[]
}

const STAGE_LABELS: Record<OrchestratorLogStage, string> = {
  request: "ENTRADA",
  guardrail: "GUARDRAIL",
  auth: "AUTH/QUOTA",
  rag: "RAG",
  llm: "MODELO",
  parser: "TOON",
  validation: "VALIDAÇÃO",
  hitl: "HITL",
  aas: "AAS v3.0",
  telemetry: "CONCLUÍDO",
}

const PIPELINE_MILESTONES: ReadonlyArray<{
  id: string
  label: string
  stages: ReadonlyArray<OrchestratorLogStage>
}> = [
  { id: "guardrail", label: "Guardrail", stages: ["request", "guardrail"] },
  { id: "auth", label: "Créditos", stages: ["auth"] },
  { id: "inference", label: "RAG & IA", stages: ["rag", "llm"] },
  { id: "parser", label: "TOON", stages: ["parser"] },
  { id: "validation", label: "Validação", stages: ["validation"] },
  { id: "aas", label: "HITL & AAS", stages: ["hitl", "aas", "telemetry"] },
]

const STAGE_TO_MILESTONE_INDEX: Record<OrchestratorLogStage, number> = {
  request: 0,
  guardrail: 0,
  auth: 1,
  rag: 2,
  llm: 2,
  parser: 3,
  validation: 4,
  hitl: 5,
  aas: 5,
  telemetry: 5,
}

const CLOCK_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})

const NUMBER_FORMATTER = new Intl.NumberFormat("pt-BR")

const LIST_VIEWPORT_HEIGHT = 290
const DEFAULT_ROW_HEIGHT = 68
const VIRTUAL_OVERSCAN_COUNT = 8
const BOTTOM_STICK_THRESHOLD_PX = 48

function formatElapsed(ms: number): string {
  if (ms < 1000) return `+${Math.max(0, Math.round(ms))}ms`
  return `+${(ms / 1000).toFixed(2)}s`
}

function formatClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "--:--:--"
  return CLOCK_FORMATTER.format(date)
}

function formatMetaValue(value: string | number | boolean): string {
  if (typeof value === "boolean") return value ? "sim" : "não"
  return String(value)
}

function getStatusColorClass(status: OrchestratorLogStatus): string {
  switch (status) {
    case "success":
      return "text-emerald-400"
    case "warning":
      return "text-yellow-400"
    case "error":
      return "text-red-400"
    case "running":
      return "text-primary"
    default:
      return "text-muted-foreground"
  }
}

function StatusIcon({ status }: { status: OrchestratorLogStatus }) {
  switch (status) {
    case "running":
      return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
    case "success":
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
    case "warning":
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-yellow-400" />
    case "error":
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
    default:
      return <Info className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
  }
}

/**
 * Isolated 100ms elapsed timer leaf component so live processing ticks do not
 * re-render the virtualized react-window list or re-run aggregations on the main thread.
 */
const LiveElapsedStatus = memo(function LiveElapsedStatus() {
  const [elapsedMs, setElapsedMs] = useState(0)
  const runStartRef = useRef<number | null>(null)

  useEffect(() => {
    runStartRef.current = Date.now()
    const timer = window.setInterval(() => {
      if (runStartRef.current !== null) {
        setElapsedMs(Date.now() - runStartRef.current)
      }
    }, 100)

    return () => {
      window.clearInterval(timer)
      runStartRef.current = null
    }
  }, [])

  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-primary"
    >
      <Loader2 className="h-3 w-3 animate-spin" />
      <span>Em execução</span>
      <span>({formatElapsed(elapsedMs)})</span>
    </span>
  )
})

interface LogRowItemProps {
  entry: OrchestratorLogEntry
  isFirst: boolean
  isLast: boolean
}

const LogRowItem = memo(function LogRowItem({
  entry,
  isFirst,
  isLast,
}: LogRowItemProps) {
  const metaPairs = useMemo(
    () => (entry.meta ? Object.entries(entry.meta) : []),
    [entry.meta]
  )
  const isError = entry.status === "error"
  const formattedClock = useMemo(() => formatClock(entry.timestamp), [entry.timestamp])

  return (
    <div className={`px-4 ${isFirst ? "pt-2.5" : ""} ${isLast ? "pb-2.5" : ""}`}>
      <div
        className={`grid grid-cols-[64px_1fr] gap-x-3 gap-y-1 sm:grid-cols-[72px_84px_1fr] ${
          isError
            ? "my-0.5 rounded-md border border-red-500/40 bg-red-500/12 px-2.5 py-2.5 text-red-100"
            : `${isLast ? "" : "border-b border-border/50"} py-2`
        }`}
      >
        <span
          className={`tabular-nums text-[11px] ${
            isError ? "font-semibold text-red-300" : "text-muted-foreground"
          }`}
        >
          {formatElapsed(entry.elapsedMs)}
        </span>

        <span
          className={`hidden text-[10px] font-semibold tracking-wide sm:inline ${getStatusColorClass(
            entry.status
          )}`}
        >
          {STAGE_LABELS[entry.stage]}
        </span>

        <div className="min-w-0 font-sans">
          <div className="flex items-start gap-2">
            <span className="mt-0.5">
              <StatusIcon status={entry.status} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={`font-mono text-[10px] font-semibold sm:hidden ${getStatusColorClass(
                    entry.status
                  )}`}
                >
                  {STAGE_LABELS[entry.stage]}
                </span>
                {isError && (
                  <span className="border border-red-500/50 bg-red-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-red-200">
                    ERROR
                  </span>
                )}
                <span
                  className={`text-xs ${
                    isError ? "font-semibold text-red-100" : "font-medium text-foreground"
                  }`}
                >
                  {entry.title}
                </span>
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    isError ? "text-red-300/80" : "text-muted-foreground"
                  }`}
                >
                  {formattedClock}
                </span>
              </div>
              <p
                className={`mt-0.5 break-words text-[11px] leading-relaxed ${
                  isError ? "text-red-200/90" : "text-muted-foreground"
                }`}
              >
                {entry.detail}
              </p>
              {metaPairs.length > 0 && (
                <p
                  className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums ${
                    isError ? "text-red-300/80" : "text-muted-foreground"
                  }`}
                >
                  {metaPairs.map(([key, value], idx) => (
                    <span key={key} className="inline-flex items-center gap-1">
                      {idx > 0 && <span aria-hidden="true">·</span>}
                      <span>{key}:</span>
                      <span className={isError ? "text-red-100" : "text-foreground"}>
                        {formatMetaValue(value)}
                      </span>
                    </span>
                  ))}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
})

function VirtualizedLogRow({
  index,
  style,
  ariaAttributes,
  logs,
}: RowComponentProps<VirtualizedLogRowData>) {
  const entry = logs[index]
  if (!entry) return null

  return (
    <div {...ariaAttributes} style={style}>
      <LogRowItem entry={entry} isFirst={index === 0} isLast={index === logs.length - 1} />
    </div>
  )
}

export const OrchestratorLogConsole = memo(function OrchestratorLogConsole({
  logs,
  isProcessing,
  pipelineLabel,
  totalDurationMs,
  onClear,
}: OrchestratorLogConsoleProps) {
  const [filter, setFilter] = useState<LogFilter>("all")
  const [autoScroll, setAutoScroll] = useState(true)
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false)
  const [listWidth, setListWidth] = useState(0)

  const listRef = useListRef(null)
  const programmaticScrollUntilRef = useRef<number>(0)
  const prevFilterRef = useRef<LogFilter>(filter)
  const prefersReducedMotion = useReducedMotion()

  // Single-pass aggregation across all logs to keep main-thread work O(n)
  // even when thousands of log entries are buffered.
  const { counts, milestoneStates, errorStages } = useMemo(() => {
    let warnings = 0
    let errors = 0
    const errorStageSet = new Set<string>()
    const milestoneFlags = PIPELINE_MILESTONES.map(() => ({
      hasAny: false,
      hasError: false,
      hasRunning: false,
      hasWarning: false,
    }))

    for (let i = 0; i < logs.length; i += 1) {
      const entry = logs[i]!
      if (entry.status === "warning") warnings += 1
      if (entry.status === "error") {
        errors += 1
        errorStageSet.add(STAGE_LABELS[entry.stage])
      }

      const mIdx = STAGE_TO_MILESTONE_INDEX[entry.stage]
      const flags = milestoneFlags[mIdx]
      if (flags) {
        flags.hasAny = true
        if (entry.status === "error") flags.hasError = true
        else if (entry.status === "running") flags.hasRunning = true
        else if (entry.status === "warning") flags.hasWarning = true
      }
    }

    const computedMilestones = PIPELINE_MILESTONES.map((milestone, idx) => {
      const flags = milestoneFlags[idx]!
      let state: MilestoneState = "pending"
      if (flags.hasAny) {
        if (flags.hasError) state = "error"
        else if (flags.hasRunning) state = "running"
        else if (flags.hasWarning) state = "warning"
        else state = "success"
      }
      return { ...milestone, state }
    })

    return {
      counts: { total: logs.length, warnings, errors },
      milestoneStates: computedMilestones,
      errorStages: Array.from(errorStageSet),
    }
  }, [logs])

  const filteredLogs = useMemo(() => {
    if (filter === "warnings") {
      return logs.filter((entry) => entry.status === "warning")
    }
    if (filter === "errors") {
      return logs.filter((entry) => entry.status === "error")
    }
    return logs
  }, [logs, filter])

  const firstLogId = filteredLogs.length > 0 ? filteredLogs[0]!.id : "empty"
  const lastLogId = filteredLogs.length > 0 ? filteredLogs[filteredLogs.length - 1]!.id : null
  const dynamicHeightKey = `${filter}:${firstLogId}:${listWidth}`

  const dynamicRowHeight = useDynamicRowHeight({
    defaultRowHeight: DEFAULT_ROW_HEIGHT,
    key: dynamicHeightKey,
  })

  const rowProps = useMemo<VirtualizedLogRowData>(
    () => ({ logs: filteredLogs }),
    [filteredLogs]
  )

  const getRowKey = useCallback(
    (index: number, data: VirtualizedLogRowData) => data.logs[index]?.id ?? index,
    []
  )

  const handleListResize = useCallback(
    (size: { height: number; width: number }) => {
      const roundedWidth = Math.round(size.width)
      if (roundedWidth > 0) {
        setListWidth((prev) => (prev === roundedWidth ? prev : roundedWidth))
      }
    },
    []
  )

  const scrollToLatest = useCallback(() => {
    if (filteredLogs.length === 0) return
    const listApi = listRef.current
    if (!listApi) return
    const lastIndex = filteredLogs.length - 1
    programmaticScrollUntilRef.current = Date.now() + 240
    listApi.scrollToRow({
      index: lastIndex,
      align: "end",
      behavior: "auto",
    })
    setIsAwayFromBottom(false)
    window.requestAnimationFrame(() => {
      const api = listRef.current
      if (!api) return
      programmaticScrollUntilRef.current = Date.now() + 180
      api.scrollToRow({
        index: lastIndex,
        align: "end",
        behavior: "auto",
      })
    })
  }, [filteredLogs.length, listRef])

  // Auto-scroll to latest virtualized log entry when enabled, settling on a
  // second frame after ResizeObserver measures newly mounted variable-height rows.
  useEffect(() => {
    if (!autoScroll || isCollapsed || filteredLogs.length === 0) return
    const lastIndex = filteredLogs.length - 1
    let settleFrameId: number | null = null
    const frameId = window.requestAnimationFrame(() => {
      const listApi = listRef.current
      if (!listApi) return
      programmaticScrollUntilRef.current = Date.now() + 240
      listApi.scrollToRow({
        index: lastIndex,
        align: "end",
        behavior: "auto",
      })
      setIsAwayFromBottom(false)
      settleFrameId = window.requestAnimationFrame(() => {
        const api = listRef.current
        if (!api) return
        programmaticScrollUntilRef.current = Date.now() + 180
        api.scrollToRow({
          index: lastIndex,
          align: "end",
          behavior: "auto",
        })
      })
    })
    return () => {
      window.cancelAnimationFrame(frameId)
      if (settleFrameId !== null) {
        window.cancelAnimationFrame(settleFrameId)
      }
    }
  }, [filteredLogs.length, lastLogId, autoScroll, isCollapsed, listRef])

  // Reset scroll position only when the active severity filter actually changes,
  // avoiding scroll jumps when new logs arrive while the user is browsing history.
  useEffect(() => {
    if (prevFilterRef.current === filter) return
    prevFilterRef.current = filter

    if (isCollapsed || filteredLogs.length === 0) return
    const frameId = window.requestAnimationFrame(() => {
      const listApi = listRef.current
      if (!listApi) return
      programmaticScrollUntilRef.current = Date.now() + 200
      if (autoScroll) {
        listApi.scrollToRow({
          index: filteredLogs.length - 1,
          align: "end",
          behavior: "auto",
        })
      } else {
        listApi.scrollToRow({
          index: 0,
          align: "start",
          behavior: "auto",
        })
      }
    })
    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [filter, isCollapsed, autoScroll, filteredLogs.length, listRef])

  const handleViewportScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const container = event.currentTarget
      const hasOverflow =
        container.scrollHeight > container.clientHeight + BOTTOM_STICK_THRESHOLD_PX
      const distanceFromBottom =
        container.scrollHeight - container.scrollTop - container.clientHeight
      const nearBottom = !hasOverflow || distanceFromBottom <= BOTTOM_STICK_THRESHOLD_PX
      setIsAwayFromBottom((prev) => (prev === !nearBottom ? prev : !nearBottom))

      // Only pause auto-scroll if the user deliberately scrolled up (not during programmatic jumps)
      if (!nearBottom && autoScroll && Date.now() > programmaticScrollUntilRef.current) {
        setAutoScroll(false)
      }
    },
    [autoScroll]
  )

  const handleCopyLogs = useCallback(async () => {
    const sourceLogs = filter === "all" ? logs : filteredLogs
    if (sourceLogs.length === 0) return
    const formatted = sourceLogs
      .map((entry) => {
        const metaStr =
          entry.meta && Object.keys(entry.meta).length > 0
            ? ` | ${Object.entries(entry.meta)
                .map(([k, v]) => `${k}=${formatMetaValue(v)}`)
                .join(", ")}`
            : ""
        return `[${formatClock(entry.timestamp)}] [${formatElapsed(entry.elapsedMs)}] [${STAGE_LABELS[entry.stage]}] [${entry.status.toUpperCase()}] ${entry.title} — ${entry.detail}${metaStr}`
      })
      .join("\n")

    try {
      await navigator.clipboard.writeText(formatted)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }, [filter, filteredLogs, logs])

  const handleFilterAll = useCallback(() => setFilter("all"), [])
  const handleFilterWarnings = useCallback(() => setFilter("warnings"), [])
  const handleFilterErrors = useCallback(() => setFilter("errors"), [])
  const handleToggleAutoScroll = useCallback(() => {
    setAutoScroll((prev) => {
      const next = !prev
      if (next) {
        window.requestAnimationFrame(() => {
          scrollToLatest()
        })
      }
      return next
    })
  }, [scrollToLatest])
  const handleToggleCollapse = useCallback(() => setIsCollapsed((prev) => !prev), [])
  const handleJumpToLatest = useCallback(() => {
    setAutoScroll(true)
    scrollToLatest()
  }, [scrollToLatest])

  const latestElapsed =
    totalDurationMs ?? (logs.length > 0 ? logs[logs.length - 1]!.elapsedMs : undefined)

  const headerBorderTone =
    counts.errors > 0
      ? "border-red-500/40"
      : counts.warnings > 0
        ? "border-yellow-500/35"
        : isProcessing
          ? "border-primary/40"
          : "border-border"

  return (
    <section
      aria-label="Console de Logs do Orquestrador"
      className={`overflow-hidden rounded-lg border bg-card text-card-foreground transition-colors duration-200 ${headerBorderTone}`}
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Terminal className="h-4 w-4 shrink-0 text-primary" />
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Console de Logs
            </h2>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            {isProcessing ? (
              <LiveElapsedStatus />
            ) : logs.length > 0 ? (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {counts.errors > 0 ? (
                  <span className="text-red-400">Interrompido com erro</span>
                ) : counts.warnings > 0 ? (
                  <span className="text-yellow-400">Concluído com avisos</span>
                ) : (
                  <span className="text-emerald-400">Concluído</span>
                )}
                {" · "}
                {NUMBER_FORMATTER.format(counts.total)}{" "}
                {counts.total === 1 ? "etapa" : "etapas"}
                {typeof latestElapsed === "number" ? ` · ${formatElapsed(latestElapsed)}` : ""}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">Aguardando execução</span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {pipelineLabel
              ? `Execução atual: ${pipelineLabel}`
              : "Acompanhe em tempo real cada etapa executada pelo orquestrador semântico."}
          </p>
        </div>

        {/* Interactive Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {/* Status filter segmented control */}
          <div
            role="group"
            aria-label="Filtrar logs por severidade"
            className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
          >
            <button
              type="button"
              onClick={handleFilterAll}
              className={`whitespace-nowrap shrink-0 rounded px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                filter === "all"
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Todos ({NUMBER_FORMATTER.format(counts.total)})
            </button>
            <button
              type="button"
              onClick={handleFilterWarnings}
              className={`whitespace-nowrap shrink-0 rounded px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                filter === "warnings"
                  ? "bg-secondary text-yellow-300"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Avisos ({NUMBER_FORMATTER.format(counts.warnings)})
            </button>
            <button
              type="button"
              onClick={handleFilterErrors}
              aria-pressed={filter === "errors"}
              className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                filter === "errors"
                  ? "border border-red-500/50 bg-red-500/20 text-red-200"
                  : counts.errors > 0
                    ? "text-red-400 hover:bg-red-500/10 hover:text-red-200"
                    : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <AlertOctagon className="h-3 w-3 shrink-0" />
              <span>Apenas Erros ({NUMBER_FORMATTER.format(counts.errors)})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleToggleAutoScroll}
            aria-pressed={autoScroll}
            className={`whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              autoScroll
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border bg-background/70 text-muted-foreground hover:text-foreground"
            }`}
          >
            Auto-rolagem
          </button>

          <button
            type="button"
            onClick={() => void handleCopyLogs()}
            disabled={(filter === "all" ? logs.length : filteredLogs.length) === 0}
            aria-label={
              filter === "errors"
                ? "Copiar apenas logs de erro"
                : "Copiar logs da execução"
            }
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                {filter === "errors" ? "Copiar erros" : "Copiar"}
              </>
            )}
          </button>

          {onClear && (
            <button
              type="button"
              onClick={onClear}
              disabled={logs.length === 0 || isProcessing}
              aria-label="Limpar console de logs"
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
              Limpar
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleCollapse}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? "Expandir console de logs" : "Recolher console de logs"}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {isCollapsed ? (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                Expandir
              </>
            ) : (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                Recolher
              </>
            )}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        >
          {/* Compact real-time pipeline stage progress strip */}
          <div className="grid grid-cols-2 gap-2 border-b border-border bg-background/40 px-4 py-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {milestoneStates.map((milestone) => {
              const toneClass =
                milestone.state === "running"
                  ? "text-primary"
                  : milestone.state === "success"
                    ? "text-emerald-400"
                    : milestone.state === "warning"
                      ? "text-yellow-400"
                      : milestone.state === "error"
                        ? "text-red-400"
                        : "text-muted-foreground/70"

              return (
                <div
                  key={milestone.id}
                  className="flex items-center gap-1.5 text-[11px] font-medium"
                >
                  {milestone.state === "running" ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-primary" />
                  ) : milestone.state === "success" ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                  ) : milestone.state === "warning" ? (
                    <AlertTriangle className="h-3 w-3 shrink-0 text-yellow-400" />
                  ) : milestone.state === "error" ? (
                    <XCircle className="h-3 w-3 shrink-0 text-red-400" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 rounded-full border border-border"
                    />
                  )}
                  <span className={`truncate ${toneClass}`}>{milestone.label}</span>
                </div>
              )
            })}
          </div>

          {/* Error diagnostic banner when errors exist or error-only view is active */}
          {filter === "errors" ? (
            <div
              role="status"
              className="flex flex-col gap-2 border-b border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-2 text-red-200">
                <AlertOctagon className="h-4 w-4 shrink-0 text-red-400" />
                <span>
                  <strong className="font-semibold">Visualização de Erros:</strong>{" "}
                  {counts.errors === 0
                    ? "nenhuma falha com status 'error' nesta execução."
                    : `${NUMBER_FORMATTER.format(counts.errors)} ${
                        counts.errors === 1 ? "evento com falha" : "eventos com falha"
                      } destacado(s) em vermelho${
                        errorStages.length > 0 ? ` (${errorStages.join(", ")})` : ""
                      }.`}
                </span>
              </div>
              <button
                type="button"
                onClick={handleFilterAll}
                className="self-start whitespace-nowrap rounded border border-red-400/40 bg-red-950/50 px-2.5 py-1 text-[11px] font-medium text-red-100 transition-colors hover:bg-red-900/60 sm:self-auto"
              >
                Exibir todos os logs
              </button>
            </div>
          ) : counts.errors > 0 ? (
            <div className="flex flex-col gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-red-200">
                <XCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                <span>
                  {NUMBER_FORMATTER.format(counts.errors)}{" "}
                  {counts.errors === 1
                    ? "falha detectada no orquestrador."
                    : "falhas detectadas no orquestrador."}
                </span>
              </div>
              <button
                type="button"
                onClick={handleFilterErrors}
                className="self-start whitespace-nowrap rounded border border-red-400/40 bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold text-red-100 transition-colors hover:bg-red-500/30 sm:self-auto"
              >
                Filtrar apenas erros ({NUMBER_FORMATTER.format(counts.errors)})
              </button>
            </div>
          ) : null}

          {/* Virtualized scrollable monospace log stream powered by react-window */}
          <div
            role="log"
            aria-live="polite"
            aria-relevant="additions text"
            className="relative bg-background/60 font-mono text-xs"
          >
            {logs.length === 0 ? (
              <div className="flex min-h-[168px] flex-col items-center justify-center px-4 py-3 text-center font-sans">
                <Terminal className="h-5 w-5 text-muted-foreground/60" />
                <p className="mt-2 text-xs font-medium text-foreground">
                  Nenhuma etapa registrada ainda
                </p>
                <p className="mt-1 max-w-md text-[11px] leading-relaxed text-muted-foreground">
                  Envie uma tag industrial ou um datasheet PDF na Etapa 1 para acompanhar em tempo
                  real o guardrail, a busca RAG, a inferência do modelo, o parser TOON, a validação
                  dimensional e a geração do AAS v3.0.
                </p>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="flex min-h-[168px] flex-col items-center justify-center px-4 py-3 text-center font-sans">
                {filter === "errors" ? (
                  <>
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    <p className="mt-2 text-xs font-medium text-foreground">
                      Nenhuma falha registrada no orquestrador
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Nenhum evento com status &ldquo;error&rdquo; foi encontrado nesta execução.
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Nenhum registro encontrado para o filtro selecionado.
                  </p>
                )}
              </div>
            ) : (
              <List
                listRef={listRef}
                rowComponent={VirtualizedLogRow}
                rowCount={filteredLogs.length}
                rowHeight={dynamicRowHeight}
                rowProps={rowProps}
                rowKey={getRowKey}
                defaultHeight={LIST_VIEWPORT_HEIGHT}
                overscanCount={VIRTUAL_OVERSCAN_COUNT}
                onResize={handleListResize}
                onScroll={handleViewportScroll}
                aria-label="Lista virtualizada de eventos do orquestrador"
                className="w-full will-change-scroll"
                style={{ height: LIST_VIEWPORT_HEIGHT }}
              />
            )}

            {isAwayFromBottom && filteredLogs.length > 0 && (
              <button
                type="button"
                onClick={handleJumpToLatest}
                className="absolute bottom-3 right-4 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <ArrowDownToLine className="h-3.5 w-3.5 text-primary" />
                <span>Ir para o final</span>
              </button>
            )}
          </div>
        </motion.div>
      )}
    </section>
  )
})
