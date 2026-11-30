import { NextRequest, NextResponse } from "next/server"
import { requireAdmin } from "@/lib/admin-auth"
import {
  getAdminAlertSettings,
  getAdminCreditThresholds,
  isFirebaseAdminConfigured,
  listAllAssetPackages,
  listAllBudgetAlerts,
  listAllHitlReviews,
  listAllPaymentTransactions,
  listAllUsageEvents,
  listAllUsers,
  type SubscriptionPlanId,
} from "@/lib/firebase/admin"

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const [
    users,
    hitlReviews,
    payments,
    usageEvents,
    budgetAlerts,
    assets,
    alertSettings,
    creditThresholds,
  ] = await Promise.all([
    listAllUsers(),
    listAllHitlReviews(),
    listAllPaymentTransactions(),
    listAllUsageEvents(1000),
    listAllBudgetAlerts(100),
    listAllAssetPackages(100),
    getAdminAlertSettings(),
    getAdminCreditThresholds(),
  ])

  const userMap = new Map(users.map((u) => [u.uid, u]))

  const totalUsers = users.length
  const activePaidUsers = users.filter((u) => u.hasPaidAccess && u.status !== "suspended").length
  const suspendedUsers = users.filter((u) => u.status === "suspended").length
  const adminUsers = users.filter((u) => u.role === "admin").length
  const totalCreditsInCirculation = users.reduce((sum, u) => sum + u.creditsBalance, 0)
  const totalEdgeQuotaInCirculation = users.reduce((sum, u) => sum + u.edgeTelemetryQuota, 0)

  const approvedPayments = payments.filter((p) => p.status === "approved")
  const pendingPayments = payments.filter((p) => p.status === "pending")
  const totalRevenueBRL = approvedPayments.reduce((sum, p) => sum + p.amountBRL, 0)

  const pendingHitl = hitlReviews.filter((h) => h.status === "pending").length
  const approvedHitl = hitlReviews.filter((h) => h.status === "approved").length
  const rejectedHitl = hitlReviews.filter((h) => h.status === "rejected").length

  const operationBreakdown = {
    mapping: usageEvents.filter((e) => e.operation === "mapping").length,
    datasheet: usageEvents.filter((e) => e.operation === "datasheet").length,
    aasx: usageEvents.filter((e) => e.operation === "aasx").length,
    telemetry: usageEvents.filter((e) => e.operation === "telemetry").length,
  }

  const avgLatencyMs =
    usageEvents.length > 0
      ? Math.round(usageEvents.reduce((sum, e) => sum + (e.latencyMs || 0), 0) / usageEvents.length)
      : 0

  const integrations = [
    {
      key: "gemini",
      name: "Google Gemini AI",
      configured: Boolean(process.env.GEMINI_API_KEY),
      purpose: "Raciocínio semântico e extração de datasheets",
    },
    {
      key: "pinecone",
      name: "Pinecone Vector DB",
      configured: Boolean(process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_HOST),
      purpose: "Recuperação RAG de ontologia ECLASS 14.0",
    },
    {
      key: "cohere",
      name: "Cohere Rerank",
      configured: Boolean(process.env.COHERE_API_KEY),
      purpose: "Reordenação de candidatos semânticos",
    },
    {
      key: "resend",
      name: "Resend E-mail",
      configured: Boolean(process.env.RESEND_API_KEY && process.env.ALERT_EMAIL_FROM),
      purpose: "Alertas de orçamento 80% / 90% / 100%",
    },
    {
      key: "mercadopago",
      name: "Mercado Pago",
      configured: Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN),
      purpose: "Faturamento Pay-as-you-go PIX e Cartão",
    },
    {
      key: "firebase",
      name: "Firebase Firestore / Storage",
      configured: isFirebaseAdminConfigured(),
      purpose: "Persistência distribuída e artefatos AASX",
    },
  ]

  const enrichedUsage = usageEvents.slice(0, 120).map((evt) => {
    const owner = userMap.get(evt.uid)
    return {
      ...evt,
      userEmail: owner?.email ?? evt.uid,
      userCompany: owner?.company ?? "—",
    }
  })

  const enrichedAlerts = budgetAlerts.slice(0, 80).map((alert) => {
    const owner = userMap.get(alert.uid)
    return {
      ...alert,
      userEmail: owner?.email ?? alert.recipientEmail,
      userCompany: owner?.company ?? "—",
    }
  })

  // Queue Health metrics (real-time counts, average time-in-queue, failed tasks)
  const nowMs = Date.now()
  const last24hCutoff = nowMs - 24 * 60 * 60 * 1000

  const pendingHitlItems = hitlReviews.filter((h) => h.status === "pending")
  const pendingWaitMsList: number[] = [
    ...pendingHitlItems.map((item) => Math.max(0, nowMs - Date.parse(item.createdAt))),
    ...pendingPayments.map((tx) => Math.max(0, nowMs - Date.parse(tx.createdAt))),
  ].filter((ms) => Number.isFinite(ms))

  const resolvedHitlWaitMsList: number[] = hitlReviews
    .filter((h) => h.status !== "pending" && h.reviewedAt)
    .map((h) => Math.max(0, Date.parse(h.reviewedAt!) - Date.parse(h.createdAt)))
    .filter((ms) => Number.isFinite(ms))

  const avgPendingWaitMs =
    pendingWaitMsList.length > 0
      ? Math.round(pendingWaitMsList.reduce((sum, ms) => sum + ms, 0) / pendingWaitMsList.length)
      : null

  const avgResolutionWaitMs =
    resolvedHitlWaitMsList.length > 0
      ? Math.round(
          resolvedHitlWaitMsList.reduce((sum, ms) => sum + ms, 0) / resolvedHitlWaitMsList.length
        )
      : null

  const oldestPendingAgeMs =
    pendingWaitMsList.length > 0 ? Math.max(...pendingWaitMsList) : 0

  const avgTimeInQueueMs = avgPendingWaitMs ?? avgResolutionWaitMs ?? avgLatencyMs
  const timeInQueueBasis: "pending" | "resolved" | "latency" =
    avgPendingWaitMs !== null
      ? "pending"
      : avgResolutionWaitMs !== null
        ? "resolved"
        : "latency"

  const recentProcessedLast24h = usageEvents.filter((evt) => {
    const ts = Date.parse(evt.createdAt)
    return Number.isFinite(ts) && ts >= last24hCutoff
  }).length

  const failedUsageTasks = usageEvents
    .filter((evt) => evt.status === "error")
    .map((evt) => {
      const owner = userMap.get(evt.uid)
      return {
        id: evt.id,
        type: "pipeline_error" as const,
        operation: evt.operation.toUpperCase(),
        title: `Falha no pipeline ${evt.operation.toUpperCase()}`,
        detail: `Requisição ${evt.requestId} encerrada com erro após ${evt.latencyMs}ms.`,
        userEmail: owner?.email ?? evt.uid,
        userCompany: owner?.company ?? "—",
        createdAt: evt.createdAt,
        targetTab: "telemetry" as const,
      }
    })

  const failedAlertTasks = budgetAlerts
    .filter((alert) => alert.emailStatus === "failed")
    .map((alert) => {
      const owner = userMap.get(alert.uid)
      return {
        id: alert.id,
        type: "alert_delivery_error" as const,
        operation: "RESEND",
        title: `Falha ao enviar alerta de orçamento (${alert.thresholdPercent}%)`,
        detail:
          alert.emailError ||
          `Entrega de e-mail para ${alert.recipientEmail} falhou no ciclo ${alert.monthLabel}.`,
        userEmail: owner?.email ?? alert.recipientEmail,
        userCompany: owner?.company ?? "—",
        createdAt: alert.createdAt,
        targetTab: "telemetry" as const,
      }
    })

  const failedTasks = [...failedUsageTasks, ...failedAlertTasks]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 15)

  const totalFailedCount = failedUsageTasks.length + failedAlertTasks.length
  const activeQueueCount = pendingHitl + pendingPayments.length

  const healthStatus: "healthy" | "degraded" | "critical" =
    totalFailedCount > 0 || oldestPendingAgeMs > 24 * 60 * 60 * 1000
      ? "critical"
      : pendingHitl >= alertSettings.maxPendingHitlQueue ||
          pendingPayments.length >= 3 ||
          avgLatencyMs > alertSettings.maxAvgLatencyMs
        ? "degraded"
        : "healthy"

  // System Health API latency trends (Gemini, Pinecone, Cohere)
  const chronologicalEvents = [...usageEvents]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-48)

  const latencySeries = chronologicalEvents
    .map((evt) => {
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

      const geminiVal = inferredGemini !== null ? Math.round(inferredGemini) : null
      const pineconeVal = explicitPinecone !== undefined ? Math.round(explicitPinecone) : null
      const cohereVal = explicitCohere !== undefined ? Math.round(explicitCohere) : null

      if (geminiVal === null && pineconeVal === null && cohereVal === null) {
        return null
      }

      const d = new Date(evt.createdAt)
      const label = Number.isNaN(d.getTime())
        ? evt.createdAt.slice(11, 16)
        : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })

      return {
        id: evt.id,
        timestamp: evt.createdAt,
        label,
        operation: evt.operation,
        geminiMs: geminiVal,
        pineconeMs: pineconeVal,
        cohereMs: cohereVal,
      }
    })
    .filter((pt): pt is NonNullable<typeof pt> => pt !== null)

  function buildServiceMetric(params: {
    key: "gemini" | "pinecone" | "cohere"
    name: string
    configured: boolean
    thresholdMs: number
    values: number[]
  }) {
    const { key, name, configured, thresholdMs, values } = params
    const samplesCount = values.length
    if (samplesCount === 0) {
      return {
        key,
        name,
        configured,
        thresholdMs,
        samplesCount: 0,
        avgMs: null as number | null,
        p95Ms: null as number | null,
        latestMs: null as number | null,
        deltaPercent: null as number | null,
        status: (configured ? "idle" : "unconfigured") as
          | "healthy"
          | "degraded"
          | "critical"
          | "unconfigured"
          | "idle",
      }
    }

    const avgMs = Math.round(values.reduce((s, v) => s + v, 0) / samplesCount)
    const sorted = [...values].sort((a, b) => a - b)
    const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))
    const p95Ms = sorted[p95Index]!
    const latestMs = values[values.length - 1]!

    let deltaPercent: number | null = null
    if (samplesCount >= 4) {
      const mid = Math.floor(samplesCount / 2)
      const earlier = values.slice(0, mid)
      const recent = values.slice(mid)
      const earlierAvg = earlier.reduce((s, v) => s + v, 0) / earlier.length
      const recentAvg = recent.reduce((s, v) => s + v, 0) / recent.length
      if (earlierAvg > 0) {
        deltaPercent = Math.round(((recentAvg - earlierAvg) / earlierAvg) * 100)
      }
    }

    const status: "healthy" | "degraded" | "critical" | "unconfigured" | "idle" =
      p95Ms >= thresholdMs * 1.5 || latestMs >= thresholdMs * 1.6
        ? "critical"
        : p95Ms >= thresholdMs || latestMs >= thresholdMs || (deltaPercent !== null && deltaPercent >= 25)
          ? "degraded"
          : "healthy"

    return {
      key,
      name,
      configured,
      thresholdMs,
      samplesCount,
      avgMs,
      p95Ms,
      latestMs,
      deltaPercent,
      status,
    }
  }

  const geminiValues = latencySeries
    .map((p) => p.geminiMs)
    .filter((v): v is number => v !== null)
  const pineconeValues = latencySeries
    .map((p) => p.pineconeMs)
    .filter((v): v is number => v !== null)
  const cohereValues = latencySeries
    .map((p) => p.cohereMs)
    .filter((v): v is number => v !== null)

  const systemServices = [
    buildServiceMetric({
      key: "gemini",
      name: "Google Gemini",
      configured: Boolean(process.env.GEMINI_API_KEY),
      thresholdMs: 2500,
      values: geminiValues,
    }),
    buildServiceMetric({
      key: "pinecone",
      name: "Pinecone Vector DB",
      configured: Boolean(process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_HOST),
      thresholdMs: 600,
      values: pineconeValues,
    }),
    buildServiceMetric({
      key: "cohere",
      name: "Cohere Rerank",
      configured: Boolean(process.env.COHERE_API_KEY),
      thresholdMs: 800,
      values: cohereValues,
    }),
  ]

  const degradationAlerts = systemServices
    .filter((svc) => svc.status === "degraded" || svc.status === "critical")
    .map((svc) => ({
      serviceKey: svc.key,
      serviceName: svc.name,
      severity: svc.status === "critical" ? ("critical" as const) : ("warning" as const),
      message:
        svc.p95Ms !== null && svc.p95Ms >= svc.thresholdMs
          ? `${svc.name} atingiu P95 de ${svc.p95Ms}ms (limite SLA: ${svc.thresholdMs}ms).`
          : `${svc.name} apresenta tendência de alta de +${svc.deltaPercent ?? 0}% na latência recente.`,
    }))

  const systemOverallStatus: "healthy" | "degraded" | "critical" = systemServices.some(
    (s) => s.status === "critical"
  )
    ? "critical"
    : systemServices.some((s) => s.status === "degraded")
      ? "degraded"
      : "healthy"

  const currentDate = new Date(nowMs)
  const currentMonthPrefix = `${currentDate.getUTCFullYear()}-${String(currentDate.getUTCMonth() + 1).padStart(2, "0")}`
  let dailyCreditsUsed = 0
  let monthlyCreditsUsed = 0
  let last24hErrors = 0
  const planConsumption: Record<SubscriptionPlanId, { daily: number; monthly: number }> = {
    unpaid: { daily: 0, monthly: 0 },
    pay_as_you_go: { daily: 0, monthly: 0 },
    enterprise: { daily: 0, monthly: 0 },
  }

  for (const evt of usageEvents) {
    const credits = evt.creditsConsumed ?? 0
    const ownerPlan: SubscriptionPlanId = userMap.get(evt.uid)?.plan ?? "pay_as_you_go"
    if (evt.createdAt.startsWith(currentMonthPrefix)) {
      monthlyCreditsUsed += credits
      planConsumption[ownerPlan].monthly += credits
    }
    const ts = Date.parse(evt.createdAt)
    if (Number.isFinite(ts) && ts >= last24hCutoff) {
      dailyCreditsUsed += credits
      planConsumption[ownerPlan].daily += credits
      if (evt.status === "error") {
        last24hErrors += 1
      }
    }
  }

  const errorRatePercent24h =
    recentProcessedLast24h > 0
      ? Number(((last24hErrors / recentProcessedLast24h) * 100).toFixed(1))
      : 0

  // Aggregated Usage Report across all client accounts (Top Organizations + Common Operation Types)
  type OpKey = "mapping" | "datasheet" | "aasx" | "telemetry"
  const OPERATION_LABELS: Record<OpKey, string> = {
    mapping: "Mapeamento Semântico (CLP/API)",
    datasheet: "Extração de Datasheets PDF",
    aasx: "Exportação AAS v3.0 / AASX",
    telemetry: "Telemetria Node-RED Edge",
  }

  interface OrgAccumulator {
    organization: string
    accounts: Set<string>
    primaryContactEmail: string
    totalCredits: number
    totalOperations: number
    errorCount: number
    latencySum: number
    operationCounts: Record<OpKey, number>
    remainingCreditsBalance: number
    lastActivityAt: string | null
  }

  const orgMap = new Map<string, OrgAccumulator>()
  const ensureOrg = (orgName: string, contactEmail: string): OrgAccumulator => {
    const key = orgName.trim().toLowerCase()
    const existing = orgMap.get(key)
    if (existing) return existing
    const created: OrgAccumulator = {
      organization: orgName.trim() || "Sem Organização",
      accounts: new Set<string>(),
      primaryContactEmail: contactEmail,
      totalCredits: 0,
      totalOperations: 0,
      errorCount: 0,
      latencySum: 0,
      operationCounts: { mapping: 0, datasheet: 0, aasx: 0, telemetry: 0 },
      remainingCreditsBalance: 0,
      lastActivityAt: null,
    }
    orgMap.set(key, created)
    return created
  }

  // Seed organizations from all registered accounts so balances & account counts are accurate
  for (const u of users) {
    const orgName = (u.company || "").trim() || u.displayName || u.email
    const acc = ensureOrg(orgName, u.email)
    acc.accounts.add(u.uid)
    acc.remainingCreditsBalance += u.creditsBalance
    if (!acc.primaryContactEmail && u.email) {
      acc.primaryContactEmail = u.email
    }
  }

  const opAccMap: Record<
    OpKey,
    {
      count: number
      totalCredits: number
      latencySum: number
      hitlCount: number
      errorCount: number
      orgs: Set<string>
    }
  > = {
    mapping: { count: 0, totalCredits: 0, latencySum: 0, hitlCount: 0, errorCount: 0, orgs: new Set() },
    datasheet: { count: 0, totalCredits: 0, latencySum: 0, hitlCount: 0, errorCount: 0, orgs: new Set() },
    aasx: { count: 0, totalCredits: 0, latencySum: 0, hitlCount: 0, errorCount: 0, orgs: new Set() },
    telemetry: { count: 0, totalCredits: 0, latencySum: 0, hitlCount: 0, errorCount: 0, orgs: new Set() },
  }

  let totalCreditsConsumed = 0
  let totalErrorEvents = 0

  for (const evt of usageEvents) {
    const owner = userMap.get(evt.uid)
    const orgName =
      (owner?.company || "").trim() || owner?.displayName || owner?.email || evt.uid
    const orgKey = orgName.toLowerCase()
    const acc = ensureOrg(orgName, owner?.email ?? evt.uid)
    const credits = evt.creditsConsumed ?? 0

    acc.accounts.add(evt.uid)
    acc.totalCredits += credits
    acc.totalOperations += 1
    acc.latencySum += evt.latencyMs || 0
    if (evt.status === "error") {
      acc.errorCount += 1
      totalErrorEvents += 1
    }
    if (!acc.lastActivityAt || evt.createdAt > acc.lastActivityAt) {
      acc.lastActivityAt = evt.createdAt
    }

    totalCreditsConsumed += credits

    if (evt.operation in opAccMap) {
      const opKey = evt.operation as OpKey
      acc.operationCounts[opKey] += 1
      const opAcc = opAccMap[opKey]
      opAcc.count += 1
      opAcc.totalCredits += credits
      opAcc.latencySum += evt.latencyMs || 0
      if (evt.hitl) opAcc.hitlCount += 1
      if (evt.status === "error") opAcc.errorCount += 1
      opAcc.orgs.add(orgKey)
    }
  }

  const topOrganizations = Array.from(orgMap.values())
    .map((acc) => {
      const opEntries = Object.entries(acc.operationCounts) as Array<[OpKey, number]>
      opEntries.sort((a, b) => b[1] - a[1])
      const topOperation: OpKey | "none" =
        opEntries[0] && opEntries[0][1] > 0 ? opEntries[0][0] : "none"

      return {
        organization: acc.organization,
        accountsCount: acc.accounts.size,
        primaryContactEmail: acc.primaryContactEmail,
        totalCredits: acc.totalCredits,
        creditsSharePercent:
          totalCreditsConsumed > 0
            ? Number(((acc.totalCredits / totalCreditsConsumed) * 100).toFixed(1))
            : 0,
        totalOperations: acc.totalOperations,
        errorCount: acc.errorCount,
        avgLatencyMs:
          acc.totalOperations > 0 ? Math.round(acc.latencySum / acc.totalOperations) : 0,
        topOperation,
        operationCounts: acc.operationCounts,
        remainingCreditsBalance: acc.remainingCreditsBalance,
        lastActivityAt: acc.lastActivityAt,
      }
    })
    .sort((a, b) => {
      if (b.totalCredits !== a.totalCredits) return b.totalCredits - a.totalCredits
      if (b.totalOperations !== a.totalOperations) return b.totalOperations - a.totalOperations
      return b.remainingCreditsBalance - a.remainingCreditsBalance
    })

  const totalOperationsCount = usageEvents.length
  const operationStats = (Object.keys(opAccMap) as OpKey[])
    .map((opKey) => {
      const opAcc = opAccMap[opKey]
      return {
        operation: opKey,
        label: OPERATION_LABELS[opKey],
        count: opAcc.count,
        sharePercent:
          totalOperationsCount > 0
            ? Number(((opAcc.count / totalOperationsCount) * 100).toFixed(1))
            : 0,
        totalCredits: opAcc.totalCredits,
        creditsSharePercent:
          totalCreditsConsumed > 0
            ? Number(((opAcc.totalCredits / totalCreditsConsumed) * 100).toFixed(1))
            : 0,
        avgLatencyMs: opAcc.count > 0 ? Math.round(opAcc.latencySum / opAcc.count) : 0,
        hitlCount: opAcc.hitlCount,
        errorCount: opAcc.errorCount,
        uniqueOrganizations: opAcc.orgs.size,
      }
    })
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count
      return b.totalCredits - a.totalCredits
    })

  const activeOrganizationsCount = topOrganizations.filter(
    (org) => org.totalOperations > 0 || org.totalCredits > 0
  ).length

  // Monthly cumulative credit consumption trends (trailing 12 calendar months)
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

  const nowDate = new Date(nowMs)
  const monthBuckets: Array<{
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
  const monthBucketMap = new Map<string, (typeof monthBuckets)[number]>()

  for (let offset = 11; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - offset, 1))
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
    monthBuckets.push(bucket)
    monthBucketMap.set(monthKey, bucket)
  }

  const oldestWindowMonthKey = monthBuckets[0]?.monthKey ?? ""
  let priorCreditsCarryOver = 0

  for (const evt of usageEvents) {
    const credits = evt.creditsConsumed ?? 0
    const evtMonthKey = typeof evt.createdAt === "string" ? evt.createdAt.slice(0, 7) : ""
    const bucket = monthBucketMap.get(evtMonthKey)
    if (bucket) {
      const owner = userMap.get(evt.uid)
      const orgKey = (
        (owner?.company || "").trim() ||
        owner?.displayName ||
        owner?.email ||
        evt.uid
      ).toLowerCase()
      bucket.monthlyCredits += credits
      bucket.operationsCount += 1
      bucket.orgs.add(orgKey)
      if (evt.operation === "mapping") bucket.mappingCredits += credits
      else if (evt.operation === "datasheet") bucket.datasheetCredits += credits
      else if (evt.operation === "aasx") bucket.aasxCredits += credits
      else if (evt.operation === "telemetry") bucket.telemetryCredits += credits
    } else if (evtMonthKey && oldestWindowMonthKey && evtMonthKey < oldestWindowMonthKey) {
      priorCreditsCarryOver += credits
    }
  }

  let runningCumulativeCredits = priorCreditsCarryOver
  const trendMonths = monthBuckets.map((bucket, idx) => {
    runningCumulativeCredits += bucket.monthlyCredits
    const prevMonthly = idx > 0 ? monthBuckets[idx - 1]!.monthlyCredits : 0
    const momGrowthPercent =
      idx > 0 && prevMonthly > 0
        ? Number((((bucket.monthlyCredits - prevMonthly) / prevMonthly) * 100).toFixed(1))
        : null
    return {
      monthKey: bucket.monthKey,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      monthlyCredits: bucket.monthlyCredits,
      cumulativeCredits: runningCumulativeCredits,
      operationsCount: bucket.operationsCount,
      activeOrganizations: bucket.orgs.size,
      mappingCredits: bucket.mappingCredits,
      datasheetCredits: bucket.datasheetCredits,
      aasxCredits: bucket.aasxCredits,
      telemetryCredits: bucket.telemetryCredits,
      momGrowthPercent,
    }
  })

  const currentTrendMonth = trendMonths[trendMonths.length - 1]
  const previousTrendMonth = trendMonths[trendMonths.length - 2]
  const currentMonthCredits = currentTrendMonth?.monthlyCredits ?? 0
  const previousMonthCredits = previousTrendMonth?.monthlyCredits ?? 0
  const momDeltaPercent =
    previousMonthCredits > 0
      ? Number(
          (((currentMonthCredits - previousMonthCredits) / previousMonthCredits) * 100).toFixed(1)
        )
      : null
  const activeTrendMonths = trendMonths.filter((m) => m.monthlyCredits > 0)
  const avgMonthlyCredits =
    activeTrendMonths.length > 0
      ? Math.round(
          activeTrendMonths.reduce((sum, m) => sum + m.monthlyCredits, 0) /
            activeTrendMonths.length
        )
      : 0
  const peakTrendMonth = activeTrendMonths.reduce<(typeof trendMonths)[number] | null>(
    (best, cur) => (!best || cur.monthlyCredits > best.monthlyCredits ? cur : best),
    null
  )

  return NextResponse.json({
    kpis: {
      totalUsers,
      activePaidUsers,
      suspendedUsers,
      adminUsers,
      totalCreditsInCirculation,
      totalEdgeQuotaInCirculation,
      totalRevenueBRL,
      approvedPaymentsCount: approvedPayments.length,
      pendingPaymentsCount: pendingPayments.length,
      pendingHitl,
      approvedHitl,
      rejectedHitl,
      totalUsageEvents: usageEvents.length,
      totalAssetsGenerated: assets.length,
      totalBudgetAlerts: budgetAlerts.length,
      avgLatencyMs,
    },
    queueHealth: {
      healthStatus,
      activeQueueCount,
      pendingHitlCount: pendingHitl,
      pendingPaymentsCount: pendingPayments.length,
      recentProcessedLast24h,
      avgTimeInQueueMs,
      timeInQueueBasis,
      oldestPendingAgeMs,
      avgPipelineLatencyMs: avgLatencyMs,
      failedTasksCount: totalFailedCount,
      failedTasks,
      sampledAt: new Date(nowMs).toISOString(),
    },
    systemHealth: {
      overallStatus: systemOverallStatus,
      services: systemServices,
      series: latencySeries,
      degradationAlerts,
      sampledAt: new Date(nowMs).toISOString(),
    },
    alertSettings,
    creditThresholds,
    planConsumption,
    platformConsumption: {
      dailyCreditsUsed,
      monthlyCreditsUsed,
      errorRatePercent24h,
    },
    usageReport: {
      totalCreditsConsumed,
      totalOperations: totalOperationsCount,
      totalOrganizations: topOrganizations.length,
      activeOrganizationsCount,
      errorRatePercent:
        totalOperationsCount > 0
          ? Number(((totalErrorEvents / totalOperationsCount) * 100).toFixed(1))
          : 0,
      topOrganizations,
      operationStats,
      generatedAt: new Date(nowMs).toISOString(),
    },
    usageTrends: {
      totalCumulativeCredits: runningCumulativeCredits,
      currentMonthCredits,
      previousMonthCredits,
      momDeltaPercent,
      avgMonthlyCredits,
      peakMonth: peakTrendMonth
        ? {
            monthKey: peakTrendMonth.monthKey,
            label: peakTrendMonth.label,
            credits: peakTrendMonth.monthlyCredits,
          }
        : null,
      contractedMonthlyCapacity: creditThresholds.contractedInfraMonthlyCapacity,
      months: trendMonths,
      sampledAt: new Date(nowMs).toISOString(),
    },
    operationBreakdown,
    integrations,
    recentUsage: enrichedUsage,
    recentAlerts: enrichedAlerts,
  })
}
