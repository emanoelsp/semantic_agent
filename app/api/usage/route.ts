import { NextRequest, NextResponse } from "next/server"
import {
  authenticateRequest,
  listBudgetAlerts,
  listUsageEvents,
  updateUserMonthlyBudget,
  type UsageEventRecord,
} from "@/lib/firebase/admin"
import {
  evaluateAndDispatchBudgetAlerts,
  isEmailAlertProviderConfigured,
  normalizeMonthlyBudgetSettings,
} from "@/lib/budget-alerts"
import { checkRateLimit } from "@/lib/guardrail"
import { getOperationPricingCatalog } from "@/lib/pricing"
import { monthlyBudgetUpdateSchema } from "@/lib/validation"

export interface MonthlyCreditUsagePoint {
  monthKey: string
  label: string
  fullLabel: string
  mapping: number
  datasheet: number
  aasx: number
  monthlyTotal: number
  cumulativeMapping: number
  cumulativeDatasheet: number
  cumulativeAasx: number
  cumulativeTotal: number
}

const DEFAULT_CREDITS_BY_OPERATION: Record<"mapping" | "datasheet" | "aasx", number> = {
  mapping: 1,
  datasheet: 2,
  aasx: 10,
}

const SHORT_MONTHS_PT = [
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
] as const

const FULL_MONTHS_PT = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const

function toMonthKey(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, "0")
  return `${year}-${month}`
}

function buildMonthWindow(monthsCount: number, referenceDate = new Date()): MonthlyCreditUsagePoint[] {
  const points: MonthlyCreditUsagePoint[] = []
  const startYear = referenceDate.getUTCFullYear()
  const startMonth = referenceDate.getUTCMonth()

  for (let offset = monthsCount - 1; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(startYear, startMonth - offset, 1))
    const year = d.getUTCFullYear()
    const monthIndex = d.getUTCMonth()
    const shortYear = String(year).slice(-2)
    points.push({
      monthKey: toMonthKey(d),
      label: `${SHORT_MONTHS_PT[monthIndex]}/${shortYear}`,
      fullLabel: `${FULL_MONTHS_PT[monthIndex]} de ${year}`,
      mapping: 0,
      datasheet: 0,
      aasx: 0,
      monthlyTotal: 0,
      cumulativeMapping: 0,
      cumulativeDatasheet: 0,
      cumulativeAasx: 0,
      cumulativeTotal: 0,
    })
  }
  return points
}

function resolveCredits(event: UsageEventRecord): number {
  if (typeof event.creditsConsumed === "number" && Number.isFinite(event.creditsConsumed) && event.creditsConsumed >= 0) {
    return event.creditsConsumed
  }
  if (event.operation === "mapping" || event.operation === "datasheet" || event.operation === "aasx") {
    return DEFAULT_CREDITS_BY_OPERATION[event.operation]
  }
  return 0
}

