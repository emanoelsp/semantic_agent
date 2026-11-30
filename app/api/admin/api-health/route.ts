import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  listAllUsageEvents,
  recordUsageEvent,
  type UsageEventRecord,
} from "@/lib/firebase/admin"

export type ExternalApiServiceKey = "gemini" | "pinecone" | "cohere"

export interface ExternalServiceProbeOutcome {
  configured: boolean
  ok: boolean
  latencyMs: number | null
  error?: string
}

interface LiveProbeRecord {
  id: string
  timestamp: string
  source: "health_probe"
  serviceLatencies: {
    geminiMs?: number
    pineconeMs?: number
    cohereMs?: number
  }
  serviceStatuses: {
    gemini?: "ok" | "error"
    pinecone?: "ok" | "error"
    cohere?: "ok" | "error"
  }
  serviceErrors: {
    gemini?: string
    pinecone?: string
    cohere?: string
  }
}

export interface ApiHealthServiceMetric {
  key: ExternalApiServiceKey
  name: string
  endpointLabel: string
  configured: boolean
  slaThresholdMs: number
  samplesCount: number
  failedCount: number
  failureRatePercent: number
  availabilityPercent: number
  avgMs: number | null
  p95Ms: number | null
  minMs: number | null
  maxMs: number | null
  latestMs: number | null
  deltaPercent: number | null
  lastStatus: "ok" | "error" | null
  lastError: string | null
  lastCheckedAt: string | null
  status: "healthy" | "degraded" | "critical" | "unconfigured" | "idle"
}

export interface ApiHealthResponseTimePoint {
  id: string
  timestamp: string
  label: string
  source: string
  geminiMs: number | null
  pineconeMs: number | null
  cohereMs: number | null
  geminiOk: boolean | null
  pineconeOk: boolean | null
  cohereOk: boolean | null
}

export interface ApiHealthFailureRatePoint {
  bucketLabel: string
  timestamp: string
  geminiFailureRate: number | null
  pineconeFailureRate: number | null
  cohereFailureRate: number | null
  totalChecks: number
  failedChecks: number
}

export interface ApiHealthRecentCheck {
  id: string
  timestamp: string
  source: string
  gemini: { latencyMs: number | null; status: "ok" | "error" | null; error?: string }
  pinecone: { latencyMs: number | null; status: "ok" | "error" | null; error?: string }
  cohere: { latencyMs: number | null; status: "ok" | "error" | null; error?: string }
}

export interface ApiHealthPayload {
  overallStatus: "healthy" | "degraded" | "critical"
  sampledAt: string
  summary: {
    totalSamples: number
    totalFailures: number
    overallFailureRatePercent: number
    combinedAvgResponseMs: number | null
    activeIntegrationsCount: number
  }
  services: ApiHealthServiceMetric[]
  responseTimeSeries: ApiHealthResponseTimePoint[]
  failureRateSeries: ApiHealthFailureRatePoint[]
  recentChecks: ApiHealthRecentCheck[]
}

const MAX_IN_MEMORY_PROBES = 120
const PROBE_TIMEOUT_MS = 4000

const globalForApiHealth = globalThis as unknown as {
  __saApiHealthProbeBuffer?: LiveProbeRecord[]
}

function getProbeBuffer(): LiveProbeRecord[] {
  if (!globalForApiHealth.__saApiHealthProbeBuffer) {
    globalForApiHealth.__saApiHealthProbeBuffer = []
  }
  return globalForApiHealth.__saApiHealthProbeBuffer
}

function appendProbeToBuffer(record: LiveProbeRecord): void {
  const buffer = getProbeBuffer()
  buffer.push(record)
  if (buffer.length > MAX_IN_MEMORY_PROBES) {
    buffer.splice(0, buffer.length - MAX_IN_MEMORY_PROBES)
  }
}

/**
 * Validates PINECONE_INDEX_HOST against an HTTPS *.pinecone.io allowlist so
 * health probes never target private, loopback, or arbitrary hosts.
 */
function parseSafePineconeUrl(rawHost: string | undefined): string | null {
  const trimmed = (rawHost || "").trim()
  if (!trimmed) return null
  const candidate = trimmed.startsWith("https://")
    ? trimmed
    : trimmed.startsWith("http://")
      ? ""
      : `https://${trimmed}`
  if (!candidate) return null

  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== "https:") return null
    const hostname = parsed.hostname.toLowerCase()
    if (!hostname.endsWith(".pinecone.io") || hostname === ".pinecone.io") {
      return null
    }
    if (parsed.username || parsed.password) return null
    return `https://${parsed.host}/describe_index_stats`
  } catch {
    return null
  }
}

