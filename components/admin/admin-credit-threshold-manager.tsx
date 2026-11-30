"use client"

import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  ShieldCheck,
  Undo2,
  Unlock,
} from "lucide-react"
import type {
  AdminCreditThresholdsSettings,
  SubscriptionPlanId,
} from "@/lib/firebase/admin"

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

interface CreditThresholdsPayload {
  settings: AdminCreditThresholdsSettings
  planUsage: Record<SubscriptionPlanId, PlanLiveUsageMetric>
  platformDailyCreditsUsed: number
  platformMonthlyCreditsUsed: number
  totalCreditsInCirculation: number
  sampledAt: string
  error?: string
}

interface PlanFormState {
  dailyGlobalLimitCredits: string
  monthlyGlobalLimitCredits: string
  maxCreditsPerAccountMonth: string
  maxCreditsPerRequest: string
  warningPercent: string
  enforceHardCap: boolean
}

interface FormSnapshot {
  contractedCapacity: string
  enforcementEnabled: boolean
  plans: Record<SubscriptionPlanId, PlanFormState>
}

const PLAN_ORDER: SubscriptionPlanId[] = ["unpaid", "pay_as_you_go", "enterprise"]

const PLAN_META: Record<
  SubscriptionPlanId,
  {
    title: string
    subtitle: string
    accentText: string
    segmentBar: string
    defaultWeight: number
  }
> = {
  unpaid: {
    title: "Trial / Não Pago",
    subtitle: "Contas sem ativação comercial; proteção contra uso indevido.",
    accentText: "text-[#9fb1ae]",
    segmentBar: "bg-[#6b8280]",
    defaultWeight: 0.02,
  },
  pay_as_you_go: {
    title: "Pay-as-you-go",
    subtitle: "Clientes sob demanda com recarga PIX ou Cartão via Mercado Pago.",
    accentText: "text-[#6fe4d4]",
    segmentBar: "bg-[#6fe4d4]",
    defaultWeight: 0.28,
  },
  enterprise: {
    title: "Enterprise",
    subtitle: "Operações industriais de alto volume com SLA dedicado.",
    accentText: "text-amber-300",
    segmentBar: "bg-amber-400",
    defaultWeight: 0.7,
  },
}

const DEFAULT_PLANS_FORM: Record<SubscriptionPlanId, PlanFormState> = {
  unpaid: {
    dailyGlobalLimitCredits: "200",
    monthlyGlobalLimitCredits: "1000",
    maxCreditsPerAccountMonth: "100",
    maxCreditsPerRequest: "50",
    warningPercent: "80",
    enforceHardCap: true,
  },
  pay_as_you_go: {
    dailyGlobalLimitCredits: "5000",
    monthlyGlobalLimitCredits: "50000",
    maxCreditsPerAccountMonth: "10000",
    maxCreditsPerRequest: "1000",
    warningPercent: "80",
    enforceHardCap: true,
  },
  enterprise: {
    dailyGlobalLimitCredits: "25000",
    monthlyGlobalLimitCredits: "140000",
    maxCreditsPerAccountMonth: "50000",
    maxCreditsPerRequest: "5000",
    warningPercent: "85",
    enforceHardCap: false,
  },
}

function parseSafeInt(value: string, fallback = 0): number {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : fallback
}

function settingsToSnapshot(s: AdminCreditThresholdsSettings): FormSnapshot {
  return {
    contractedCapacity: String(s.contractedInfraMonthlyCapacity),
    enforcementEnabled: s.enforcementEnabled,
    plans: {
      unpaid: {
        dailyGlobalLimitCredits: String(s.plans.unpaid.dailyGlobalLimitCredits),
        monthlyGlobalLimitCredits: String(s.plans.unpaid.monthlyGlobalLimitCredits),
        maxCreditsPerAccountMonth: String(s.plans.unpaid.maxCreditsPerAccountMonth),
        maxCreditsPerRequest: String(s.plans.unpaid.maxCreditsPerRequest),
        warningPercent: String(s.plans.unpaid.warningPercent),
        enforceHardCap: s.plans.unpaid.enforceHardCap,
      },
      pay_as_you_go: {
        dailyGlobalLimitCredits: String(s.plans.pay_as_you_go.dailyGlobalLimitCredits),
        monthlyGlobalLimitCredits: String(s.plans.pay_as_you_go.monthlyGlobalLimitCredits),
        maxCreditsPerAccountMonth: String(s.plans.pay_as_you_go.maxCreditsPerAccountMonth),
        maxCreditsPerRequest: String(s.plans.pay_as_you_go.maxCreditsPerRequest),
        warningPercent: String(s.plans.pay_as_you_go.warningPercent),
        enforceHardCap: s.plans.pay_as_you_go.enforceHardCap,
      },
      enterprise: {
        dailyGlobalLimitCredits: String(s.plans.enterprise.dailyGlobalLimitCredits),
        monthlyGlobalLimitCredits: String(s.plans.enterprise.monthlyGlobalLimitCredits),
        maxCreditsPerAccountMonth: String(s.plans.enterprise.maxCreditsPerAccountMonth),
        maxCreditsPerRequest: String(s.plans.enterprise.maxCreditsPerRequest),
        warningPercent: String(s.plans.enterprise.warningPercent),
        enforceHardCap: s.plans.enterprise.enforceHardCap,
      },
    },
  }
}

