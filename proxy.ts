import { NextRequest, NextResponse } from "next/server"
import crypto from "crypto"

interface PerimeterBucket {
  timestamps: number[]
  lastSeenAt: number
}

const PERIMETER_WINDOW_MS = 60_000
const UNAUTH_IP_RPM = 60
const AUTH_CREDENTIAL_RPM = 180
const MAX_PERIMETER_BUCKETS = 10_000

const SPOOFABLE_ORG_HEADERS = [
  "x-organization-id",
  "x-org-id",
  "x-verified-org",
  "x-ratelimit-bypass",
]

const globalForPerimeter = globalThis as unknown as {
  __saPerimeterRateLimitStore?: Map<string, PerimeterBucket>
}

function getPerimeterStore(): Map<string, PerimeterBucket> {
  if (!globalForPerimeter.__saPerimeterRateLimitStore) {
    globalForPerimeter.__saPerimeterRateLimitStore = new Map<string, PerimeterBucket>()
  }
  return globalForPerimeter.__saPerimeterRateLimitStore
}

function extractClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for")
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim()
    if (first) return first.slice(0, 64)
  }
  const realIp = request.headers.get("x-real-ip")?.trim()
  if (realIp) return realIp.slice(0, 64)
  return "local-client"
}

function hashToken(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 24)
}

function resolvePerimeterKey(request: NextRequest): { key: string; limit: number } {
  const apiKey = request.headers.get("x-api-key")?.trim()
  if (apiKey) {
    return { key: `cred:apikey:${hashToken(apiKey)}`, limit: AUTH_CREDENTIAL_RPM }
  }

  const authHeader = request.headers.get("authorization")?.trim() || ""
  if (authHeader.startsWith("Bearer ") && authHeader.length > 16) {
    return {
      key: `cred:bearer:${hashToken(authHeader.slice(7).trim())}`,
      limit: AUTH_CREDENTIAL_RPM,
    }
  }

  const sessionCookie = request.cookies.get("sa_session")?.value?.trim()
  if (sessionCookie) {
    return { key: `cred:session:${hashToken(sessionCookie)}`, limit: AUTH_CREDENTIAL_RPM }
  }

  return { key: `ip:${extractClientIp(request)}`, limit: UNAUTH_IP_RPM }
}

/**
 * Next.js 16 perimeter request proxy for /api/orchestrator:
 * 1. Strips spoofable organization/rate-limit headers before requests reach the route handler.
 * 2. Stops volumetric flooding early before JSON parsing or database lookups.
 * Per-organization tiered limits are then enforced authoritatively inside the route middleware.
 */
export function proxy(request: NextRequest) {
  const now = Date.now()
  const store = getPerimeterStore()

  if (store.size >= MAX_PERIMETER_BUCKETS) {
    for (const [key, entry] of store.entries()) {
      if (now - entry.lastSeenAt > PERIMETER_WINDOW_MS) {
        store.delete(key)
      }
    }
    if (store.size >= MAX_PERIMETER_BUCKETS) {
      const oldestKey = store.keys().next().value
      if (oldestKey) store.delete(oldestKey)
    }
  }

  const { key, limit } = resolvePerimeterKey(request)
  const bucket: PerimeterBucket = store.get(key) ?? { timestamps: [], lastSeenAt: now }
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < PERIMETER_WINDOW_MS)
  bucket.lastSeenAt = now

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] ?? now
    const resetInSeconds = Math.max(1, Math.ceil((PERIMETER_WINDOW_MS - (now - oldest)) / 1000))
    const resetEpoch = Math.ceil(now / 1000) + resetInSeconds
    store.set(key, bucket)

    return NextResponse.json(
      {
        error: `Muitas requisições detectadas no endpoint do orquestrador. Aguarde ${resetInSeconds}s.`,
        code: "PERIMETER_RATE_LIMITED",
        limit,
        remaining: 0,
        resetInSeconds,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(resetInSeconds),
          "X-RateLimit-Scope": "perimeter",
          "X-RateLimit-Limit": String(limit),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(resetEpoch),
        },
      }
    )
  }

  bucket.timestamps.push(now)
  store.set(key, bucket)

  const sanitizedHeaders = new Headers(request.headers)
  for (const headerName of SPOOFABLE_ORG_HEADERS) {
    sanitizedHeaders.delete(headerName)
  }

  return NextResponse.next({
    request: {
      headers: sanitizedHeaders,
    },
  })
}

export const config = {
  matcher: ["/api/orchestrator/:path*"],
}