function sanitizeProbeError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "AbortError") return "Timeout (4s)"
    return err.message.replace(/[\r\n]/g, " ").slice(0, 80)
  }
  return "Falha de conexão"
}

async function probeEndpoint(
  url: string,
  init: RequestInit,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" })
    const latencyMs = Math.max(1, Date.now() - started)
    if (!res.ok) {
      return { ok: false, latencyMs, error: `HTTP ${res.status}` }
    }
    return { ok: true, latencyMs }
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - started)
    return { ok: false, latencyMs, error: sanitizeProbeError(err) }
  } finally {
    clearTimeout(timer)
  }
}

function formatTimeLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(11, 16)
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

interface NormalizedHealthEvent {
  id: string
  timestamp: string
  source: string
  geminiMs: number | null
  pineconeMs: number | null
  cohereMs: number | null
  geminiStatus: "ok" | "error" | null
  pineconeStatus: "ok" | "error" | null
  cohereStatus: "ok" | "error" | null
  geminiError?: string
  pineconeError?: string
  cohereError?: string
}

function normalizeUsageEvent(evt: UsageEventRecord): NormalizedHealthEvent | null {
  const explicitGemini = evt.serviceLatencies?.geminiMs
  const explicitPinecone = evt.serviceLatencies?.pineconeMs
  const explicitCohere = evt.serviceLatencies?.cohereMs

  const inferredGemini =
    explicitGemini !== undefined
      ? explicitGemini
      : (evt.source === "llm" || evt.source === "rag" || evt.operation === "datasheet") &&
          evt.latencyMs > 0
        ? evt.latencyMs
        : null

  const geminiMs = inferredGemini !== null ? Math.round(inferredGemini) : null
  const pineconeMs = explicitPinecone !== undefined ? Math.round(explicitPinecone) : null
  const cohereMs = explicitCohere !== undefined ? Math.round(explicitCohere) : null

  const fallbackStatus: "ok" | "error" = evt.status === "error" ? "error" : "ok"

  const geminiStatus =
    evt.serviceStatuses?.gemini ?? (geminiMs !== null ? fallbackStatus : null)
  const pineconeStatus =
    evt.serviceStatuses?.pinecone ?? (pineconeMs !== null ? fallbackStatus : null)
  const cohereStatus =
    evt.serviceStatuses?.cohere ?? (cohereMs !== null ? fallbackStatus : null)

  if (
    geminiMs === null &&
    pineconeMs === null &&
    cohereMs === null &&
    geminiStatus === null &&
    pineconeStatus === null &&
    cohereStatus === null
  ) {
    return null
  }

  return {
    id: evt.id,
    timestamp: evt.createdAt,
    source: evt.source || evt.operation,
    geminiMs,
    pineconeMs,
    cohereMs,
    geminiStatus,
    pineconeStatus,
    cohereStatus,
    geminiError: evt.serviceErrors?.gemini,
    pineconeError: evt.serviceErrors?.pinecone,
    cohereError: evt.serviceErrors?.cohere,
  }
}

