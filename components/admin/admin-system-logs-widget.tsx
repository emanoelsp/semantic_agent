"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Info,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
} from "lucide-react"
import type {
  SystemLogEvent,
  SystemLogSeverity,
  SystemLogSource,
} from "@/lib/system-logs-bus"

type SeverityFilter = "all" | SystemLogSeverity
type SourceFilter = "all" | SystemLogSource

const MAX_CLIENT_LOGS = 250

const SEVERITY_META: Record<
  SystemLogSeverity,
  {
    label: string
    shortLabel: string
    badgeClass: string
    rowClass: string
    icon: typeof Info
  }
> = {
  info: {
    label: "Info",
    shortLabel: "INFO",
    badgeClass: "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]",
    rowClass: "border-l-2 border-l-[#6fe4d4]/40 hover:bg-white/[0.025]",
    icon: Info,
  },
  warn: {
    label: "Warn",
    shortLabel: "WARN",
    badgeClass: "border-amber-500/45 bg-amber-500/12 text-amber-200",
    rowClass: "border-l-2 border-l-amber-400 bg-amber-500/[0.04] hover:bg-amber-500/[0.07]",
    icon: AlertTriangle,
  },
  error: {
    label: "Error",
    shortLabel: "ERROR",
    badgeClass: "border-red-500/50 bg-red-500/15 text-red-200",
    rowClass: "border-l-2 border-l-red-500 bg-red-500/[0.07] hover:bg-red-500/[0.11]",
    icon: AlertOctagon,
  },
}

const SOURCE_LABELS: Record<SystemLogSource, string> = {
  orchestrator: "Orquestrador",
  datasheet: "Datasheet",
  aasx: "AASX",
  telemetry: "Telemetria",
  audit: "Auditoria",
  alert: "Alertas",
}

function formatLogTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

