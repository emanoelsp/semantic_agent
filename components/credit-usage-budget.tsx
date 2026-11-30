"use client"

import { memo, useCallback, useMemo, useState } from "react"
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  Check,
  Mail,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export interface MonthlyBudgetConfig {
  limitCredits: number | null
  warningThresholdPercent: number
  emailAlertsEnabled?: boolean
  alertEmail?: string
  notifyAt80?: boolean
  notifyAt90?: boolean
}

export interface BudgetAlertItem {
  id: string
  monthKey: string
  monthLabel: string
  thresholdPercent: 80 | 90 | 100
  consumedCredits: number
  limitCredits: number
  usagePercent: number
  recipientEmail: string
  emailStatus: "sent" | "not_configured" | "failed" | "skipped"
  emailProviderId?: string
  emailError?: string
  isTest?: boolean
  read: boolean
  createdAt: string
}

export type BudgetAlertLevel = "unset" | "ok" | "warning" | "critical" | "exceeded"

export interface BudgetVisualTheme {
  label: string
  shortLabel: string
  hex: string
  strokeHex: string
  bandFill: string
  textClass: string
  badgeClass: string
  containerBorderClass: string
  bannerClass: string
  iconClass: string
  titleClass: string
  actionButtonClass: string
}

export const BUDGET_VISUAL_THEMES: Record<BudgetAlertLevel, BudgetVisualTheme> = {
  unset: {
    label: "Sem limite configurado",
    shortLabel: "Sem limite",
    hex: "#8fa19e",
    strokeHex: "#8fa19e",
    bandFill: "transparent",
    textClass: "text-muted-foreground",
    badgeClass: "border-border bg-secondary/70 text-muted-foreground",
    containerBorderClass: "border-border",
    bannerClass: "border-border bg-secondary/40",
    iconClass: "text-muted-foreground",
    titleClass: "text-foreground",
    actionButtonClass: "border-border text-foreground",
  },
  ok: {
    label: "Dentro do orçamento",
    shortLabel: "Saudável",
    hex: "#6fe4d4",
    strokeHex: "#6fe4d4",
    bandFill: "rgba(111, 228, 212, 0.08)",
    textClass: "text-primary",
    badgeClass: "border-primary/35 bg-primary/10 text-primary",
    containerBorderClass: "border-border",
    bannerClass: "border-primary/30 bg-primary/8",
    iconClass: "text-primary",
    titleClass: "text-primary",
    actionButtonClass: "border-primary/40 text-primary",
  },
  warning: {
    label: "Atenção: próximo do limite",
    shortLabel: "Atenção",
    hex: "#facc15",
    strokeHex: "#eab308",
    bandFill: "rgba(250, 204, 21, 0.09)",
    textClass: "text-yellow-400",
    badgeClass: "border-yellow-500/45 bg-yellow-500/15 text-yellow-200",
    containerBorderClass: "border-yellow-500/45",
    bannerClass: "border-yellow-500/40 bg-yellow-500/12",
    iconClass: "text-yellow-400",
    titleClass: "text-yellow-200",
    actionButtonClass: "border-yellow-500/45 text-yellow-200",
  },
  critical: {
    label: "Crítico: quase no limite",
    shortLabel: "Crítico",
    hex: "#f87171",
    strokeHex: "#ef4444",
    bandFill: "rgba(239, 68, 68, 0.11)",
    textClass: "text-red-400",
    badgeClass: "border-red-500/50 bg-red-500/18 text-red-200",
    containerBorderClass: "border-red-500/50",
    bannerClass: "border-red-500/45 bg-red-500/14",
    iconClass: "text-red-400",
    titleClass: "text-red-200",
    actionButtonClass: "border-red-500/45 text-red-200",
  },
  exceeded: {
    label: "Orçamento excedido",
    shortLabel: "Excedido",
    hex: "#ef4444",
    strokeHex: "#dc2626",
    bandFill: "rgba(220, 38, 38, 0.14)",
    textClass: "text-red-400",
    badgeClass: "border-red-500/60 bg-red-500/22 text-red-100",
    containerBorderClass: "border-red-500/60",
    bannerClass: "border-red-500/55 bg-red-500/16",
    iconClass: "text-red-400",
    titleClass: "text-red-200",
    actionButtonClass: "border-red-500/55 text-red-100",
  },
}

