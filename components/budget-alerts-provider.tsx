"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import {
  isSameBudgetAlerts,
  isSameBudgetConfig,
  type BudgetAlertItem,
  type MonthlyBudgetConfig,
} from "@/components/credit-usage-budget"

export interface CurrentMonthBudgetSnapshot {
  monthKey: string
  monthLabel: string
  consumedCredits: number
  limitCredits: number | null
  usagePercent: number
  thresholdsReached: Array<80 | 90 | 100>
}

export interface NotifyBudgetDispatchResult {
  monthKey?: string
  monthLabel?: string
  consumedCredits?: number
  limitCredits?: number
  usagePercent?: number
  thresholdsReached?: Array<80 | 90 | 100>
  dispatchedCount: number
  sent: boolean
  alert: BudgetAlertItem | null
  budgetAlerts: BudgetAlertItem[]
  emailAlertsProviderConfigured: boolean
}

export interface BudgetAlertsContextValue {
  budget: MonthlyBudgetConfig
  accountEmail?: string
  alerts: BudgetAlertItem[]
  currentMonth: CurrentMonthBudgetSnapshot | null
  providerConfigured: boolean
  fromAddressConfigured: boolean
  isAuthenticated: boolean | null
  isHydrating: boolean
  isSaving: boolean
  refreshFromNotifyBudget: () => Promise<void>
  saveBudgetSettings: (next: MonthlyBudgetConfig) => Promise<{
    monthlyBudget: MonthlyBudgetConfig
    newlyTriggeredAlerts: BudgetAlertItem[]
    budgetAlerts: BudgetAlertItem[]
    providerConfigured: boolean
  }>
  notifyBudget: (options: {
    mode: "evaluate" | "test" | "threshold"
    thresholdPercent?: 80 | 90 | 100
    monthKey?: string
    recipientEmail?: string
  }) => Promise<NotifyBudgetDispatchResult>
  markAlertRead: (alertId: string) => Promise<void>
  markAllAlertsRead: () => Promise<void>
  syncFromUsagePayload: (payload: {
    accountEmail?: string
    monthlyBudget?: MonthlyBudgetConfig
    budgetAlerts?: BudgetAlertItem[]
    emailAlertsProviderConfigured?: boolean
  }) => void
  setLocalAlerts: (updater: BudgetAlertItem[] | ((prev: BudgetAlertItem[]) => BudgetAlertItem[])) => void
}

const DEFAULT_BUDGET: MonthlyBudgetConfig = {
  limitCredits: null,
  warningThresholdPercent: 80,
  emailAlertsEnabled: true,
  notifyAt80: true,
  notifyAt90: true,
}

const BudgetAlertsContext = createContext<BudgetAlertsContextValue | null>(null)

function normalizeBudget(
  incoming?: Partial<MonthlyBudgetConfig> | null,
  fallbackEmail?: string
): MonthlyBudgetConfig {
  return {
    limitCredits:
      typeof incoming?.limitCredits === "number" ? incoming.limitCredits : null,
    warningThresholdPercent:
      typeof incoming?.warningThresholdPercent === "number"
        ? incoming.warningThresholdPercent
        : 80,
    emailAlertsEnabled: incoming?.emailAlertsEnabled ?? true,
    alertEmail: incoming?.alertEmail || fallbackEmail,
    notifyAt80: incoming?.notifyAt80 ?? true,
    notifyAt90: incoming?.notifyAt90 ?? true,
  }
}