export function AdminSystemLogsWidget() {
  const [logs, setLogs] = useState<SystemLogEvent[]>([])
  const [queuedCount, setQueuedCount] = useState(0)
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all")
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all")
  const [search, setSearch] = useState("")
  const [paused, setPaused] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [streamStatus, setStreamStatus] = useState<
    "connecting" | "live" | "reconnecting" | "error"
  >("connecting")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [streamVersion, setStreamVersion] = useState(0)
  const [exported, setExported] = useState(false)

  const pausedRef = useRef(paused)
  const pendingBufferRef = useRef<SystemLogEvent[]>([])

  useEffect(() => {
    pausedRef.current = paused
  }, [paused])

  const mergeIncoming = useCallback((incoming: SystemLogEvent[]) => {
    setLogs((prev) => {
      const seen = new Set<string>()
      const next: SystemLogEvent[] = []
      for (const item of [...incoming, ...prev]) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        next.push(item)
        if (next.length >= MAX_CLIENT_LOGS) break
      }
      return next
    })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    let reconnectTimer: number | null = null

    async function connectStream() {
      try {
        const res = await fetch("/api/admin/system-logs?stream=1&limit=140", {
          headers: { Accept: "text/event-stream" },
          cache: "no-store",
          signal: controller.signal,
        })

        if (!active) return
        if (!res.ok || !res.body) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(
            payload.error || `Falha ao abrir stream de logs (HTTP ${res.status}).`
          )
        }

        setStreamStatus("live")
        setErrorMessage(null)

        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""

        const dispatchBlock = (rawBlock: string) => {
          const lines = rawBlock.split(/\r?\n/)
          let eventName = "message"
          const dataLines: string[] = []
          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim()
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart())
            }
          }
          if (dataLines.length === 0) return

          try {
            const parsed = JSON.parse(dataLines.join("\n"))
            if (eventName === "snapshot" && Array.isArray(parsed?.events)) {
              pendingBufferRef.current = []
              setQueuedCount(0)
              setLogs((parsed.events as SystemLogEvent[]).slice(0, MAX_CLIENT_LOGS))
            } else if (eventName === "log" && parsed?.id) {
              const evt = parsed as SystemLogEvent
              if (pausedRef.current) {
                pendingBufferRef.current = [evt, ...pendingBufferRef.current].slice(
                  0,
                  MAX_CLIENT_LOGS
                )
                setQueuedCount(pendingBufferRef.current.length)
              } else {
                mergeIncoming([evt])
              }
            }
          } catch {
            // Ignore malformed SSE event chunks
          }
        }

        while (active) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let sep = buffer.indexOf("\n\n")
          while (sep !== -1) {
            const block = buffer.slice(0, sep)
            buffer = buffer.slice(sep + 2)
            if (block.trim()) dispatchBlock(block)
            sep = buffer.indexOf("\n\n")
          }
        }

        if (active) {
          setStreamStatus("reconnecting")
          reconnectTimer = window.setTimeout(() => {
            if (active) setStreamVersion((v) => v + 1)
          }, 3000)
        }
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) {
          return
        }
        setStreamStatus("error")
        setErrorMessage(
          err instanceof Error ? err.message : "Erro ao conectar ao stream de logs."
        )
        reconnectTimer = window.setTimeout(() => {
          if (active) {
            setStreamStatus("reconnecting")
            setStreamVersion((v) => v + 1)
          }
        }, 5000)
      }
    }

    void connectStream()

    return () => {
      active = false
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      controller.abort()
    }
  }, [streamVersion, mergeIncoming])

  function handleTogglePause() {
    if (paused) {
      const queued = pendingBufferRef.current
      pendingBufferRef.current = []
      setQueuedCount(0)
      if (queued.length > 0) {
        mergeIncoming(queued)
      }
      setPaused(false)
    } else {
      setPaused(true)
    }
  }

  function handleReconnect() {
    setErrorMessage(null)
    setStreamStatus("connecting")
    setStreamVersion((v) => v + 1)
  }

  function handleClearLogs() {
    pendingBufferRef.current = []
    setQueuedCount(0)
    setLogs([])
    setExpandedId(null)
  }

  const severityCounts = useMemo(() => {
    const counts = { all: logs.length, info: 0, warn: 0, error: 0 }
    for (const evt of logs) {
      counts[evt.severity] += 1
    }
    return counts
  }, [logs])

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return logs.filter((evt) => {
      if (severityFilter !== "all" && evt.severity !== severityFilter) return false
      if (sourceFilter !== "all" && evt.source !== sourceFilter) return false
      if (q) {
        const haystack = [
          evt.title,
          evt.detail,
          evt.stage,
          evt.source,
          evt.runId ?? "",
          evt.actorEmail ?? "",
        ]
          .join(" ")
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [logs, severityFilter, sourceFilter, search])

  const handleExportSnapshot = useCallback(() => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        filter: { severity: severityFilter, source: sourceFilter, search },
        total: filteredLogs.length,
        events: filteredLogs,
      },
      null,
      2
    )
    const blob = new Blob([payload], { type: "application/json;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.setAttribute(
      "download",
      `system-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`
    )
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    setExported(true)
    window.setTimeout(() => setExported(false), 2000)
  }, [filteredLogs, severityFilter, sourceFilter, search])

  return (
    <section
      aria-label="Stream de Logs do Orquestrador"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <Terminal className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Logs Globais do Orquestrador (System Logs)
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[11px] ${
                  streamStatus === "live" && !paused
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : paused
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      : streamStatus === "error"
                        ? "border-red-500/40 bg-red-500/10 text-red-300"
                        : "border-white/15 bg-[#0c151b] text-[#9fb1ae]"
                }`}
              >
                {streamStatus === "connecting" || streamStatus === "reconnecting" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Radio className="h-3 w-3" />
                )}
                {paused
                  ? `Pausado${queuedCount > 0 ? ` (+${queuedCount})` : ""}`
                  : streamStatus === "live"
                    ? "SSE Ao Vivo"
                    : streamStatus === "reconnecting"
                      ? "Reconectando..."
                      : streamStatus === "error"
                        ? "Desconectado"
                        : "Conectando..."}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Stream em tempo real de eventos críticos do orquestrador, extrações, alertas e auditoria com filtro por severidade (info, warn, error).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <button
            type="button"
            onClick={handleTogglePause}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition whitespace-nowrap ${
              paused
                ? "border-[#6fe4d4]/50 bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                : "border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
            }`}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? `Retomar${queuedCount > 0 ? ` (${queuedCount})` : ""}` : "Pausar"}
          </button>

          <button
            type="button"
            onClick={handleReconnect}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sincronizar
          </button>

          <button
            type="button"
            onClick={handleExportSnapshot}
            disabled={filteredLogs.length === 0}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition disabled:opacity-40 whitespace-nowrap ${
              exported
                ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300"
                : "border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
            }`}
          >
            {exported ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {exported ? "JSON Exportado" : "Exportar JSON"}
          </button>

          <button
            type="button"
            onClick={handleClearLogs}
            disabled={logs.length === 0}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#9fb1ae] transition hover:border-red-400/40 hover:text-red-200 disabled:opacity-40 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Limpar
          </button>
        </div>
      </div>

      {/* Filter Bar (Severity + Source + Search) */}
      <div className="flex flex-col gap-3 border-b border-white/10 bg-[#0c151b]/70 px-5 py-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "Todos", count: severityCounts.all },
              { id: "info", label: "Info", count: severityCounts.info },
              { id: "warn", label: "Warn", count: severityCounts.warn },
              { id: "error", label: "Error", count: severityCounts.error },
            ] as Array<{ id: SeverityFilter; label: string; count: number }>
          ).map((item) => {
            const active = severityFilter === item.id
            const toneClass =
              item.id === "error"
                ? active
                  ? "border-red-500/60 bg-red-500/20 text-red-100"
                  : "border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/15"
                : item.id === "warn"
                  ? active
                    ? "border-amber-400/60 bg-amber-500/20 text-amber-100"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15"
                  : item.id === "info"
                    ? active
                      ? "border-[#6fe4d4] bg-[#6fe4d4]/20 text-[#6fe4d4]"
                      : "border-white/15 bg-[#101e25] text-[#9fb1ae] hover:text-white"
                    : active
                      ? "border-[#6fe4d4] bg-[#6fe4d4]/15 text-[#6fe4d4]"
                      : "border-white/15 bg-[#101e25] text-[#9fb1ae] hover:text-white"

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSeverityFilter(item.id)}
                aria-pressed={active}
                className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs font-medium transition whitespace-nowrap ${toneClass}`}
              >
                <span>{item.label}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-85">
                  ({item.count})
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrar origem do log"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
            className="h-8 border border-white/15 bg-[#101e25] px-2.5 text-xs text-[#d4e1de] focus:border-[#6fe4d4] focus:outline-none"
          >
            <option value="all">Todas as origens</option>
            <option value="orchestrator">Orquestrador</option>
            <option value="datasheet">Datasheet PDF</option>
            <option value="aasx">Exportação AASX</option>
            <option value="telemetry">Telemetria / Sonda</option>
            <option value="alert">Alertas</option>
            <option value="audit">Auditoria</option>
          </select>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#718481]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar etapa, runId, erro ou e-mail..."
              className="h-8 w-full border border-white/15 bg-[#101e25] pl-8 pr-3 text-xs text-white placeholder:text-[#657976] focus:border-[#6fe4d4] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="flex items-center justify-between gap-3 border-b border-red-500/40 bg-red-500/10 px-5 py-2.5 text-xs text-red-200">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={handleReconnect}
            className="border border-red-400/40 bg-[#0c151b] px-2.5 py-1 text-[11px] text-red-200 hover:bg-red-500/20"
          >
            Reconectar
          </button>
        </div>
      )}

      {/* Streaming Console Body */}
      <div className="max-h-[420px] overflow-y-auto bg-[#081015] font-mono text-xs">
        {streamStatus === "connecting" && logs.length === 0 ? (
          <div className="flex items-center justify-center py-14 text-[#8fa19e]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
            Conectando ao stream de eventos do orquestrador...
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="px-5 py-14 text-center font-sans text-xs text-[#8fa19e]">
            Nenhum evento de log encontrado para os filtros de severidade e busca selecionados.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filteredLogs.map((evt) => {
              const meta = SEVERITY_META[evt.severity]
              const SevIcon = meta.icon
              const isExpanded = expandedId === evt.id
              const hasExtra = Boolean(
                evt.runId ||
                  evt.actorEmail ||
                  (evt.meta && Object.keys(evt.meta).length > 0)
              )

              return (
                <div key={evt.id} className={`transition ${meta.rowClass}`}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : evt.id)}
                    className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left"
                  >
                    <span className="mt-0.5 text-[#718481]">
                      {hasExtra ? (
                        isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 text-[#6fe4d4]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )
                      ) : (
                        <span className="inline-block w-3.5" />
                      )}
                    </span>

                    <span className="w-[66px] shrink-0 tabular-nums text-[#718481]">
                      {formatLogTime(evt.timestamp)}
                    </span>

                    <span
                      className={`inline-flex w-[64px] shrink-0 items-center justify-center gap-1 border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${meta.badgeClass}`}
                    >
                      <SevIcon className="h-2.5 w-2.5 shrink-0" />
                      {meta.shortLabel}
                    </span>

                    <span className="hidden w-[96px] shrink-0 truncate border border-white/10 bg-[#0c151b] px-1.5 py-0.5 text-center text-[10px] uppercase text-[#9fb1ae] sm:inline-block">
                      {SOURCE_LABELS[evt.source]}
                    </span>

                    <span className="hidden w-[78px] shrink-0 truncate text-[11px] uppercase text-[#6fe4d4] md:inline-block">
                      {evt.stage}
                    </span>

                    <div className="min-w-0 flex-1 font-sans">
                      <p
                        className={`truncate text-xs font-medium ${
                          evt.severity === "error"
                            ? "text-red-100"
                            : evt.severity === "warn"
                              ? "text-amber-100"
                              : "text-white"
                        }`}
                      >
                        {evt.title}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-[#8fa19e]">
                        {evt.detail}
                      </p>
                    </div>

                    {typeof evt.latencyMs === "number" && (
                      <span className="shrink-0 tabular-nums text-[11px] text-[#9fb1ae]">
                        {evt.latencyMs}ms
                      </span>
                    )}
                  </button>

                  {isExpanded && hasExtra && (
                    <div className="border-t border-white/[0.06] bg-[#0c151b]/90 px-10 py-2.5 text-[11px] text-[#9fb1ae]">
                      <div className="flex flex-wrap gap-x-5 gap-y-1">
                        <span>
                          Timestamp:{" "}
                          <strong className="font-normal text-white">
                            {new Date(evt.timestamp).toLocaleString("pt-BR")}
                          </strong>
                        </span>
                        {evt.runId && (
                          <span>
                            Run ID:{" "}
                            <strong className="font-normal text-[#6fe4d4]">{evt.runId}</strong>
                          </span>
                        )}
                        {evt.actorEmail && (
                          <span>
                            Ator:{" "}
                            <strong className="font-normal text-white">
                              {evt.actorEmail}
                            </strong>
                          </span>
                        )}
                      </div>
                      {evt.meta && Object.keys(evt.meta).length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {Object.entries(evt.meta).map(([k, v]) => (
                            <span
                              key={k}
                              className="border border-white/10 bg-[#081015] px-2 py-0.5 text-[10px] text-[#c7d9d6]"
                            >
                              {k}: <span className="text-[#6fe4d4]">{String(v)}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#0c151b]/60 px-5 py-2.5 text-[11px] text-[#718481]">
        <span>
          Exibindo{" "}
          <strong className="font-mono font-medium tabular-nums text-[#c7d9d6]">
            {filteredLogs.length}
          </strong>{" "}
          de{" "}
          <strong className="font-mono font-medium tabular-nums text-[#c7d9d6]">
            {logs.length}
          </strong>{" "}
          eventos em buffer (máx. {MAX_CLIENT_LOGS})
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.12em]">
          Clique em qualquer linha para inspecionar metadados
        </span>
      </div>
    </section>
  )
}

export default AdminSystemLogsWidget