export interface EvaluatedBudgetStatus {
  level: BudgetAlertLevel
  hasLimit: boolean
  limitValue: number
  rawPercent: number
  displayPercent: number
  proximityRatio: number
  remainingCredits: number
  exceededCredits: number
  warningThresholdPercent: number
  criticalThresholdPercent: number
  warningCredits: number
  criticalCredits: number
}

export function evaluateBudgetStatus(
  consumedCredits: number,
  limitCredits: number | null,
  warningThresholdPercent: number
): EvaluatedBudgetStatus {
  const hasLimit = typeof limitCredits === "number" && limitCredits > 0
  const limitValue = hasLimit ? limitCredits : 0
  const safeWarning = Math.min(95, Math.max(50, Math.round(warningThresholdPercent)))
  const criticalThresholdPercent = Math.max(90, Math.min(99, safeWarning + 10))
  const rawPercent = hasLimit ? (consumedCredits / limitValue) * 100 : 0
  const displayPercent = hasLimit ? Math.round(rawPercent) : 0
  const proximityRatio = hasLimit ? Math.min(1, Math.max(0, rawPercent / 100)) : 0
  const remainingCredits = hasLimit ? Math.max(0, limitValue - consumedCredits) : 0
  const exceededCredits = hasLimit ? Math.max(0, consumedCredits - limitValue) : 0
  const warningCredits = hasLimit ? Math.round((limitValue * safeWarning) / 100) : 0
  const criticalCredits = hasLimit ? Math.round((limitValue * criticalThresholdPercent) / 100) : 0

  const level: BudgetAlertLevel = !hasLimit
    ? "unset"
    : rawPercent >= 100
      ? "exceeded"
      : rawPercent >= criticalThresholdPercent
        ? "critical"
        : rawPercent >= safeWarning
          ? "warning"
          : "ok"

  return {
    level,
    hasLimit,
    limitValue,
    rawPercent,
    displayPercent,
    proximityRatio,
    remainingCredits,
    exceededCredits,
    warningThresholdPercent: safeWarning,
    criticalThresholdPercent,
    warningCredits,
    criticalCredits,
  }
}

export function isSameBudgetConfig(
  a: MonthlyBudgetConfig | null | undefined,
  b: MonthlyBudgetConfig | null | undefined
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.limitCredits === b.limitCredits &&
    a.warningThresholdPercent === b.warningThresholdPercent &&
    (a.emailAlertsEnabled ?? true) === (b.emailAlertsEnabled ?? true) &&
    (a.alertEmail ?? "") === (b.alertEmail ?? "") &&
    (a.notifyAt80 ?? true) === (b.notifyAt80 ?? true) &&
    (a.notifyAt90 ?? true) === (b.notifyAt90 ?? true)
  )
}

export function isSameBudgetAlerts(
  a: BudgetAlertItem[] | undefined,
  b: BudgetAlertItem[] | undefined
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!
    const right = b[i]!
    if (
      left.id !== right.id ||
      left.read !== right.read ||
      left.emailStatus !== right.emailStatus ||
      left.thresholdPercent !== right.thresholdPercent ||
      left.usagePercent !== right.usagePercent ||
      left.createdAt !== right.createdAt
    ) {
      return false
    }
  }
  return true
}

interface CreditUsageBudgetProps {
  currentMonthLabel: string
  currentMonthCredits: number
  budget: MonthlyBudgetConfig
  accountEmail?: string
  alerts: BudgetAlertItem[]
  emailAlertsProviderConfigured: boolean
  creditValueBRL?: number
  currency?: string
  seriesMode: "cumulative" | "monthly"
  onSwitchToMonthly: () => void
  onDraftChange?: (draft: MonthlyBudgetConfig) => void
  onSaveBudget: (next: MonthlyBudgetConfig) => Promise<void>
  onSendTestAlert: (recipientEmail?: string) => Promise<BudgetAlertItem>
  onNotifyBudgetEmail?: (
    thresholdPercent: 80 | 90 | 100,
    recipientEmail?: string
  ) => Promise<BudgetAlertItem>
  onMarkAlertRead: (alertId: string) => Promise<void>
  onMarkAllAlertsRead: () => Promise<void>
  onOpenAlertHistory?: () => void
}

const QUICK_LIMIT_PRESETS = [50, 150, 500, 1000] as const
const THRESHOLD_OPTIONS = [70, 80, 90] as const

function formatCredits(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value)
}

function formatBRL(value: number, currency = "BRL"): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatAlertDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d)
}

