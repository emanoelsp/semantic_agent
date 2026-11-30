import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import {
  authenticateRequest,
  type SubscriptionPlanId,
  type UserProfile,
} from "@/lib/firebase/admin"
import { publishSystemLog } from "@/lib/system-logs-bus"

export interface OrganizationRateLimitPolicy {
  plan: SubscriptionPlanId
  spikeLimit: number
  spikeWindowMs: number
  burstLimit: number
  burstWindowMs: number
  hourlyLimit: number
  hourlyWindowMs: number
  maxConcurrent: number
}

export interface RateLimitWindowSnapshot {
  limit: number
  remaining: number
  resetInSeconds: number
  windowSeconds: number
}

export interface OrganizationRateLimitResult {
  allowed: boolean
  organizationId: string
  organizationKey: string
  organizationLabel: string
  plan: SubscriptionPlanId
  limit: number
  remaining: number
  resetInSeconds: number
  resetAtEpochSeconds: number
  windowSeconds: number
  breachedWindow: "spike" | "burst" | "hourly" | "concurrency" | "cooldown" | null
  spike: RateLimitWindowSnapshot
  burst: RateLimitWindowSnapshot
  hourly: RateLimitWindowSnapshot
  concurrency: {
    active: number
    limit: number
  }
  cooldownActive: boolean
}

export interface OrganizationRateLimitContext {
  user: UserProfile
  organizationId: string
  organizationKey: string
  organizationLabel: string
  rateLimit: OrganizationRateLimitResult
}

interface SlidingWindowEntry {
  spikeTimestamps: number[]
  burstTimestamps: number[]
  hourlyTimestamps: number[]
  violationTimestamps: number[]
  cooldownUntil: number
  activeRequests: Map<string, number>
  lastSeenAt: number
}

const SPIKE_WINDOW_MS = 10_000
const BURST_WINDOW_MS = 60_000
const HOURLY_WINDOW_MS = 3_600_000
const VIOLATION_WINDOW_MS = 60_000
const COOLDOWN_VIOLATION_THRESHOLD = 5
const BASE_COOLDOWN_MS = 15_000
const MAX_COOLDOWN_MS = 60_000
const IN_FLIGHT_LEASE_TTL_MS = 120_000
const MAX_TRACKED_ORGS = 10_000
const DEFAULT_MAX_BODY_BYTES = 32_768

const globalForRateLimit = globalThis as unknown as {
  __saOrgRateLimitStore?: Map<string, SlidingWindowEntry>
}

function getOrgRateLimitStore(): Map<string, SlidingWindowEntry> {
  if (!globalForRateLimit.__saOrgRateLimitStore) {
    globalForRateLimit.__saOrgRateLimitStore = new Map<string, SlidingWindowEntry>()
  }
  return globalForRateLimit.__saOrgRateLimitStore
}

