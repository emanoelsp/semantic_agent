import { NextRequest, NextResponse } from "next/server"
import {
  authenticateRequest,
  listBudgetAlerts,
  listUsageEvents,
  updateUserMonthlyBudget,
} from "@/lib/firebase/admin"
import {
  dispatchBudgetNotification,
  evaluateAndDispatchBudgetAlerts,
  normalizeMonthlyBudgetSettings,
  type BudgetThresholdPercent,
} from "@/lib/budget-alerts"
import { isAlertEmailFromConfigured, isResendConfigured } from "@/lib/email"
import { checkRateLimit } from "@/lib/guardrail"
import {
  monthlyBudgetUpdateSchema,
  notifyBudgetRequestSchema,
} from "@/lib/validation"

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

const DEFAULT_CREDITS: Record<"mapping" | "datasheet" | "aasx", number> = {
  mapping: 1,
  datasheet: 2,
  aasx: 10,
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

function resolveMonthMetadata(monthKey?: string): { monthKey: string; monthLabel: string } {
  if (monthKey && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
    const [yearStr, monthStr] = monthKey.split("-") as [string, string]
    const monthIndex = Number.parseInt(monthStr, 10) - 1
    return {
      monthKey,
      monthLabel: `${FULL_MONTHS_PT[monthIndex] ?? monthStr} de ${yearStr}`,
    }
  }

  const now = new Date()
  const year = now.getUTCFullYear()
  const monthIndex = now.getUTCMonth()
  return {
    monthKey: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
    monthLabel: `${FULL_MONTHS_PT[monthIndex]} de ${year}`,
  }
}

async function computeAuthoritativeMonthCredits(uid: string, monthKey: string): Promise<number> {
  const events = await listUsageEvents(uid)
  let total = 0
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
    const key = `${parsedDate.getUTCFullYear()}-${String(parsedDate.getUTCMonth() + 1).padStart(2, "0")}`
    if (key !== monthKey) continue
    total +=
      typeof event.creditsConsumed === "number" && Number.isFinite(event.creditsConsumed)
        ? Math.max(0, event.creditsConsumed)
        : DEFAULT_CREDITS[event.operation]
  }
  return total
}