function snapshotsEqual(a: FormSnapshot | null, b: FormSnapshot): boolean {
  if (!a) return true
  if (
    a.contractedCapacity !== b.contractedCapacity ||
    a.enforcementEnabled !== b.enforcementEnabled
  ) {
    return false
  }
  for (const plan of PLAN_ORDER) {
    const pa = a.plans[plan]
    const pb = b.plans[plan]
    if (
      pa.dailyGlobalLimitCredits !== pb.dailyGlobalLimitCredits ||
      pa.monthlyGlobalLimitCredits !== pb.monthlyGlobalLimitCredits ||
      pa.maxCreditsPerAccountMonth !== pb.maxCreditsPerAccountMonth ||
      pa.maxCreditsPerRequest !== pb.maxCreditsPerRequest ||
      pa.warningPercent !== pb.warningPercent ||
      pa.enforceHardCap !== pb.enforceHardCap
    ) {
      return false
    }
  }
  return true
}

function getBarTone(ratio: number, warnRatio: number): { bar: string; text: string } {
  if (ratio >= 1) return { bar: "bg-red-500", text: "text-red-300" }
  if (ratio >= warnRatio) return { bar: "bg-amber-400", text: "text-amber-200" }
  return { bar: "bg-[#6fe4d4]", text: "text-[#6fe4d4]" }
}

function getPlanValidationIssue(form: PlanFormState): string | null {
  const daily = Number.parseInt(form.dailyGlobalLimitCredits, 10)
  const monthly = Number.parseInt(form.monthlyGlobalLimitCredits, 10)
  const perAccount = Number.parseInt(form.maxCreditsPerAccountMonth, 10)
  const perReq = Number.parseInt(form.maxCreditsPerRequest, 10)
  const warn = Number.parseInt(form.warningPercent, 10)

  if (
    !Number.isFinite(daily) ||
    daily < 0 ||
    !Number.isFinite(monthly) ||
    monthly < 0 ||
    !Number.isFinite(perAccount) ||
    perAccount < 0
  ) {
    return "Preencha valores inteiros não negativos para limites diários, mensais e por conta."
  }
  if (monthly > 0 && monthly < daily) {
    return "O limite global mensal deve ser 0 (ilimitado) ou maior/igual ao limite diário."
  }
  if (!Number.isFinite(perReq) || perReq < 1) {
    return "O teto máximo por requisição deve ser de pelo menos 1 crédito."
  }
  if (!Number.isFinite(warn) || warn < 50 || warn > 95) {
    return "O alerta preventivo deve ficar entre 50% e 95%."
  }
  return null
}

