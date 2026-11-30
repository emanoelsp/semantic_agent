"use client"

import { useMemo, useState } from "react"
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Wrench,
} from "lucide-react"
import type { AdminQueueHealthData } from "@/components/admin/admin-queue-health-widget"
import type { AdminSystemHealthData } from "@/components/admin/admin-system-health-panel"
import type { EnrichedBudgetAlert } from "@/components/admin/admin-telemetry-panel"
import type {
  AdminAlertSettings,
  AdminCreditThresholdsSettings,
  SubscriptionPlanId,
} from "@/lib/firebase/admin"

export type AlertSeverity = "critical" | "high" | "medium"
export type AlertCategory =
  | "system_health"
  | "pipeline_failure"
  | "queue_threshold"
  | "budget_breach"
  | "infrastructure"

export interface AdminAggregatedAlert {
  id: string
  severity: AlertSeverity
  category: AlertCategory
  title: string
  description: string
  metricBadge: string
  sourceLabel: string
  affectedEntity?: string
  timestamp: string
  recommendedAction: string
  actionLabel: string
  actionTarget:
    | { type: "tab"; tab: "users" | "hitl" | "payments" | "telemetry" }
    | { type: "section"; sectionId: "admin-system-health" | "admin-queue-health" }
}

export interface AdminAlertDashboardInput {
  kpis: {
    pendingHitl: number
    pendingPaymentsCount: number
    suspendedUsers: number
    avgLatencyMs: number
  }
  queueHealth: AdminQueueHealthData
  systemHealth: AdminSystemHealthData
  alertSettings?: AdminAlertSettings
  creditThresholds?: AdminCreditThresholdsSettings
  planConsumption?: Record<SubscriptionPlanId, { daily: number; monthly: number }>
  platformConsumption?: {
    dailyCreditsUsed: number
    monthlyCreditsUsed: number
    errorRatePercent24h: number
  }
  integrations: Array<{
    key: string
    name: string
    configured: boolean
    purpose: string
  }>
  recentAlerts: EnrichedBudgetAlert[]
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
}

const SEVERITY_META: Record<
  AlertSeverity,
  {
    code: string
    label: string
    badgeClass: string
    rowAccentClass: string
    icon: typeof AlertOctagon
  }
> = {
  critical: {
    code: "P1",
    label: "Crítico",
    badgeClass: "border-red-500/50 bg-red-500/15 text-red-200",
    rowAccentClass: "border-l-2 border-l-red-500 bg-red-500/[0.04]",
    icon: AlertOctagon,
  },
  high: {
    code: "P2",
    label: "Alto / SLA",
    badgeClass: "border-amber-500/50 bg-amber-500/15 text-amber-200",
    rowAccentClass: "border-l-2 border-l-amber-400 bg-amber-500/[0.03]",
    icon: AlertTriangle,
  },
  medium: {
    code: "P3",
    label: "Atenção",
    badgeClass: "border-sky-500/40 bg-sky-500/10 text-sky-200",
    rowAccentClass: "border-l-2 border-l-sky-400/70 bg-sky-500/[0.02]",
    icon: ShieldAlert,
  },
}

const CATEGORY_META: Record<
  AlertCategory,
  { label: string; shortLabel: string; icon: typeof Activity }
> = {
  system_health: {
    label: "Saúde de APIs",
    shortLabel: "APIs",
    icon: Activity,
  },
  pipeline_failure: {
    label: "Falhas de Pipeline",
    shortLabel: "Pipeline",
    icon: Cpu,
  },
  queue_threshold: {
    label: "Limites de Fila",
    shortLabel: "Fila & SLA",
    icon: Layers,
  },
  budget_breach: {
    label: "Limites de Orçamento",
    shortLabel: "Orçamento",
    icon: BellRing,
  },
  infrastructure: {
    label: "Infraestrutura",
    shortLabel: "Infra",
    icon: Wrench,
  },
}