function buildServiceHealthMetric(params: {
  key: ExternalApiServiceKey
  name: string
  endpointLabel: string
  configured: boolean
  slaThresholdMs: number
  events: NormalizedHealthEvent[]
}): ApiHealthServiceMetric {
  const { key, name, endpointLabel, configured, slaThresholdMs, events } = params

  const samples: Array<{
    latencyMs: number | null
    status: "ok" | "error"
    error?: string
    timestamp: string
  }> = []

  for (const evt of events) {
    const latencyMs =
      key === "gemini" ? evt.geminiMs : key === "pinecone" ? evt.pineconeMs : evt.cohereMs
    const status =
      key === "gemini"
        ? evt.geminiStatus
        : key === "pinecone"
          ? evt.pineconeStatus
          : evt.cohereStatus
    const error =
      key === "gemini"
        ? evt.geminiError
        : key === "pinecone"
          ? evt.pineconeError
          : evt.cohereError

    if (status !== null || latencyMs !== null) {
      samples.push({
        latencyMs,
        status: status ?? "ok",
        error,
        timestamp: evt.timestamp,
      })
    }
  }

  const samplesCount = samples.length
  if (samplesCount === 0) {
    return {
      key,
      name,
      endpointLabel,
      configured,
      slaThresholdMs,
      samplesCount: 0,
      failedCount: 0,
      failureRatePercent: 0,
      availabilityPercent: 100,
      avgMs: null,
      p95Ms: null,
      minMs: null,
      maxMs: null,
      latestMs: null,
      deltaPercent: null,
      lastStatus: null,
      lastError: null,
      lastCheckedAt: null,
      status: configured ? "idle" : "unconfigured",
    }
  }

  const failedCount = samples.filter((s) => s.status === "error").length
  const failureRatePercent = round1((failedCount / samplesCount) * 100)
  const availabilityPercent = round1(Math.max(0, 100 - failureRatePercent))

  const latencies = samples
    .map((s) => s.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))

  const avgMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
      : null
  const sorted = [...latencies].sort((a, b) => a - b)
  const p95Ms =
    sorted.length > 0
      ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!
      : null
  const minMs = sorted.length > 0 ? sorted[0]! : null
  const maxMs = sorted.length > 0 ? sorted[sorted.length - 1]! : null
  const latestSample = samples[samples.length - 1]!
  const latestMs = latestSample.latencyMs

  let deltaPercent: number | null = null
  if (latencies.length >= 4) {
    const mid = Math.floor(latencies.length / 2)
    const earlier = latencies.slice(0, mid)
    const recent = latencies.slice(mid)
    const earlierAvg = earlier.reduce((s, v) => s + v, 0) / earlier.length
    const recentAvg = recent.reduce((s, v) => s + v, 0) / recent.length
    if (earlierAvg > 0) {
      deltaPercent = Math.round(((recentAvg - earlierAvg) / earlierAvg) * 100)
    }
  }

  const lastErrorSample = [...samples].reverse().find((s) => s.status === "error")

  const status: ApiHealthServiceMetric["status"] =
    failureRatePercent >= 15 ||
    (p95Ms !== null && p95Ms >= slaThresholdMs * 1.5) ||
    (latestMs !== null && latestMs >= slaThresholdMs * 1.6)
      ? "critical"
      : failureRatePercent >= 5 ||
          latestSample.status === "error" ||
          (p95Ms !== null && p95Ms >= slaThresholdMs) ||
          (latestMs !== null && latestMs >= slaThresholdMs) ||
          (deltaPercent !== null && deltaPercent >= 25)
        ? "degraded"
        : "healthy"

  return {
    key,
    name,
    endpointLabel,
    configured,
    slaThresholdMs,
    samplesCount,
    failedCount,
    failureRatePercent,
    availabilityPercent,
    avgMs,
    p95Ms,
    minMs,
    maxMs,
    latestMs,
    deltaPercent,
    lastStatus: latestSample.status,
    lastError: lastErrorSample?.error ?? null,
    lastCheckedAt: latestSample.timestamp,
    status,
  }
}

function buildFailureRateSeries(events: NormalizedHealthEvent[]): ApiHealthFailureRatePoint[] {
  if (events.length === 0) return []

  const bucketCount = Math.min(12, Math.max(1, Math.ceil(events.length / 4)))
  const bucketSize = Math.max(1, Math.ceil(events.length / bucketCount))
  const points: ApiHealthFailureRatePoint[] = []

  for (let start = 0; start < events.length; start += bucketSize) {
    const slice = events.slice(start, start + bucketSize)
    if (slice.length === 0) continue

    let geminiTotal = 0
    let geminiFail = 0
    let pineconeTotal = 0
    let pineconeFail = 0
    let cohereTotal = 0
    let cohereFail = 0

    for (const evt of slice) {
      if (evt.geminiStatus !== null) {
        geminiTotal += 1
        if (evt.geminiStatus === "error") geminiFail += 1
      }
      if (evt.pineconeStatus !== null) {
        pineconeTotal += 1
        if (evt.pineconeStatus === "error") pineconeFail += 1
      }
      if (evt.cohereStatus !== null) {
        cohereTotal += 1
        if (evt.cohereStatus === "error") cohereFail += 1
      }
    }

    const totalChecks = geminiTotal + pineconeTotal + cohereTotal
    const failedChecks = geminiFail + pineconeFail + cohereFail
    const anchor = slice[slice.length - 1]!

    points.push({
      bucketLabel: formatTimeLabel(anchor.timestamp),
      timestamp: anchor.timestamp,
      geminiFailureRate: geminiTotal > 0 ? round1((geminiFail / geminiTotal) * 100) : null,
      pineconeFailureRate: pineconeTotal > 0 ? round1((pineconeFail / pineconeTotal) * 100) : null,
      cohereFailureRate: cohereTotal > 0 ? round1((cohereFail / cohereTotal) * 100) : null,
      totalChecks,
      failedChecks,
    })
  }

  return points
}