function parsePositiveIntEnv(envName: string, fallback: number, min = 1, max = 10_000): number {
  const raw = process.env[envName]
  if (!raw) return fallback
  const parsed = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function normalizeOrgSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

/**
 * Resolves the per-organization rate limit policy based on the verified account plan.
 * Includes 10s spike smoothing, 60s burst, 1h sustained windows, and parallel concurrency caps.
 */
export function getOrganizationRateLimitPolicy(
  plan: SubscriptionPlanId
): OrganizationRateLimitPolicy {
  if (plan === "enterprise") {
    const burstLimit = parsePositiveIntEnv("ORCHESTRATOR_RATE_LIMIT_ENTERPRISE_RPM", 120)
    return {
      plan,
      spikeLimit: Math.min(burstLimit, Math.max(10, Math.ceil(burstLimit / 4))),
      spikeWindowMs: SPIKE_WINDOW_MS,
      burstLimit,
      burstWindowMs: BURST_WINDOW_MS,
      hourlyLimit: Math.max(burstLimit * 15, 2_000),
      hourlyWindowMs: HOURLY_WINDOW_MS,
      maxConcurrent: 20,
    }
  }
  if (plan === "pay_as_you_go") {
    const burstLimit = parsePositiveIntEnv("ORCHESTRATOR_RATE_LIMIT_PAYG_RPM", 30)
    return {
      plan,
      spikeLimit: Math.min(burstLimit, Math.max(5, Math.ceil(burstLimit / 3))),
      spikeWindowMs: SPIKE_WINDOW_MS,
      burstLimit,
      burstWindowMs: BURST_WINDOW_MS,
      hourlyLimit: Math.max(burstLimit * 10, 300),
      hourlyWindowMs: HOURLY_WINDOW_MS,
      maxConcurrent: 6,
    }
  }
  const burstLimit = parsePositiveIntEnv("ORCHESTRATOR_RATE_LIMIT_UNPAID_RPM", 10)
  return {
    plan: "unpaid",
    spikeLimit: Math.min(burstLimit, Math.max(2, Math.ceil(burstLimit / 2.5))),
    spikeWindowMs: SPIKE_WINDOW_MS,
    burstLimit,
    burstWindowMs: BURST_WINDOW_MS,
    hourlyLimit: Math.max(burstLimit * 4, 40),
    hourlyWindowMs: HOURLY_WINDOW_MS,
    maxConcurrent: 2,
  }
}

/**
 * Derives canonical organization ID strictly from the server-verified user profile.
 * Prioritizes explicit profile.organizationId, then normalized company slug, then uid.
 * Never trusts client-supplied organization headers.
 */
export function resolveOrganizationIdentity(user: UserProfile): {
  organizationId: string
  organizationKey: string
  organizationLabel: string
} {
  const explicitOrgId = (user.organizationId || "").trim()
  if (explicitOrgId) {
    const normalizedId = normalizeOrgSlug(explicitOrgId)
    if (normalizedId) {
      const label = (user.company || explicitOrgId).replace(/[\r\n]/g, " ").slice(0, 80)
      return {
        organizationId: normalizedId,
        organizationKey: `org:${normalizedId}`,
        organizationLabel: label,
      }
    }
  }

  const company = (user.company || "").trim()
  if (company) {
    const normalizedSlug = normalizeOrgSlug(company)
    if (normalizedSlug) {
      return {
        organizationId: normalizedSlug,
        organizationKey: `org:${normalizedSlug}`,
        organizationLabel: company.replace(/[\r\n]/g, " ").slice(0, 80),
      }
    }
  }

  return {
    organizationId: user.uid,
    organizationKey: `account:${user.uid}`,
    organizationLabel: (user.displayName || user.email || user.uid)
      .replace(/[\r\n]/g, " ")
      .slice(0, 80),
  }
}

function pruneStoreIfNeeded(store: Map<string, SlidingWindowEntry>, now: number): void {
  if (store.size < MAX_TRACKED_ORGS) return
  for (const [key, entry] of store.entries()) {
    if (now - entry.lastSeenAt > HOURLY_WINDOW_MS && entry.activeRequests.size === 0) {
      store.delete(key)
    }
  }
  if (store.size >= MAX_TRACKED_ORGS) {
    const excess = store.size - Math.floor(MAX_TRACKED_ORGS * 0.85)
    let removed = 0
    for (const key of store.keys()) {
      store.delete(key)
      removed += 1
      if (removed >= excess) break
    }
  }
}

function pruneExpiredLeases(activeRequests: Map<string, number>, now: number): void {
  for (const [leaseId, expiresAt] of activeRequests.entries()) {
    if (expiresAt <= now) {
      activeRequests.delete(leaseId)
    }
  }
}

/**
 * Verifies same-origin for browser cookie-authenticated mutating requests when
 * an Origin header is supplied (non-browser API-key/Bearer clients bypass this).
 */
function isValidCookieOrigin(request: NextRequest): boolean {
  const hasTokenAuth =
    Boolean(request.headers.get("x-api-key")?.trim()) ||
    Boolean(request.headers.get("authorization")?.trim().startsWith("Bearer "))
  if (hasTokenAuth) return true

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase()
  if (secFetchSite === "cross-site") return false

  const origin = request.headers.get("origin")?.trim()
  if (!origin) return true

  const expectedHost = (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    ""
  )
    .split(",")[0]
    ?.trim()
    .toLowerCase()
  if (!expectedHost) return true

  try {
    const parsedOrigin = new URL(origin)
    return parsedOrigin.host.toLowerCase() === expectedHost
  } catch {
    return false
  }
}

interface OrganizationLimitCheckInternal {
  result: OrganizationRateLimitResult
  releaseLease: () => void
}

function normalizeEntry(existing: SlidingWindowEntry | undefined, now: number): SlidingWindowEntry {
  const entry: SlidingWindowEntry = existing ?? {
    spikeTimestamps: [],
    burstTimestamps: [],
    hourlyTimestamps: [],
    violationTimestamps: [],
    cooldownUntil: 0,
    activeRequests: new Map<string, number>(),
    lastSeenAt: now,
  }
  if (!Array.isArray(entry.spikeTimestamps)) entry.spikeTimestamps = []
  if (!Array.isArray(entry.burstTimestamps)) entry.burstTimestamps = []
  if (!Array.isArray(entry.hourlyTimestamps)) entry.hourlyTimestamps = []
  if (!Array.isArray(entry.violationTimestamps)) entry.violationTimestamps = []
  if (typeof entry.cooldownUntil !== "number" || !Number.isFinite(entry.cooldownUntil)) {
    entry.cooldownUntil = 0
  }
  if (!(entry.activeRequests instanceof Map)) {
    entry.activeRequests = new Map<string, number>()
  }
  return entry
}

function acquireOrganizationRateLimit(
  user: UserProfile,
  endpoint: string = "orchestrator"
): OrganizationLimitCheckInternal {
  const now = Date.now()
  const store = getOrgRateLimitStore()
  pruneStoreIfNeeded(store, now)

  const { organizationId, organizationKey, organizationLabel } = resolveOrganizationIdentity(user)
  const policy = getOrganizationRateLimitPolicy(user.plan)
  const bucketKey = `${endpoint}:${organizationKey}`

  const entry = normalizeEntry(store.get(bucketKey), now)

  entry.spikeTimestamps = entry.spikeTimestamps.filter((ts) => now - ts < policy.spikeWindowMs)
  entry.burstTimestamps = entry.burstTimestamps.filter((ts) => now - ts < policy.burstWindowMs)
  entry.hourlyTimestamps = entry.hourlyTimestamps.filter((ts) => now - ts < policy.hourlyWindowMs)
  entry.violationTimestamps = entry.violationTimestamps.filter(
    (ts) => now - ts < VIOLATION_WINDOW_MS
  )
  pruneExpiredLeases(entry.activeRequests, now)
  entry.lastSeenAt = now

  const cooldownActive = entry.cooldownUntil > now
  const spikeExceeded = entry.spikeTimestamps.length >= policy.spikeLimit
  const burstExceeded = entry.burstTimestamps.length >= policy.burstLimit
  const hourlyExceeded = entry.hourlyTimestamps.length >= policy.hourlyLimit
  const concurrencyExceeded = entry.activeRequests.size >= policy.maxConcurrent

  const oldestSpike = entry.spikeTimestamps[0] ?? now
  const oldestBurst = entry.burstTimestamps[0] ?? now
  const oldestHourly = entry.hourlyTimestamps[0] ?? now
  const spikeResetSec = Math.max(
    1,
    Math.ceil((policy.spikeWindowMs - (now - oldestSpike)) / 1000)
  )
  const burstResetSec = Math.max(
    1,
    Math.ceil((policy.burstWindowMs - (now - oldestBurst)) / 1000)
  )
  const hourlyResetSec = Math.max(
    1,
    Math.ceil((policy.hourlyWindowMs - (now - oldestHourly)) / 1000)
  )

  if (cooldownActive || hourlyExceeded || burstExceeded || spikeExceeded || concurrencyExceeded) {
    entry.violationTimestamps.push(now)

    let effectiveCooldownUntil = entry.cooldownUntil
    if (!cooldownActive && entry.violationTimestamps.length >= COOLDOWN_VIOLATION_THRESHOLD) {
      const escalationSteps = Math.max(
        0,
        Math.floor((entry.violationTimestamps.length - COOLDOWN_VIOLATION_THRESHOLD) / 3)
      )
      const cooldownDurationMs = Math.min(
        MAX_COOLDOWN_MS,
        BASE_COOLDOWN_MS * Math.pow(2, escalationSteps)
      )
      effectiveCooldownUntil = now + cooldownDurationMs
      entry.cooldownUntil = effectiveCooldownUntil
    }

    const isCooldownBreach = effectiveCooldownUntil > now
    const cooldownResetSec = isCooldownBreach
      ? Math.max(1, Math.ceil((effectiveCooldownUntil - now) / 1000))
      : 0

    const breachedWindow: "spike" | "burst" | "hourly" | "concurrency" | "cooldown" =
      isCooldownBreach
        ? "cooldown"
        : hourlyExceeded
          ? "hourly"
          : burstExceeded
            ? "burst"
            : spikeExceeded
              ? "spike"
              : "concurrency"

    const activeLimit =
      breachedWindow === "cooldown"
        ? policy.spikeLimit
        : breachedWindow === "hourly"
          ? policy.hourlyLimit
          : breachedWindow === "burst"
            ? policy.burstLimit
            : breachedWindow === "spike"
              ? policy.spikeLimit
              : policy.maxConcurrent
    const activeResetSec =
      breachedWindow === "cooldown"
        ? cooldownResetSec
        : breachedWindow === "hourly"
          ? hourlyResetSec
          : breachedWindow === "burst"
            ? burstResetSec
            : breachedWindow === "spike"
              ? spikeResetSec
              : 5
    const activeWindowSec =
      breachedWindow === "cooldown"
        ? cooldownResetSec
        : breachedWindow === "hourly"
          ? Math.ceil(policy.hourlyWindowMs / 1000)
          : breachedWindow === "burst"
            ? Math.ceil(policy.burstWindowMs / 1000)
            : breachedWindow === "spike"
              ? Math.ceil(policy.spikeWindowMs / 1000)
              : 5

    store.set(bucketKey, entry)

    return {
      releaseLease: () => {},
      result: {
        allowed: false,
        organizationId,
        organizationKey,
        organizationLabel,
        plan: policy.plan,
        limit: activeLimit,
        remaining: 0,
        resetInSeconds: activeResetSec,
        resetAtEpochSeconds: Math.ceil(now / 1000) + activeResetSec,
        windowSeconds: activeWindowSec,
        breachedWindow,
        cooldownActive: isCooldownBreach,
        spike: {
          limit: policy.spikeLimit,
          remaining: Math.max(0, policy.spikeLimit - entry.spikeTimestamps.length),
          resetInSeconds: spikeResetSec,
          windowSeconds: Math.ceil(policy.spikeWindowMs / 1000),
        },
        burst: {
          limit: policy.burstLimit,
          remaining: Math.max(0, policy.burstLimit - entry.burstTimestamps.length),
          resetInSeconds: burstResetSec,
          windowSeconds: Math.ceil(policy.burstWindowMs / 1000),
        },
        hourly: {
          limit: policy.hourlyLimit,
          remaining: Math.max(0, policy.hourlyLimit - entry.hourlyTimestamps.length),
          resetInSeconds: hourlyResetSec,
          windowSeconds: Math.ceil(policy.hourlyWindowMs / 1000),
        },
        concurrency: {
          active: entry.activeRequests.size,
          limit: policy.maxConcurrent,
        },
      },
    }
  }

  const leaseId = crypto.randomUUID()
  entry.spikeTimestamps.push(now)
  entry.burstTimestamps.push(now)
  entry.hourlyTimestamps.push(now)
  entry.activeRequests.set(leaseId, now + IN_FLIGHT_LEASE_TTL_MS)
  store.set(bucketKey, entry)

  let released = false
  const releaseLease = () => {
    if (released) return
    released = true
    const current = store.get(bucketKey)
    current?.activeRequests.delete(leaseId)
  }

  const spikeRemaining = Math.max(0, policy.spikeLimit - entry.spikeTimestamps.length)
  const burstRemaining = Math.max(0, policy.burstLimit - entry.burstTimestamps.length)
  const hourlyRemaining = Math.max(0, policy.hourlyLimit - entry.hourlyTimestamps.length)

  return {
    releaseLease,
    result: {
      allowed: true,
      organizationId,
      organizationKey,
      organizationLabel,
      plan: policy.plan,
      limit: policy.burstLimit,
      remaining: burstRemaining,
      resetInSeconds: burstResetSec,
      resetAtEpochSeconds: Math.ceil(now / 1000) + burstResetSec,
      windowSeconds: Math.ceil(policy.burstWindowMs / 1000),
      breachedWindow: null,
      cooldownActive: false,
      spike: {
        limit: policy.spikeLimit,
        remaining: spikeRemaining,
        resetInSeconds: spikeResetSec,
        windowSeconds: Math.ceil(policy.spikeWindowMs / 1000),
      },
      burst: {
        limit: policy.burstLimit,
        remaining: burstRemaining,
        resetInSeconds: burstResetSec,
        windowSeconds: Math.ceil(policy.burstWindowMs / 1000),
      },
      hourly: {
        limit: policy.hourlyLimit,
        remaining: hourlyRemaining,
        resetInSeconds: hourlyResetSec,
        windowSeconds: Math.ceil(policy.hourlyWindowMs / 1000),
      },
      concurrency: {
        active: entry.activeRequests.size,
        limit: policy.maxConcurrent,
      },
    },
  }
}

/**
 * Inspects the current rate-limit snapshot for an organization without consuming
 * a request slot or opening an in-flight concurrency lease.
 */
export function getOrganizationRateLimitSnapshot(
  user: UserProfile,
  endpoint: string = "orchestrator"
): OrganizationRateLimitResult {
  const now = Date.now()
  const store = getOrgRateLimitStore()
  const { organizationId, organizationKey, organizationLabel } = resolveOrganizationIdentity(user)
  const policy = getOrganizationRateLimitPolicy(user.plan)
  const bucketKey = `${endpoint}:${organizationKey}`
  const entry = normalizeEntry(store.get(bucketKey), now)

  const spikeTimestamps = entry.spikeTimestamps.filter((ts) => now - ts < policy.spikeWindowMs)
  const burstTimestamps = entry.burstTimestamps.filter((ts) => now - ts < policy.burstWindowMs)
  const hourlyTimestamps = entry.hourlyTimestamps.filter((ts) => now - ts < policy.hourlyWindowMs)
  pruneExpiredLeases(entry.activeRequests, now)

  const oldestSpike = spikeTimestamps[0] ?? now
  const oldestBurst = burstTimestamps[0] ?? now
  const oldestHourly = hourlyTimestamps[0] ?? now
  const spikeResetSec = Math.max(1, Math.ceil((policy.spikeWindowMs - (now - oldestSpike)) / 1000))
  const burstResetSec = Math.max(1, Math.ceil((policy.burstWindowMs - (now - oldestBurst)) / 1000))
  const hourlyResetSec = Math.max(
    1,
    Math.ceil((policy.hourlyWindowMs - (now - oldestHourly)) / 1000)
  )
  const cooldownActive = entry.cooldownUntil > now
  const cooldownResetSec = cooldownActive
    ? Math.max(1, Math.ceil((entry.cooldownUntil - now) / 1000))
    : 0

  const burstRemaining = Math.max(0, policy.burstLimit - burstTimestamps.length)
  const allowed =
    !cooldownActive &&
    spikeTimestamps.length < policy.spikeLimit &&
    burstTimestamps.length < policy.burstLimit &&
    hourlyTimestamps.length < policy.hourlyLimit &&
    entry.activeRequests.size < policy.maxConcurrent

  return {
    allowed,
    organizationId,
    organizationKey,
    organizationLabel,
    plan: policy.plan,
    limit: policy.burstLimit,
    remaining: cooldownActive ? 0 : burstRemaining,
    resetInSeconds: cooldownActive ? cooldownResetSec : burstResetSec,
    resetAtEpochSeconds: Math.ceil(now / 1000) + (cooldownActive ? cooldownResetSec : burstResetSec),
    windowSeconds: Math.ceil(policy.burstWindowMs / 1000),
    breachedWindow: cooldownActive ? "cooldown" : null,
    cooldownActive,
    spike: {
      limit: policy.spikeLimit,
      remaining: Math.max(0, policy.spikeLimit - spikeTimestamps.length),
      resetInSeconds: spikeResetSec,
      windowSeconds: Math.ceil(policy.spikeWindowMs / 1000),
    },
    burst: {
      limit: policy.burstLimit,
      remaining: burstRemaining,
      resetInSeconds: burstResetSec,
      windowSeconds: Math.ceil(policy.burstWindowMs / 1000),
    },
    hourly: {
      limit: policy.hourlyLimit,
      remaining: Math.max(0, policy.hourlyLimit - hourlyTimestamps.length),
      resetInSeconds: hourlyResetSec,
      windowSeconds: Math.ceil(policy.hourlyWindowMs / 1000),
    },
    concurrency: {
      active: entry.activeRequests.size,
      limit: policy.maxConcurrent,
    },
  }
}

/**
 * Enforces multi-window (10s spike + 60s burst + 1h sustained + adaptive cooldown)
 * rate limits scoped to a verified organization ID across all accounts in that organization.
 */
export function checkOrganizationRateLimit(
  user: UserProfile,
  endpoint: string = "orchestrator"
): OrganizationRateLimitResult {
  const { result, releaseLease } = acquireOrganizationRateLimit(user, endpoint)
  releaseLease()
  return result
}

export function buildRateLimitHeaders(result: OrganizationRateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Scope": "organization",
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(result.resetAtEpochSeconds),
    "X-RateLimit-Policy": `${result.spike.limit};w=${result.spike.windowSeconds}, ${result.burst.limit};w=${result.burst.windowSeconds}, ${result.hourly.limit};w=${result.hourly.windowSeconds}`,
  }
  if (!result.allowed) {
    headers["Retry-After"] = String(result.resetInSeconds)
  }
  return headers
}

