"use client"

import { useEffect, useState } from "react"
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Mail,
  RotateCcw,
  Send,
  ShieldCheck,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useBudgetAlerts } from "@/components/budget-alerts-provider"
import {
  BUDGET_VISUAL_THEMES,
  evaluateBudgetStatus,
  type BudgetAlertItem,
  type MonthlyBudgetConfig,
} from "@/components/credit-usage-budget"

interface NotifyBudgetStatusResponse {
  provider: string
  configured: boolean
  fromAddressConfigured: boolean
  accountEmail?: string
  monthlyBudget?: MonthlyBudgetConfig
  currentMonth?: {
    monthKey: string
    monthLabel: string
    consumedCredits: number
    limitCredits: number | null
    usagePercent: number
    thresholdsReached: Array<80 | 90 | 100>
  }
}

export interface BudgetAlertSettingsProps {
  /** Optional monthly budget override. Defaults to global BudgetAlertsProvider state. */
  budget?: MonthlyBudgetConfig
  /** Authenticated account email used as default recipient fallback. */
  accountEmail?: string
  /** Current month label for contextual preview (e.g. "Novembro de 2026"). */
  currentMonthLabel?: string
  /** Current month consumed credits for live threshold calculation. */
  currentMonthCredits?: number
  /** Selected month key (YYYY-MM) forwarded when dispatching manual threshold checks. */
  selectedMonthKey?: string
  /** Whether RESEND_API_KEY is configured on the server. */
  emailAlertsProviderConfigured?: boolean
  /** Optional credit unit value in BRL for estimated monthly budget cost preview. */
  creditValueBRL?: number
  /** Currency code (default BRL). */
  currency?: string
  /** Set true when rendered with external/static data (skips backend API calls). */
  offlineMode?: boolean
  /** Optional persistence handler override. Defaults to global saveBudgetSettings (PUT /api/notify-budget). */
  onSaveBudget?: (next: MonthlyBudgetConfig) => Promise<void>
  /** Optional callback to notify parent when alert history changes. */
  onAlertsSynced?: (alerts: BudgetAlertItem[], providerConfigured: boolean) => void
  /** Optional callback to jump directly to the alert history view. */
  onOpenAlertHistory?: () => void
}

const QUICK_LIMIT_PRESETS = [50, 150, 500, 1000] as const
const WARNING_THRESHOLD_OPTIONS = [70, 80, 90] as const

function formatCredits(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value)
}

