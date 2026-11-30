import type { OrchestratorLogStatus } from "@/lib/orchestrator-logs"

export type SystemLogSeverity = "info" | "warn" | "error"

export type SystemLogSource =
  | "orchestrator"
  | "datasheet"
  | "aasx"
  | "telemetry"
  | "audit"
  | "alert"

export interface SystemLogEvent {
  id: string
  timestamp: string
  severity: SystemLogSeverity
  source: SystemLogSource
  stage: string
  runId?: string
  title: string
  detail: string
  latencyMs?: number
  actorEmail?: string
  meta?: Record<string, string | number | boolean>
}

type SystemLogListener = (event: SystemLogEvent) => void

interface SystemLogBusState {
  buffer: SystemLogEvent[]
  listeners: Set<SystemLogListener>
}

const MAX_BUFFER_SIZE = 300

const globalForSystemLogs = globalThis as typeof globalThis & {
  __semanticAgentSystemLogBus?: SystemLogBusState
}

function getBusState(): SystemLogBusState {
  if (!globalForSystemLogs.__semanticAgentSystemLogBus) {
    globalForSystemLogs.__semanticAgentSystemLogBus = {
      buffer: [],
      listeners: new Set<SystemLogListener>(),
    }
  }
  return globalForSystemLogs.__semanticAgentSystemLogBus
}

export function mapOrchestratorStatusToSeverity(
  status: OrchestratorLogStatus
): SystemLogSeverity {
  if (status === "error") return "error"
  if (status === "warning") return "warn"
  return "info"
}

export function publishSystemLog(event: SystemLogEvent): void {
  const state = getBusState()
  const sanitized: SystemLogEvent = {
    id: String(event.id).slice(0, 160),
    timestamp: event.timestamp || new Date().toISOString(),
    severity: event.severity,
    source: event.source,
    stage: String(event.stage).slice(0, 64),
    ...(event.runId ? { runId: String(event.runId).slice(0, 128) } : {}),
    title: String(event.title).slice(0, 240),
    detail: String(event.detail).slice(0, 800),
    ...(typeof event.latencyMs === "number" && Number.isFinite(event.latencyMs)
      ? { latencyMs: Math.max(0, Math.round(event.latencyMs)) }
      : {}),
    ...(event.actorEmail ? { actorEmail: String(event.actorEmail).slice(0, 254) } : {}),
    ...(event.meta ? { meta: event.meta } : {}),
  }

  state.buffer.unshift(sanitized)
  if (state.buffer.length > MAX_BUFFER_SIZE) {
    state.buffer.length = MAX_BUFFER_SIZE
  }

  for (const listener of state.listeners) {
    try {
      listener(sanitized)
    } catch {
      // Ignore individual subscriber delivery errors
    }
  }
}

export function getRecentSystemLogs(limit = 150): SystemLogEvent[] {
  const safeLimit = Math.min(MAX_BUFFER_SIZE, Math.max(1, Math.floor(limit)))
  return getBusState().buffer.slice(0, safeLimit)
}

export function subscribeSystemLogs(listener: SystemLogListener): () => void {
  const state = getBusState()
  state.listeners.add(listener)
  return () => {
    state.listeners.delete(listener)
  }
}