/**
 * Wraps a streaming Response body so the organization's in-flight concurrency
 * lease is released cleanly when the stream completes, errors, or disconnects.
 */
function attachStreamRelease(
  body: ReadableStream<Uint8Array>,
  releaseLease: () => void
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          releaseLease()
          controller.close()
          return
        }
        controller.enqueue(value)
      } catch (err) {
        releaseLease()
        controller.error(err)
      }
    },
    async cancel(reason) {
      releaseLease()
      try {
        await reader.cancel(reason)
      } catch {
        // Reader already closed
      }
    },
  })
}

/**
 * Composable Next.js App Router middleware enforcing payload bounds, verified
 * authentication, same-origin cookie protection, and per-organization spike,
 * burst, hourly, and concurrency limits before handler execution.
 */
export function withOrganizationRateLimit(
  handler: (
    request: NextRequest,
    context: OrganizationRateLimitContext
  ) => Promise<Response>,
  options?: { endpoint?: string; maxBodyBytes?: number }
): (request: NextRequest) => Promise<Response> {
  const endpoint = options?.endpoint || "orchestrator"
  const maxBodyBytes = options?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES

  return async function rateLimitedRouteHandler(request: NextRequest): Promise<Response> {
    const contentLengthHeader = request.headers.get("content-length")
    if (contentLengthHeader) {
      const declaredBytes = Number.parseInt(contentLengthHeader, 10)
      if (Number.isFinite(declaredBytes) && declaredBytes > maxBodyBytes) {
        return NextResponse.json(
          {
            error: `Payload excede o limite máximo permitido (${Math.round(maxBodyBytes / 1024)} KB).`,
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 }
        )
      }
    }

    if (!isValidCookieOrigin(request)) {
      return NextResponse.json(
        {
          error: "Origem da requisição não autorizada para autenticação via sessão.",
          code: "INVALID_ORIGIN",
        },
        { status: 403 }
      )
    }

    const auth = await authenticateRequest(request)
    if (!auth.authenticated || !auth.user) {
      const status = auth.statusCode || 401
      const msg =
        auth.error ||
        "Autenticação obrigatória. Crie sua conta e faça login (ou envie sua chave x-api-key) para utilizar o Agente Semântico."
      return NextResponse.json(
        { error: msg, code: status === 403 ? "ACCOUNT_SUSPENDED" : "AUTH_REQUIRED" },
        { status }
      )
    }

    const { result: rateLimit, releaseLease } = acquireOrganizationRateLimit(auth.user, endpoint)
    const rateHeaders = buildRateLimitHeaders(rateLimit)

    if (!rateLimit.allowed) {
      const errorMsg =
        rateLimit.breachedWindow === "cooldown"
          ? `Proteção contra picos ativada para a organização "${rateLimit.organizationLabel}" após múltiplas violações consecutivas. Aguarde ${rateLimit.resetInSeconds}s antes de enviar novas requisições.`
          : rateLimit.breachedWindow === "concurrency"
            ? `Limite de requisições simultâneas da organização "${rateLimit.organizationLabel}" atingido (${rateLimit.concurrency.limit} em paralelo no plano ${rateLimit.plan}). Aguarde ${rateLimit.resetInSeconds}s.`
            : rateLimit.breachedWindow === "spike"
              ? `Pico de requisições da organização "${rateLimit.organizationLabel}" bloqueado (${rateLimit.limit} req em ${rateLimit.windowSeconds}s no plano ${rateLimit.plan}). Aguarde ${rateLimit.resetInSeconds}s.`
              : `Limite de requisições da organização "${rateLimit.organizationLabel}" excedido (${rateLimit.limit} req ${rateLimit.breachedWindow === "hourly" ? "por hora" : "por minuto"} no plano ${rateLimit.plan}). Tente novamente em ${rateLimit.resetInSeconds}s.`

      publishSystemLog({
        id: `ratelimit-${crypto.randomUUID()}`,
        timestamp: new Date().toISOString(),
        severity: "warn",
        source: "orchestrator",
        stage: "request",
        title:
          rateLimit.breachedWindow === "cooldown"
            ? "Cooldown adaptativo por organização ativado"
            : "Rate limit por organização atingido",
        detail: errorMsg,
        actorEmail: auth.user.email,
        meta: {
          organizationId: rateLimit.organizationId,
          organizationKey: rateLimit.organizationKey,
          plan: rateLimit.plan,
          breachedWindow: rateLimit.breachedWindow ?? "burst",
          cooldownActive: rateLimit.cooldownActive,
          limit: rateLimit.limit,
          windowSeconds: rateLimit.windowSeconds,
          resetInSeconds: rateLimit.resetInSeconds,
        },
      })

      return NextResponse.json(
        {
          error: errorMsg,
          code: "ORG_RATE_LIMITED",
          organizationId: rateLimit.organizationId,
          organization: rateLimit.organizationLabel,
          plan: rateLimit.plan,
          breachedWindow: rateLimit.breachedWindow,
          cooldownActive: rateLimit.cooldownActive,
          limit: rateLimit.limit,
          remaining: 0,
          resetInSeconds: rateLimit.resetInSeconds,
          windowSeconds: rateLimit.windowSeconds,
        },
        { status: 429, headers: rateHeaders }
      )
    }

    let response: Response
    try {
      response = await handler(request, {
        user: auth.user,
        organizationId: rateLimit.organizationId,
        organizationKey: rateLimit.organizationKey,
        organizationLabel: rateLimit.organizationLabel,
        rateLimit,
      })
    } catch (err) {
      releaseLease()
      throw err
    }

    const nextHeaders = new Headers(response.headers)
    for (const [key, value] of Object.entries(rateHeaders)) {
      nextHeaders.set(key, value)
    }

    const contentType = nextHeaders.get("content-type") ?? ""
    if (contentType.includes("text/event-stream") && response.body) {
      const trackedBody = attachStreamRelease(response.body, releaseLease)
      return new Response(trackedBody, {
        status: response.status,
        statusText: response.statusText,
        headers: nextHeaders,
      })
    }

    releaseLease()
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: nextHeaders,
    })
  }
}