async function buildApiHealthSnapshot(): Promise<ApiHealthPayload> {
  const usageEvents = await listAllUsageEvents(240).catch(() => [] as UsageEventRecord[])
  const bufferRecords = getProbeBuffer()

  const mergedMap = new Map<string, NormalizedHealthEvent>()

  for (const evt of usageEvents) {
    const normalized = normalizeUsageEvent(evt)
    if (normalized) {
      mergedMap.set(normalized.id, normalized)
    }
  }

  for (const probe of bufferRecords) {
    mergedMap.set(probe.id, {
      id: probe.id,
      timestamp: probe.timestamp,
      source: probe.source,
      geminiMs: probe.serviceLatencies.geminiMs ?? null,
      pineconeMs: probe.serviceLatencies.pineconeMs ?? null,
      cohereMs: probe.serviceLatencies.cohereMs ?? null,
      geminiStatus: probe.serviceStatuses.gemini ?? null,
      pineconeStatus: probe.serviceStatuses.pinecone ?? null,
      cohereStatus: probe.serviceStatuses.cohere ?? null,
      geminiError: probe.serviceErrors.gemini,
      pineconeError: probe.serviceErrors.pinecone,
      cohereError: probe.serviceErrors.cohere,
    })
  }

  const chronological = Array.from(mergedMap.values())
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-60)

  const safePineconeUrl = parseSafePineconeUrl(process.env.PINECONE_INDEX_HOST)

  const services: ApiHealthServiceMetric[] = [
    buildServiceHealthMetric({
      key: "gemini",
      name: "Google Gemini",
      endpointLabel: "generativelanguage.googleapis.com",
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      slaThresholdMs: 2500,
      events: chronological,
    }),
    buildServiceHealthMetric({
      key: "pinecone",
      name: "Pinecone Vector DB",
      endpointLabel: safePineconeUrl ? new URL(safePineconeUrl).hostname : "index.pinecone.io",
      configured: Boolean(process.env.PINECONE_API_KEY?.trim() && safePineconeUrl),
      slaThresholdMs: 600,
      events: chronological,
    }),
    buildServiceHealthMetric({
      key: "cohere",
      name: "Cohere Rerank",
      endpointLabel: "api.cohere.com",
      configured: Boolean(process.env.COHERE_API_KEY?.trim()),
      slaThresholdMs: 800,
      events: chronological,
    }),
  ]

  const responseTimeSeries: ApiHealthResponseTimePoint[] = chronological.map((evt) => ({
    id: evt.id,
    timestamp: evt.timestamp,
    label: formatTimeLabel(evt.timestamp),
    source: evt.source,
    geminiMs: evt.geminiMs,
    pineconeMs: evt.pineconeMs,
    cohereMs: evt.cohereMs,
    geminiOk: evt.geminiStatus !== null ? evt.geminiStatus === "ok" : null,
    pineconeOk: evt.pineconeStatus !== null ? evt.pineconeStatus === "ok" : null,
    cohereOk: evt.cohereStatus !== null ? evt.cohereStatus === "ok" : null,
  }))

  const failureRateSeries = buildFailureRateSeries(chronological)

  const recentChecks: ApiHealthRecentCheck[] = [...chronological]
    .reverse()
    .slice(0, 15)
    .map((evt) => ({
      id: evt.id,
      timestamp: evt.timestamp,
      source: evt.source,
      gemini: {
        latencyMs: evt.geminiMs,
        status: evt.geminiStatus,
        ...(evt.geminiError ? { error: evt.geminiError } : {}),
      },
      pinecone: {
        latencyMs: evt.pineconeMs,
        status: evt.pineconeStatus,
        ...(evt.pineconeError ? { error: evt.pineconeError } : {}),
      },
      cohere: {
        latencyMs: evt.cohereMs,
        status: evt.cohereStatus,
        ...(evt.cohereError ? { error: evt.cohereError } : {}),
      },
    }))

  const totalSamples = services.reduce((sum, svc) => sum + svc.samplesCount, 0)
  const totalFailures = services.reduce((sum, svc) => sum + svc.failedCount, 0)
  const overallFailureRatePercent =
    totalSamples > 0 ? round1((totalFailures / totalSamples) * 100) : 0

  const servicesWithAvg = services.filter((s) => s.avgMs !== null)
  const combinedAvgResponseMs =
    servicesWithAvg.length > 0
      ? servicesWithAvg.reduce((sum, s) => sum + (s.avgMs ?? 0), 0)
      : null

  const activeIntegrationsCount = services.filter((s) => s.configured).length

  const overallStatus: ApiHealthPayload["overallStatus"] = services.some(
    (s) => s.status === "critical"
  )
    ? "critical"
    : services.some((s) => s.status === "degraded")
      ? "degraded"
      : "healthy"

  return {
    overallStatus,
    sampledAt: new Date().toISOString(),
    summary: {
      totalSamples,
      totalFailures,
      overallFailureRatePercent,
      combinedAvgResponseMs,
      activeIntegrationsCount,
    },
    services,
    responseTimeSeries,
    failureRateSeries,
    recentChecks,
  }
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  try {
    const health = await buildApiHealthSnapshot()
    return NextResponse.json(health)
  } catch {
    return NextResponse.json(
      { error: "Falha ao consolidar métricas de saúde das APIs externas." },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const geminiKey = process.env.GEMINI_API_KEY?.trim()
  const pineconeKey = process.env.PINECONE_API_KEY?.trim()
  const safePineconeUrl = parseSafePineconeUrl(process.env.PINECONE_INDEX_HOST)
  const cohereKey = process.env.COHERE_API_KEY?.trim()

  const [geminiProbe, pineconeProbe, cohereProbe] = await Promise.all<ExternalServiceProbeOutcome>(
    [
      geminiKey
        ? probeEndpoint(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash",
            {
              method: "GET",
              headers: { "x-goog-api-key": geminiKey },
            }
          ).then((r) => ({ configured: true, ...r }))
        : Promise.resolve({ configured: false, ok: false, latencyMs: null }),

      pineconeKey && safePineconeUrl
        ? probeEndpoint(safePineconeUrl, {
            method: "POST",
            headers: {
              "Api-Key": pineconeKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          }).then((r) => ({ configured: true, ...r }))
        : Promise.resolve({ configured: false, ok: false, latencyMs: null }),

      cohereKey
        ? probeEndpoint("https://api.cohere.com/v2/models?page_size=1", {
            method: "GET",
            headers: {
              Authorization: `Bearer ${cohereKey}`,
              Accept: "application/json",
            },
          }).then((r) => ({ configured: true, ...r }))
        : Promise.resolve({ configured: false, ok: false, latencyMs: null }),
    ]
  )

  const serviceLatencies: LiveProbeRecord["serviceLatencies"] = {}
  const serviceStatuses: LiveProbeRecord["serviceStatuses"] = {}
  const serviceErrors: LiveProbeRecord["serviceErrors"] = {}

  if (geminiProbe.configured && geminiProbe.latencyMs !== null) {
    serviceLatencies.geminiMs = geminiProbe.latencyMs
    serviceStatuses.gemini = geminiProbe.ok ? "ok" : "error"
    if (geminiProbe.error) serviceErrors.gemini = geminiProbe.error
  }
  if (pineconeProbe.configured && pineconeProbe.latencyMs !== null) {
    serviceLatencies.pineconeMs = pineconeProbe.latencyMs
    serviceStatuses.pinecone = pineconeProbe.ok ? "ok" : "error"
    if (pineconeProbe.error) serviceErrors.pinecone = pineconeProbe.error
  }
  if (cohereProbe.configured && cohereProbe.latencyMs !== null) {
    serviceLatencies.cohereMs = cohereProbe.latencyMs
    serviceStatuses.cohere = cohereProbe.ok ? "ok" : "error"
    if (cohereProbe.error) serviceErrors.cohere = cohereProbe.error
  }

  const measuredValues = Object.values(serviceLatencies)
  const hasAnyFailure = Object.values(serviceStatuses).some((s) => s === "error")
  const probedAt = new Date().toISOString()
  const probeId = `api_probe_${Date.now()}`

  if (measuredValues.length > 0) {
    appendProbeToBuffer({
      id: probeId,
      timestamp: probedAt,
      source: "health_probe",
      serviceLatencies,
      serviceStatuses,
      serviceErrors,
    })

    await recordUsageEvent({
      uid: guard.admin.uid,
      operation: "telemetry",
      requestId: probeId,
      creditsConsumed: 0,
      source: "health_probe",
      status: hasAnyFailure ? "error" : "success",
      hitl: false,
      latencyMs: Math.max(...measuredValues),
      serviceLatencies,
      serviceStatuses,
      ...(Object.keys(serviceErrors).length > 0 ? { serviceErrors } : {}),
    }).catch(() => {})
  }

  const health = await buildApiHealthSnapshot()

  return NextResponse.json({
    ok: true,
    probedAt,
    probeResults: {
      gemini: geminiProbe,
      pinecone: pineconeProbe,
      cohere: cohereProbe,
    },
    health,
  })
}
