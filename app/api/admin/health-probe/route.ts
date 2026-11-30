import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import { recordUsageEvent } from "@/lib/firebase/admin"

interface ProbeOutcome {
  configured: boolean
  ok: boolean
  latencyMs: number | null
  error?: string
}

async function probeEndpoint(
  url: string,
  init: RequestInit,
  timeoutMs = 4000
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
    const message = err instanceof Error ? err.message : "Falha de rede"
    return { ok: false, latencyMs, error: message }
  } finally {
    clearTimeout(timer)
  }
}

export async function POST(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const geminiKey = process.env.GEMINI_API_KEY
  const pineconeKey = process.env.PINECONE_API_KEY
  const pineconeHost = process.env.PINECONE_INDEX_HOST
  const cohereKey = process.env.COHERE_API_KEY

  const [geminiProbe, pineconeProbe, cohereProbe] = await Promise.all<ProbeOutcome>([
    geminiKey
      ? probeEndpoint(
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash",
          {
            method: "GET",
            headers: { "x-goog-api-key": geminiKey },
          }
        ).then((r) => ({ configured: true, ...r }))
      : Promise.resolve({ configured: false, ok: false, latencyMs: null }),

    pineconeKey && pineconeHost
      ? probeEndpoint(
          `${pineconeHost.startsWith("http") ? pineconeHost : `https://${pineconeHost}`}/describe_index_stats`,
          {
            method: "POST",
            headers: {
              "Api-Key": pineconeKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          }
        ).then((r) => ({ configured: true, ...r }))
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
  ])

  const serviceLatencies: {
    geminiMs?: number
    pineconeMs?: number
    cohereMs?: number
  } = {}

  if (geminiProbe.latencyMs !== null) serviceLatencies.geminiMs = geminiProbe.latencyMs
  if (pineconeProbe.latencyMs !== null) serviceLatencies.pineconeMs = pineconeProbe.latencyMs
  if (cohereProbe.latencyMs !== null) serviceLatencies.cohereMs = cohereProbe.latencyMs

  const measuredValues = Object.values(serviceLatencies)
  const hasAnyFailure =
    (geminiProbe.configured && !geminiProbe.ok) ||
    (pineconeProbe.configured && !pineconeProbe.ok) ||
    (cohereProbe.configured && !cohereProbe.ok)

  if (measuredValues.length > 0) {
    await recordUsageEvent({
      uid: guard.admin.uid,
      operation: "telemetry",
      requestId: `probe_${Date.now()}`,
      creditsConsumed: 0,
      source: "health_probe",
      status: hasAnyFailure ? "warning" : "success",
      hitl: false,
      latencyMs: Math.max(...measuredValues),
      serviceLatencies,
    }).catch(() => {})
  }

  return NextResponse.json({
    ok: true,
    probedAt: new Date().toISOString(),
    results: {
      gemini: geminiProbe,
      pinecone: pineconeProbe,
      cohere: cohereProbe,
    },
  })
}