function formatCurrency(value: number, currency = "BRL"): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function BudgetAlertSettings({
  budget: propBudget,
  accountEmail: propAccountEmail,
  currentMonthLabel: propMonthLabel,
  currentMonthCredits: propMonthCredits,
  selectedMonthKey,
  emailAlertsProviderConfigured: propProviderConfigured,
  creditValueBRL,
  currency = "BRL",
  offlineMode = false,
  onSaveBudget,
  onAlertsSynced,
  onOpenAlertHistory,
}: BudgetAlertSettingsProps) {
  const globalBudget = useBudgetAlerts()

  // Fallback local fetch only when rendered outside BudgetAlertsProvider
  const [fallbackStatus, setFallbackStatus] = useState<NotifyBudgetStatusResponse | null>(null)
  const [fallbackLoading, setFallbackLoading] = useState<boolean>(!offlineMode && !globalBudget)

  // Local draft overrides (null means "use global/persisted value")
  const [draftLimit, setDraftLimit] = useState<string | null>(null)
  const [draftWarningThreshold, setDraftWarningThreshold] = useState<number | null>(null)
  const [draftEmailEnabled, setDraftEmailEnabled] = useState<boolean | null>(null)
  const [draftAlertEmail, setDraftAlertEmail] = useState<string | null>(null)
  const [draftNotify80, setDraftNotify80] = useState<boolean | null>(null)
  const [draftNotify90, setDraftNotify90] = useState<boolean | null>(null)

  const [isSaving, setIsSaving] = useState(false)
  const [isEvaluating, setIsEvaluating] = useState(false)
  const [isSendingTest, setIsSendingTest] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ tone: "ok" | "warning"; text: string } | null>(null)

  useEffect(() => {
    if (offlineMode || globalBudget) return

    const controller = new AbortController()
    let active = true

    const loadFallbackStatus = async () => {
      try {
        const res = await fetch("/api/notify-budget", {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        })
        if (!active || !res.ok) return
        const payload = (await res.json().catch(() => null)) as NotifyBudgetStatusResponse | null
        if (active && payload) {
          setFallbackStatus(payload)
        }
      } catch {
        // Ignore abort or transient network errors
      } finally {
        if (active) setFallbackLoading(false)
      }
    }

    void loadFallbackStatus()
    return () => {
      active = false
      controller.abort()
    }
  }, [offlineMode, globalBudget])

  const accountEmail = propAccountEmail ?? globalBudget?.accountEmail ?? fallbackStatus?.accountEmail

  const baseBudget: MonthlyBudgetConfig =
    (offlineMode ? propBudget : undefined) ??
    globalBudget?.budget ??
    propBudget ??
    fallbackStatus?.monthlyBudget ?? {
      limitCredits: null,
      warningThresholdPercent: 80,
      emailAlertsEnabled: true,
      alertEmail: accountEmail,
      notifyAt80: true,
      notifyAt90: true,
    }

  const limitInput =
    draftLimit ?? (baseBudget.limitCredits !== null ? String(baseBudget.limitCredits) : "")
  const warningThreshold = draftWarningThreshold ?? baseBudget.warningThresholdPercent
  const emailAlertsEnabled = draftEmailEnabled ?? (baseBudget.emailAlertsEnabled ?? true)
  const alertEmailInput = draftAlertEmail ?? (baseBudget.alertEmail || accountEmail || "")
  const notifyAt80 = draftNotify80 ?? (baseBudget.notifyAt80 ?? true)
  const notifyAt90 = draftNotify90 ?? (baseBudget.notifyAt90 ?? true)

  const trimmedLimit = limitInput.trim()
  const parsedLimit = trimmedLimit ? Number.parseInt(trimmedLimit, 10) : null
  const isLimitValid =
    parsedLimit !== null &&
    Number.isInteger(parsedLimit) &&
    parsedLimit >= 1 &&
    parsedLimit <= 1_000_000

  const effectiveLimit =
    draftLimit === null
      ? baseBudget.limitCredits
      : trimmedLimit === ""
        ? null
        : isLimitValid
          ? parsedLimit
          : baseBudget.limitCredits

  const currentMonthCredits =
    propMonthCredits ??
    globalBudget?.currentMonth?.consumedCredits ??
    fallbackStatus?.currentMonth?.consumedCredits ??
    0
  const currentMonthLabel =
    propMonthLabel ??
    globalBudget?.currentMonth?.monthLabel ??
    fallbackStatus?.currentMonth?.monthLabel ??
    "Mês atual"
  const providerConfigured =
    globalBudget?.providerConfigured ??
    fallbackStatus?.configured ??
    propProviderConfigured ??
    false
  const fromAddressConfigured =
    globalBudget?.fromAddressConfigured ?? fallbackStatus?.fromAddressConfigured ?? false
  const statusLoading = offlineMode
    ? false
    : globalBudget
      ? globalBudget.isHydrating
      : fallbackLoading

  const budgetStatus = evaluateBudgetStatus(
    currentMonthCredits,
    effectiveLimit,
    warningThreshold
  )

  const hasUnsavedChanges =
    (draftLimit !== null &&
      ((trimmedLimit === "" && baseBudget.limitCredits !== null) ||
        (isLimitValid && parsedLimit !== baseBudget.limitCredits))) ||
    (draftWarningThreshold !== null &&
      draftWarningThreshold !== baseBudget.warningThresholdPercent) ||
    (draftEmailEnabled !== null &&
      draftEmailEnabled !== (baseBudget.emailAlertsEnabled ?? true)) ||
    (draftAlertEmail !== null &&
      draftAlertEmail.trim().toLowerCase() !==
        (baseBudget.alertEmail || accountEmail || "").trim().toLowerCase()) ||
    (draftNotify80 !== null && draftNotify80 !== (baseBudget.notifyAt80 ?? true)) ||
    (draftNotify90 !== null && draftNotify90 !== (baseBudget.notifyAt90 ?? true))

  const clearDrafts = () => {
    setDraftLimit(null)
    setDraftWarningThreshold(null)
    setDraftEmailEnabled(null)
    setDraftAlertEmail(null)
    setDraftNotify80(null)
    setDraftNotify90(null)
  }

  const validateInputs = (overrideLimit?: number | null): boolean => {
    if (overrideLimit === undefined && trimmedLimit !== "" && !isLimitValid) {
      setErrorMessage("Informe um limite inteiro entre 1 e 1.000.000 créditos.")
      return false
    }
    const cleanEmail = alertEmailInput.trim()
    if (emailAlertsEnabled && cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage("Informe um endereço de e-mail válido para receber as notificações.")
      return false
    }
    return true
  }

  const persistSettings = async (overrideLimit?: number | null): Promise<boolean> => {
    if (!validateInputs(overrideLimit)) return false

    const nextLimit =
      overrideLimit !== undefined
        ? overrideLimit
        : trimmedLimit === ""
          ? null
          : parsedLimit

    const cleanEmail = alertEmailInput.trim().toLowerCase()
    const nextConfig: MonthlyBudgetConfig = {
      limitCredits: nextLimit,
      warningThresholdPercent: warningThreshold,
      emailAlertsEnabled,
      ...(cleanEmail ? { alertEmail: cleanEmail } : {}),
      notifyAt80,
      notifyAt90,
    }

    setIsSaving(true)
    setErrorMessage(null)
    setFeedback(null)

    try {
      if (offlineMode) {
        await onSaveBudget?.(nextConfig)
      } else if (onSaveBudget) {
        await onSaveBudget(nextConfig)
      } else if (globalBudget) {
        const result = await globalBudget.saveBudgetSettings(nextConfig)
        onAlertsSynced?.(result.budgetAlerts, result.providerConfigured)
      } else {
        const res = await fetch("/api/notify-budget", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          credentials: "include",
          body: JSON.stringify({
            limitCredits: nextConfig.limitCredits,
            warningThresholdPercent: nextConfig.warningThresholdPercent,
            emailAlertsEnabled: nextConfig.emailAlertsEnabled,
            alertEmail: nextConfig.alertEmail ?? null,
            notifyAt80: nextConfig.notifyAt80,
            notifyAt90: nextConfig.notifyAt90,
          }),
        })
        const payload = await res.json().catch(() => null)
        if (!res.ok || !payload?.monthlyBudget) {
          throw new Error(
            typeof payload?.error === "string"
              ? payload.error
              : `Erro ${res.status} ao salvar configurações em /api/notify-budget.`
          )
        }
        setFallbackStatus((prev) =>
          prev
            ? {
                ...prev,
                monthlyBudget: payload.monthlyBudget,
                currentMonth: payload.currentMonth ?? prev.currentMonth,
                configured: Boolean(payload.emailAlertsProviderConfigured ?? prev.configured),
              }
            : prev
        )
        if (Array.isArray(payload.budgetAlerts)) {
          onAlertsSynced?.(
            payload.budgetAlerts,
            Boolean(payload.emailAlertsProviderConfigured ?? providerConfigured)
          )
        }
      }

      clearDrafts()
      setFeedback({
        tone: "ok",
        text:
          nextLimit === null
            ? "Limite de orçamento mensal removido e sincronizado."
            : `Configurações salvas em /api/notify-budget (${formatCredits(nextLimit)} créditos/mês).`,
      })
      return true
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar o limite e as preferências de notificação."
      )
      return false
    } finally {
      setIsSaving(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await persistSettings()
  }

  const handleNotifyBudget = async (mode: "evaluate" | "test") => {
    if (!validateInputs()) return

    if (offlineMode) {
      setFeedback({
        tone: "warning",
        text: "Modo de demonstração local: conecte-se à conta para disparar alertas via /api/notify-budget.",
      })
      return
    }

    if (mode === "evaluate") {
      setIsEvaluating(true)
    } else {
      setIsSendingTest(true)
    }
    setErrorMessage(null)
    setFeedback(null)

    try {
      // Persist pending preference edits first so /api/notify-budget reads the latest settings
      if (hasUnsavedChanges) {
        const saved = await persistSettings()
        if (!saved) return
      }

      const cleanEmail = alertEmailInput.trim().toLowerCase() || undefined
      let result: {
        dispatchedCount: number
        sent: boolean
        alert: BudgetAlertItem | null
        budgetAlerts: BudgetAlertItem[]
        usagePercent?: number
        thresholdsReached?: Array<80 | 90 | 100>
        emailAlertsProviderConfigured: boolean
      }

      if (globalBudget) {
        result = await globalBudget.notifyBudget({
          mode,
          monthKey: selectedMonthKey,
          recipientEmail: cleanEmail,
        })
      } else {
        const res = await fetch("/api/notify-budget", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          credentials: "include",
          body: JSON.stringify(
            mode === "test"
              ? {
                  isTest: true,
                  ...(selectedMonthKey ? { monthKey: selectedMonthKey } : {}),
                  ...(cleanEmail ? { recipientEmail: cleanEmail } : {}),
                }
              : {
                  evaluateThresholds: true,
                  ...(selectedMonthKey ? { monthKey: selectedMonthKey } : {}),
                  ...(cleanEmail ? { recipientEmail: cleanEmail } : {}),
                }
          ),
        })
        const payload = await res.json().catch(() => null)
        if (!res.ok && !payload?.alert) {
          throw new Error(
            typeof payload?.error === "string"
              ? payload.error
              : `Erro ${res.status} ao processar notificação em /api/notify-budget.`
          )
        }
        result = {
          dispatchedCount:
            typeof payload?.dispatchedCount === "number"
              ? payload.dispatchedCount
              : payload?.alert
                ? 1
                : 0,
          sent: Boolean(payload?.sent),
          alert: (payload?.alert as BudgetAlertItem | null) ?? null,
          budgetAlerts: Array.isArray(payload?.budgetAlerts)
            ? (payload.budgetAlerts as BudgetAlertItem[])
            : [],
          usagePercent: payload?.usagePercent,
          thresholdsReached: payload?.thresholdsReached,
          emailAlertsProviderConfigured: Boolean(
            payload?.emailAlertsProviderConfigured ?? providerConfigured
          ),
        }
      }

      onAlertsSynced?.(result.budgetAlerts, result.emailAlertsProviderConfigured)

      if (mode === "test") {
        const alert = result.alert
        if (alert?.emailStatus === "sent") {
          setFeedback({
            tone: "ok",
            text: `E-mail de teste enviado via Resend para ${alert.recipientEmail}.`,
          })
        } else if (alert?.emailStatus === "failed") {
          setErrorMessage(
            `Falha no envio via Resend${alert.emailError ? `: ${alert.emailError}` : "."}`
          )
        } else {
          setFeedback({
            tone: "warning",
            text: "Teste registrado no histórico do painel. Configure RESEND_API_KEY no servidor para entrega por e-mail.",
          })
        }
        return
      }

      const usagePercent =
        typeof result.usagePercent === "number"
          ? result.usagePercent
          : budgetStatus.displayPercent

      if (result.dispatchedCount > 0) {
        setFeedback({
          tone: result.sent ? "ok" : "warning",
          text: result.sent
            ? `${result.dispatchedCount} ${result.dispatchedCount === 1 ? "alerta enviado" : "alertas enviados"} por e-mail via Resend (${usagePercent}% do orçamento).`
            : `${result.dispatchedCount} ${result.dispatchedCount === 1 ? "alerta registrado" : "alertas registrados"} no painel (${usagePercent}% do orçamento).`,
        })
      } else {
        const reached = Array.isArray(result.thresholdsReached) ? result.thresholdsReached : []
        setFeedback({
          tone: "ok",
          text:
            reached.length > 0
              ? `Consumo em ${usagePercent}% (${reached.map((t) => `${t}%`).join(", ")}): todos os alertas atingidos neste mês já foram enviados.`
              : `Consumo atual em ${usagePercent}% do orçamento — nenhum gatilho de 80% ou 90% atingido neste mês.`,
        })
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Falha ao comunicar com /api/notify-budget."
      )
    } finally {
      setIsEvaluating(false)
      setIsSendingTest(false)
    }
  }

  const threshold80Credits =
    budgetStatus.hasLimit ? Math.round(budgetStatus.limitValue * 0.8) : null
  const threshold90Credits =
    budgetStatus.hasLimit ? Math.round(budgetStatus.limitValue * 0.9) : null

  return (
    <div
      className="px-5 py-5"
      role="region"
      aria-label="Configurações de orçamento mensal e alertas por e-mail"
    >
      {/* Header + Resend readiness summary */}
      <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-foreground">
            Configurações de Orçamento e Alertas
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Defina o limite mensal de créditos e gerencie notificações automáticas de 80% e 90% via{" "}
            <span className="font-mono text-foreground">/api/notify-budget</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck
              className={`h-3.5 w-3.5 shrink-0 ${
                providerConfigured ? "text-emerald-400" : "text-orange-400"
              }`}
            />
            <span className={providerConfigured ? "text-foreground" : "text-orange-300"}>
              {statusLoading
                ? "Verificando Resend..."
                : providerConfigured
                  ? "Resend ativo"
                  : "RESEND_API_KEY pendente"}
            </span>
          </span>
          {!statusLoading && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                {fromAddressConfigured
                  ? "Remetente personalizado"
                  : "Remetente padrão Resend"}
              </span>
            </>
          )}
          {onOpenAlertHistory && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onOpenAlertHistory}
                className="font-medium text-primary hover:underline"
              >
                Ver histórico
              </button>
            </>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-5 grid gap-6 lg:grid-cols-2">
        {/* Column 1: Monthly Budget Limit */}
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="budget-settings-limit-input"
              className="text-xs font-semibold text-foreground"
            >
              1. Limite de orçamento mensal
            </label>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {currentMonthLabel}: {formatCredits(currentMonthCredits)} cr
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="budget-settings-limit-input"
              type="number"
              inputMode="numeric"
              min={1}
              max={1000000}
              step={1}
              placeholder="Ex.: 500"
              value={limitInput}
              onChange={(e) => {
                setDraftLimit(e.target.value)
                setErrorMessage(null)
                setFeedback(null)
              }}
              disabled={isSaving}
              className="h-9 w-40 bg-input font-mono text-xs tabular-nums"
            />
            <span className="text-xs text-muted-foreground">créditos / mês</span>

            {budgetStatus.hasLimit && (
              <button
                type="button"
                onClick={() => void persistSettings(null)}
                disabled={isSaving}
                className="ml-auto inline-flex h-8 items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                Remover limite
              </button>
            )}
          </div>

          {/* Quick presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] text-muted-foreground">Sugestões rápidas:</span>
            {QUICK_LIMIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={isSaving}
                onClick={() => {
                  setDraftLimit(String(preset))
                  setErrorMessage(null)
                  setFeedback(null)
                }}
                className={`whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                  limitInput === String(preset)
                    ? "border-primary/60 bg-primary/15 text-foreground"
                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                {formatCredits(preset)} cr
              </button>
            ))}
          </div>

          {/* Visual warning threshold selector */}
          <div className="border-t border-border/70 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-foreground">
                  Limiar do aviso visual no gráfico
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Exibe o indicador laranja quando o mês atingir este percentual
                </p>
              </div>

              <div
                role="group"
                aria-label="Percentual de aviso visual no painel"
                className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
              >
                {WARNING_THRESHOLD_OPTIONS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      setDraftWarningThreshold(pct)
                      setErrorMessage(null)
                      setFeedback(null)
                    }}
                    className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors ${
                      warningThreshold === pct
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

          {/* Live projection summary */}
          <div className="border-t border-border/70 pt-3.5 text-xs text-muted-foreground">
            {budgetStatus.hasLimit ? (
              <div className="space-y-1">
                <p>
                  Consumo atual:{" "}
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {formatCredits(currentMonthCredits)} / {formatCredits(budgetStatus.limitValue)} cr
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${BUDGET_VISUAL_THEMES[budgetStatus.level].textClass}`}
                  >
                    {budgetStatus.displayPercent}%
                  </span>
                </p>
                {typeof creditValueBRL === "number" && creditValueBRL > 0 && (
                  <p className="text-[11px]">
                    Valor estimado do teto mensal:{" "}
                    <span className="font-mono tabular-nums text-foreground">
                      {formatCurrency(budgetStatus.limitValue * creditValueBRL, currency)}
                    </span>
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[11px]">
                Nenhum limite ativo. Defina um valor em créditos para habilitar o monitoramento e os
                disparos automáticos em 80% e 90%.
              </p>
            )}
          </div>
        </div>

        {/* Column 2: Email Notification Preferences + /api/notify-budget Integration */}
        <div className="space-y-4 border-t border-border pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="h-3.5 w-3.5 text-primary" />
              <span className="text-xs font-semibold text-foreground">
                2. Preferências de notificação por e-mail
              </span>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={emailAlertsEnabled}
                onChange={(e) => {
                  setDraftEmailEnabled(e.target.checked)
                  setErrorMessage(null)
                  setFeedback(null)
                }}
                disabled={isSaving}
                className="h-3.5 w-3.5 accent-primary"
              />
              <span className="text-foreground">Ativo</span>
            </label>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="budget-settings-email-input"
              className="block text-[11px] font-medium text-muted-foreground"
            >
              E-mail destinatário dos alertas
            </label>
            <Input
              id="budget-settings-email-input"
              type="email"
              value={alertEmailInput}
              onChange={(e) => {
                setDraftAlertEmail(e.target.value)
                setErrorMessage(null)
                setFeedback(null)
              }}
              placeholder="seu@email.com"
              disabled={isSaving || !emailAlertsEnabled}
              className="h-9 bg-input text-xs"
            />
          </div>

          {/* 80% & 90% triggers */}
          <div className="space-y-2 border-t border-border/70 pt-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Gatilhos automáticos de envio (1 vez por mês por patamar)
            </p>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border/70 bg-background/40 px-3 py-2 text-xs transition-colors hover:bg-secondary/30">
              <span className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={notifyAt80}
                  onChange={(e) => {
                    setDraftNotify80(e.target.checked)
                    setFeedback(null)
                  }}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 accent-orange-500"
                />
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                <span className="text-foreground">Aviso preventivo em 80%</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {threshold80Credits !== null ? `${formatCredits(threshold80Credits)} cr` : "—"}
              </span>
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border/70 bg-background/40 px-3 py-2 text-xs transition-colors hover:bg-secondary/30">
              <span className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={notifyAt90}
                  onChange={(e) => {
                    setDraftNotify90(e.target.checked)
                    setFeedback(null)
                  }}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 accent-red-500"
                />
                <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-red-400" />
                <span className="text-foreground">Alerta crítico em 90%</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {threshold90Credits !== null ? `${formatCredits(threshold90Credits)} cr` : "—"}
              </span>
            </label>
          </div>

          {/* Primary Save + /api/notify-budget Actions */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3.5">
            <Button
              type="submit"
              size="sm"
              disabled={isSaving || isEvaluating || isSendingTest}
              className="h-8 whitespace-nowrap bg-primary px-3.5 text-xs text-primary-foreground hover:bg-primary/90"
            >
              <Check className="mr-1.5 h-3.5 w-3.5" />
              {isSaving ? "Salvando..." : "Salvar preferências"}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={
                isSaving || isEvaluating || isSendingTest || !budgetStatus.hasLimit
              }
              onClick={() => void handleNotifyBudget("evaluate")}
              className="h-8 whitespace-nowrap px-3 text-xs"
            >
              <Bell className="mr-1.5 h-3.5 w-3.5" />
              {isEvaluating ? "Verificando..." : "Verificar e notificar agora"}
            </Button>

            <button
              type="button"
              disabled={isSaving || isEvaluating || isSendingTest}
              onClick={() => void handleNotifyBudget("test")}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              <Send className="h-3 w-3" />
              {isSendingTest ? "Enviando..." : "Enviar teste"}
            </button>
          </div>

          {errorMessage && (
            <p className="text-xs text-red-400" role="alert">
              {errorMessage}
            </p>
          )}

          {feedback && (
            <p
              role="status"
              className={`flex items-center gap-1.5 text-xs ${
                feedback.tone === "warning" ? "text-orange-300" : "text-primary"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>{feedback.text}</span>
            </p>
          )}
        </div>
      </form>
    </div>
  )
}