export function BudgetAlertsProvider({ children }: { children: ReactNode }) {
  const [budget, setBudget] = useState<MonthlyBudgetConfig>(DEFAULT_BUDGET)
  const [accountEmail, setAccountEmail] = useState<string | undefined>(undefined)
  const [alerts, setAlerts] = useState<BudgetAlertItem[]>([])
  const [currentMonth, setCurrentMonth] = useState<CurrentMonthBudgetSnapshot | null>(null)
  const [providerConfigured, setProviderConfigured] = useState(false)
  const [fromAddressConfigured, setFromAddressConfigured] = useState(false)
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null)
  const [isHydrating, setIsHydrating] = useState(true)
  const [isSaving, setIsSaving] = useState(false)

  const refreshFromNotifyBudget = useCallback(async () => {
    try {
      const response = await fetch("/api/notify-budget", {
        cache: "no-store",
        credentials: "include",
      })

      if (response.status === 401) {
        setIsAuthenticated(false)
        return
      }

      if (!response.ok) return
      const payload = await response.json().catch(() => null)
      if (!payload) return

      setIsAuthenticated(true)
      const acctEmail =
        typeof payload.accountEmail === "string" ? payload.accountEmail : undefined
      if (acctEmail) setAccountEmail((prev) => (prev === acctEmail ? prev : acctEmail))
      if (payload.monthlyBudget) {
        const nextBudget = normalizeBudget(payload.monthlyBudget, acctEmail)
        setBudget((prev) => (isSameBudgetConfig(prev, nextBudget) ? prev : nextBudget))
      }
      if (Array.isArray(payload.budgetAlerts)) {
        const nextAlerts = payload.budgetAlerts as BudgetAlertItem[]
        setAlerts((prev) => (isSameBudgetAlerts(prev, nextAlerts) ? prev : nextAlerts))
      }
      if (payload.currentMonth) {
        setCurrentMonth(payload.currentMonth as CurrentMonthBudgetSnapshot)
      }
      setProviderConfigured(Boolean(payload.configured))
      setFromAddressConfigured(Boolean(payload.fromAddressConfigured))
    } catch {
      // Ignore network abort or transient offline states
    } finally {
      setIsHydrating(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    const hydrate = async () => {
      try {
        const response = await fetch("/api/notify-budget", {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        })
        if (!active) return

        if (response.status === 401) {
          setIsAuthenticated(false)
          return
        }

        if (!response.ok) return
        const payload = await response.json().catch(() => null)
        if (!active || !payload) return

        setIsAuthenticated(true)
        const acctEmail =
          typeof payload.accountEmail === "string" ? payload.accountEmail : undefined
        if (acctEmail) setAccountEmail((prev) => (prev === acctEmail ? prev : acctEmail))
        if (payload.monthlyBudget) {
          const nextBudget = normalizeBudget(payload.monthlyBudget, acctEmail)
          setBudget((prev) => (isSameBudgetConfig(prev, nextBudget) ? prev : nextBudget))
        }
        if (Array.isArray(payload.budgetAlerts)) {
          const nextAlerts = payload.budgetAlerts as BudgetAlertItem[]
          setAlerts((prev) => (isSameBudgetAlerts(prev, nextAlerts) ? prev : nextAlerts))
        }
        if (payload.currentMonth) {
          setCurrentMonth(payload.currentMonth as CurrentMonthBudgetSnapshot)
        }
        setProviderConfigured(Boolean(payload.configured))
        setFromAddressConfigured(Boolean(payload.fromAddressConfigured))
      } catch {
        // Ignore abort / transient fetch errors during initial hydration
      } finally {
        if (active) setIsHydrating(false)
      }
    }

    void hydrate()
    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const saveBudgetSettings = useCallback(async (next: MonthlyBudgetConfig) => {
    setIsSaving(true)
    try {
      const response = await fetch("/api/notify-budget", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({
          limitCredits: next.limitCredits,
          warningThresholdPercent: next.warningThresholdPercent,
          emailAlertsEnabled: next.emailAlertsEnabled,
          alertEmail: next.alertEmail?.trim() ? next.alertEmail.trim().toLowerCase() : null,
          notifyAt80: next.notifyAt80,
          notifyAt90: next.notifyAt90,
        }),
      })

      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.monthlyBudget) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : `Erro ${response.status} ao salvar configurações em /api/notify-budget.`
        )
      }

      const acctEmail =
        typeof payload.accountEmail === "string" ? payload.accountEmail : accountEmail
      if (acctEmail) setAccountEmail(acctEmail)

      const savedBudget = normalizeBudget(payload.monthlyBudget, acctEmail)
      const updatedAlerts = Array.isArray(payload.budgetAlerts)
        ? (payload.budgetAlerts as BudgetAlertItem[])
        : []
      const newlyTriggered = Array.isArray(payload.newlyTriggeredAlerts)
        ? (payload.newlyTriggeredAlerts as BudgetAlertItem[])
        : []
      const configuredNow = Boolean(payload.emailAlertsProviderConfigured)

      setIsAuthenticated(true)
      setBudget(savedBudget)
      setAlerts(updatedAlerts)
      if (payload.currentMonth) {
        setCurrentMonth(payload.currentMonth as CurrentMonthBudgetSnapshot)
      }
      setProviderConfigured(configuredNow)
      if (typeof payload.fromAddressConfigured === "boolean") {
        setFromAddressConfigured(payload.fromAddressConfigured)
      }

      return {
        monthlyBudget: savedBudget,
        newlyTriggeredAlerts: newlyTriggered,
        budgetAlerts: updatedAlerts,
        providerConfigured: configuredNow,
      }
    } finally {
      setIsSaving(false)
    }
  }, [accountEmail])

  const notifyBudget = useCallback(
    async (options: {
      mode: "evaluate" | "test" | "threshold"
      thresholdPercent?: 80 | 90 | 100
      monthKey?: string
      recipientEmail?: string
    }): Promise<NotifyBudgetDispatchResult> => {
      const cleanEmail = options.recipientEmail?.trim().toLowerCase()
      const requestBody =
        options.mode === "test"
          ? {
              isTest: true,
              ...(options.monthKey ? { monthKey: options.monthKey } : {}),
              ...(cleanEmail ? { recipientEmail: cleanEmail } : {}),
            }
          : options.mode === "threshold" && options.thresholdPercent
            ? {
                thresholdPercent: options.thresholdPercent,
                ...(options.monthKey ? { monthKey: options.monthKey } : {}),
                ...(cleanEmail ? { recipientEmail: cleanEmail } : {}),
              }
            : {
                evaluateThresholds: true,
                ...(options.monthKey ? { monthKey: options.monthKey } : {}),
                ...(cleanEmail ? { recipientEmail: cleanEmail } : {}),
              }

      const response = await fetch("/api/notify-budget", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify(requestBody),
      })

      const payload = await response.json().catch(() => null)
      if (!response.ok && !payload?.alert) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : `Erro ${response.status} ao processar notificação em /api/notify-budget.`
        )
      }

      const updatedAlerts = Array.isArray(payload?.budgetAlerts)
        ? (payload.budgetAlerts as BudgetAlertItem[])
        : alerts
      const configuredNow =
        typeof payload?.emailAlertsProviderConfigured === "boolean"
          ? payload.emailAlertsProviderConfigured
          : providerConfigured

      setIsAuthenticated(true)
      setAlerts(updatedAlerts)
      setProviderConfigured(configuredNow)

      if (payload?.monthlyBudget) {
        setBudget(normalizeBudget(payload.monthlyBudget, accountEmail))
      }
      if (
        typeof payload?.monthKey === "string" &&
        typeof payload?.monthLabel === "string" &&
        typeof payload?.consumedCredits === "number"
      ) {
        setCurrentMonth({
          monthKey: payload.monthKey,
          monthLabel: payload.monthLabel,
          consumedCredits: payload.consumedCredits,
          limitCredits: typeof payload.limitCredits === "number" ? payload.limitCredits : null,
          usagePercent: typeof payload.usagePercent === "number" ? payload.usagePercent : 0,
          thresholdsReached: Array.isArray(payload.thresholdsReached)
            ? (payload.thresholdsReached as Array<80 | 90 | 100>)
            : [],
        })
      }

      return {
        monthKey: payload?.monthKey,
        monthLabel: payload?.monthLabel,
        consumedCredits: payload?.consumedCredits,
        limitCredits: payload?.limitCredits,
        usagePercent: payload?.usagePercent,
        thresholdsReached: payload?.thresholdsReached,
        dispatchedCount:
          typeof payload?.dispatchedCount === "number"
            ? payload.dispatchedCount
            : payload?.alert
              ? 1
              : 0,
        sent: Boolean(payload?.sent),
        alert: (payload?.alert as BudgetAlertItem | null) ?? null,
        budgetAlerts: updatedAlerts,
        emailAlertsProviderConfigured: configuredNow,
      }
    },
    [accountEmail, alerts, providerConfigured]
  )

  const markAlertRead = useCallback(async (alertId: string) => {
    setAlerts((prev) =>
      prev.map((item) => (item.id === alertId ? { ...item, read: true } : item))
    )
    await fetch("/api/usage/alerts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      credentials: "include",
      body: JSON.stringify({ action: "mark_read", alertId }),
    }).catch(() => null)
  }, [])

  const markAllAlertsRead = useCallback(async () => {
    setAlerts((prev) => prev.map((item) => ({ ...item, read: true })))
    await fetch("/api/usage/alerts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      credentials: "include",
      body: JSON.stringify({ action: "mark_all_read" }),
    }).catch(() => null)
  }, [])

  const syncFromUsagePayload = useCallback(
    (payload: {
      accountEmail?: string
      monthlyBudget?: MonthlyBudgetConfig
      budgetAlerts?: BudgetAlertItem[]
      emailAlertsProviderConfigured?: boolean
    }) => {
      setIsAuthenticated((prev) => (prev === true ? prev : true))
      if (payload.accountEmail) {
        const nextEmail = payload.accountEmail
        setAccountEmail((prev) => (prev === nextEmail ? prev : nextEmail))
      }
      if (payload.monthlyBudget) {
        const incoming = payload.monthlyBudget
        const incomingEmail = payload.accountEmail
        setBudget((prev) => {
          const nextBudget = normalizeBudget(incoming, incomingEmail ?? prev.alertEmail)
          return isSameBudgetConfig(prev, nextBudget) ? prev : nextBudget
        })
      }
      if (Array.isArray(payload.budgetAlerts)) {
        const nextAlerts = payload.budgetAlerts
        setAlerts((prev) => (isSameBudgetAlerts(prev, nextAlerts) ? prev : nextAlerts))
      }
      if (typeof payload.emailAlertsProviderConfigured === "boolean") {
        const nextConfigured = payload.emailAlertsProviderConfigured
        setProviderConfigured((prev) => (prev === nextConfigured ? prev : nextConfigured))
      }
    },
    []
  )

  const value = useMemo<BudgetAlertsContextValue>(
    () => ({
      budget,
      accountEmail,
      alerts,
      currentMonth,
      providerConfigured,
      fromAddressConfigured,
      isAuthenticated,
      isHydrating,
      isSaving,
      refreshFromNotifyBudget,
      saveBudgetSettings,
      notifyBudget,
      markAlertRead,
      markAllAlertsRead,
      syncFromUsagePayload,
      setLocalAlerts: setAlerts,
    }),
    [
      budget,
      accountEmail,
      alerts,
      currentMonth,
      providerConfigured,
      fromAddressConfigured,
      isAuthenticated,
      isHydrating,
      isSaving,
      refreshFromNotifyBudget,
      saveBudgetSettings,
      notifyBudget,
      markAlertRead,
      markAllAlertsRead,
      syncFromUsagePayload,
    ]
  )

  return (
    <BudgetAlertsContext.Provider value={value}>
      {children}
    </BudgetAlertsContext.Provider>
  )
}

export function useBudgetAlerts(): BudgetAlertsContextValue | null {
  return useContext(BudgetAlertsContext)
}