function formatAgeHours(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0h"
  const hours = Math.floor(ms / (60 * 60 * 1000))
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`
}

export function AdminAlertDashboard({
  data,
  isRefreshing,
  onRefresh,
  onNavigateTab,
}: {
  data: AdminAlertDashboardInput
  isRefreshing: boolean
  onRefresh: () => void
  onNavigateTab: (tab: "users" | "hitl" | "payments" | "telemetry") => void
}) {
  const [severityFilter, setSeverityFilter] = useState<AlertSeverity | "all">("all")
  const [categoryFilter, setCategoryFilter] = useState<AlertCategory | "all">("all")
  const [acknowledgedIds, setAcknowledgedIds] = useState<Record<string, boolean>>({})
  const [showAcknowledged, setShowAcknowledged] = useState(false)

  const alerts = useMemo<AdminAggregatedAlert[]>(() => {
    const list: AdminAggregatedAlert[] = []
    const nowIso = data.systemHealth.sampledAt || data.queueHealth.sampledAt

    // 1. System Health API Degradation & SLA Breaches (Gemini, Pinecone, Cohere)
    for (const deg of data.systemHealth.degradationAlerts) {
      const svc = data.systemHealth.services.find((s) => s.key === deg.serviceKey)
      const isCrit = deg.severity === "critical"
      const metricParts: string[] = []
      if (svc?.p95Ms !== null && svc?.p95Ms !== undefined) {
        metricParts.push(`P95 ${svc.p95Ms}ms`)
      }
      if (svc?.thresholdMs) {
        metricParts.push(`SLA ${svc.thresholdMs}ms`)
      }
      if (svc?.deltaPercent !== null && svc?.deltaPercent !== undefined && svc.deltaPercent > 0) {
        metricParts.push(`+${svc.deltaPercent}%`)
      }

      list.push({
        id: `sys_deg_${deg.serviceKey}`,
        severity: isCrit ? "critical" : "high",
        category: "system_health",
        title: `${deg.serviceName}: ${isCrit ? "Degradação Crítica de Latência" : "Violação de SLA / Tendência de Alta"}`,
        description: deg.message,
        metricBadge: metricParts.join(" · ") || "SLA excedido",
        sourceLabel: "System Health",
        affectedEntity: deg.serviceName,
        timestamp: data.systemHealth.sampledAt,
        recommendedAction:
          "Execute uma sonda ativa das APIs e verifique quotas/região do provedor externo.",
        actionLabel: "Ver Saúde do Sistema",
        actionTarget: { type: "section", sectionId: "admin-system-health" },
      })
    }

    // 2. Failed Pipeline & Alert Delivery Tasks needing manual intervention
    for (const task of data.queueHealth.failedTasks) {
      const isAlertDelivery = task.type === "alert_delivery_error"
      list.push({
        id: `task_fail_${task.id}`,
        severity: "critical",
        category: "pipeline_failure",
        title: task.title,
        description: task.detail,
        metricBadge: task.operation,
        sourceLabel: isAlertDelivery ? "Resend Alertas" : "Orquestrador",
        affectedEntity: `${task.userEmail} (${task.userCompany})`,
        timestamp: task.createdAt,
        recommendedAction: isAlertDelivery
          ? "Valide RESEND_API_KEY, domínio remetente e reenvie a notificação."
          : "Inspecione os logs de erro na Telemetria para identificar a etapa que falhou.",
        actionLabel: "Inspecionar Telemetria",
        actionTarget: { type: "tab", tab: task.targetTab },
      })
    }

    // 3. Queue Health Threshold Breaches (aged items, HITL backlog, payment backlog, high latency)
    if (data.queueHealth.oldestPendingAgeMs > 24 * 60 * 60 * 1000) {
      list.push({
        id: "queue_aged_pending",
        severity: "critical",
        category: "queue_threshold",
        title: "Pendência na fila excedeu 24 horas de espera",
        description: `O item mais antigo aguarda há ${formatAgeHours(data.queueHealth.oldestPendingAgeMs)} (${data.queueHealth.pendingHitlCount} HITL · ${data.queueHealth.pendingPaymentsCount} pagamentos).`,
        metricBadge: `Espera ${formatAgeHours(data.queueHealth.oldestPendingAgeMs)}`,
        sourceLabel: "Queue Health",
        timestamp: data.queueHealth.sampledAt,
        recommendedAction:
          "Priorize a aprovação ou rejeição imediata das pendências mais antigas para cumprir o SLA operacional.",
        actionLabel:
          data.queueHealth.pendingHitlCount > 0 ? "Abrir Fila HITL" : "Revisar Financeiro",
        actionTarget: {
          type: "tab",
          tab: data.queueHealth.pendingHitlCount > 0 ? "hitl" : "payments",
        },
      })
    }

    const hitlLimit = data.alertSettings?.maxPendingHitlQueue ?? 5
    const latencyLimit = data.alertSettings?.maxAvgLatencyMs ?? 5000

    if (data.queueHealth.pendingHitlCount >= hitlLimit) {
      list.push({
        id: "queue_hitl_backlog",
        severity: "high",
        category: "queue_threshold",
        title: `Acúmulo na fila HITL (${data.queueHealth.pendingHitlCount} revisões pendentes)`,
        description: `O volume de tags industriais aguardando validação humana atingiu o limite configurado de ${hitlLimit} itens.`,
        metricBadge: `${data.queueHealth.pendingHitlCount} / ${hitlLimit} max`,
        sourceLabel: "Fila HITL",
        timestamp: data.queueHealth.sampledAt,
        recommendedAction:
          "Distribua revisões entre especialistas ou valide os mapeamentos de maior confiança.",
        actionLabel: "Abrir Fila HITL",
        actionTarget: { type: "tab", tab: "hitl" },
      })
    }

    if (data.queueHealth.pendingPaymentsCount >= 3) {
      list.push({
        id: "queue_payments_backlog",
        severity: "high",
        category: "queue_threshold",
        title: `Pagamentos aguardando conciliação (${data.queueHealth.pendingPaymentsCount} transações)`,
        description:
          "Múltiplas transações PIX/Cartão permanecem pendentes, podendo bloquear créditos de clientes ativos.",
        metricBadge: `${data.queueHealth.pendingPaymentsCount} pendentes`,
        sourceLabel: "Financeiro",
        timestamp: data.queueHealth.sampledAt,
        recommendedAction:
          "Verifique webhooks do Mercado Pago ou aprove manualmente transações já liquidadas.",
        actionLabel: "Revisar Financeiro",
        actionTarget: { type: "tab", tab: "payments" },
      })
    }

    if (data.queueHealth.avgPipelineLatencyMs > latencyLimit) {
      list.push({
        id: "queue_high_latency",
        severity: "high",
        category: "queue_threshold",
        title: `Latência média global acima do limite (${data.queueHealth.avgPipelineLatencyMs}ms)`,
        description: `O tempo médio ponta a ponta do orquestrador superou o patamar configurado de ${latencyLimit}ms.`,
        metricBadge: `${data.queueHealth.avgPipelineLatencyMs}ms / ${latencyLimit}ms`,
        sourceLabel: "Orquestrador",
        timestamp: data.queueHealth.sampledAt,
        recommendedAction:
          "Cruze os picos no gráfico de Saúde do Sistema com as execuções recentes na Telemetria.",
        actionLabel: "Ver Saúde do Sistema",
        actionTarget: { type: "section", sectionId: "admin-system-health" },
      })
    }

    // 3c. Per-Plan Global Credit Threshold Breaches & Infrastructure Capacity Overallocation
    if (data.creditThresholds) {
      const ct = data.creditThresholds
      const planKeys: SubscriptionPlanId[] = ["unpaid", "pay_as_you_go", "enterprise"]
      const totalAllocatedMonthly = planKeys.reduce(
        (sum, key) => sum + (ct.plans[key]?.monthlyGlobalLimitCredits ?? 0),
        0
      )

      if (totalAllocatedMonthly > ct.contractedInfraMonthlyCapacity) {
        const excess = totalAllocatedMonthly - ct.contractedInfraMonthlyCapacity
        list.push({
          id: "plan_capacity_overallocated",
          severity: "high",
          category: "infrastructure",
          title: `Alocação dos planos excede a capacidade contratada (+${excess.toLocaleString("pt-BR")} créd.)`,
          description: `A soma dos tetos mensais configurados nos planos (${totalAllocatedMonthly.toLocaleString("pt-BR")} cr) supera a capacidade contratada de ${ct.contractedInfraMonthlyCapacity.toLocaleString("pt-BR")} cr/mês.`,
          metricBadge: `${totalAllocatedMonthly.toLocaleString("pt-BR")} / ${ct.contractedInfraMonthlyCapacity.toLocaleString("pt-BR")} cr`,
          sourceLabel: "Limites por Plano",
          timestamp: ct.updatedAt || nowIso,
          recommendedAction:
            "Use o Auto-Balanceamento no Gestor de Limites de Crédito por Plano na aba Telemetria.",
          actionLabel: "Ajustar Limites por Plano",
          actionTarget: { type: "tab", tab: "telemetry" },
        })
      }

      if (data.planConsumption) {
        for (const planKey of planKeys) {
          const rule = ct.plans[planKey]
          const usage = data.planConsumption[planKey]
          if (!rule || !usage) continue
          const warnRatio = rule.warningPercent / 100

          if (
            rule.dailyGlobalLimitCredits > 0 &&
            usage.daily >= rule.dailyGlobalLimitCredits * warnRatio
          ) {
            const isCrit = usage.daily >= rule.dailyGlobalLimitCredits
            const pct = Math.round((usage.daily / rule.dailyGlobalLimitCredits) * 100)
            list.push({
              id: `plan_daily_${planKey}_${isCrit ? "crit" : "warn"}`,
              severity: isCrit ? "critical" : "high",
              category: "budget_breach",
              title: isCrit
                ? `Plano ${rule.label}: limite global diário atingido (${pct}%)`
                : `Plano ${rule.label}: consumo diário em ${pct}% do limite`,
              description: `Contas do plano ${rule.label} consumiram ${usage.daily.toLocaleString("pt-BR")} de ${rule.dailyGlobalLimitCredits.toLocaleString("pt-BR")} créditos nas últimas 24h${rule.enforceHardCap && ct.enforcementEnabled ? " (Bloqueio Rígido ativo)." : "."}`,
              metricBadge: `${usage.daily}/${rule.dailyGlobalLimitCredits} cr`,
              sourceLabel: "Limites por Plano",
              affectedEntity: rule.label,
              timestamp: nowIso,
              recommendedAction:
                "Revise os limites globais por plano ou verifique as contas de maior consumo na aba Telemetria.",
              actionLabel: "Gerenciar Limites",
              actionTarget: { type: "tab", tab: "telemetry" },
            })
          }

          if (
            rule.monthlyGlobalLimitCredits > 0 &&
            usage.monthly >= rule.monthlyGlobalLimitCredits * warnRatio
          ) {
            const isCrit = usage.monthly >= rule.monthlyGlobalLimitCredits
            const pct = Math.round((usage.monthly / rule.monthlyGlobalLimitCredits) * 100)
            list.push({
              id: `plan_monthly_${planKey}_${isCrit ? "crit" : "warn"}`,
              severity: isCrit ? "critical" : "high",
              category: "budget_breach",
              title: isCrit
                ? `Plano ${rule.label}: limite global mensal atingido (${pct}%)`
                : `Plano ${rule.label}: consumo mensal em ${pct}% do limite`,
              description: `Contas do plano ${rule.label} consumiram ${usage.monthly.toLocaleString("pt-BR")} de ${rule.monthlyGlobalLimitCredits.toLocaleString("pt-BR")} créditos no mês corrente.`,
              metricBadge: `${usage.monthly}/${rule.monthlyGlobalLimitCredits} cr`,
              sourceLabel: "Limites por Plano",
              affectedEntity: rule.label,
              timestamp: nowIso,
              recommendedAction:
                "Ajuste a alocação mensal por plano ou expanda a capacidade infraestrutural contratada.",
              actionLabel: "Gerenciar Limites",
              actionTarget: { type: "tab", tab: "telemetry" },
            })
          }
        }
      }
    }

    // 3b. Platform-Wide Consumption & Error Rate Overload Thresholds (from Configurações de Alertas)
    if (data.alertSettings?.enabled && data.platformConsumption) {
      const cfg = data.alertSettings
      const cons = data.platformConsumption
      const warnRatio = cfg.warningPercent / 100

      if (cfg.notifyOnConsumptionOverload) {
        if (cons.dailyCreditsUsed >= cfg.dailyCreditsCriticalLimit * warnRatio) {
          const isCrit = cons.dailyCreditsUsed >= cfg.dailyCreditsCriticalLimit
          const pct = Math.round((cons.dailyCreditsUsed / cfg.dailyCreditsCriticalLimit) * 100)
          list.push({
            id: `platform_daily_credits_${isCrit ? "crit" : "warn"}`,
            severity: isCrit ? "critical" : "high",
            category: "budget_breach",
            title: isCrit
              ? `Sobrecarga crítica de consumo 24h (${pct}% do limite)`
              : `Consumo 24h próximo do limite crítico (${pct}%)`,
            description: `A plataforma consumiu ${cons.dailyCreditsUsed.toLocaleString("pt-BR")} de ${cfg.dailyCreditsCriticalLimit.toLocaleString("pt-BR")} créditos nas últimas 24h.`,
            metricBadge: `${cons.dailyCreditsUsed}/${cfg.dailyCreditsCriticalLimit} créd.`,
            sourceLabel: "Configurações de Alertas",
            timestamp: nowIso,
            recommendedAction:
              "Avalie tráfego anômalo na Telemetria ou ajuste os limites críticos e destinatários de alerta.",
            actionLabel: "Configurações de Alertas",
            actionTarget: { type: "tab", tab: "telemetry" },
          })
        }

        if (cons.monthlyCreditsUsed >= cfg.monthlyCreditsCriticalLimit * warnRatio) {
          const isCrit = cons.monthlyCreditsUsed >= cfg.monthlyCreditsCriticalLimit
          const pct = Math.round((cons.monthlyCreditsUsed / cfg.monthlyCreditsCriticalLimit) * 100)
          list.push({
            id: `platform_monthly_credits_${isCrit ? "crit" : "warn"}`,
            severity: isCrit ? "critical" : "high",
            category: "budget_breach",
            title: isCrit
              ? `Sobrecarga crítica de consumo mensal (${pct}% do limite)`
              : `Consumo mensal próximo do limite crítico (${pct}%)`,
            description: `O consumo acumulado no mês atingiu ${cons.monthlyCreditsUsed.toLocaleString("pt-BR")} de ${cfg.monthlyCreditsCriticalLimit.toLocaleString("pt-BR")} créditos.`,
            metricBadge: `${cons.monthlyCreditsUsed}/${cfg.monthlyCreditsCriticalLimit} créd.`,
            sourceLabel: "Configurações de Alertas",
            timestamp: nowIso,
            recommendedAction:
              "Revise o consumo por cliente e confirme capacidade de API dos provedores externos.",
            actionLabel: "Configurações de Alertas",
            actionTarget: { type: "tab", tab: "telemetry" },
          })
        }
      }

      if (cfg.notifyOnPipelineFailures && cons.errorRatePercent24h >= cfg.maxErrorRatePercent) {
        list.push({
          id: "platform_error_rate_breach",
          severity: "critical",
          category: "pipeline_failure",
          title: `Taxa de erro 24h acima do limite (${cons.errorRatePercent24h}%)`,
          description: `A taxa de erros do orquestrador nas últimas 24h atingiu ${cons.errorRatePercent24h}% (limite configurado: ${cfg.maxErrorRatePercent}%).`,
          metricBadge: `${cons.errorRatePercent24h}% / ${cfg.maxErrorRatePercent}%`,
          sourceLabel: "Configurações de Alertas",
          timestamp: nowIso,
          recommendedAction:
            "Filtre 'Apenas Erros' na aba Telemetria & Alertas e notifique a equipe responsável.",
          actionLabel: "Inspecionar Telemetria",
          actionTarget: { type: "tab", tab: "telemetry" },
        })
      }
    }

    // 4. Client Budget Threshold Breaches (80% / 90% / 100%)
    const latestBreachByUserMonth = new Map<string, EnrichedBudgetAlert>()
    for (const alert of data.recentAlerts) {
      if (alert.isTest) continue
      const key = `${alert.uid}_${alert.monthKey}`
      const existing = latestBreachByUserMonth.get(key)
      if (
        !existing ||
        alert.thresholdPercent > existing.thresholdPercent ||
        (alert.thresholdPercent === existing.thresholdPercent &&
          alert.createdAt > existing.createdAt)
      ) {
        latestBreachByUserMonth.set(key, alert)
      }
    }

    for (const alert of latestBreachByUserMonth.values()) {
      const severity: AlertSeverity =
        alert.thresholdPercent >= 100
          ? "critical"
          : alert.thresholdPercent >= 90
            ? "high"
            : "medium"

      list.push({
        id: `budget_${alert.uid}_${alert.monthKey}_${alert.thresholdPercent}`,
        severity,
        category: "budget_breach",
        title: `Limite de orçamento atingido (${alert.thresholdPercent}%) — ${alert.userEmail}`,
        description: `Consumo de ${alert.consumedCredits.toLocaleString("pt-BR")} / ${alert.limitCredits.toLocaleString("pt-BR")} créditos (${alert.usagePercent}%) no ciclo ${alert.monthLabel}. Status de e-mail: ${alert.emailStatus}.`,
        metricBadge: `${alert.thresholdPercent}% (${alert.consumedCredits}/${alert.limitCredits})`,
        sourceLabel: "Budget Alerts",
        affectedEntity: `${alert.userEmail} (${alert.userCompany})`,
        timestamp: alert.createdAt,
        recommendedAction:
          alert.thresholdPercent >= 100
            ? "Contate o cliente ou ajuste créditos/plano em Usuários & Licenças para evitar interrupção."
            : "Acompanhe o ritmo de consumo mensal e avalie oferta de recarga preventiva.",
        actionLabel: "Gerenciar Usuários",
        actionTarget: { type: "tab", tab: "users" },
      })
    }

    // 5. Critical Infrastructure Gaps (missing core providers)
    const coreKeys = new Set(["gemini", "mercadopago"])
    for (const integration of data.integrations) {
      if (!integration.configured && coreKeys.has(integration.key)) {
        list.push({
          id: `infra_unconfigured_${integration.key}`,
          severity: "medium",
          category: "infrastructure",
          title: `${integration.name} em modo local (variável de ambiente ausente)`,
          description: `${integration.purpose}. Configure as variáveis no servidor antes de liberar tráfego de produção.`,
          metricBadge: "Modo Local",
          sourceLabel: "Infraestrutura",
          affectedEntity: integration.name,
          timestamp: nowIso,
          recommendedAction:
            "Adicione a chave correspondente nas variáveis de ambiente do servidor e reinicie o serviço.",
          actionLabel: "Ver Saúde do Sistema",
          actionTarget: { type: "section", sectionId: "admin-system-health" },
        })
      }
    }

    return list.sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
      if (sevDiff !== 0) return sevDiff
      return b.timestamp.localeCompare(a.timestamp)
    })
  }, [data])

  const counts = useMemo(() => {
    let critical = 0
    let high = 0
    let medium = 0
    let acknowledged = 0

    for (const alert of alerts) {
      if (acknowledgedIds[alert.id]) {
        acknowledged += 1
        continue
      }
      if (alert.severity === "critical") critical += 1
      else if (alert.severity === "high") high += 1
      else medium += 1
    }

    return {
      critical,
      high,
      medium,
      activeTotal: critical + high + medium,
      acknowledged,
    }
  }, [alerts, acknowledgedIds])

  const visibleAlerts = useMemo(() => {
    return alerts.filter((alert) => {
      const isAck = Boolean(acknowledgedIds[alert.id])
      if (!showAcknowledged && isAck) return false
      if (severityFilter !== "all" && alert.severity !== severityFilter) return false
      if (categoryFilter !== "all" && alert.category !== categoryFilter) return false
      return true
    })
  }, [alerts, acknowledgedIds, showAcknowledged, severityFilter, categoryFilter])

  function toggleAcknowledge(id: string) {
    setAcknowledgedIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }))
  }

  function handleAction(target: AdminAggregatedAlert["actionTarget"]) {
    if (target.type === "tab") {
      onNavigateTab(target.tab)
      return
    }
    const el = document.getElementById(target.sectionId)
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  const overallBanner =
    counts.critical > 0
      ? {
          label: `${counts.critical} Intervenção${counts.critical === 1 ? "" : "ões"} Crítica${counts.critical === 1 ? "" : "s"}`,
          badgeClass: "border-red-500/50 bg-red-500/15 text-red-200",
          icon: AlertOctagon,
        }
      : counts.high > 0
        ? {
            label: `${counts.high} Alerta${counts.high === 1 ? "" : "s"} de Alta Prioridade`,
            badgeClass: "border-amber-500/50 bg-amber-500/15 text-amber-200",
            icon: AlertTriangle,
          }
        : counts.medium > 0
          ? {
              label: `${counts.medium} Ponto${counts.medium === 1 ? "" : "s"} de Atenção`,
              badgeClass: "border-sky-500/40 bg-sky-500/10 text-sky-200",
              icon: ShieldAlert,
            }
          : {
              label: "Sem Alertas Críticos",
              badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
              icon: CheckCircle2,
            }

  const BannerIcon = overallBanner.icon

  return (
    <section
      aria-label="Admin Alert Dashboard"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border bg-[#0c151b] ${
              counts.critical > 0
                ? "border-red-500/50 text-red-300"
                : counts.high > 0
                  ? "border-amber-500/50 text-amber-300"
                  : "border-white/15 text-[#6fe4d4]"
            }`}
          >
            <BellRing className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Central de Alertas & Triagem (Admin Alert Dashboard)
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[11px] font-medium ${overallBanner.badgeClass}`}
              >
                <BannerIcon className="h-3 w-3" />
                {overallBanner.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Agregação prioritária de falhas de saúde do sistema, violações de SLA de APIs, estouros de orçamento e gargalos de fila para intervenção manual imediata.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {counts.acknowledged > 0 && (
            <button
              type="button"
              onClick={() => setShowAcknowledged((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition whitespace-nowrap ${
                showAcknowledged
                  ? "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]"
                  : "border-white/15 bg-[#0c151b] text-[#9fb1ae] hover:text-white"
              }`}
            >
              <Check className="h-3.5 w-3.5" />
              {showAcknowledged
                ? `Ocultar reconhecidos (${counts.acknowledged})`
                : `Reconhecidos (${counts.acknowledged})`}
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            Reavaliar
          </button>
        </div>
      </div>

      {/* Priority Summary Strip */}
      <div className="grid divide-y divide-white/10 border-b border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <button
          type="button"
          onClick={() =>
            setSeverityFilter((prev) => (prev === "critical" ? "all" : "critical"))
          }
          className={`p-4 text-left transition ${
            severityFilter === "critical" ? "bg-red-500/12" : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>P1 · Crítico</span>
            <AlertOctagon className="h-3.5 w-3.5 text-red-400" />
          </div>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              counts.critical > 0 ? "text-red-300" : "text-white"
            }`}
          >
            {counts.critical}
          </p>
          <p className="mt-1 text-[11px] text-[#8fa19e]">
            Falhas de pipeline, SLA crítico ou 100% orçamento
          </p>
        </button>

        <button
          type="button"
          onClick={() => setSeverityFilter((prev) => (prev === "high" ? "all" : "high"))}
          className={`p-4 text-left transition ${
            severityFilter === "high" ? "bg-amber-500/12" : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>P2 · Alto / SLA</span>
            <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
          </div>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              counts.high > 0 ? "text-amber-200" : "text-white"
            }`}
          >
            {counts.high}
          </p>
          <p className="mt-1 text-[11px] text-[#8fa19e]">
            Degradação de latência, backlog ou 90% orçamento
          </p>
        </button>

        <button
          type="button"
          onClick={() => setSeverityFilter((prev) => (prev === "medium" ? "all" : "medium"))}
          className={`p-4 text-left transition ${
            severityFilter === "medium" ? "bg-sky-500/10" : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>P3 · Atenção</span>
            <ShieldAlert className="h-3.5 w-3.5 text-sky-300" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {counts.medium}
          </p>
          <p className="mt-1 text-[11px] text-[#8fa19e]">
            Orçamento 80% ou integrações em modo local
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSeverityFilter("all")
            setCategoryFilter("all")
          }}
          className={`p-4 text-left transition ${
            severityFilter === "all" && categoryFilter === "all"
              ? "bg-white/[0.03]"
              : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>Ativos / Triados</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-[#6fe4d4]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {counts.activeTotal}
            <span className="ml-1.5 text-xs font-normal text-[#718481]">
              / {counts.acknowledged} ok
            </span>
          </p>
          <p className="mt-1 text-[11px] text-[#8fa19e]">
            Clique para limpar filtros ativos
          </p>
        </button>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0c151b]/60 px-5 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCategoryFilter("all")}
            className={`h-7 border px-2.5 text-xs transition whitespace-nowrap ${
              categoryFilter === "all"
                ? "border-[#6fe4d4] bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:text-white"
            }`}
          >
            Todas as fontes ({alerts.length})
          </button>
          {(Object.keys(CATEGORY_META) as AlertCategory[]).map((cat) => {
            const catCount = alerts.filter((a) => a.category === cat).length
            const active = categoryFilter === cat
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`h-7 border px-2.5 text-xs transition whitespace-nowrap ${
                  active
                    ? "border-[#6fe4d4] bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                    : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:text-white"
                }`}
              >
                {CATEGORY_META[cat].shortLabel} ({catCount})
              </button>
            )
          })}
        </div>

        {(severityFilter !== "all" || categoryFilter !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSeverityFilter("all")
              setCategoryFilter("all")
            }}
            className="text-xs text-[#6fe4d4] transition hover:text-white"
          >
            Limpar filtros
          </button>
        )}
      </div>

      {/* Prioritized Intervention Queue */}
      {visibleAlerts.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-400" />
          <p className="mt-3 text-sm font-medium text-white">
            {alerts.length === 0
              ? "Nenhuma violação crítica ou de limite detectada"
              : counts.activeTotal === 0 && !showAcknowledged
                ? "Todos os alertas ativos foram reconhecidos nesta sessão"
                : "Nenhum alerta encontrado para os filtros selecionados"}
          </p>
          <p className="mx-auto mt-1 max-w-lg text-xs text-[#8fa19e]">
            {alerts.length === 0
              ? "Latências de APIs (Gemini, Pinecone, Cohere), filas HITL/Financeiro, pipelines do orquestrador e limites de orçamento estão dentro dos parâmetros operacionais."
              : "Altere os filtros ou reexiba os alertas reconhecidos para revisão adicional."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/10">
          {visibleAlerts.map((alert) => {
            const sevMeta = SEVERITY_META[alert.severity]
            const catMeta = CATEGORY_META[alert.category]
            const SevIcon = sevMeta.icon
            const CatIcon = catMeta.icon
            const isAck = Boolean(acknowledgedIds[alert.id])

            return (
              <div
                key={alert.id}
                className={`flex flex-col gap-4 px-5 py-4 transition lg:flex-row lg:items-start lg:justify-between ${
                  isAck ? "bg-[#0c151b]/40 opacity-60" : sevMeta.rowAccentClass
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] ${sevMeta.badgeClass}`}
                    >
                      <SevIcon className="h-3 w-3" />
                      {sevMeta.code} · {sevMeta.label}
                    </span>
                    <span className="inline-flex items-center gap-1 border border-white/15 bg-[#0c151b] px-2 py-0.5 text-[10px] uppercase tracking-[0.1em] text-[#9fb1ae]">
                      <CatIcon className="h-3 w-3 text-[#6fe4d4]" />
                      {catMeta.label}
                    </span>
                    <span className="border border-white/10 bg-[#0c151b] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#d4e1de]">
                      {alert.metricBadge}
                    </span>
                    {isAck && (
                      <span className="border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] uppercase text-emerald-300">
                        Reconhecido
                      </span>
                    )}
                  </div>

                  <p className="mt-2 text-sm font-medium text-white">{alert.title}</p>
                  <p className="mt-1 text-xs text-[#9fb1ae]">{alert.description}</p>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#718481]">
                    <span className="text-[#c7d9d6]">
                      Ação recomendada: <span className="text-[#8fa19e]">{alert.recommendedAction}</span>
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#718481]">
                    <span>Fonte: {alert.sourceLabel}</span>
                    {alert.affectedEntity && <span>Impacto: {alert.affectedEntity}</span>}
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="h-3 w-3" />
                      {new Date(alert.timestamp).toLocaleString("pt-BR")}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 self-start lg:flex-col lg:items-end">
                  <button
                    type="button"
                    onClick={() => handleAction(alert.actionTarget)}
                    className={`inline-flex h-8 items-center gap-1.5 border px-3 text-xs font-medium transition whitespace-nowrap ${
                      alert.severity === "critical" && !isAck
                        ? "border-red-400/50 bg-red-500/15 text-red-100 hover:bg-red-500/25"
                        : "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4] hover:bg-[#6fe4d4]/20"
                    }`}
                  >
                    {alert.actionLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleAcknowledge(alert.id)}
                    className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#9fb1ae] transition hover:border-white/30 hover:text-white whitespace-nowrap"
                  >
                    {isAck ? (
                      <>
                        <RotateCcw className="h-3 w-3" />
                        Reabrir
                      </>
                    ) : (
                      <>
                        <Check className="h-3 w-3" />
                        Reconhecer
                      </>
                    )}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