// GET /api/usage?months=6 -> Returns authenticated user's monthly credit consumption by operation
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request)
    if (!auth.authenticated || !auth.user) {
      return NextResponse.json(
        {
          error: "Autenticação obrigatória para consultar o consumo de créditos.",
          code: "AUTH_REQUIRED",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      )
    }

    const monthsParam = request.nextUrl.searchParams.get("months")
    const parsedMonths = monthsParam ? Number.parseInt(monthsParam, 10) : 6
    const monthsCount = Number.isInteger(parsedMonths)
      ? Math.min(12, Math.max(1, parsedMonths))
      : 6

    const events = await listUsageEvents(auth.user.uid)
    const buckets = buildMonthWindow(monthsCount)
    const bucketByKey = new Map(buckets.map((bucket) => [bucket.monthKey, bucket]))
    const firstWindowKey = buckets[0]?.monthKey ?? ""

    let priorMapping = 0
    let priorDatasheet = 0
    let priorAasx = 0
    let allTimeMapping = 0
    let allTimeDatasheet = 0
    let allTimeAasx = 0

    for (const event of events) {
      if (event.status === "error") continue
      if (event.operation !== "mapping" && event.operation !== "datasheet" && event.operation !== "aasx") {
        continue
      }

      const parsedDate = new Date(event.createdAt)
      if (Number.isNaN(parsedDate.getTime())) continue

      const credits = resolveCredits(event)
      if (credits <= 0) continue

      if (event.operation === "mapping") allTimeMapping += credits
      if (event.operation === "datasheet") allTimeDatasheet += credits
      if (event.operation === "aasx") allTimeAasx += credits

      const key = toMonthKey(parsedDate)
      const bucket = bucketByKey.get(key)
      if (bucket) {
        bucket[event.operation] += credits
        bucket.monthlyTotal += credits
      } else if (firstWindowKey && key < firstWindowKey) {
        if (event.operation === "mapping") priorMapping += credits
        if (event.operation === "datasheet") priorDatasheet += credits
        if (event.operation === "aasx") priorAasx += credits
      }
    }

    let runningMapping = priorMapping
    let runningDatasheet = priorDatasheet
    let runningAasx = priorAasx
    let windowMapping = 0
    let windowDatasheet = 0
    let windowAasx = 0

    for (const bucket of buckets) {
      runningMapping += bucket.mapping
      runningDatasheet += bucket.datasheet
      runningAasx += bucket.aasx
      bucket.cumulativeMapping = runningMapping
      bucket.cumulativeDatasheet = runningDatasheet
      bucket.cumulativeAasx = runningAasx
      bucket.cumulativeTotal = runningMapping + runningDatasheet + runningAasx
      windowMapping += bucket.mapping
      windowDatasheet += bucket.datasheet
      windowAasx += bucket.aasx
    }

    const currentBucket = buckets[buckets.length - 1]
    if (currentBucket) {
      await evaluateAndDispatchBudgetAlerts({
        user: auth.user,
        monthKey: currentBucket.monthKey,
        monthLabel: currentBucket.fullLabel,
        consumedCredits: currentBucket.monthlyTotal,
      })
    }

    const budgetAlerts = await listBudgetAlerts(auth.user.uid)

    return NextResponse.json(
      {
        monthsCount,
        creditsBalance: auth.user.creditsBalance,
        accountEmail: auth.user.email,
        monthlyBudget: normalizeMonthlyBudgetSettings(auth.user),
        budgetAlerts,
        emailAlertsProviderConfigured: isEmailAlertProviderConfigured(),
        totals: {
          accumulated: allTimeMapping + allTimeDatasheet + allTimeAasx,
          windowTotal: windowMapping + windowDatasheet + windowAasx,
          mapping: windowMapping,
          datasheet: windowDatasheet,
          aasx: windowAasx,
          allTime: {
            mapping: allTimeMapping,
            datasheet: allTimeDatasheet,
            aasx: allTimeAasx,
          },
        },
        monthly: buckets,
        pricing: getOperationPricingCatalog(),
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    )
  } catch (err) {
    console.error("[api/usage]", err)
    return NextResponse.json(
      { error: "Erro ao consultar consumo mensal de créditos" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    )
  }
}

function isTrustedMutationRequest(request: NextRequest): boolean {
  const hasApiAuth =
    Boolean(request.headers.get("x-api-key")) ||
    Boolean(request.headers.get("authorization"))
  if (hasApiAuth) return true

  if (request.headers.get("x-requested-with") === "XMLHttpRequest") {
    return true
  }

  const origin = request.headers.get("origin")
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host")
  if (origin && host) {
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }

  return false
}

// PATCH /api/usage -> Persists authenticated user's monthly credit budget limit & warning threshold
export async function PATCH(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for") || "usage-budget"
    const rate = checkRateLimit(`usage-budget:${ip}`, 30, 60_000)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Muitas alterações de orçamento. Aguarde ${rate.resetInSeconds}s.` },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      )
    }

    if (!isTrustedMutationRequest(request)) {
      return NextResponse.json(
        { error: "Origem da requisição não autorizada." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      )
    }

    const auth = await authenticateRequest(request)
    if (!auth.authenticated || !auth.user) {
      return NextResponse.json(
        {
          error: "Autenticação obrigatória para configurar o limite mensal.",
          code: "AUTH_REQUIRED",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      )
    }

    const body = await request.json().catch(() => null)
    const parsed = monthlyBudgetUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Informe um limite mensal inteiro entre 1 e 1.000.000 créditos (ou remova o limite).",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      )
    }

    const monthlyBudget = await updateUserMonthlyBudget(auth.user.uid, {
      limitCredits: parsed.data.limitCredits,
      warningThresholdPercent:
        parsed.data.warningThresholdPercent ??
        auth.user.monthlyBudget?.warningThresholdPercent ??
        80,
      emailAlertsEnabled: parsed.data.emailAlertsEnabled,
      alertEmail: parsed.data.alertEmail,
      notifyAt80: parsed.data.notifyAt80,
      notifyAt90: parsed.data.notifyAt90,
    })

    // Evaluate immediately against current month usage so 80% / 90% alerts trigger right away
    const currentBucket = buildMonthWindow(1)[0]
    let newlyTriggeredAlerts: Awaited<ReturnType<typeof evaluateAndDispatchBudgetAlerts>> = []
    if (currentBucket && monthlyBudget.limitCredits) {
      const events = await listUsageEvents(auth.user.uid)
      let currentMonthCredits = 0
      for (const event of events) {
        if (event.status === "error") continue
        if (
          event.operation !== "mapping" &&
          event.operation !== "datasheet" &&
          event.operation !== "aasx"
        ) {
          continue
        }
        const parsedDate = new Date(event.createdAt)
        if (Number.isNaN(parsedDate.getTime())) continue
        if (toMonthKey(parsedDate) === currentBucket.monthKey) {
          currentMonthCredits += resolveCredits(event)
        }
      }

      newlyTriggeredAlerts = await evaluateAndDispatchBudgetAlerts({
        user: { ...auth.user, monthlyBudget },
        monthKey: currentBucket.monthKey,
        monthLabel: currentBucket.fullLabel,
        consumedCredits: currentMonthCredits,
      })
    }

    const budgetAlerts = await listBudgetAlerts(auth.user.uid)

    return NextResponse.json(
      {
        monthlyBudget,
        newlyTriggeredAlerts,
        budgetAlerts,
        emailAlertsProviderConfigured: isEmailAlertProviderConfigured(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    )
  } catch (err) {
    console.error("[api/usage][PATCH]", err)
    return NextResponse.json(
      { error: "Erro ao salvar limite de orçamento mensal." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    )
  }
}
