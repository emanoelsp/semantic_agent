import { NextRequest, NextResponse } from "next/server"
import { requireAdmin } from "@/lib/admin-auth"
import {
  listAdminAuditLogs,
  listAllBudgetAlerts,
  listAllUsageEvents,
  listAllUsers,
} from "@/lib/firebase/admin"
import {
  getRecentSystemLogs,
  subscribeSystemLogs,
  type SystemLogEvent,
  type SystemLogSeverity,
  type SystemLogSource,
} from "@/lib/system-logs-bus"

export const dynamic = "force-dynamic"

const ALLOWED_SEVERITIES = new Set<SystemLogSeverity>(["info", "warn", "error"])
const ALLOWED_SOURCES = new Set<SystemLogSource>([
  "orchestrator",
  "datasheet",
  "aasx",
  "telemetry",
  "audit",
  "alert",
])

const encoder = new TextEncoder()

function encodeEvent(eventName: string, payload: unknown): Uint8Array {
  return encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
}

async function buildMergedSystemLogsSnapshot(limit: number): Promise<SystemLogEvent[]> {
  const [users, usageEvents, budgetAlerts, auditLogs] = await Promise.all([
    listAllUsers(),
    listAllUsageEvents(120),
    listAllBudgetAlerts(40),
    listAdminAuditLogs({ page: 1, pageSize: 40 }),
  ])

  const userEmailByUid = new Map(users.map((u) => [u.uid, u.email]))
  const liveLogs = getRecentSystemLogs(150)
  const merged = new Map<string, SystemLogEvent>()

  for (const log of liveLogs) {
    merged.set(log.id, log)
  }

  for (const evt of usageEvents) {
    const id = `usage_${evt.id}`
    if (merged.has(id)) continue

    const severity: SystemLogSeverity =
      evt.status === "error" ? "error" : evt.status === "warning" || evt.hitl ? "warn" : "info"

    const source: SystemLogSource =
      evt.operation === "datasheet"
        ? "datasheet"
        : evt.operation === "aasx"
          ? "aasx"
          : evt.operation === "telemetry"
            ? "telemetry"
            : "orchestrator"

    const opTitle =
      evt.operation === "mapping"
        ? "Execução do Orquestrador Semântico"
        : evt.operation === "datasheet"
          ? "Pipeline de Extração de Datasheet PDF"
          : evt.operation === "aasx"
            ? "Exportação de Pacote AAS v3.0 / AASX"
            : "Telemetria Edge / Sonda de Sistema"

    const detailParts: string[] = [
      `Status: ${evt.status.toUpperCase()}`,
      `Latência: ${evt.latencyMs}ms`,
    ]
    if (typeof evt.creditsConsumed === "number" && evt.creditsConsumed > 0) {
      detailParts.push(`Créditos: ${evt.creditsConsumed}`)
    }
    if (evt.hitl) {
      detailParts.push("Encaminhado para revisão humana (HITL)")
    }
    if (evt.source) {
      detailParts.push(`Motor: ${evt.source}`)
    }

    merged.set(id, {
      id,
      timestamp: evt.createdAt,
      severity,
      source,
      stage: evt.operation,
      runId: evt.requestId,
      title:
        evt.status === "error"
          ? `Falha em ${opTitle}`
          : evt.hitl
            ? `${opTitle} (Revisão HITL)`
            : opTitle,
      detail: detailParts.join(" · "),
      latencyMs: evt.latencyMs,
      actorEmail: userEmailByUid.get(evt.uid) ?? evt.uid,
      meta: {
        operation: evt.operation,
        credits: evt.creditsConsumed ?? 0,
        hitl: evt.hitl,
      },
    })
  }

  for (const alert of budgetAlerts) {
    const id = `budget_${alert.id}`
    if (merged.has(id)) continue
    const severity: SystemLogSeverity =
      alert.emailStatus === "failed"
        ? "error"
        : alert.thresholdPercent >= 90
          ? "warn"
          : "info"

    merged.set(id, {
      id,
      timestamp: alert.createdAt,
      severity,
      source: "alert",
      stage: "budget",
      title:
        alert.emailStatus === "failed"
          ? `Falha no disparo de alerta de orçamento (${alert.thresholdPercent}%)`
          : `Alerta de orçamento disparado (${alert.thresholdPercent}%)`,
      detail: `${alert.recipientEmail} atingiu ${alert.consumedCredits}/${alert.limitCredits} créditos no ciclo ${alert.monthLabel} (status e-mail: ${alert.emailStatus}).`,
      actorEmail: alert.recipientEmail,
      meta: {
        thresholdPercent: alert.thresholdPercent,
        emailStatus: alert.emailStatus,
      },
    })
  }

  for (const audit of auditLogs.items) {
    const id = `audit_${audit.id}`
    if (merged.has(id)) continue
    const severity: SystemLogSeverity =
      audit.severity === "critical"
        ? "error"
        : audit.severity === "warning"
          ? "warn"
          : "info"

    merged.set(id, {
      id,
      timestamp: audit.createdAt,
      severity,
      source: "audit",
      stage: audit.action,
      title: audit.targetLabel ? `Auditoria: ${audit.targetLabel}` : `Auditoria (${audit.action})`,
      detail: audit.summary,
      actorEmail: audit.actorEmail,
      ...(audit.metadata ? { meta: audit.metadata } : {}),
    })
  }

  return Array.from(merged.values())
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, limit)
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const params = request.nextUrl.searchParams
  const rawLimit = Number.parseInt(params.get("limit") || "120", 10)
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(10, rawLimit)) : 120

  const rawSeverity = (params.get("severity") || "all").trim().toLowerCase()
  const severityFilter: SystemLogSeverity | null = ALLOWED_SEVERITIES.has(
    rawSeverity as SystemLogSeverity
  )
    ? (rawSeverity as SystemLogSeverity)
    : null

  const rawSource = (params.get("source") || "all").trim().toLowerCase()
  const sourceFilter: SystemLogSource | null = ALLOWED_SOURCES.has(rawSource as SystemLogSource)
    ? (rawSource as SystemLogSource)
    : null

  const wantsStream =
    params.get("stream") === "1" ||
    (request.headers.get("accept") || "").includes("text/event-stream")

  const snapshot = await buildMergedSystemLogsSnapshot(limit)
  const filteredSnapshot = snapshot.filter((evt) => {
    if (severityFilter && evt.severity !== severityFilter) return false
    if (sourceFilter && evt.source !== sourceFilter) return false
    return true
  })

  if (!wantsStream) {
    const counts = { info: 0, warn: 0, error: 0 }
    for (const evt of snapshot) {
      counts[evt.severity] += 1
    }
    return NextResponse.json({
      events: filteredSnapshot,
      counts,
      generatedAt: new Date().toISOString(),
    })
  }

  let cleanup: (() => void) | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false

      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return
        try {
          controller.enqueue(chunk)
        } catch {
          closed = true
          cleanup?.()
        }
      }

      safeEnqueue(
        encodeEvent("snapshot", {
          events: filteredSnapshot,
          generatedAt: new Date().toISOString(),
        })
      )

      const unsubscribe = subscribeSystemLogs((event) => {
        if (severityFilter && event.severity !== severityFilter) return
        if (sourceFilter && event.source !== sourceFilter) return
        safeEnqueue(encodeEvent("log", event))
      })

      const heartbeat = setInterval(() => {
        safeEnqueue(encodeEvent("ping", { ts: new Date().toISOString() }))
      }, 20_000)

      cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        unsubscribe()
        try {
          controller.close()
        } catch {
          // Already closed
        }
      }

      request.signal.addEventListener("abort", () => {
        cleanup?.()
      })
    },
    cancel() {
      cleanup?.()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