function describeDelivery(alert: BudgetAlertItem): string {
  if (alert.emailStatus === "sent") {
    return `E-mail enviado para ${alert.recipientEmail}`
  }
  if (alert.emailStatus === "failed") {
    return `Falha no envio por e-mail${alert.emailError ? ` (${alert.emailError})` : ""} · registrado no painel`
  }
  if (alert.emailStatus === "skipped") {
    return "Alerta exibido apenas no painel (e-mail desativado)"
  }
  return alert.recipientEmail
    ? `Alerta no painel · destino configurado: ${alert.recipientEmail}`
    : "Alerta registrado no painel"
}

export const CreditUsageBudget = memo(function CreditUsageBudget({
  currentMonthLabel,
  currentMonthCredits,
  budget,
  accountEmail,
  alerts,
  emailAlertsProviderConfigured,
  creditValueBRL,
  currency = "BRL",
  seriesMode,
  onSwitchToMonthly,
  onDraftChange,
  onSaveBudget,
  onSendTestAlert,
  onNotifyBudgetEmail,
  onMarkAlertRead,
  onMarkAllAlertsRead,
  onOpenAlertHistory,
}: CreditUsageBudgetProps) {
  const [draftLimit, setDraftLimit] = useState<string | null>(null)
  const [draftThreshold, setDraftThreshold] = useState<number | null>(null)
  const [draftEmailEnabled, setDraftEmailEnabled] = useState<boolean | null>(null)
  const [draftAlertEmail, setDraftAlertEmail] = useState<string | null>(null)
  const [draftNotify80, setDraftNotify80] = useState<boolean | null>(null)
  const [draftNotify90, setDraftNotify90] = useState<boolean | null>(null)

  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showAlertsPanel, setShowAlertsPanel] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isTestingAlert, setIsTestingAlert] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)
  const [alertFeedback, setAlertFeedback] = useState<string | null>(null)

  const limitInput =
    draftLimit ?? (budget.limitCredits !== null ? String(budget.limitCredits) : "")
  const thresholdInput = draftThreshold ?? budget.warningThresholdPercent
  const emailAlertsEnabled = draftEmailEnabled ?? (budget.emailAlertsEnabled ?? true)
  const alertEmailInput = draftAlertEmail ?? (budget.alertEmail || accountEmail || "")
  const notifyAt80 = draftNotify80 ?? (budget.notifyAt80 ?? true)
  const notifyAt90 = draftNotify90 ?? (budget.notifyAt90 ?? true)

  const trimmedLimit = limitInput.trim()
  const parsedDraftLimit = trimmedLimit ? Number.parseInt(trimmedLimit, 10) : null
  const isDraftValidNumber =
    parsedDraftLimit !== null &&
    Number.isInteger(parsedDraftLimit) &&
    parsedDraftLimit >= 1 &&
    parsedDraftLimit <= 1_000_000

  const effectiveLimit =
    draftLimit === null
      ? budget.limitCredits
      : trimmedLimit === ""
        ? null
        : isDraftValidNumber
          ? parsedDraftLimit
          : budget.limitCredits

  const status = useMemo(
    () => evaluateBudgetStatus(currentMonthCredits, effectiveLimit, thresholdInput),
    [currentMonthCredits, effectiveLimit, thresholdInput]
  )

  const theme = BUDGET_VISUAL_THEMES[status.level]

  const unreadAlerts = useMemo(() => alerts.filter((item) => !item.read), [alerts])

  const hasUnsavedLimitOrThreshold =
    (draftLimit !== null &&
      ((trimmedLimit === "" && budget.limitCredits !== null) ||
        (isDraftValidNumber && parsedDraftLimit !== budget.limitCredits))) ||
    (draftThreshold !== null && draftThreshold !== budget.warningThresholdPercent)

  const hasUnsavedAlertPrefs =
    (draftEmailEnabled !== null && draftEmailEnabled !== (budget.emailAlertsEnabled ?? true)) ||
    (draftAlertEmail !== null &&
      draftAlertEmail.trim().toLowerCase() !==
        (budget.alertEmail || accountEmail || "").trim().toLowerCase()) ||
    (draftNotify80 !== null && draftNotify80 !== (budget.notifyAt80 ?? true)) ||
    (draftNotify90 !== null && draftNotify90 !== (budget.notifyAt90 ?? true))

  const buildPayload = useCallback(
    (overrideLimit?: number | null, overrideThreshold?: number): MonthlyBudgetConfig => {
      const cleanEmail = alertEmailInput.trim().toLowerCase()
      return {
        limitCredits: overrideLimit !== undefined ? overrideLimit : effectiveLimit,
        warningThresholdPercent:
          overrideThreshold !== undefined ? overrideThreshold : thresholdInput,
        emailAlertsEnabled,
        ...(cleanEmail ? { alertEmail: cleanEmail } : {}),
        notifyAt80,
        notifyAt90,
      }
    },
    [
      alertEmailInput,
      effectiveLimit,
      emailAlertsEnabled,
      notifyAt80,
      notifyAt90,
      thresholdInput,
    ]
  )

  const handleLimitChange = useCallback(
    (raw: string) => {
      setDraftLimit(raw)
      setFormError(null)
      setSavedNotice(null)

      const clean = raw.trim()
      if (clean === "") {
        onDraftChange?.(buildPayload(null))
        return
      }
      const parsed = Number.parseInt(clean, 10)
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 1_000_000) {
        onDraftChange?.(buildPayload(parsed))
      }
    },
    [buildPayload, onDraftChange]
  )

  const handleThresholdChange = useCallback(
    (pct: number) => {
      setDraftThreshold(pct)
      setFormError(null)
      setSavedNotice(null)
      onDraftChange?.(buildPayload(undefined, pct))
    },
    [buildPayload, onDraftChange]
  )

  const validateAlertEmail = (): boolean => {
    const cleanEmail = alertEmailInput.trim()
    if (emailAlertsEnabled && cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError("Informe um endereço de e-mail válido para receber os alertas.")
      return false
    }
    return true
  }

  const persistBudgetAndAlerts = async (overrideLimit?: number | null, noticeText = "Salvo") => {
    if (overrideLimit === undefined && trimmedLimit !== "" && !isDraftValidNumber) {
      setFormError("Informe um número inteiro entre 1 e 1.000.000 créditos.")
      return
    }
    if (!validateAlertEmail()) return

    const nextLimit =
      overrideLimit !== undefined
        ? overrideLimit
        : trimmedLimit === ""
          ? null
          : parsedDraftLimit

    setIsSaving(true)
    setFormError(null)
    setSavedNotice(null)
    try {
      await onSaveBudget(buildPayload(nextLimit))
      setDraftLimit(null)
      setDraftThreshold(null)
      setDraftEmailEnabled(null)
      setDraftAlertEmail(null)
      setDraftNotify80(null)
      setDraftNotify90(null)
      setSavedNotice(noticeText)
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar as configurações de orçamento."
      )
    } finally {
      setIsSaving(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await persistBudgetAndAlerts(undefined, "Salvo")
  }

  const handleClearLimit = async () => {
    await persistBudgetAndAlerts(null, "Limite removido")
    onDraftChange?.({
      ...buildPayload(null),
    })
  }

  const handleSendTest = async () => {
    if (!validateAlertEmail()) return
    setIsTestingAlert(true)
    setFormError(null)
    setAlertFeedback(null)
    try {
      const cleanEmail = alertEmailInput.trim() || undefined
      const result = await onSendTestAlert(cleanEmail)
      if (result.emailStatus === "sent") {
        setAlertFeedback(`E-mail de teste enviado via Resend para ${result.recipientEmail}.`)
      } else if (result.emailStatus === "failed") {
        setAlertFeedback(
          `Alerta registrado no painel; falha no envio via Resend${result.emailError ? `: ${result.emailError}` : "."}`
        )
      } else {
        setAlertFeedback(
          "Notificação de teste registrada no painel. Configure RESEND_API_KEY no servidor para envio automático por e-mail."
        )
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Não foi possível enviar o alerta de teste."
      )
    } finally {
      setIsTestingAlert(false)
    }
  }

  const handleNotifyThresholdEmail = async (thresholdPercent: 80 | 90 | 100) => {
    if (!onNotifyBudgetEmail || !validateAlertEmail()) return
    setIsTestingAlert(true)
    setFormError(null)
    setAlertFeedback(null)
    try {
      const cleanEmail = alertEmailInput.trim() || undefined
      const result = await onNotifyBudgetEmail(thresholdPercent, cleanEmail)
      if (result.emailStatus === "sent") {
        setAlertFeedback(
          `Alerta de ${thresholdPercent}% enviado via Resend para ${result.recipientEmail}.`
        )
      } else if (result.emailStatus === "failed") {
        setFormError(
          `Falha no envio via Resend${result.emailError ? `: ${result.emailError}` : "."}`
        )
      } else {
        setAlertFeedback(
          "Alerta registrado no painel. Configure RESEND_API_KEY no servidor para envio por e-mail."
        )
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Não foi possível enviar o alerta de orçamento."
      )
    } finally {
      setIsTestingAlert(false)
    }
  }

  const progressScale = status.proximityRatio
  const progressFillColor = theme.hex
  const statusTextColor = theme.textClass

  return (
    <div className="border-b border-border px-5 py-4">
      {/* Always-visible budget monitoring row + direct input field */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label
              htmlFor="monthly-budget-limit-input"
              className="font-medium text-foreground"
            >
              Limite de orçamento mensal
            </label>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            <span className="text-muted-foreground">{currentMonthLabel}</span>

            {status.level === "ok" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${theme.badgeClass}`}
              >
                <ShieldCheck className={`h-3 w-3 ${theme.iconClass}`} />
                Saudável ({status.displayPercent}%)
              </Badge>
            )}

            {status.level === "warning" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${theme.badgeClass}`}
              >
                <AlertTriangle className={`h-3 w-3 ${theme.iconClass}`} />
                Atenção: {status.displayPercent}% do limite mensal
              </Badge>
            )}

            {status.level === "critical" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${theme.badgeClass}`}
              >
                <AlertOctagon className={`h-3 w-3 ${theme.iconClass}`} />
                Crítico: {status.displayPercent}% do limite mensal
              </Badge>
            )}

            {status.level === "exceeded" && (
              <Badge
                role="status"
                aria-live="polite"
                className={`font-medium ${theme.badgeClass}`}
              >
                <AlertOctagon className={`h-3 w-3 ${theme.iconClass}`} />
                {status.exceededCredits > 0
                  ? `Limite excedido (${status.displayPercent}%)`
                  : "Limite mensal atingido (100%)"}
              </Badge>
            )}
          </div>

          {status.hasLimit ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Consumo monitorado:{" "}
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {formatCredits(currentMonthCredits)}
              </span>
              <span> de </span>
              <span className="font-mono font-medium tabular-nums text-foreground">
                {formatCredits(status.limitValue)} cr
              </span>
              <span aria-hidden="true"> · </span>
              <span className={`font-mono font-semibold tabular-nums ${statusTextColor}`}>
                {status.displayPercent}%
              </span>
              {typeof creditValueBRL === "number" && creditValueBRL > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">
                    {formatBRL(currentMonthCredits * creditValueBRL, currency)} /{" "}
                    {formatBRL(status.limitValue * creditValueBRL, currency)}
                  </span>
                </>
              )}
              <span aria-hidden="true"> · </span>
              <span>
                Alertas:{" "}
                {[notifyAt80 ? "80%" : null, notifyAt90 ? "90%" : null]
                  .filter(Boolean)
                  .join(" e ") || "desativados"}
              </span>
              {(hasUnsavedLimitOrThreshold || hasUnsavedAlertPrefs) && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="text-yellow-300">Alteração pendente</span>
                </>
              )}
              {savedNotice && !hasUnsavedLimitOrThreshold && !hasUnsavedAlertPrefs && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="text-primary">{savedNotice}</span>
                </>
              )}
            </p>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Consumo no mês selecionado:{" "}
              <span className="font-mono font-medium tabular-nums text-foreground">
                {formatCredits(currentMonthCredits)} cr
              </span>
              <span aria-hidden="true"> · </span>
              Informe um limite em créditos ao lado para ativar alertas automáticos em 80% e 90%.
            </p>
          )}
        </div>

        {/* Direct inline numeric input + save + options + email alerts button */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <Input
              id="monthly-budget-limit-input"
              type="number"
              inputMode="numeric"
              min={1}
              max={1000000}
              step={1}
              placeholder="Limite (cr)"
              aria-label="Limite de orçamento mensal em créditos"
              value={limitInput}
              onChange={(e) => handleLimitChange(e.target.value)}
              disabled={isSaving}
              className="h-8 w-32 bg-input font-mono text-xs tabular-nums"
            />
            <Button
              type="submit"
              size="sm"
              disabled={
                isSaving ||
                (!hasUnsavedLimitOrThreshold &&
                  !hasUnsavedAlertPrefs &&
                  budget.limitCredits === effectiveLimit)
              }
              className="h-8 whitespace-nowrap bg-primary px-3 text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Check className="mr-1 h-3.5 w-3.5" />
              {isSaving ? "Salvando..." : "Salvar"}
            </Button>
          </div>

          {status.hasLimit && (
            <button
              type="button"
              onClick={handleClearLimit}
              disabled={isSaving}
              aria-label="Remover limite mensal"
              title="Remover limite mensal"
              className="inline-flex h-8 items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              Limpar
            </button>
          )}

          {status.hasLimit && seriesMode === "cumulative" && (
            <button
              type="button"
              onClick={onSwitchToMonthly}
              className="h-8 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Ver linha mensal
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setShowAlertsPanel((prev) => !prev)
              setAlertFeedback(null)
            }}
            aria-expanded={showAlertsPanel}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2.5 text-xs font-medium transition-colors ${
              showAlertsPanel
                ? "border-border bg-secondary text-foreground"
                : unreadAlerts.length > 0
                  ? "border-yellow-500/45 bg-yellow-500/12 text-yellow-200 hover:bg-yellow-500/20"
                  : "border-border bg-background/70 text-muted-foreground hover:text-foreground"
            }`}
          >
            <Bell className="h-3.5 w-3.5" />
            Alertas 80% / 90%
            {unreadAlerts.length > 0 && (
              <span className="font-mono tabular-nums">({unreadAlerts.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            aria-expanded={showAdvanced}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2.5 text-xs font-medium transition-colors ${
              showAdvanced
                ? "border-border bg-secondary text-foreground"
                : "border-border bg-background/70 text-muted-foreground hover:text-foreground"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Limiar ({thresholdInput}%)
          </button>
        </div>
      </form>

      {formError && (
        <p className="mt-2 text-xs text-red-400" role="alert">
          {formError}
        </p>
      )}

      {/* Optional quick presets & badge threshold selector */}
      {showAdvanced && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-muted-foreground">Sugestões:</span>
            {QUICK_LIMIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={isSaving}
                onClick={() => handleLimitChange(String(preset))}
                className={`whitespace-nowrap shrink-0 rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                  limitInput === String(preset)
                    ? "border-primary/60 bg-primary/15 text-foreground"
                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                {formatCredits(preset)} cr
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Badge de aviso a partir de:</span>
            <div
              role="group"
              aria-label="Percentual de aviso visual"
              className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
            >
              {THRESHOLD_OPTIONS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleThresholdChange(pct)}
                  className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors ${
                    thresholdInput === pct
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Progress track with yellow warning & red critical/exceeded proximity zones */}
      {status.hasLimit && (
        <div className="mt-3">
          <div
            role="progressbar"
            aria-label="Percentual do orçamento mensal consumido"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, status.displayPercent)}
            className="relative h-2.5 w-full overflow-hidden rounded-full bg-secondary"
          >
            {/* Subtle proximity zones inside the track */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 bg-yellow-500/15"
              style={{
                left: `${status.warningThresholdPercent}%`,
                width: `${Math.max(0, status.criticalThresholdPercent - status.warningThresholdPercent)}%`,
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 right-0 bottom-0 bg-red-500/18"
              style={{
                left: `${status.criticalThresholdPercent}%`,
              }}
            />
            <div
              className="h-full w-full origin-left rounded-full transition-[transform,background-color] duration-200 ease-out"
              style={{
                transform: `scaleX(${progressScale})`,
                backgroundColor: progressFillColor,
              }}
            />
            <div
              aria-hidden="true"
              title={`Faixa amarela (atenção): ${status.warningThresholdPercent}%`}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-yellow-400/90"
              style={{ left: `${status.warningThresholdPercent}%` }}
            />
            <div
              aria-hidden="true"
              title={`Faixa vermelha (crítico): ${status.criticalThresholdPercent}%`}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-red-400/95"
              style={{ left: `${status.criticalThresholdPercent}%` }}
            />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="font-mono tabular-nums">0 cr</span>
            <span className="font-mono tabular-nums">
              <span className="text-yellow-400">
                Atenção ({status.warningThresholdPercent}%): {formatCredits(status.warningCredits)} cr
              </span>
              <span aria-hidden="true"> · </span>
              <span className="text-red-400">
                Crítico ({status.criticalThresholdPercent}%): {formatCredits(status.criticalCredits)} cr
              </span>
            </span>
            <span className="font-mono tabular-nums">{formatCredits(status.limitValue)} cr</span>
          </div>
        </div>
      )}

      {/* Unread 80% / 90% triggered notifications feed */}
      {unreadAlerts.length > 0 && (
        <div className="mt-3.5 space-y-2" role="region" aria-label="Alertas de orçamento ativos">
          {unreadAlerts.slice(0, 3).map((alert) => {
            const isCritical = alert.thresholdPercent >= 90
            return (
              <div
                key={alert.id}
                role="status"
                aria-live="polite"
                className={`flex flex-col gap-2 rounded-md border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                  isCritical
                    ? "border-red-500/45 bg-red-500/14"
                    : "border-yellow-500/40 bg-yellow-500/12"
                }`}
              >
                <div className="flex items-start gap-2.5 text-xs">
                  {isCritical ? (
                    <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-400" />
                  )}
                  <div>
                    <p
                      className={`font-semibold ${
                        isCritical ? "text-red-200" : "text-yellow-200"
                      }`}
                    >
                      {alert.isTest ? "[Teste] " : ""}
                      Alerta de {alert.thresholdPercent}% disparado — {alert.monthLabel}
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      <span className="font-mono font-medium tabular-nums text-foreground">
                        {formatCredits(alert.consumedCredits)} / {formatCredits(alert.limitCredits)} cr (
                        {alert.usagePercent}%)
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{describeDelivery(alert)}</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void onMarkAlertRead(alert.id)}
                  className="whitespace-nowrap shrink-0 self-start rounded-md border border-border bg-background/80 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-background sm:self-center"
                >
                  Marcar como lida
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* Email Alerts & Thresholds (80% / 90%) Configuration Panel */}
      {showAlertsPanel && (
        <div className="mt-4 border-t border-border pt-4">
          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            {/* Settings column */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <Mail className="h-3.5 w-3.5 text-primary" />
                  <span>Notificações e alertas por e-mail (80% e 90%)</span>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={emailAlertsEnabled}
                    onChange={(e) => {
                      setDraftEmailEnabled(e.target.checked)
                      setFormError(null)
                      setSavedNotice(null)
                    }}
                    disabled={isSaving}
                    className="h-3.5 w-3.5 accent-primary"
                  />
                  <span>Envio por e-mail ativo</span>
                </label>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  type="email"
                  value={alertEmailInput}
                  onChange={(e) => {
                    setDraftAlertEmail(e.target.value)
                    setFormError(null)
                    setSavedNotice(null)
                  }}
                  placeholder="seu@email.com"
                  aria-label="E-mail de destino dos alertas"
                  disabled={isSaving || !emailAlertsEnabled}
                  className="h-8 bg-input text-xs sm:max-w-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSaving}
                    onClick={() => void persistBudgetAndAlerts(undefined, "Alertas salvos")}
                    className="h-8 whitespace-nowrap bg-primary px-3 text-xs text-primary-foreground hover:bg-primary/90"
                  >
                    <Check className="mr-1 h-3.5 w-3.5" />
                    {isSaving ? "Salvando..." : "Salvar alertas"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isTestingAlert || isSaving}
                    onClick={() => void handleSendTest()}
                    className="h-8 whitespace-nowrap px-3 text-xs"
                  >
                    <Send className="mr-1 h-3 w-3" />
                    {isTestingAlert ? "Enviando..." : "Enviar teste"}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                  <input
                    type="checkbox"
                    checked={notifyAt80}
                    onChange={(e) => {
                      setDraftNotify80(e.target.checked)
                      setSavedNotice(null)
                    }}
                    disabled={isSaving}
                    className="h-3.5 w-3.5 accent-yellow-400"
                  />
                  <span>
                    Avisar em <strong className="font-mono text-yellow-400">80%</strong> do orçamento
                  </span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                  <input
                    type="checkbox"
                    checked={notifyAt90}
                    onChange={(e) => {
                      setDraftNotify90(e.target.checked)
                      setSavedNotice(null)
                    }}
                    disabled={isSaving}
                    className="h-3.5 w-3.5 accent-red-500"
                  />
                  <span>
                    Avisar em <strong className="font-mono text-red-400">90%</strong> do orçamento
                  </span>
                </label>
              </div>

              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {emailAlertsProviderConfigured
                  ? "Provedor de e-mail configurado no servidor: cada marca (80% e 90%) dispara automaticamente uma vez por mês."
                  : "Cada marca (80% e 90%) gera um alerta automático no painel uma vez por mês. Configure RESEND_API_KEY no ambiente do servidor para disparo direto na caixa de entrada."}
              </p>

              {alertFeedback && (
                <p className="text-xs text-primary" role="status">
                  {alertFeedback}
                </p>
              )}
            </div>

            {/* Recent alert dispatch history */}
            <div className="border-t border-border pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-foreground">Últimos alertas</p>
                <div className="flex items-center gap-3">
                  {unreadAlerts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onMarkAllAlertsRead()}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      Marcar todas como lidas
                    </button>
                  )}
                  {onOpenAlertHistory && (
                    <button
                      type="button"
                      onClick={onOpenAlertHistory}
                      className="text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
                    >
                      Ver histórico completo
                    </button>
                  )}
                </div>
              </div>

              {alerts.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Nenhum alerta de 80% ou 90% disparado ainda.
                </p>
              ) : (
                <ul className="mt-2 max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {alerts.slice(0, 6).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start justify-between gap-2 border-b border-border/60 pb-1.5 text-[11px] last:border-b-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <span
                          className={`font-mono font-semibold ${
                            item.thresholdPercent >= 90 ? "text-red-400" : "text-yellow-400"
                          }`}
                        >
                          {item.thresholdPercent}%
                        </span>
                        <span aria-hidden="true" className="text-muted-foreground">
                          {" "}
                          ·{" "}
                        </span>
                        <span className="text-foreground">
                          {item.isTest ? "Teste" : item.monthLabel}
                        </span>
                        <p className="truncate text-muted-foreground">
                          {item.emailStatus === "sent"
                            ? `E-mail enviado (${item.recipientEmail})`
                            : item.emailStatus === "failed"
                              ? "Falha no e-mail · alerta no painel"
                              : "Registrado no painel"}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                        {formatAlertDate(item.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live proximity banner when consumption approaches/exceeds configured threshold without an unread duplicate */}
      {unreadAlerts.length === 0 &&
        (status.level === "warning" ||
          status.level === "critical" ||
          status.level === "exceeded") && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-3.5 flex flex-col gap-3 rounded-md border px-3.5 py-3 transition-colors duration-200 sm:flex-row sm:items-center sm:justify-between ${theme.bannerClass}`}
          >
            <div className="flex items-start gap-2.5">
              {status.level === "warning" ? (
                <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${theme.iconClass}`} />
              ) : (
                <AlertOctagon className={`mt-0.5 h-4 w-4 shrink-0 ${theme.iconClass}`} />
              )}
              <div className="text-xs leading-relaxed">
                <p className={`font-semibold ${theme.titleClass}`}>
                  {status.level === "exceeded"
                    ? status.exceededCredits > 0
                      ? `Orçamento mensal excedido em ${formatCredits(status.exceededCredits)} créditos (${status.displayPercent}%)`
                      : `Limite mensal atingido (${status.displayPercent}% do orçamento utilizado)`
                    : status.level === "critical"
                      ? `Zona crítica: consumo mensal chegou a ${status.displayPercent}% do teto configurado`
                      : `Atenção: consumo mensal atingiu ${status.displayPercent}% do limite configurado`}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {status.level === "exceeded" ? (
                    <>
                      Total consumido em {currentMonthLabel}:{" "}
                      <span className="font-mono font-medium tabular-nums text-foreground">
                        {formatCredits(currentMonthCredits)} cr
                      </span>{" "}
                      frente ao teto de{" "}
                      <span className="font-mono font-medium tabular-nums text-foreground">
                        {formatCredits(status.limitValue)} cr
                      </span>
                      .
                    </>
                  ) : (
                    <>
                      Restam{" "}
                      <span className="font-mono font-medium tabular-nums text-foreground">
                        {formatCredits(status.remainingCredits)} cr
                      </span>{" "}
                      disponíveis em {currentMonthLabel} antes de atingir o teto de{" "}
                      <span className="font-mono font-medium tabular-nums text-foreground">
                        {formatCredits(status.limitValue)} cr
                      </span>
                      .
                    </>
                  )}
                </p>
              </div>
            </div>

            {onNotifyBudgetEmail && status.rawPercent >= 80 && (
              <button
                type="button"
                disabled={isTestingAlert}
                onClick={() => {
                  const targetThreshold: 80 | 90 | 100 =
                    status.rawPercent >= 100 ? 100 : status.rawPercent >= 90 ? 90 : 80
                  void handleNotifyThresholdEmail(targetThreshold)
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start rounded-md border bg-background/80 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-background disabled:opacity-50 sm:self-center ${theme.actionButtonClass}`}
              >
                <Send className="h-3 w-3" />
                {isTestingAlert
                  ? "Enviando..."
                  : `Notificar (${status.rawPercent >= 100 ? "100%" : status.rawPercent >= 90 ? "90%" : "80%"})`}
              </button>
            )}
          </div>
        )}
    </div>
  )
})