// GET /api/notify-budget -> Returns authenticated user's captured monthly budget, current usage percentage, and Resend readiness
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request)
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json(
      { error: "Autenticação obrigatória.", code: "AUTH_REQUIRED" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    )
  }

  const settings = normalizeMonthlyBudgetSettings(auth.user)
  const { monthKey, monthLabel } = resolveMonthMetadata()
  const [consumedCredits, budgetAlerts] = await Promise.all([
    computeAuthoritativeMonthCredits(auth.user.uid, monthKey),
    listBudgetAlerts(auth.user.uid),
  ])
  const limitCredits = settings.limitCredits
  const rawPercent =
    limitCredits && limitCredits > 0 ? (consumedCredits / limitCredits) * 100 : 0
  const thresholdsReached: BudgetThresholdPercent[] = []
  if (limitCredits && limitCredits > 0) {
    if (rawPercent >= 80) thresholdsReached.push(80)
    if (rawPercent >= 90) thresholdsReached.push(90)
    if (rawPercent >= 100) thresholdsReached.push(100)
  }

  return NextResponse.json(
    {
      provider: "resend",
      configured: isResendConfigured(),
      fromAddressConfigured: isAlertEmailFromConfigured(),
      accountEmail: auth.user.email,
      monthlyBudget: settings,
      budgetAlerts,
      currentMonth: {
        monthKey,
        monthLabel,
        consumedCredits,
        limitCredits,
        usagePercent: Math.round(rawPercent),
        thresholdsReached,
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  )
}

async function handleSaveBudgetSettings(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for") || "notify-budget-settings"
    const ipRate = checkRateLimit(`notify-budget-settings:${ip}`, 30, 60_000)
    if (!ipRate.allowed) {
      return NextResponse.json(
        { error: `Muitas alterações de orçamento. Aguarde ${ipRate.resetInSeconds}s.` },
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
          error: "Autenticação obrigatória para salvar preferências de orçamento.",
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
          error:
            "Informe um limite mensal inteiro entre 1 e 1.000.000 créditos e um e-mail válido.",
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

    const { monthKey, monthLabel } = resolveMonthMetadata()
    const consumedCredits = await computeAuthoritativeMonthCredits(auth.user.uid, monthKey)
    const limitCredits = monthlyBudget.limitCredits
    const rawPercent =
      limitCredits && limitCredits > 0 ? (consumedCredits / limitCredits) * 100 : 0
    const thresholdsReached: BudgetThresholdPercent[] = []
    if (limitCredits && limitCredits > 0) {
      if (rawPercent >= 80) thresholdsReached.push(80)
      if (rawPercent >= 90) thresholdsReached.push(90)
      if (rawPercent >= 100) thresholdsReached.push(100)
    }

    const newlyTriggeredAlerts =
      limitCredits && limitCredits > 0
        ? await evaluateAndDispatchBudgetAlerts({
            user: { ...auth.user, monthlyBudget },
            monthKey,
            monthLabel,
            consumedCredits,
          })
        : []

    const budgetAlerts = await listBudgetAlerts(auth.user.uid)

    return NextResponse.json(
      {
        accountEmail: auth.user.email,
        monthlyBudget,
        currentMonth: {
          monthKey,
          monthLabel,
          consumedCredits,
          limitCredits,
          usagePercent: Math.round(rawPercent),
          thresholdsReached,
        },
        newlyTriggeredAlerts,
        budgetAlerts,
        emailAlertsProviderConfigured: isResendConfigured(),
        fromAddressConfigured: isAlertEmailFromConfigured(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    )
  } catch (err) {
    console.error("[api/notify-budget][SAVE]", err)
    return NextResponse.json(
      { error: "Erro interno ao salvar preferências de orçamento e alertas." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    )
  }
}

// PUT / PATCH /api/notify-budget -> Saves authenticated user's monthly budget limit & notification preferences
export async function PUT(request: NextRequest) {
  return handleSaveBudgetSettings(request)
}

export async function PATCH(request: NextRequest) {
  return handleSaveBudgetSettings(request)
}

// POST /api/notify-budget -> Captures user's monthly budget and sends Resend alert emails when reaching 80% and 90%
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for") || "notify-budget"
    const ipRate = checkRateLimit(`notify-budget-ip:${ip}`, 20, 60_000)
    if (!ipRate.allowed) {
      return NextResponse.json(
        { error: `Muitas requisições de envio. Aguarde ${ipRate.resetInSeconds}s.` },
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
          error: "Autenticação obrigatória para enviar alertas de orçamento.",
          code: "AUTH_REQUIRED",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      )
    }

    // Strict per-user limit to prevent accidental or abusive email flooding
    const userRate = checkRateLimit(`notify-budget-user:${auth.user.uid}`, 5, 10 * 60_000)
    if (!userRate.allowed) {
      return NextResponse.json(
        {
          error: `Limite de envios por e-mail atingido. Aguarde ${userRate.resetInSeconds}s para tentar novamente.`,
        },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      )
    }

    const body = await request.json().catch(() => ({}))
    const parsed = notifyBudgetRequestSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos para notificação de orçamento." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      )
    }

    const settings = normalizeMonthlyBudgetSettings(auth.user)
    const { monthKey, monthLabel } = resolveMonthMetadata(parsed.data.monthKey)
    const consumedCredits = await computeAuthoritativeMonthCredits(auth.user.uid, monthKey)
    const isTest = Boolean(parsed.data.isTest)
    const providerConfigured = isResendConfigured()

    const limitCredits = settings.limitCredits ?? (isTest ? Math.max(100, consumedCredits) : null)
    if (!limitCredits || limitCredits <= 0) {
      return NextResponse.json(
        { error: "Configure um limite de orçamento mensal antes de processar alertas." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      )
    }

    const rawPercent = (consumedCredits / limitCredits) * 100
    const usagePercent = Math.round(rawPercent)
    const thresholdsReached: BudgetThresholdPercent[] = []
    if (rawPercent >= 80) thresholdsReached.push(80)
    if (rawPercent >= 90) thresholdsReached.push(90)
    if (rawPercent >= 100) thresholdsReached.push(100)

    // Default flow (or explicit evaluateThresholds: true): capture user's monthly budget
    // and idempotently dispatch 80% and 90% (plus 100%) Resend alerts when reached.
    const shouldEvaluateAllThresholds =
      !isTest && (parsed.data.evaluateThresholds || parsed.data.thresholdPercent === undefined)

    if (shouldEvaluateAllThresholds) {
      const effectiveUser = parsed.data.recipientEmail
        ? {
            ...auth.user,
            monthlyBudget: {
              ...settings,
              alertEmail: parsed.data.recipientEmail.trim().toLowerCase(),
            },
          }
        : auth.user

      const dispatchedAlerts = await evaluateAndDispatchBudgetAlerts({
        user: effectiveUser,
        monthKey,
        monthLabel,
        consumedCredits,
      })
      const budgetAlerts = await listBudgetAlerts(auth.user.uid)

      return NextResponse.json(
        {
          monthKey,
          monthLabel,
          monthlyBudget: settings,
          consumedCredits,
          limitCredits,
          usagePercent,
          thresholdsReached,
          thresholdsEvaluated: [80, 90, 100],
          dispatchedCount: dispatchedAlerts.length,
          dispatchedAlerts,
          sent: dispatchedAlerts.some((item) => item.emailStatus === "sent"),
          alert: dispatchedAlerts[0] ?? null,
          budgetAlerts,
          emailAlertsProviderConfigured: providerConfigured,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      )
    }

    // Explicit single-threshold or test dispatch flow
    const resolvedThreshold: BudgetThresholdPercent =
      parsed.data.thresholdPercent ??
      (rawPercent >= 100 ? 100 : rawPercent >= 90 ? 90 : 80)

    if (!isTest && rawPercent < resolvedThreshold) {
      return NextResponse.json(
        {
          error: `O consumo atual (${usagePercent}%) ainda não atingiu o patamar de ${resolvedThreshold}% do orçamento mensal.`,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      )
    }

    const recipientEmail = parsed.data.recipientEmail || settings.alertEmail || auth.user.email
    if (!recipientEmail) {
      return NextResponse.json(
        { error: "Informe um e-mail de destino válido para receber a notificação." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      )
    }

    const alert = await dispatchBudgetNotification({
      user: auth.user,
      monthKey,
      monthLabel,
      consumedCredits,
      limitCredits,
      thresholdPercent: resolvedThreshold,
      recipientEmail,
      isTest,
    })

    const budgetAlerts = await listBudgetAlerts(auth.user.uid)

    return NextResponse.json(
      {
        monthKey,
        monthLabel,
        monthlyBudget: settings,
        consumedCredits,
        limitCredits,
        usagePercent,
        thresholdsReached,
        sent: alert.emailStatus === "sent",
        emailId: alert.emailProviderId ?? null,
        emailStatus: alert.emailStatus,
        emailError: alert.emailError ?? null,
        alert,
        dispatchedAlerts: [alert],
        budgetAlerts,
        emailAlertsProviderConfigured: providerConfigured,
      },
      {
        status: alert.emailStatus === "failed" ? 502 : 200,
        headers: { "Cache-Control": "no-store" },
      }
    )
  } catch (err) {
    console.error("[api/notify-budget][POST]", err)
    return NextResponse.json(
      { error: "Erro interno ao processar o envio do alerta de orçamento." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    )
  }
}
