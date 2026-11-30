import { NextRequest, NextResponse } from "next/server"
import {
  authenticateRequest,
  listBudgetAlerts,
  listUsageEvents,
  markBudgetAlertsRead,
} from "@/lib/firebase/admin"
import {
  isEmailAlertProviderConfigured,
  sendTestBudgetAlert,
} from "@/lib/budget-alerts"
import { checkRateLimit } from "@/lib/guardrail"
import { budgetAlertActionSchema } from "@/lib/validation"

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

function getCurrentMonthInfo(now = new Date()): { monthKey: string; monthLabel: string } {
  const year = now.getUTCFullYear()
  const monthIndex = now.getUTCMonth()
  return {
    monthKey: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
    monthLabel: `${FULL_MONTHS_PT[monthIndex]} de ${year}`,
  }
}

// POST /api/usage/alerts -> Sends test budget alert email or marks in-app budget alerts as read
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for") || "usage-alerts"
    const rate = checkRateLimit(`usage-alerts:${ip}`, 30, 60_000)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Muitas requisições de alerta. Aguarde ${rate.resetInSeconds}s.` },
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
          error: "Autenticação obrigatória para gerenciar alertas de orçamento.",
          code: "AUTH_REQUIRED",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      )
    }

    const body = await request.json().catch(() => null)
    const parsed = budgetAlertActionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Ação ou e-mail inválido para notificação de orçamento." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      )
    }

    if (parsed.data.action === "mark_read") {
      await markBudgetAlertsRead(auth.user.uid, parsed.data.alertId)
      const budgetAlerts = await listBudgetAlerts(auth.user.uid)
      return NextResponse.json(
        { budgetAlerts },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      )
    }

    if (parsed.data.action === "mark_all_read") {
      await markBudgetAlertsRead(auth.user.uid)
      const budgetAlerts = await listBudgetAlerts(auth.user.uid)
      return NextResponse.json(
        { budgetAlerts },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      )
    }

    // Action: "test" (strict per-user rate limit to prevent email flooding)
    const testRate = checkRateLimit(`usage-alert-test:${auth.user.uid}`, 3, 10 * 60_000)
    if (!testRate.allowed) {
      return NextResponse.json(
        {
          error: `Limite de envios de teste atingido. Tente novamente em ${testRate.resetInSeconds}s.`,
        },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      )
    }

    const { monthKey, monthLabel } = getCurrentMonthInfo()
    const events = await listUsageEvents(auth.user.uid)
    let consumedCredits = 0
    for (const event of events) {
      if (event.status === "error") continue
      if (
        event.operation !== "mapping" &&
        event.operation !== "datasheet" &&
        event.operation !== "aasx"
      ) {
        continue
      }
      const d = new Date(event.createdAt)
      if (Number.isNaN(d.getTime())) continue
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
      if (key !== monthKey) continue
      consumedCredits +=
        typeof event.creditsConsumed === "number" && Number.isFinite(event.creditsConsumed)
          ? Math.max(0, event.creditsConsumed)
          : DEFAULT_CREDITS[event.operation]
    }

    const alert = await sendTestBudgetAlert({
      user: auth.user,
      monthKey,
      monthLabel,
      consumedCredits,
      recipientEmail: parsed.data.recipientEmail,
    })

    const budgetAlerts = await listBudgetAlerts(auth.user.uid)
    return NextResponse.json(
      {
        alert,
        budgetAlerts,
        emailAlertsProviderConfigured: isEmailAlertProviderConfigured(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    )
  } catch (err) {
    console.error("[api/usage/alerts][POST]", err)
    return NextResponse.json(
      { error: "Erro ao processar notificação de orçamento." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    )
  }
}
