"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react"
import type { OnboardingStepId } from "@/lib/firebase/admin"

export interface OnboardingEnvVarStatus {
  name: string
  scope: "server" | "public"
  required: boolean
  secret: boolean
  present: boolean
  formatValid: boolean
  safePreview: string | null
  description: string
}

export interface OnboardingValidationCheckItem {
  id: string
  label: string
  passed: boolean
  detail: string
  latencyMs?: number | null
}

export interface OnboardingStepSnapshot {
  id: OnboardingStepId
  order: number
  title: string
  shortLabel: string
  description: string
  remediationGuide: string
  envVars: OnboardingEnvVarStatus[]
  allRequiredPresent: boolean
  validated: boolean
  validatedAt?: string
  validatedBy?: string
  latencyMs?: number | null
  summary?: string
}

interface OnboardingApiPayload {
  completed: boolean
  completedAt: string | null
  completedBy: string | null
  updatedAt: string
  steps: OnboardingStepSnapshot[]
  error?: string
}

interface ValidateApiResponse extends OnboardingApiPayload {
  ok: boolean
  step: OnboardingStepId
  latencyMs: number | null
  summary: string
  checks: OnboardingValidationCheckItem[]
}

const STEP_ICONS: Record<OnboardingStepId, typeof ShieldCheck> = {
  firebase: KeyRound,
  resend: Mail,
  pinecone: Database,
  gemini: Cpu,
}

