import crypto from "crypto"
import {
  isResendConfigured,
  sendBudgetAlert,
  type BudgetAlertThreshold,
  type EmailDispatchResult,
} from "@/lib/email"
import {
  getBudgetAlertById,
  saveBudgetAlert,
  type BudgetAlertRecord,
  type MonthlyBudgetSettings,
  type UserProfile,
} from "@/lib/firebase/admin"

export type BudgetThresholdPercent = BudgetAlertThreshold
export type { EmailDispatchResult }
export { sendBudgetAlert }

const ALERT_THRESHOLDS: ReadonlyArray<BudgetThresholdPercent> = [80, 90, 100]

export function isEmailAlertProviderConfigured(): boolean {
  return isResendConfigured()
}

export function normalizeMonthlyBudgetSettings(
  user: Pick<UserProfile, "email" | "updatedAt" | "monthlyBudget">
): MonthlyBudgetSettings {
  const b = user.monthlyBudget
  return {
    limitCredits: b?.limitCredits ?? null,
    warningThresholdPercent: b?.warningThresholdPercent ?? 80,
    emailAlertsEnabled: b?.emailAlertsEnabled ?? true,
    alertEmail: b?.alertEmail || user.email,
    notifyAt80: b?.notifyAt80 ?? true,
    notifyAt90: b?.notifyAt90 ?? true,
    updatedAt: b?.updatedAt ?? user.updatedAt,
  }
}

export const sendBudgetAlertEmail = sendBudgetAlert

/**
 * Evaluates current month consumption against 80%, 90%, and 100% (exceeded) thresholds idempotently.
 * Each (uid, monthKey, threshold) triggers at most once per month.
 */
export async function evaluateAndDispatchBudgetAlerts(params: {
  user: UserProfile
  monthKey: string
  monthLabel: string
  consumedCredits: number
}): Promise<BudgetAlertRecord[]> {
  const settings = normalizeMonthlyBudgetSettings(params.user)
  const limitCredits = settings.limitCredits
  if (!limitCredits || limitCredits <= 0 || params.consumedCredits <= 0) {
    return []
  }

  const rawPercent = (params.consumedCredits / limitCredits) * 100
  const usagePercent = Math.round(rawPercent)
  const recipientEmail = (settings.alertEmail || params.user.email || "").trim().toLowerCase()
  const createdAlerts: BudgetAlertRecord[] = []

  for (const threshold of ALERT_THRESHOLDS) {
    const enabledForThreshold =
      threshold === 80
        ? settings.notifyAt80
        : threshold === 90
          ? settings.notifyAt90
          : true
    if (!enabledForThreshold || rawPercent < threshold) continue

    const deterministicId = `balert_${params.user.uid}_${params.monthKey}_${threshold}`
    const existing = await getBudgetAlertById(deterministicId)
    if (existing) continue

    let emailOutcome: EmailDispatchResult = { emailStatus: "skipped" }

    if (settings.emailAlertsEnabled && recipientEmail) {
      emailOutcome = await sendBudgetAlertEmail({
        to: recipientEmail,
        displayName: params.user.displayName,
        monthLabel: params.monthLabel,
        thresholdPercent: threshold,
        consumedCredits: params.consumedCredits,
        limitCredits,
        usagePercent,
      })
    }

    const record: BudgetAlertRecord = {
      id: deterministicId,
      uid: params.user.uid,
      monthKey: params.monthKey,
      monthLabel: params.monthLabel,
      thresholdPercent: threshold,
      consumedCredits: params.consumedCredits,
      limitCredits,
      usagePercent,
      recipientEmail,
      emailStatus: emailOutcome.emailStatus,
      ...(emailOutcome.emailProviderId
        ? { emailProviderId: emailOutcome.emailProviderId }
        : {}),
      ...(emailOutcome.emailError ? { emailError: emailOutcome.emailError } : {}),
      read: false,
      createdAt: new Date().toISOString(),
    }

    await saveBudgetAlert(record)
    createdAlerts.push(record)
  }

  return createdAlerts
}

/**
 * Explicit notification dispatch used by POST /api/notify-budget (exceeded budget or test dispatch).
 */
export async function dispatchBudgetNotification(params: {
  user: UserProfile
  monthKey: string
  monthLabel: string
  consumedCredits: number
  limitCredits: number
  thresholdPercent: BudgetThresholdPercent
  recipientEmail?: string
  isTest?: boolean
}): Promise<BudgetAlertRecord> {
  const settings = normalizeMonthlyBudgetSettings(params.user)
  const usagePercent =
    params.limitCredits > 0
      ? Math.round((params.consumedCredits / params.limitCredits) * 100)
      : 0
  const targetEmail = (
    params.recipientEmail ||
    settings.alertEmail ||
    params.user.email ||
    ""
  )
    .trim()
    .toLowerCase()

  const emailOutcome: EmailDispatchResult = targetEmail
    ? await sendBudgetAlertEmail({
        to: targetEmail,
        displayName: params.user.displayName,
        monthLabel: params.monthLabel,
        thresholdPercent: params.thresholdPercent,
        consumedCredits: params.consumedCredits,
        limitCredits: params.limitCredits,
        usagePercent,
        isTest: params.isTest,
      })
    : { emailStatus: "skipped" }

  const record: BudgetAlertRecord = {
    id: params.isTest
      ? `balert_test_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`
      : `balert_manual_${params.user.uid}_${params.monthKey}_${params.thresholdPercent}_${Date.now()}`,
    uid: params.user.uid,
    monthKey: params.monthKey,
    monthLabel: params.monthLabel,
    thresholdPercent: params.thresholdPercent,
    consumedCredits: params.consumedCredits,
    limitCredits: params.limitCredits,
    usagePercent,
    recipientEmail: targetEmail,
    emailStatus: emailOutcome.emailStatus,
    ...(emailOutcome.emailProviderId
      ? { emailProviderId: emailOutcome.emailProviderId }
      : {}),
    ...(emailOutcome.emailError ? { emailError: emailOutcome.emailError } : {}),
    ...(params.isTest ? { isTest: true } : {}),
    read: false,
    createdAt: new Date().toISOString(),
  }

  await saveBudgetAlert(record)
  return record
}

export async function sendTestBudgetAlert(params: {
  user: UserProfile
  monthKey: string
  monthLabel: string
  consumedCredits: number
  recipientEmail?: string
}): Promise<BudgetAlertRecord> {
  const settings = normalizeMonthlyBudgetSettings(params.user)
  const limitCredits = settings.limitCredits ?? Math.max(100, params.consumedCredits)
  const usagePercent =
    limitCredits > 0 ? Math.round((params.consumedCredits / limitCredits) * 100) : 0
  const thresholdPercent: BudgetThresholdPercent =
    usagePercent >= 100 ? 100 : usagePercent >= 90 || !settings.notifyAt80 ? 90 : 80

  return dispatchBudgetNotification({
    user: params.user,
    monthKey: params.monthKey,
    monthLabel: params.monthLabel,
    consumedCredits: params.consumedCredits,
    limitCredits,
    thresholdPercent,
    recipientEmail: params.recipientEmail,
    isTest: true,
  })
}