export function AdminCreditThresholdManager({
  onSettingsSaved,
}: {
  onSettingsSaved?: () => void
}) {
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [contractedCapacity, setContractedCapacity] = useState("200000")
  const [enforcementEnabled, setEnforcementEnabled] = useState(true)
  const [plansForm, setPlansForm] =
    useState<Record<SubscriptionPlanId, PlanFormState>>(DEFAULT_PLANS_FORM)
  const [savedSnapshot, setSavedSnapshot] = useState<FormSnapshot | null>(null)
  const [planUsage, setPlanUsage] = useState<
    Record<SubscriptionPlanId, PlanLiveUsageMetric> | null
  >(null)
  const [platformMonthlyUsed, setPlatformMonthlyUsed] = useState(0)
  const [platformDailyUsed, setPlatformDailyUsed] = useState(0)
  const [totalCirculation, setTotalCirculation] = useState(0)
  const [lastUpdated, setLastUpdated] = useState<{ by?: string; at?: string }>({})
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadThresholds() {
      try {
        const res = await fetch("/api/admin/credit-thresholds", {
          cache: "no-store",
          signal: controller.signal,
        })
        const data = (await res.json()) as CreditThresholdsPayload
        if (!active) return
        if (!res.ok) {
          throw new Error(
            data.error || "Não foi possível carregar os limites globais de crédito por plano."
          )
        }

        const snapshot = settingsToSnapshot(data.settings)
        setContractedCapacity(snapshot.contractedCapacity)
        setEnforcementEnabled(snapshot.enforcementEnabled)
        setPlansForm(snapshot.plans)
        setSavedSnapshot(snapshot)
        setPlanUsage(data.planUsage)
        setPlatformDailyUsed(data.platformDailyCreditsUsed)
        setPlatformMonthlyUsed(data.platformMonthlyCreditsUsed)
        setTotalCirculation(data.totalCreditsInCirculation)
        setLastUpdated({ by: data.settings.updatedBy, at: data.settings.updatedAt })
        setError(null)
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) return
        setError(
          err instanceof Error
            ? err.message
            : "Erro ao carregar limites de crédito por plano."
        )
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadThresholds()
    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const currentSnapshot = useMemo<FormSnapshot>(
    () => ({
      contractedCapacity,
      enforcementEnabled,
      plans: plansForm,
    }),
    [contractedCapacity, enforcementEnabled, plansForm]
  )

  const hasUnsavedChanges = useMemo(
    () => !snapshotsEqual(savedSnapshot, currentSnapshot),
    [savedSnapshot, currentSnapshot]
  )

  async function handleRefreshMetrics() {
    setRefreshing(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/credit-thresholds", { cache: "no-store" })
      const data = (await res.json()) as CreditThresholdsPayload
      if (!res.ok) {
        throw new Error(data.error || "Falha ao atualizar métricas de consumo por plano.")
      }
      setPlanUsage(data.planUsage)
      setPlatformDailyUsed(data.platformDailyCreditsUsed)
      setPlatformMonthlyUsed(data.platformMonthlyCreditsUsed)
      setTotalCirculation(data.totalCreditsInCirculation)
      setLastUpdated({ by: data.settings.updatedBy, at: data.settings.updatedAt })
      if (!hasUnsavedChanges) {
        const snapshot = settingsToSnapshot(data.settings)
        setContractedCapacity(snapshot.contractedCapacity)
        setEnforcementEnabled(snapshot.enforcementEnabled)
        setPlansForm(snapshot.plans)
        setSavedSnapshot(snapshot)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao atualizar métricas.")
    } finally {
      setRefreshing(false)
    }
  }

  function updatePlanField<K extends keyof PlanFormState>(
    plan: SubscriptionPlanId,
    field: K,
    value: PlanFormState[K]
  ) {
    setFeedback(null)
    setPlansForm((prev) => ({
      ...prev,
      [plan]: {
        ...prev[plan],
        [field]: value,
      },
    }))
  }

  const capacityNum = Math.max(100, parseSafeInt(contractedCapacity, 200_000))

  const planMonthlyAllocations = useMemo(() => {
    return PLAN_ORDER.map((planId) => ({
      planId,
      monthly: Math.max(0, parseSafeInt(plansForm[planId].monthlyGlobalLimitCredits, 0)),
    }))
  }, [plansForm])

  const totalAllocatedMonthly = useMemo(
    () => planMonthlyAllocations.reduce((sum, item) => sum + item.monthly, 0),
    [planMonthlyAllocations]
  )

  const allocationRatio = totalAllocatedMonthly / capacityNum
  const consumptionRatio = platformMonthlyUsed / capacityNum
  const isOverallocated = totalAllocatedMonthly > capacityNum
  const headRoomCredits = capacityNum - totalAllocatedMonthly

  const planIssues = useMemo(() => {
    return {
      unpaid: getPlanValidationIssue(plansForm.unpaid),
      pay_as_you_go: getPlanValidationIssue(plansForm.pay_as_you_go),
      enterprise: getPlanValidationIssue(plansForm.enterprise),
    }
  }, [plansForm])

  const hasValidationIssues =
    parseSafeInt(contractedCapacity, 0) < 100 ||
    Boolean(planIssues.unpaid || planIssues.pay_as_you_go || planIssues.enterprise)

  function handleAutoBalance() {
    setError(null)
    setFeedback(null)
    const targetPool = Math.max(100, Math.floor(capacityNum * 0.95))
    const unpaidMonthly = Math.max(50, Math.floor(targetPool * PLAN_META.unpaid.defaultWeight))
    const paygMonthly = Math.max(
      100,
      Math.floor(targetPool * PLAN_META.pay_as_you_go.defaultWeight)
    )
    const enterpriseMonthly = Math.max(100, targetPool - unpaidMonthly - paygMonthly)

    setPlansForm((prev) => ({
      unpaid: {
        ...prev.unpaid,
        monthlyGlobalLimitCredits: String(unpaidMonthly),
        dailyGlobalLimitCredits: String(
          Math.min(unpaidMonthly, Math.max(10, Math.floor(unpaidMonthly / 5)))
        ),
      },
      pay_as_you_go: {
        ...prev.pay_as_you_go,
        monthlyGlobalLimitCredits: String(paygMonthly),
        dailyGlobalLimitCredits: String(
          Math.min(paygMonthly, Math.max(50, Math.floor(paygMonthly / 10)))
        ),
      },
      enterprise: {
        ...prev.enterprise,
        monthlyGlobalLimitCredits: String(enterpriseMonthly),
        dailyGlobalLimitCredits: String(
          Math.min(enterpriseMonthly, Math.max(100, Math.floor(enterpriseMonthly / 6)))
        ),
      },
    }))

    setFeedback(
      `Limites mensais redistribuídos proporcionalmente em ${targetPool.toLocaleString("pt-BR")} créditos (95% da capacidade contratada). Salve para aplicar no motor de cotas.`
    )
  }

  function handleResetDefaults() {
    setError(null)
    setFeedback(null)
    setContractedCapacity("200000")
    setEnforcementEnabled(true)
    setPlansForm(DEFAULT_PLANS_FORM)
    setFeedback(
      'Limites padrão por plano carregados. Clique em "Salvar Limites por Plano" para persistir.'
    )
  }

  function handleDiscardChanges() {
    if (!savedSnapshot) return
    setError(null)
    setFeedback(null)
    setContractedCapacity(savedSnapshot.contractedCapacity)
    setEnforcementEnabled(savedSnapshot.enforcementEnabled)
    setPlansForm(savedSnapshot.plans)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setFeedback(null)

    const parsedCapacity = Number.parseInt(contractedCapacity, 10)
    if (!Number.isFinite(parsedCapacity) || parsedCapacity < 100) {
      setError("Informe uma capacidade mensal contratada válida (mínimo 100 créditos).")
      return
    }

    const parsedPlans = {} as Record<
      SubscriptionPlanId,
      {
        dailyGlobalLimitCredits: number
        monthlyGlobalLimitCredits: number
        maxCreditsPerAccountMonth: number
        maxCreditsPerRequest: number
        warningPercent: number
        enforceHardCap: boolean
      }
    >

    for (const plan of PLAN_ORDER) {
      const f = plansForm[plan]
      const issue = getPlanValidationIssue(f)
      if (issue) {
        setError(`${PLAN_META[plan].title}: ${issue}`)
        return
      }

      parsedPlans[plan] = {
        dailyGlobalLimitCredits: Number.parseInt(f.dailyGlobalLimitCredits, 10),
        monthlyGlobalLimitCredits: Number.parseInt(f.monthlyGlobalLimitCredits, 10),
        maxCreditsPerAccountMonth: Number.parseInt(f.maxCreditsPerAccountMonth, 10),
        maxCreditsPerRequest: Number.parseInt(f.maxCreditsPerRequest, 10),
        warningPercent: Number.parseInt(f.warningPercent, 10),
        enforceHardCap: f.enforceHardCap,
      }
    }

    setSaving(true)
    try {
      const res = await fetch("/api/admin/credit-thresholds", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contractedInfraMonthlyCapacity: parsedCapacity,
          enforcementEnabled,
          plans: parsedPlans,
        }),
      })
      const data = (await res.json()) as Partial<CreditThresholdsPayload> & {
        ok?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Não foi possível salvar os limites globais por plano.")
      }
      if (data.settings) {
        const snapshot = settingsToSnapshot(data.settings)
        setContractedCapacity(snapshot.contractedCapacity)
        setEnforcementEnabled(snapshot.enforcementEnabled)
        setPlansForm(snapshot.plans)
        setSavedSnapshot(snapshot)
        setLastUpdated({ by: data.settings.updatedBy, at: data.settings.updatedAt })
      }
      if (data.planUsage) {
        setPlanUsage(data.planUsage)
      }
      if (typeof data.platformDailyCreditsUsed === "number") {
        setPlatformDailyUsed(data.platformDailyCreditsUsed)
      }
      if (typeof data.platformMonthlyCreditsUsed === "number") {
        setPlatformMonthlyUsed(data.platformMonthlyCreditsUsed)
      }
      if (typeof data.totalCreditsInCirculation === "number") {
        setTotalCirculation(data.totalCreditsInCirculation)
      }
      setFeedback(
        "Limites globais de crédito por plano aplicados no backend e registrados no Log de Auditoria."
      )
      onSettingsSaved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar limites de crédito.")
    } finally {
      setSaving(false)
    }
  }

  const allocationTone = getBarTone(allocationRatio, 0.9)
  const consumptionTone = getBarTone(consumptionRatio, 0.8)
  const barDenominator = Math.max(capacityNum, totalAllocatedMonthly, 1)

  return (
    <section
      aria-label="Gestor de Limites Globais de Crédito por Plano"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <Gauge className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-medium tracking-[-0.01em] text-white">
              Limites Globais de Crédito por Plano
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  enforcementEnabled ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                {enforcementEnabled ? "Proteção de capacidade ativa" : "Somente monitoramento"}
              </span>
              <span aria-hidden="true" className="text-[#4c615f]">
                ·
              </span>
              <span className="text-[#8fa19e]">
                Aplicado em tempo real no motor transacional de cotas
              </span>
              {hasUnsavedChanges && (
                <>
                  <span aria-hidden="true" className="text-[#4c615f]">
                    ·
                  </span>
                  <span className="font-medium text-amber-300">Alterações não salvas</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void handleRefreshMetrics()}
            disabled={loading || refreshing}
            className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Atualizar
          </button>

          <button
            type="button"
            onClick={() => {
              setFeedback(null)
              setEnforcementEnabled((v) => !v)
            }}
            disabled={loading}
            aria-pressed={enforcementEnabled}
            className={`inline-flex h-9 items-center gap-1.5 border px-3.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
              enforcementEnabled
                ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20"
                : "border-white/15 bg-[#0c151b] text-[#9fb1ae] hover:border-white/30 hover:text-white"
            }`}
          >
            {enforcementEnabled ? (
              <>
                <Lock className="h-3.5 w-3.5 shrink-0" />
                Proteção Ativa
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5 shrink-0" />
                Ativar Proteção
              </>
            )}
          </button>
        </div>
      </div>

      {loading ? (
        <div aria-busy="true" aria-label="Carregando política de limites globais por plano">
          <div className="grid divide-y divide-white/10 border-b border-white/10 lg:grid-cols-3 lg:divide-x lg:divide-y-0">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="space-y-3 p-4">
                <div className="h-3 w-40 animate-pulse bg-white/10" />
                <div className="h-8 w-full animate-pulse bg-[#0c151b]" />
                <div className="h-2.5 w-48 animate-pulse bg-white/5" />
              </div>
            ))}
          </div>
          <div className="divide-y divide-white/10">
            {PLAN_ORDER.map((planId) => (
              <div key={planId} className="space-y-4 p-5">
                <div className="flex items-center justify-between">
                  <div className="h-4 w-56 animate-pulse bg-white/10" />
                  <div className="h-8 w-40 animate-pulse bg-[#0c151b]" />
                </div>
                <div className="grid gap-3 sm:grid-cols-5">
                  {[0, 1, 2, 3, 4].map((cell) => (
                    <div key={cell} className="h-12 animate-pulse bg-[#0c151b]" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSave(e)}>
          {/* Contracted Infrastructure Capacity Strip */}
          <div className="grid divide-y divide-white/10 border-b border-white/10 lg:grid-cols-[1.15fr_1.15fr_1fr] lg:divide-x lg:divide-y-0">
            <div className="p-4">
              <label className="block">
                <span className="text-xs font-medium text-[#c7d9d6]">
                  Capacidade mensal contratada (infraestrutura)
                </span>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="number"
                    min={100}
                    max={1_000_000_000}
                    step={1000}
                    value={contractedCapacity}
                    onChange={(e) => {
                      setFeedback(null)
                      setContractedCapacity(e.target.value)
                    }}
                    className="h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm font-semibold tabular-nums text-white focus-visible:border-[#6fe4d4] focus-visible:outline-none"
                  />
                  <span className="shrink-0 font-mono text-xs text-[#718481]">créd/mês</span>
                </div>
              </label>
              <p className="mt-2 text-xs text-[#718481]">
                Saldo em circulação:{" "}
                <span className="font-mono tabular-nums text-[#c7d9d6]">
                  {totalCirculation.toLocaleString("pt-BR")} cr
                </span>
              </p>
            </div>

            <div className="p-4">
              <div className="flex items-center justify-between text-xs text-[#8fa19e]">
                <span>Alocação mensal distribuída</span>
                <span className={`font-mono font-medium tabular-nums ${allocationTone.text}`}>
                  {Math.round(allocationRatio * 100)}%
                </span>
              </div>
              <p className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-white">
                {totalAllocatedMonthly.toLocaleString("pt-BR")}{" "}
                <span className="font-normal text-[#8fa19e]">
                  / {capacityNum.toLocaleString("pt-BR")} cr
                </span>
              </p>

              {/* Segmented Plan Capacity Distribution Bar */}
              <div
                className="mt-2.5 flex h-2 w-full overflow-hidden bg-[#0c151b]"
                role="img"
                aria-label={`Alocação mensal total de ${Math.round(allocationRatio * 100)}% da capacidade contratada`}
              >
                {planMonthlyAllocations.map(({ planId, monthly }) => {
                  const pct = (monthly / barDenominator) * 100
                  if (pct <= 0) return null
                  return (
                    <div
                      key={planId}
                      style={{ width: `${pct}%` }}
                      title={`${PLAN_META[planId].title}: ${monthly.toLocaleString("pt-BR")} cr/mês`}
                      className={`h-full transition-opacity ${
                        isOverallocated && planId === "enterprise"
                          ? "bg-red-500/85"
                          : PLAN_META[planId].segmentBar
                      }`}
                    />
                  )
                })}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8fa19e]">
                {isOverallocated ? (
                  <span className="text-red-300">
                    Excedente de {Math.abs(headRoomCredits).toLocaleString("pt-BR")} cr sobre a
                    infraestrutura
                  </span>
                ) : (
                  <span>
                    Margem livre:{" "}
                    <span className="font-mono tabular-nums text-[#6fe4d4]">
                      {headRoomCredits.toLocaleString("pt-BR")} cr
                    </span>
                  </span>
                )}
              </div>
            </div>

            <div className="p-4">
              <div className="flex items-center justify-between text-xs text-[#8fa19e]">
                <span>Consumo mensal consolidado</span>
                <span className={`font-mono font-medium tabular-nums ${consumptionTone.text}`}>
                  {Math.round(consumptionRatio * 100)}%
                </span>
              </div>
              <p className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-white">
                {platformMonthlyUsed.toLocaleString("pt-BR")}{" "}
                <span className="font-normal text-[#8fa19e]">
                  / {capacityNum.toLocaleString("pt-BR")} cr
                </span>
              </p>
              <div className="mt-2.5 h-2 w-full bg-[#0c151b]">
                <div
                  className={`h-full ${consumptionTone.bar}`}
                  style={{ width: `${Math.min(100, Math.round(consumptionRatio * 100))}%` }}
                />
              </div>
              <p className="mt-2 text-[11px] text-[#718481]">
                Últimas 24h:{" "}
                <span className="font-mono tabular-nums text-[#c7d9d6]">
                  {platformDailyUsed.toLocaleString("pt-BR")} cr
                </span>{" "}
                em toda a plataforma
              </p>
            </div>
          </div>

          {/* Global Enforcement Paused Notice */}
          {!enforcementEnabled && (
            <div className="flex flex-col gap-2 border-b border-white/10 bg-[#0c151b]/70 px-5 py-3 text-xs text-amber-200 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Unlock className="h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  Proteção global está em modo <strong>Somente monitoramento</strong>: os bloqueios
                  rígidos (HTTP 429) estão pausados até que a proteção seja reativada e salva.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFeedback(null)
                  setEnforcementEnabled(true)
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 border border-emerald-500/45 bg-emerald-500/10 px-3 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" />
                Reativar Proteção
              </button>
            </div>
          )}

          {/* Overallocation Warning */}
          {isOverallocated && (
            <div className="flex flex-col gap-2 border-b border-amber-500/40 bg-amber-500/10 px-5 py-3 text-xs text-amber-200 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  A soma dos limites mensais ({totalAllocatedMonthly.toLocaleString("pt-BR")} cr)
                  excede a capacidade contratada ({capacityNum.toLocaleString("pt-BR")} cr). Reduza
                  os tetos ou redistribua automaticamente.
                </span>
              </div>
              <button
                type="button"
                onClick={handleAutoBalance}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 border border-amber-400/50 bg-[#0c151b] px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 whitespace-nowrap"
              >
                <Scale className="h-3.5 w-3.5 shrink-0" />
                Auto-Balancear (95%)
              </button>
            </div>
          )}

          {/* Feedback / Error Banners */}
          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 border-b border-red-500/40 bg-red-500/10 px-5 py-3 text-xs text-red-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-300" />
              <span>{error}</span>
            </div>
          )}
          {feedback && (
            <div
              role="status"
              className="flex items-center gap-2 border-b border-emerald-500/40 bg-emerald-500/10 px-5 py-3 text-xs text-emerald-200"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{feedback}</span>
            </div>
          )}

          {/* Per-Plan Threshold Matrix */}
          <div className="divide-y divide-white/10">
            {PLAN_ORDER.map((planId) => {
              const meta = PLAN_META[planId]
              const form = plansForm[planId]
              const usage = planUsage?.[planId]
              const planIssue = planIssues[planId]

              const dailyLimitRaw = parseSafeInt(form.dailyGlobalLimitCredits, 0)
              const monthlyLimitRaw = parseSafeInt(form.monthlyGlobalLimitCredits, 0)
              const perAccountLimitRaw = parseSafeInt(form.maxCreditsPerAccountMonth, 0)

              const dailyCap = Math.max(1, dailyLimitRaw)
              const monthlyCap = Math.max(1, monthlyLimitRaw)
              const warnRatio = Math.min(
                0.95,
                Math.max(0.5, parseSafeInt(form.warningPercent, 80) / 100)
              )

              const dailyUsed = usage?.dailyCreditsUsed ?? 0
              const monthlyUsed = usage?.monthlyCreditsUsed ?? 0
              const dailyRatio = dailyLimitRaw > 0 ? dailyUsed / dailyCap : 0
              const monthlyRatio = monthlyLimitRaw > 0 ? monthlyUsed / monthlyCap : 0

              const dailyTone = getBarTone(dailyRatio, warnRatio)
              const monthlyTone = getBarTone(monthlyRatio, warnRatio)
              const isBreached = dailyRatio >= 1 || monthlyRatio >= 1
              const perAccountExceedsPlanMonthly =
                monthlyLimitRaw > 0 && perAccountLimitRaw > monthlyLimitRaw
              const planSharePct =
                capacityNum > 0 ? Math.round((monthlyLimitRaw / capacityNum) * 100) : 0

              return (
                <div key={planId} className="p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Layers className={`h-4 w-4 shrink-0 ${meta.accentText}`} />
                        <h3 className="text-sm font-medium text-white">{meta.title}</h3>
                        <span aria-hidden="true" className="text-[#4c615f]">
                          ·
                        </span>
                        <span className={`font-mono text-xs ${meta.accentText}`}>{planId}</span>
                        <span aria-hidden="true" className="text-[#4c615f]">
                          ·
                        </span>
                        <span className="font-mono text-xs tabular-nums text-[#8fa19e]">
                          {planSharePct}% da infra
                        </span>
                        {usage && (
                          <>
                            <span aria-hidden="true" className="text-[#4c615f]">
                              ·
                            </span>
                            <span className="font-mono text-xs tabular-nums text-[#8fa19e]">
                              {usage.accountsCount}{" "}
                              {usage.accountsCount === 1 ? "conta" : "contas"} ·{" "}
                              {usage.creditsInCirculation.toLocaleString("pt-BR")} cr em saldo
                            </span>
                          </>
                        )}
                        {isBreached && (
                          <>
                            <span aria-hidden="true" className="text-[#4c615f]">
                              ·
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-300">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              Limite atingido
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[#718481]">{meta.subtitle}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => updatePlanField(planId, "enforceHardCap", !form.enforceHardCap)}
                      aria-pressed={form.enforceHardCap}
                      className={`inline-flex h-8 items-center gap-1.5 border px-3 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] self-start sm:self-auto whitespace-nowrap shrink-0 ${
                        form.enforceHardCap
                          ? enforcementEnabled
                            ? "border-[#6fe4d4]/45 bg-[#6fe4d4]/10 text-[#6fe4d4] hover:bg-[#6fe4d4]/18"
                            : "border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15"
                          : "border-white/15 bg-[#0c151b] text-[#9fb1ae] hover:border-white/30 hover:text-white"
                      }`}
                    >
                      {form.enforceHardCap ? (
                        <>
                          <Lock className="h-3.5 w-3.5 shrink-0" />
                          {enforcementEnabled
                            ? "Bloqueio Rígido (Hard Cap)"
                            : "Hard Cap (Pausado)"}
                        </>
                      ) : (
                        <>
                          <Unlock className="h-3.5 w-3.5 shrink-0" />
                          Apenas Alerta (Soft Cap)
                        </>
                      )}
                    </button>
                  </div>

                  {/* Live Usage Telemetry Row (Flat Hairline Grid) */}
                  {usage && (
                    <div className="mt-4 grid divide-y divide-white/10 border border-white/10 bg-[#0c151b]/70 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                      <div className="px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8fa19e]">
                          <span>Consumo 24h ({usage.operationsLast24h} ops)</span>
                          <span className={`font-mono tabular-nums ${dailyTone.text}`}>
                            {dailyUsed.toLocaleString("pt-BR")} /{" "}
                            {dailyLimitRaw > 0
                              ? `${dailyLimitRaw.toLocaleString("pt-BR")} cr`
                              : "Ilimitado"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full bg-[#101e25]">
                          <div
                            className={`h-full ${dailyTone.bar}`}
                            style={{ width: `${Math.min(100, Math.round(dailyRatio * 100))}%` }}
                          />
                        </div>
                      </div>

                      <div className="px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8fa19e]">
                          <span>Consumo mensal ({usage.operationsThisMonth} ops)</span>
                          <span className={`font-mono tabular-nums ${monthlyTone.text}`}>
                            {monthlyUsed.toLocaleString("pt-BR")} /{" "}
                            {monthlyLimitRaw > 0
                              ? `${monthlyLimitRaw.toLocaleString("pt-BR")} cr`
                              : "Ilimitado"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full bg-[#101e25]">
                          <div
                            className={`h-full ${monthlyTone.bar}`}
                            style={{ width: `${Math.min(100, Math.round(monthlyRatio * 100))}%` }}
                          />
                        </div>
                      </div>

                      <div className="px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8fa19e]">
                          <span className="truncate">
                            Maior conta ({usage.activeAccountsCount} ativa
                            {usage.activeAccountsCount === 1 ? "" : "s"})
                          </span>
                          <span
                            className={`shrink-0 font-mono tabular-nums ${
                              perAccountLimitRaw > 0 &&
                              usage.topAccountMonthlyCredits >= perAccountLimitRaw
                                ? "text-red-300"
                                : "text-[#c7d9d6]"
                            }`}
                          >
                            {usage.topAccountMonthlyCredits.toLocaleString("pt-BR")} /{" "}
                            {perAccountLimitRaw > 0
                              ? `${perAccountLimitRaw.toLocaleString("pt-BR")} cr`
                              : "Ilimitado"}
                          </span>
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] text-[#718481]">
                          {usage.topAccountEmail ?? "Sem consumo registrado no mês"}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Editable Threshold Fields */}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <label className="block">
                      <span className="text-xs text-[#c7d9d6]">Limite Global Diário</span>
                      <input
                        type="number"
                        min={0}
                        max={100_000_000}
                        value={form.dailyGlobalLimitCredits}
                        onChange={(e) =>
                          updatePlanField(planId, "dailyGlobalLimitCredits", e.target.value)
                        }
                        className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-2.5 font-mono text-xs tabular-nums text-white focus-visible:border-[#6fe4d4] focus-visible:outline-none"
                      />
                    </label>

                    <label className="block">
                      <span className="text-xs text-[#c7d9d6]">Limite Global Mensal</span>
                      <input
                        type="number"
                        min={0}
                        max={1_000_000_000}
                        value={form.monthlyGlobalLimitCredits}
                        onChange={(e) =>
                          updatePlanField(planId, "monthlyGlobalLimitCredits", e.target.value)
                        }
                        className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-2.5 font-mono text-xs tabular-nums text-white focus-visible:border-[#6fe4d4] focus-visible:outline-none"
                      />
                    </label>

                    <label className="block">
                      <span className="text-xs text-[#c7d9d6]">Teto / Conta (Mês)</span>
                      <input
                        type="number"
                        min={0}
                        max={100_000_000}
                        value={form.maxCreditsPerAccountMonth}
                        onChange={(e) =>
                          updatePlanField(planId, "maxCreditsPerAccountMonth", e.target.value)
                        }
                        className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-2.5 font-mono text-xs tabular-nums text-white focus-visible:border-[#6fe4d4] focus-visible:outline-none"
                      />
                    </label>

                    <label className="block">
                      <span className="text-xs text-[#c7d9d6]">Máx. / Requisição</span>
                      <input
                        type="number"
                        min={1}
                        max={1_000_000}
                        value={form.maxCreditsPerRequest}
                        onChange={(e) =>
                          updatePlanField(planId, "maxCreditsPerRequest", e.target.value)
                        }
                        className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-2.5 font-mono text-xs tabular-nums text-white focus-visible:border-[#6fe4d4] focus-visible:outline-none"
                      />
                    </label>

                    <label className="block">
                      <span className="text-xs text-[#c7d9d6]">Alerta Preventivo (%)</span>
                      <input
                        type="number"
                        min={50}
                        max={95}
                        value={form.warningPercent}
                        onChange={(e) => updatePlanField(planId, "warningPercent", e.target.value)}
                        className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-2.5 font-mono text-xs tabular-nums text-white focus-visible:border-[#6fe4d4] focus-visible:outline-none"
                      />
                    </label>
                  </div>

                  {planIssue && (
                    <p className="mt-2.5 flex items-center gap-1.5 text-xs text-red-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{planIssue}</span>
                    </p>
                  )}

                  {!planIssue && perAccountExceedsPlanMonthly && (
                    <p className="mt-2.5 flex items-center gap-1.5 text-xs text-amber-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <span>
                        O teto mensal por conta ({perAccountLimitRaw.toLocaleString("pt-BR")} cr)
                        supera o limite global mensal do plano (
                        {monthlyLimitRaw.toLocaleString("pt-BR")} cr); o teto global do plano terá
                        precedência.
                      </span>
                    </p>
                  )}
                </div>
              )
            })}
          </div>

          {/* Footer Action Bar */}
          <div className="flex flex-col gap-3 border-t border-white/10 bg-[#0c151b]/70 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#718481]">
              {lastUpdated.at ? (
                <>
                  Última atualização:{" "}
                  <span className="font-mono tabular-nums text-[#9fb1ae]">
                    {new Date(lastUpdated.at).toLocaleString("pt-BR")}
                  </span>
                  {lastUpdated.by ? ` · ${lastUpdated.by}` : ""}
                </>
              ) : (
                "Política padrão ativa — salve para aplicar seus tetos por plano."
              )}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              {hasUnsavedChanges && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDiscardChanges}
                  className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#9fb1ae] transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Undo2 className="h-3.5 w-3.5 shrink-0" />
                  Descartar
                </button>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={handleAutoBalance}
                className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Scale className="h-3.5 w-3.5 shrink-0" />
                Auto-Balancear
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={handleResetDefaults}
                className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#9fb1ae] transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                Restaurar Padrões
              </button>

              <button
                type="submit"
                disabled={saving || hasValidationIssues}
                className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Save className="h-3.5 w-3.5 shrink-0" />
                )}
                Salvar Limites por Plano
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  )
}

export default AdminCreditThresholdManager