export function AdminOnboardingWizard({
  onCompleted,
}: {
  onCompleted?: () => void
}) {
  const [data, setData] = useState<OnboardingApiPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [validatingStep, setValidatingStep] = useState<OnboardingStepId | null>(null)
  const [completing, setCompleting] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [isExpandedWhenDone, setIsExpandedWhenDone] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [lastCheckResults, setLastCheckResults] = useState<
    Partial<
      Record<
        OnboardingStepId,
        {
          ok: boolean
          summary: string
          checks: OnboardingValidationCheckItem[]
          checkedAt: string
        }
      >
    >
  >({})

  const loadStatus = useCallback(async (syncStepPosition = false) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/onboarding", { cache: "no-store" })
      const payload = (await res.json()) as OnboardingApiPayload
      if (!res.ok) {
        throw new Error(payload.error || "Falha ao carregar o Assistente de Onboarding.")
      }
      setData(payload)
      if (syncStepPosition && payload.steps.length > 0) {
        const firstPending = payload.steps.findIndex((s) => !s.validated)
        setActiveIndex(firstPending === -1 ? payload.steps.length - 1 : firstPending)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao verificar variáveis do sistema.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const res = await fetch("/api/admin/onboarding", { cache: "no-store" })
        const payload = (await res.json()) as OnboardingApiPayload
        if (!active) return
        if (!res.ok) {
          throw new Error(payload.error || "Falha ao carregar o Assistente de Onboarding.")
        }
        setData(payload)
        if (payload.steps.length > 0) {
          const firstPending = payload.steps.findIndex((s) => !s.validated)
          setActiveIndex(firstPending === -1 ? payload.steps.length - 1 : firstPending)
        }
      } catch (err) {
        if (!active) return
        setError(err instanceof Error ? err.message : "Erro ao verificar variáveis do sistema.")
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const steps = useMemo(() => data?.steps ?? [], [data?.steps])

  const validatedCount = useMemo(
    () => steps.filter((step) => step.validated).length,
    [steps]
  )

  const highestUnlockedIndex = useMemo(() => {
    if (steps.length === 0) return 0
    const firstUnvalidated = steps.findIndex((step) => !step.validated)
    return firstUnvalidated === -1 ? steps.length - 1 : firstUnvalidated
  }, [steps])

  const safeActiveIndex =
    steps.length === 0 ? 0 : Math.min(activeIndex, highestUnlockedIndex, steps.length - 1)
  const currentStep = steps[safeActiveIndex] ?? null
  const allStepsValidated = steps.length > 0 && validatedCount === steps.length
  const progressPercent =
    steps.length > 0 ? Math.round((validatedCount / steps.length) * 100) : 0

  async function handleCopyText(text: string, marker: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(marker)
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === marker ? null : prev))
      }, 1600)
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleValidateCurrentStep() {
    if (!currentStep) return
    setValidatingStep(currentStep.id)
    setError(null)
    try {
      const res = await fetch("/api/admin/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "validate", step: currentStep.id }),
      })
      const payload = (await res.json()) as ValidateApiResponse
      if (!res.ok) {
        throw new Error(payload.error || "Falha ao executar validação no servidor.")
      }
      setData({
        completed: payload.completed,
        completedAt: payload.completedAt,
        completedBy: payload.completedBy,
        updatedAt: payload.updatedAt,
        steps: payload.steps,
      })
      setLastCheckResults((prev) => ({
        ...prev,
        [currentStep.id]: {
          ok: payload.ok,
          summary: payload.summary,
          checks: payload.checks,
          checkedAt: new Date().toISOString(),
        },
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao validar credenciais.")
    } finally {
      setValidatingStep(null)
    }
  }

  async function handleCompleteOnboarding() {
    if (!allStepsValidated) return
    setCompleting(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete" }),
      })
      const payload = (await res.json()) as OnboardingApiPayload
      if (!res.ok) {
        throw new Error(payload.error || "Não foi possível concluir o onboarding.")
      }
      setData(payload)
      setIsExpandedWhenDone(false)
      onCompleted?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao concluir onboarding.")
    } finally {
      setCompleting(false)
    }
  }

  async function handleResetOnboarding() {
    setResetting(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      })
      const payload = (await res.json()) as OnboardingApiPayload
      if (!res.ok) {
        throw new Error(payload.error || "Falha ao reiniciar validações.")
      }
      setData(payload)
      setLastCheckResults({})
      setActiveIndex(0)
      setIsExpandedWhenDone(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao reiniciar assistente.")
    } finally {
      setResetting(false)
    }
  }

  // Loading Skeleton
  if (loading && !data) {
    return (
      <section
        aria-label="Assistente de Onboarding do Administrador"
        aria-busy="true"
        className="border border-white/10 bg-[#101e25] p-5"
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-2">
            <div className="h-4 w-64 bg-white/[0.08] animate-pulse" />
            <div className="h-3 w-96 max-w-full bg-white/[0.05] animate-pulse" />
          </div>
          <div className="h-8 w-32 bg-white/[0.06] animate-pulse" />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="h-14 border border-white/10 bg-[#0c151b] animate-pulse" />
          ))}
        </div>
        <div className="mt-4 h-44 border border-white/10 bg-[#0c151b]/60 animate-pulse" />
      </section>
    )
  }

  // Completed compact readiness banner (expandable on demand)
  if (data?.completed && !isExpandedWhenDone) {
    return (
      <section
        aria-label="Admin Onboarding Concluído"
        className="flex flex-col gap-3 border border-emerald-500/30 bg-[#101e25] px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-medium text-white">
              Admin Onboarding Wizard concluído
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8fa19e]">
              <span className="font-mono tabular-nums text-emerald-300">
                {validatedCount}/{steps.length} integrações validadas
              </span>
              <span aria-hidden="true" className="text-[#4c615f]">
                ·
              </span>
              <span>Firebase Auth, Resend, Pinecone e Gemini verificados</span>
              {data.completedAt && (
                <>
                  <span aria-hidden="true" className="text-[#4c615f]">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-[#718481]">
                    {new Date(data.completedAt).toLocaleString("pt-BR")}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsExpandedWhenDone(true)}
          className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          Reabrir assistente
        </button>
      </section>
    )
  }

  const currentCheckResult = currentStep ? lastCheckResults[currentStep.id] : undefined
  const envTemplateBlock = currentStep
    ? currentStep.envVars.map((item) => `${item.name}=`).join("\n")
    : ""
  const isFinalStep = steps.length > 0 && safeActiveIndex === steps.length - 1
  const canAdvance = Boolean(currentStep?.validated)

  return (
    <section
      aria-label="Admin Onboarding Wizard"
      className="border border-[#6fe4d4]/30 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-white/10 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-[#6fe4d4]/35 bg-[#0c151b] text-[#6fe4d4]">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-medium tracking-[-0.01em] text-white">
              Assistente de Onboarding do Administrador
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8fa19e]">
              <span>Configuração guiada e validação ativa de credenciais críticas do servidor</span>
              <span aria-hidden="true" className="text-[#4c615f]">
                ·
              </span>
              <span className="font-mono tabular-nums text-[#6fe4d4]">
                {validatedCount}/{steps.length} etapas validadas ({progressPercent}%)
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => void loadStatus(false)}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${loading ? "animate-spin" : ""}`} />
            Atualizar status
          </button>

          {data?.completed && (
            <button
              type="button"
              onClick={() => setIsExpandedWhenDone(false)}
              className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#8fa19e] transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0"
            >
              Recolher
            </button>
          )}
        </div>
      </div>

      {/* Slim Progress Indicator */}
      <div className="h-1 w-full bg-[#091217]">
        <div
          className="h-full bg-[#6fe4d4] transition-all duration-300"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Stepper Rail */}
      {steps.length > 0 && (
        <div
          role="tablist"
          aria-label="Etapas do Assistente de Onboarding"
          className="grid divide-y divide-white/10 border-b border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
        >
          {steps.map((step, index) => {
            const Icon = STEP_ICONS[step.id]
            const isActive = index === safeActiveIndex
            const isLocked = index > highestUnlockedIndex
            const statusText = step.validated
              ? "Validado"
              : isLocked
                ? "Bloqueado"
                : "Validação pendente"

            return (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                disabled={isLocked}
                onClick={() => {
                  if (!isLocked) setActiveIndex(index)
                }}
                className={`flex items-start justify-between gap-2 px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] ${
                  isActive
                    ? "bg-[#6fe4d4]/10"
                    : isLocked
                      ? "cursor-not-allowed bg-[#0c151b]/50 opacity-55"
                      : "bg-[#0c151b]/25 hover:bg-white/[0.03]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] tabular-nums text-[#718481]">
                      0{step.order}
                    </span>
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        step.validated
                          ? "text-emerald-400"
                          : isActive
                            ? "text-[#6fe4d4]"
                            : "text-[#718481]"
                      }`}
                    />
                    <span
                      className={`truncate text-xs font-medium ${
                        isActive ? "text-white" : "text-[#c7d9d6]"
                      }`}
                    >
                      {step.shortLabel}
                    </span>
                  </div>
                  <p
                    className={`mt-1 text-[11px] ${
                      step.validated
                        ? "text-emerald-300"
                        : isLocked
                          ? "text-[#718481]"
                          : "text-amber-300"
                    }`}
                  >
                    {statusText}
                  </p>
                </div>

                <span className="mt-0.5 shrink-0" aria-hidden="true">
                  {step.validated ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : isLocked ? (
                    <Lock className="h-3.5 w-3.5 text-[#5b716e]" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {error && (
        <div className="border-b border-red-500/35 bg-red-500/10 px-5 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Active Step Workspace */}
      {currentStep && (
        <div className="p-5 space-y-5">
          {/* Step Overview */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-3xl">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#8fa19e]">
                <span className="font-mono tabular-nums text-[#6fe4d4]">
                  Etapa {currentStep.order} de {steps.length}
                </span>
                <span aria-hidden="true" className="text-[#4c615f]">
                  ·
                </span>
                <span>
                  {currentStep.validated
                    ? "Credenciais verificadas em tempo real"
                    : "Validação obrigatória antes de prosseguir"}
                </span>
              </div>
              <h3 className="mt-1 text-base font-medium text-white">{currentStep.title}</h3>
              <p className="mt-1 text-xs leading-5 text-[#9fb1ae]">{currentStep.description}</p>
            </div>

            <button
              type="button"
              onClick={() => void handleValidateCurrentStep()}
              disabled={validatingStep !== null}
              className="inline-flex h-9 items-center gap-2 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6fe4d4]/60 disabled:opacity-50 self-start whitespace-nowrap shrink-0"
            >
              {validatingStep === currentStep.id ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  Validando no servidor...
                </>
              ) : (
                <>
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  {currentStep.validated ? "Revalidar credenciais" : "Validar credenciais"}
                </>
              )}
            </button>
          </div>

          {/* Server Environment Variables Table */}
          <div className="overflow-x-auto border border-white/10 bg-[#0c151b]/70">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-[#091217] text-[#718481]">
                  <th className="px-4 py-2.5 font-medium">Variável de Ambiente</th>
                  <th className="px-4 py-2.5 font-medium">Escopo</th>
                  <th className="px-4 py-2.5 font-medium">Detecção</th>
                  <th className="px-4 py-2.5 font-medium">Diagnóstico</th>
                  <th className="px-4 py-2.5 font-medium text-right">Copiar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {currentStep.envVars.map((envVar) => {
                  const isCopied = copiedKey === envVar.name
                  const statusLabel = !envVar.present
                    ? envVar.required
                      ? "Ausente"
                      : "Opcional"
                    : envVar.formatValid
                      ? "Configurada"
                      : "Formato inválido"

                  const statusClass = !envVar.present
                    ? envVar.required
                      ? "text-amber-300"
                      : "text-[#8fa19e]"
                    : envVar.formatValid
                      ? "text-emerald-300"
                      : "text-red-300"

                  return (
                    <tr key={envVar.name} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 align-top">
                        <p className="font-mono text-xs text-white">{envVar.name}</p>
                        <p className="mt-0.5 text-[11px] text-[#718481]">{envVar.description}</p>
                      </td>
                      <td className="px-4 py-2.5 align-top whitespace-nowrap text-[#9fb1ae]">
                        {envVar.scope === "server" ? "Servidor" : "Público"} ·{" "}
                        {envVar.required ? "Obrigatória" : "Opcional"}
                      </td>
                      <td className={`px-4 py-2.5 align-top whitespace-nowrap font-medium ${statusClass}`}>
                        {statusLabel}
                      </td>
                      <td className="px-4 py-2.5 align-top font-mono text-[11px] text-[#c7d9d6]">
                        {envVar.secret ? (
                          envVar.present ? (
                            <span className="text-[#8fa19e]">
                              Segredo protegido no servidor (não exibido no navegador)
                            </span>
                          ) : (
                            <span className="text-[#718481]">Não definida em process.env</span>
                          )
                        ) : envVar.safePreview ? (
                          <span className="break-all">{envVar.safePreview}</span>
                        ) : (
                          <span className="text-[#718481]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 align-top text-right">
                        <button
                          type="button"
                          onClick={() => void handleCopyText(`${envVar.name}=`, envVar.name)}
                          aria-label={`Copiar ${envVar.name}`}
                          className="inline-flex h-7 items-center gap-1 border border-white/10 bg-[#101e25] px-2 text-[11px] text-[#c7d9d6] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap"
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              Copiado
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3 text-[#718481]" />
                              Nome
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Configuration Guidance & Copyable .env Template */}
          <div className="flex flex-col gap-3 border border-white/10 bg-[#0c151b]/50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#d4e1de]">
                Como configurar estas variáveis com segurança
              </p>
              <p className="mt-0.5 text-xs text-[#8fa19e]">{currentStep.remediationGuide}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyText(envTemplateBlock, `block_${currentStep.id}`)}
              className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] self-start sm:self-auto whitespace-nowrap shrink-0"
            >
              {copiedKey === `block_${currentStep.id}` ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  Bloco .env copiado
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#718481] shrink-0" />
                  Copiar bloco .env
                </>
              )}
            </button>
          </div>

          {/* Live Validation Check Output */}
          {currentCheckResult ? (
            <div
              className={`border p-4 ${
                currentCheckResult.ok
                  ? "border-emerald-500/35 bg-emerald-500/[0.06]"
                  : "border-amber-500/35 bg-amber-500/[0.06]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2">
                  {currentCheckResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-amber-300" />
                  )}
                  <p className="text-xs font-medium text-white">{currentCheckResult.summary}</p>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-[#8fa19e]">
                  Verificado às{" "}
                  {new Date(currentCheckResult.checkedAt).toLocaleTimeString("pt-BR", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
              </div>

              <ul className="mt-3 space-y-2">
                {currentCheckResult.checks.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between text-xs"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {item.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                      )}
                      <div className="min-w-0">
                        <span className="font-medium text-[#e4eeec]">{item.label}</span>
                        <p className="text-[11px] text-[#9fb1ae]">{item.detail}</p>
                      </div>
                    </div>
                    {typeof item.latencyMs === "number" && (
                      <span className="pl-5 sm:pl-3 font-mono text-[11px] tabular-nums text-[#6fe4d4] whitespace-nowrap shrink-0">
                        {item.latencyMs}ms
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : currentStep.validated && currentStep.summary ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{currentStep.summary}</span>
              </div>
              {currentStep.validatedAt && (
                <span className="font-mono text-[11px] tabular-nums text-[#8fa19e]">
                  Validado em {new Date(currentStep.validatedAt).toLocaleString("pt-BR")}
                </span>
              )}
            </div>
          ) : null}

          {/* Final Readiness Summary on Step 4 */}
          {isFinalStep && (
            <div className="border-t border-white/10 pt-4">
              <p className="text-xs font-medium text-white">
                Resumo de prontidão das etapas obrigatórias
              </p>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {steps.map((step) => (
                  <div
                    key={step.id}
                    className="border border-white/10 bg-[#0c151b]/70 px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-white">{step.shortLabel}</span>
                      <span
                        className={`font-mono text-[11px] ${
                          step.validated ? "text-emerald-300" : "text-amber-300"
                        }`}
                      >
                        {step.validated ? "Validado" : "Pendente"}
                      </span>
                    </div>
                    {step.latencyMs ? (
                      <p className="mt-1 font-mono text-[11px] tabular-nums text-[#718481]">
                        Latência: {step.latencyMs}ms
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Strictly Gated Navigation Footer */}
      <div className="flex flex-col gap-3 border-t border-white/10 bg-[#0c151b]/55 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveIndex((idx) => Math.max(0, idx - 1))}
            disabled={safeActiveIndex === 0}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            Etapa anterior
          </button>

          {validatedCount > 0 && (
            <button
              type="button"
              onClick={() => void handleResetOnboarding()}
              disabled={resetting}
              className="inline-flex h-8 items-center gap-1.5 border border-white/10 bg-transparent px-2.5 text-xs text-[#8fa19e] transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <RotateCcw className={`h-3.5 w-3.5 shrink-0 ${resetting ? "animate-spin" : ""}`} />
              Reiniciar verificações
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!canAdvance && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#8fa19e]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              Valide esta etapa para liberar o avanço
            </span>
          )}

          {isFinalStep ? (
            <button
              type="button"
              onClick={() => void handleCompleteOnboarding()}
              disabled={!allStepsValidated || completing}
              className="inline-flex h-9 items-center gap-2 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6fe4d4]/60 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {completing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  Concluindo...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Concluir Onboarding
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveIndex((idx) => Math.min(steps.length - 1, idx + 1))}
              disabled={!canAdvance}
              className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6fe4d4]/60 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Próximo passo
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

export default AdminOnboardingWizard
