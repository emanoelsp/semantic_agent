import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  getAdminCreditThresholds,
  listAllUsageEvents,
  listAllUsers,
  recordAdminAuditLog,
  saveAdminCreditThresholds,
  type SubscriptionPlanId,
} from "@/lib/firebase/admin"
import { adminCreditThresholdsSchema } from "@/lib/validation"
import { publishSystemLog } from "@/lib/system-logs-bus"

interface PlanLiveUsageMetric {
  plan: SubscriptionPlanId
  accountsCount: number
  activeAccountsCount: number
  creditsInCirculation: number
  dailyCreditsUsed: number
  monthlyCreditsUsed: number
  operationsLast24h: number
  operationsThisMonth: number
  topAccountEmail: string | null
  topAccountMonthlyCredits: number
}

async function computePlanUsageMetrics(): Promise<{
  planUsage: Record<SubscriptionPlanId, PlanLiveUsageMetric>
  platformDailyCreditsUsed: number
  platformMonthlyCreditsUsed: number
  totalCreditsInCirculation: number
  sampledAt: string
}> {
  const [users, usageEvents] = await Promise.all([
    listAllUsers(),
    listAllUsageEvents(1000),
  ])

  const now = new Date()
  const last24hCutoff = now.getTime() - 24 * 60 * 60 * 1000
  const currentMonthPrefix = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`

  const userByUid = new Map(users.map((u) => [u.uid, u]))

  const planUsage: Record<SubscriptionPlanId, PlanLiveUsageMetric> = {
    unpaid: {
      plan: "unpaid",
      accountsCount: 0,
      activeAccountsCount: 0,
      creditsInCirculation: 0,
      dailyCreditsUsed: 0,
      monthlyCreditsUsed: 0,
      operationsLast24h: 0,
      operationsThisMonth: 0,
      topAccountEmail: null,
      topAccountMonthlyCredits: 0,
    },
    pay_as_you_go: {
      plan: "pay_as_you_go",
      accountsCount: 0,
      activeAccountsCount: 0,
      creditsInCirculation: 0,
      dailyCreditsUsed: 0,
      monthlyCreditsUsed: 0,
      operationsLast24h: 0,
      operationsThisMonth: 0,
      topAccountEmail: null,
      topAccountMonthlyCredits: 0,
    },
    enterprise: {
      plan: "enterprise",
      accountsCount: 0,
      activeAccountsCount: 0,
      creditsInCirculation: 0,
      dailyCreditsUsed: 0,
      monthlyCreditsUsed: 0,
      operationsLast24h: 0,
      operationsThisMonth: 0,
      topAccountEmail: null,
      topAccountMonthlyCredits: 0,
    },
  }

  let totalCreditsInCirculation = 0
  for (const user of users) {
    const bucket = planUsage[user.plan] ?? planUsage.pay_as_you_go
    bucket.accountsCount += 1
    bucket.creditsInCirculation += user.creditsBalance
    totalCreditsInCirculation += user.creditsBalance
  }

  const activeByPlan: Record<SubscriptionPlanId, Set<string>> = {
    unpaid: new Set(),
    pay_as_you_go: new Set(),
    enterprise: new Set(),
  }
  const monthlyPerAccountByPlan: Record<SubscriptionPlanId, Map<string, { email: string; credits: number }>> = {
    unpaid: new Map(),
    pay_as_you_go: new Map(),
    enterprise: new Map(),
  }

  let platformDailyCreditsUsed = 0
  let platformMonthlyCreditsUsed = 0

  for (const evt of usageEvents) {
    const owner = userByUid.get(evt.uid)
    const plan: SubscriptionPlanId = owner?.plan ?? "pay_as_you_go"
    const bucket = planUsage[plan]
    const credits = evt.creditsConsumed ?? 0
    const ts = Date.parse(evt.createdAt)

    if (evt.createdAt.startsWith(currentMonthPrefix)) {
      bucket.monthlyCreditsUsed += credits
      bucket.operationsThisMonth += 1
      platformMonthlyCreditsUsed += credits
      activeByPlan[plan].add(evt.uid)

      const accMap = monthlyPerAccountByPlan[plan]
      const current = accMap.get(evt.uid) ?? { email: owner?.email ?? evt.uid, credits: 0 }
      current.credits += credits
      accMap.set(evt.uid, current)
    }

    if (Number.isFinite(ts) && ts >= last24hCutoff) {
      bucket.dailyCreditsUsed += credits
      bucket.operationsLast24h += 1
      platformDailyCreditsUsed += credits
      activeByPlan[plan].add(evt.uid)
    }
  }

  const plans: SubscriptionPlanId[] = ["unpaid", "pay_as_you_go", "enterprise"]
  for (const p of plans) {
    planUsage[p].activeAccountsCount = activeByPlan[p].size
    let topEmail: string | null = null
    let topCredits = 0
    for (const entry of monthlyPerAccountByPlan[p].values()) {
      if (entry.credits > topCredits) {
        topCredits = entry.credits
        topEmail = entry.email
      }
    }
    planUsage[p].topAccountEmail = topEmail
    planUsage[p].topAccountMonthlyCredits = topCredits
  }

  return {
    planUsage,
    platformDailyCreditsUsed,
    platformMonthlyCreditsUsed,
    totalCreditsInCirculation,
    sampledAt: now.toISOString(),
  }
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const [settings, metrics] = await Promise.all([
    getAdminCreditThresholds(),
    computePlanUsageMetrics(),
  ])

  return NextResponse.json({
    settings,
    ...metrics,
  })
}

export async function PUT(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const parsed = adminCreditThresholdsSchema.safeParse(
    await request.json().catch(() => null)
  )
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "Limites de crédito por plano inválidos. Verifique os valores numéricos e certifique-se de que o limite mensal é maior ou igual ao diário.",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    )
  }

  const saved = await saveAdminCreditThresholds(parsed.data, guard.admin.email)
  const totalAllocatedMonthly =
    saved.plans.unpaid.monthlyGlobalLimitCredits +
    saved.plans.pay_as_you_go.monthlyGlobalLimitCredits +
    saved.plans.enterprise.monthlyGlobalLimitCredits

  const clientIp = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim()
    ?.slice(0, 64)

  await recordAdminAuditLog({
    action: "credit_thresholds_updated",
    severity:
      totalAllocatedMonthly > saved.contractedInfraMonthlyCapacity ? "warning" : "info",
    actorUid: guard.admin.uid,
    actorEmail: guard.admin.email,
    actorRole: "admin",
    targetLabel: "Capacidade & Limites por Plano",
    summary: `Limites globais de crédito por plano atualizados (${saved.enforcementEnabled ? "Proteção Ativa" : "Somente Monitoramento"} · alocado ${totalAllocatedMonthly.toLocaleString("pt-BR")}/${saved.contractedInfraMonthlyCapacity.toLocaleString("pt-BR")} créd./mês).`,
    metadata: {
      enforcementEnabled: saved.enforcementEnabled,
      contractedInfraMonthlyCapacity: saved.contractedInfraMonthlyCapacity,
      totalAllocatedMonthly,
      unpaidMonthly: saved.plans.unpaid.monthlyGlobalLimitCredits,
      payAsYouGoMonthly: saved.plans.pay_as_you_go.monthlyGlobalLimitCredits,
      enterpriseMonthly: saved.plans.enterprise.monthlyGlobalLimitCredits,
    },
    ...(clientIp ? { ipAddress: clientIp } : {}),
  }).catch(() => undefined)

  publishSystemLog({
    id: `thresholds-${Date.now()}`,
    timestamp: saved.updatedAt,
    severity:
      totalAllocatedMonthly > saved.contractedInfraMonthlyCapacity ? "warn" : "info",
    source: "audit",
    stage: "credit-thresholds",
    title: "Política de limites globais por plano atualizada",
    detail: `${saved.enforcementEnabled ? "Proteção ativa" : "Somente monitoramento"} · alocado ${totalAllocatedMonthly.toLocaleString("pt-BR")}/${saved.contractedInfraMonthlyCapacity.toLocaleString("pt-BR")} créd./mês.`,
    actorEmail: guard.admin.email,
    meta: {
      enforcementEnabled: saved.enforcementEnabled,
      contractedInfraMonthlyCapacity: saved.contractedInfraMonthlyCapacity,
      totalAllocatedMonthly,
    },
  })

  const metrics = await computePlanUsageMetrics()

  return NextResponse.json({
    ok: true,
    settings: saved,
    ...metrics,
  })
}
