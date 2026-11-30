"use client"

import { useMemo, useState, useSyncExternalStore } from "react"
import {
  ArrowRight,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  CreditCard,
  KeyRound,
  Rocket,
  Server,
  ShieldCheck,
  Users,
  X,
} from "lucide-react"
import type { AdminAlertSettings } from "@/lib/firebase/admin"

export type QuickStartTargetTab = "overview" | "users" | "hitl" | "payments" | "telemetry"

export interface QuickStartOverviewSnapshot {
  kpis: {
    totalUsers: number
    activePaidUsers: number
    adminUsers: number
    approvedPaymentsCount: number
    pendingPaymentsCount: number
    pendingHitl: number
    approvedHitl: number
    rejectedHitl: number
    totalUsageEvents: number
  }
  alertSettings?: AdminAlertSettings
  integrations: Array<{
    key: string
    name: string
    configured: boolean
    purpose: string
  }>
}

interface QuickStartStep {
  id: string
  title: string
  description: string
  autoCompleted: boolean
  statusSummary: string
  envHints?: string[]
  actionLabel: string
  targetTab: QuickStartTargetTab
  icon: typeof CreditCard
}

const DISMISS_STORAGE_KEY = "sa_admin_quickstart_dismissed"
const MANUAL_DONE_STORAGE_KEY = "sa_admin_quickstart_manual_done"
const STORAGE_CHANGE_EVENT = "sa-admin-quickstart-storage"

function subscribeQuickStartStorage(callback: () => void) {
  if (typeof window === "undefined") return () => {}
  const handler = () => callback()
  window.addEventListener("storage", handler)
  window.addEventListener(STORAGE_CHANGE_EVENT, handler)
  return () => {
    window.removeEventListener("storage", handler)
    window.removeEventListener(STORAGE_CHANGE_EVENT, handler)
  }
}

function getDismissedSnapshot(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function getServerDismissedSnapshot(): boolean {
  return false
}

function getManualDoneRawSnapshot(): string {
  if (typeof window === "undefined") return "[]"
  try {
    return window.localStorage.getItem(MANUAL_DONE_STORAGE_KEY) || "[]"
  } catch {
    return "[]"
  }
}

function getServerManualDoneRawSnapshot(): string {
  return "[]"
}

function persistDismissed(next: boolean) {
  if (typeof window === "undefined") return
  try {
    if (next) {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, "1")
    } else {
      window.localStorage.removeItem(DISMISS_STORAGE_KEY)
    }
    window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT))
  } catch {
    // ignore storage errors
  }
}

function toggleManualStepDone(stepId: string) {
  if (typeof window === "undefined") return
  try {
    const raw = window.localStorage.getItem(MANUAL_DONE_STORAGE_KEY) || "[]"
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : []
    const next = list.includes(stepId)
      ? list.filter((id) => id !== stepId)
      : [...list, stepId]
    window.localStorage.setItem(MANUAL_DONE_STORAGE_KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT))
  } catch {
    // ignore storage errors
  }
}

export function AdminQuickStartPanel({
  overview,
  onNavigateTab,
}: {
  overview: QuickStartOverviewSnapshot
  onNavigateTab: (tab: QuickStartTargetTab) => void
}) {
  const isDismissed = useSyncExternalStore(
    subscribeQuickStartStorage,
    getDismissedSnapshot,
    getServerDismissedSnapshot
  )
  const manualDoneRaw = useSyncExternalStore(
    subscribeQuickStartStorage,
    getManualDoneRawSnapshot,
    getServerManualDoneRawSnapshot
  )

  const manualDoneSet = useMemo(() => {
    try {
      const parsed = JSON.parse(manualDoneRaw) as unknown
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((item): item is string => typeof item === "string"))
      }
    } catch {
      // ignore
    }
    return new Set<string>()
  }, [manualDoneRaw])

  const [expandedStepId, setExpandedStepId] = useState<string | null>("billing-env")
  const [copiedEnvKey, setCopiedEnvKey] = useState<string | null>(null)

  const steps = useMemo<QuickStartStep[]>(() => {
    const byKey = new Map(overview.integrations.map((item) => [item.key, item.configured]))

    const mpConfigured = Boolean(byKey.get("mercadopago"))
    const resendConfigured = Boolean(byKey.get("resend"))
    const billingEnvDone = mpConfigured && resendConfigured

    const coreKeys = ["gemini", "pinecone", "cohere", "firebase"] as const
    const coreConfiguredCount = coreKeys.filter((k) => byKey.get(k)).length
    const coreDone = coreConfiguredCount === coreKeys.length

    const clientUsersCount = Math.max(0, overview.kpis.totalUsers - overview.kpis.adminUsers)
    const initialUsersDone = clientUsersCount > 0 || overview.kpis.totalUsers > 1

    const paidAccessDone =
      overview.kpis.activePaidUsers > 0 || overview.kpis.approvedPaymentsCount > 0

    const alertCfg = overview.alertSettings
    const alertSettingsDone = Boolean(
      alertCfg && alertCfg.enabled && alertCfg.updatedBy && alertCfg.notificationEmails.length > 0
    )

    const hitlGovernanceDone =
      overview.kpis.approvedHitl + overview.kpis.rejectedHitl > 0 ||
      (overview.kpis.totalUsageEvents > 0 && overview.kpis.pendingHitl === 0)

    return [
      {
        id: "billing-env",
        title: "Configurar variáveis de ambiente de faturamento",
        description:
          "Defina as credenciais do Mercado Pago e do Resend para processar recargas Pay-as-you-go (PIX/Cartão) e disparar alertas de orçamento em 80% e 90%.",
        autoCompleted: billingEnvDone,
        statusSummary: billingEnvDone
          ? "Mercado Pago e Resend configurados"
          : mpConfigured
            ? "Mercado Pago pronto · falta configurar Resend"
            : resendConfigured
              ? "Resend pronto · Mercado Pago em modo sandbox"
              : "Operando em modo sandbox local",
        envHints: [
          "MERCADOPAGO_ACCESS_TOKEN",
          "MERCADOPAGO_WEBHOOK_SECRET",
          "RESEND_API_KEY",
          "ALERT_EMAIL_FROM",
          "BILLING_CREDIT_VALUE_BRL",
        ],
        actionLabel: "Revisar Financeiro",
        targetTab: "payments",
        icon: CreditCard,
      },
      {
        id: "register-users",
        title: "Cadastrar usuários iniciais da plataforma",
        description:
          "Crie ou valide as contas iniciais dos engenheiros de automação e defina o perfil de acesso (Cliente ou Administrador) e o plano de cada organização.",
        autoCompleted: initialUsersDone,
        statusSummary: initialUsersDone
          ? `${overview.kpis.totalUsers} contas registradas (${clientUsersCount} clientes)`
          : "Apenas a conta administrativa inicial cadastrada",
        envHints: ["ADMIN_EMAILS", "SESSION_SECRET"],
        actionLabel: "Gerenciar Usuários",
        targetTab: "users",
        icon: Users,
      },
      {
        id: "activate-licenses",
        title: "Liberar licença e créditos iniciais",
        description:
          "Aprove o primeiro pagamento PIX pendente ou conceda créditos iniciais manualmente para liberar o Agente Semântico e o nó Node-RED Edge.",
        autoCompleted: paidAccessDone,
        statusSummary: paidAccessDone
          ? `${overview.kpis.activePaidUsers} contas com licença ativa`
          : overview.kpis.pendingPaymentsCount > 0
            ? `${overview.kpis.pendingPaymentsCount} pagamento(s) aguardando aprovação`
            : "Nenhuma conta com créditos ativos ainda",
        actionLabel:
          overview.kpis.pendingPaymentsCount > 0 ? "Aprovar Pagamentos" : "Conceder Créditos",
        targetTab: overview.kpis.pendingPaymentsCount > 0 ? "payments" : "users",
        icon: KeyRound,
      },
      {
        id: "core-integrations",
        title: "Conectar provedores de IA, ontologia e persistência",
        description:
          "Configure Google Gemini, Pinecone (ECLASS 14.0), Cohere Rerank e Firebase Admin para executar mapeamentos em produção com armazenamento persistente.",
        autoCompleted: coreDone,
        statusSummary: `${coreConfiguredCount}/${coreKeys.length} serviços principais configurados`,
        envHints: [
          "GEMINI_API_KEY",
          "PINECONE_API_KEY",
          "PINECONE_INDEX_HOST",
          "COHERE_API_KEY",
          "FIREBASE_PROJECT_ID",
          "FIREBASE_CLIENT_EMAIL",
          "FIREBASE_PRIVATE_KEY",
        ],
        actionLabel: "Ver Telemetria",
        targetTab: "telemetry",
        icon: Server,
      },
      {
        id: "overload-alerts",
        title: "Definir alertas de sobrecarga e e-mails administrativos",
        description:
          "Personalize limites críticos de consumo diário/mensal, SLA de latência e os e-mails que receberão notificações urgentes de sobrecarga da infraestrutura.",
        autoCompleted: alertSettingsDone,
        statusSummary: alertSettingsDone
          ? `Alertas personalizados (${alertCfg?.notificationEmails.length ?? 0} destinatário(s))`
          : "Usando limiares padrão — revise e salve seus e-mails de alerta",
        actionLabel: "Configurar Alertas",
        targetTab: "telemetry",
        icon: BellRing,
      },
      {
        id: "hitl-governance",
        title: "Validar governança HITL e primeiras execuções",
        description:
          "Acompanhe os primeiros mapeamentos de tags ou datasheets e aprove revisões com confiança abaixo de 85% na fila HITL global.",
        autoCompleted: hitlGovernanceDone,
        statusSummary:
          overview.kpis.pendingHitl > 0
            ? `${overview.kpis.pendingHitl} revisão(ões) pendente(s) na fila`
            : overview.kpis.totalUsageEvents > 0
              ? `${overview.kpis.totalUsageEvents} execução(ões) registrada(s)`
              : "Aguardando primeira execução do Agente",
        actionLabel: "Abrir Fila HITL",
        targetTab: "hitl",
        icon: ShieldCheck,
      },
    ]
  }, [overview])

  const completedCount = steps.filter(
    (step) => step.autoCompleted || manualDoneSet.has(step.id)
  ).length
  const progressPercent = Math.round((completedCount / steps.length) * 100)

  async function handleCopyEnv(envVar: string) {
    try {
      await navigator.clipboard.writeText(`${envVar}=`)
      setCopiedEnvKey(envVar)
      window.setTimeout(() => {
        setCopiedEnvKey((prev) => (prev === envVar ? null : prev))
      }, 1500)
    } catch {
      // ignore clipboard errors
    }
  }

  if (isDismissed) {
    return (
      <div className="flex flex-col gap-3 border border-white/10 bg-[#101e25] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Rocket className="h-4 w-4 shrink-0 text-[#6fe4d4]" />
          <p className="text-xs text-[#c7d9d6]">
            Admin Quick Start oculto{" "}
            <span className="font-mono tabular-nums text-[#6fe4d4]">
              ({completedCount}/{steps.length} etapas concluídas)
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => persistDismissed(false)}
          className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white self-start sm:self-auto whitespace-nowrap"
        >
          Exibir guia de configuração
        </button>
      </div>
    )
  }

  return (
    <section
      aria-label="Admin Quick Start"
      className="border border-[#6fe4d4]/25 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-[#6fe4d4]/30 bg-[#6fe4d4]/10 text-[#6fe4d4]">
            <Rocket className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Início Rápido do Administrador (Admin Quick Start)
              </h2>
              <span className="font-mono text-xs tabular-nums text-[#6fe4d4]">
                {completedCount}/{steps.length} concluídas ({progressPercent}%)
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Checklist guiado com as etapas essenciais de configuração da plataforma após o primeiro login administrativo.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => persistDismissed(true)}
          className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#8fa19e] transition hover:border-white/30 hover:text-white self-start sm:self-auto whitespace-nowrap"
          aria-label="Ocultar painel Admin Quick Start"
        >
          <X className="h-3.5 w-3.5" />
          Ocultar guia
        </button>
      </div>

      {/* Slim Progress Bar */}
      <div className="h-1 w-full bg-[#091217]">
        <div
          className="h-full bg-[#6fe4d4] transition-all duration-300"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Steps List */}
      <div className="divide-y divide-white/10">
        {steps.map((step, index) => {
          const Icon = step.icon
          const isExpanded = expandedStepId === step.id
          const isCompleted = step.autoCompleted || manualDoneSet.has(step.id)
          const isManualOnly = !step.autoCompleted && manualDoneSet.has(step.id)

          return (
            <div key={step.id} className="px-5 py-4 transition hover:bg-white/[0.015]">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (!step.autoCompleted) toggleManualStepDone(step.id)
                    }}
                    disabled={step.autoCompleted}
                    title={
                      step.autoCompleted
                        ? "Detectado automaticamente pelo servidor"
                        : isManualOnly
                          ? "Desmarcar verificação manual"
                          : "Marcar etapa como verificada"
                    }
                    className="mt-0.5 shrink-0 disabled:cursor-default"
                    aria-label={
                      isCompleted
                        ? `Etapa ${step.title} concluída`
                        : `Marcar ${step.title} como concluída`
                    }
                  >
                    {isCompleted ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    ) : (
                      <Circle className="h-5 w-5 text-[#4e6461] transition hover:text-[#6fe4d4]" />
                    )}
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] tabular-nums text-[#718481]">
                        0{index + 1}
                      </span>
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[#6fe4d4]" />
                      <h3
                        className={`text-sm font-medium ${
                          isCompleted ? "text-[#a4b5b3]" : "text-white"
                        }`}
                      >
                        {step.title}
                      </h3>
                      {isManualOnly && (
                        <span className="border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] uppercase text-emerald-300">
                          Verificado
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#8fa19e]">{step.statusSummary}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-8 sm:pl-0 shrink-0">
                  <button
                    type="button"
                    onClick={() => setExpandedStepId(isExpanded ? null : step.id)}
                    className="inline-flex h-8 items-center gap-1 border border-white/10 bg-[#0c151b] px-2.5 text-xs text-[#9fb1ae] transition hover:border-white/25 hover:text-white whitespace-nowrap"
                  >
                    Detalhes
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(step.targetTab)}
                    className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium transition whitespace-nowrap ${
                      isCompleted
                        ? "border border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
                        : "bg-[#6fe4d4] font-semibold text-[#0c151b] hover:bg-[#b6fff3]"
                    }`}
                  >
                    {step.actionLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="mt-3 ml-8 border-t border-white/10 pt-3 text-xs text-[#9fb1ae] space-y-2.5">
                  <p className="max-w-3xl leading-5">{step.description}</p>
                  {step.envHints && step.envHints.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-[#718481]">
                        Variáveis de ambiente relacionadas (.env.local) — clique para copiar
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {step.envHints.map((envVar) => {
                          const isCopied = copiedEnvKey === envVar
                          return (
                            <button
                              key={envVar}
                              type="button"
                              onClick={() => void handleCopyEnv(envVar)}
                              className="inline-flex items-center gap-1.5 border border-white/10 bg-[#091217] px-2 py-0.5 font-mono text-[11px] text-[#6fe4d4] transition hover:border-[#6fe4d4]/50 hover:text-white"
                              title={`Copiar ${envVar}=`}
                            >
                              <span>{envVar}</span>
                              {isCopied ? (
                                <Check className="h-3 w-3 text-emerald-400" />
                              ) : (
                                <Copy className="h-3 w-3 text-[#718481]" />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
