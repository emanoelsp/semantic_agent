"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  HeartPulse,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
  Waypoints,
  X,
  XCircle,
} from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { AdminUsersPanel } from "@/components/admin/admin-users-panel"
import { AdminHitlPanel } from "@/components/admin/admin-hitl-panel"
import { AdminPaymentsPanel } from "@/components/admin/admin-payments-panel"
import { AdminOnboardingWizard } from "@/components/admin/admin-onboarding-wizard"
import { AdminQuickStartPanel } from "@/components/admin/admin-quick-start-panel"
import {
  AdminQueueHealthWidget,
  type AdminQueueHealthData,
} from "@/components/admin/admin-queue-health-widget"
import {
  AdminSystemHealthPanel,
  type AdminSystemHealthData,
} from "@/components/admin/admin-system-health-panel"
import { AdminAlertDashboard } from "@/components/admin/admin-alert-dashboard"
import { AdminAuditLogPanel } from "@/components/admin/admin-audit-log-panel"
import { AdminSystemLogsWidget } from "@/components/admin/admin-system-logs-widget"
import {
  AdminUsageReport,
  type AdminUsageReportData,
} from "@/components/admin/admin-usage-report"
import {
  AdminTelemetryPanel,
  type EnrichedBudgetAlert,
  type EnrichedUsageEvent,
} from "@/components/admin/admin-telemetry-panel"
import {
  AdminUsageTrends,
  type AdminUsageTrendsData,
} from "@/components/admin/admin-usage-trends"
import { AdminApiHealthPanel } from "@/components/admin/admin-api-health-panel"
import { PRODUCT_NAME } from "@/lib/brand"
import type {
  AdminAlertSettings,
  AdminCreditThresholdsSettings,
  SubscriptionPlanId,
} from "@/lib/firebase/admin"

type AdminTab = "overview" | "api-health" | "users" | "hitl" | "payments" | "telemetry"

interface AdminOverviewData {
  kpis: {
    totalUsers: number
    activePaidUsers: number
    suspendedUsers: number
    adminUsers: number
    totalCreditsInCirculation: number
    totalEdgeQuotaInCirculation: number
    totalRevenueBRL: number
    approvedPaymentsCount: number
    pendingPaymentsCount: number
    pendingHitl: number
    approvedHitl: number
    rejectedHitl: number
    totalUsageEvents: number
    totalAssetsGenerated: number
    totalBudgetAlerts: number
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
  usageReport: AdminUsageReportData
  usageTrends?: AdminUsageTrendsData
  operationBreakdown: {
    mapping: number
    datasheet: number
    aasx: number
    telemetry: number
  }
  integrations: Array<{
    key: string
    name: string
    configured: boolean
    purpose: string
  }>
  recentUsage: EnrichedUsageEvent[]
  recentAlerts: EnrichedBudgetAlert[]
}

const ADMIN_TABS: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: "overview", label: "Visão Executiva", icon: LayoutDashboard },
  { id: "api-health", label: "API Health", icon: HeartPulse },
  { id: "users", label: "Usuários & Licenças", icon: Users },
  { id: "hitl", label: "Fila HITL Global", icon: ShieldCheck },
  { id: "payments", label: "Financeiro", icon: CreditCard },
  { id: "telemetry", label: "Telemetria & Alertas", icon: Activity },
]

export default function AdminBackOfficePage() {
  const router = useRouter()
  const { user, isLoading, isAuthenticated, isAdmin, logout } = useAuth()

  const [activeTab, setActiveTab] = useState<AdminTab>("overview")
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [overview, setOverview] = useState<AdminOverviewData | null>(null)
  const [loadingOverview, setLoadingOverview] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [auditRefreshSignal, setAuditRefreshSignal] = useState(0)

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/login?next=/admin")
    }
  }, [isLoading, isAuthenticated, router])

  const loadOverview = useCallback(async () => {
    if (!isAdmin) return
    setLoadingOverview(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" })
      const data = (await res.json()) as AdminOverviewData & { error?: string }
      if (!res.ok) {
        throw new Error(data.error || "Falha ao carregar visão executiva.")
      }
      setOverview(data)
      setAuditRefreshSignal((n) => n + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar dados administrativos.")
    } finally {
      setLoadingOverview(false)
    }
  }, [isAdmin])

  useEffect(() => {
    if (isAuthenticated && isAdmin) {
      void loadOverview()
    }
  }, [isAuthenticated, isAdmin, loadOverview])

  async function handleLogout() {
    await logout()
    router.replace("/")
  }

  if (isLoading || !isAuthenticated || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0c151b] text-[#eef4f2]">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#6fe4d4]" />
        <span className="text-sm text-[#9fb1ae]">Verificando credenciais administrativas...</span>
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0c151b] px-5 text-[#eef4f2]">
        <div className="max-w-md border border-white/15 bg-[#101e25] p-8 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-amber-300" />
          <h1 className="mt-4 text-xl font-medium text-white">Acesso restrito a administradores</h1>
          <p className="mt-2 text-sm text-[#9fb1ae]">
            Sua conta ({user.email}) possui perfil de cliente e não tem permissão para acessar o Admin Back Office.
          </p>
          <div className="mt-6 flex justify-center">
            <Link
              href="/backoffice"
              className="inline-flex h-10 items-center gap-2 bg-[#6fe4d4] px-5 text-sm font-semibold text-[#0c151b] transition hover:bg-[#b6fff3]"
            >
              <ArrowLeft className="h-4 w-4" />
              Voltar ao Back Office
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#0c151b] text-[#eef4f2] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-68 shrink-0 border-r border-white/10 bg-[#081015] flex flex-col transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
          <Link href="/admin" className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center bg-[#6fe4d4] text-[#0c151b]">
              <Shield className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-semibold tracking-[-0.02em] text-white">
                {PRODUCT_NAME}
              </p>
              <p className="text-[10px] uppercase tracking-[0.16em] text-[#6fe4d4]">
                Admin Back Office
              </p>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="flex h-8 w-8 items-center justify-center text-[#8fa19e] lg:hidden"
            aria-label="Fechar menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Navegação Administrativa">
          {ADMIN_TABS.map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id)
                  setMobileMenuOpen(false)
                }}
                className={`flex w-full items-center justify-between px-3 py-2.5 text-sm transition ${
                  active
                    ? "bg-[#6fe4d4]/12 text-[#6fe4d4] font-medium"
                    : "text-[#9fb1ae] hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">{tab.label}</span>
                </span>
                {tab.id === "hitl" && (overview?.kpis.pendingHitl ?? 0) > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-amber-300">
                    {overview?.kpis.pendingHitl}
                  </span>
                )}
                {tab.id === "payments" && (overview?.kpis.pendingPaymentsCount ?? 0) > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-amber-300">
                    {overview?.kpis.pendingPaymentsCount}
                  </span>
                )}
              </button>
            )
          })}

          <div className="my-3 border-t border-white/10 pt-3">
            <Link
              href="/backoffice"
              className="flex w-full items-center justify-between border border-white/15 bg-[#0c151b] px-3 py-2.5 text-sm text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white"
            >
              <span className="flex items-center gap-2.5">
                <Waypoints className="h-4 w-4 shrink-0 text-[#6fe4d4]" />
                <span>Back Office Cliente</span>
              </span>
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            </Link>
          </div>
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="mb-3">
            <p className="truncate text-sm font-medium text-white">{user.displayName}</p>
            <p className="truncate text-xs text-[#718481]">{user.email}</p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.12em] text-[#6fe4d4]">
              Administrador da Plataforma
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex h-9 w-full items-center justify-center gap-2 border border-white/15 bg-[#0c151b] text-xs text-[#d4e1de] transition hover:border-red-400/50 hover:text-red-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-white/10 bg-[#0c151b]/95 px-5 backdrop-blur-xl lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex h-9 w-9 items-center justify-center border border-white/15 text-[#eef4f2] lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="text-base font-medium text-white">
              {ADMIN_TABS.find((t) => t.id === activeTab)?.label ?? "Visão Executiva"}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loadingOverview}
            className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingOverview ? "animate-spin" : ""}`} />
            Sincronizar dados
          </button>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8 lg:px-8">
          {error && (
            <div className="mb-6 border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
              {error}
            </div>
          )}

          {activeTab === "overview" && (
            <div className="space-y-8">
              {loadingOverview && !overview ? (
                <div className="flex items-center justify-center border border-white/10 bg-[#101e25] py-20 text-sm text-[#8fa19e]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
                  Consolidando indicadores globais...
                </div>
              ) : overview ? (
                <>
                  {/* Admin Onboarding Wizard */}
                  <AdminOnboardingWizard onCompleted={() => void loadOverview()} />

                  {/* Admin Quick Start Guide */}
                  <AdminQuickStartPanel
                    overview={overview}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                  />

                  {/* Executive KPI Grid */}
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="border border-white/10 bg-[#101e25] p-5">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                        Contas Cadastradas
                      </p>
                      <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                        {overview.kpis.totalUsers}
                      </p>
                      <p className="mt-2 text-xs text-[#6fe4d4]">
                        {overview.kpis.activePaidUsers} pagantes · {overview.kpis.suspendedUsers} suspensas
                      </p>
                    </div>

                    <div className="border border-white/10 bg-[#101e25] p-5">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                        Receita Aprovada
                      </p>
                      <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                        R$ {overview.kpis.totalRevenueBRL.toFixed(2).replace(".", ",")}
                      </p>
                      <p className="mt-2 text-xs text-[#8fa19e]">
                        {overview.kpis.approvedPaymentsCount} pagas · {overview.kpis.pendingPaymentsCount} pendentes
                      </p>
                    </div>

                    <div className="border border-white/10 bg-[#101e25] p-5">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                        Créditos em Circulação
                      </p>
                      <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                        {overview.kpis.totalCreditsInCirculation.toLocaleString("pt-BR")}
                      </p>
                      <p className="mt-2 text-xs text-[#8fa19e]">
                        {overview.kpis.totalUsageEvents} execuções · média {overview.kpis.avgLatencyMs}ms
                      </p>
                    </div>

                    <div className="border border-white/10 bg-[#101e25] p-5">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                        Governança HITL & AAS
                      </p>
                      <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                        {overview.kpis.pendingHitl}
                      </p>
                      <p className="mt-2 text-xs text-[#8fa19e]">
                        pendentes · {overview.kpis.totalAssetsGenerated} pacotes AAS gerados
                      </p>
                    </div>
                  </div>

                  {/* Platform Growth — Cumulative Monthly Credit Consumption Trends (Recharts) */}
                  <div id="admin-usage-trends" className="scroll-mt-20">
                    <AdminUsageTrends
                      trends={overview.usageTrends}
                      fallbackEvents={overview.recentUsage}
                      isLoading={loadingOverview && !overview}
                      onRefresh={() => void loadOverview()}
                    />
                  </div>

                  {/* Unified Admin Alert Dashboard (Critical Failures & Threshold Breaches) */}
                  <AdminAlertDashboard
                    data={overview}
                    isRefreshing={loadingOverview}
                    onRefresh={() => void loadOverview()}
                    onNavigateTab={setActiveTab}
                  />

                  {/* Queue Health Real-Time Widget */}
                  <div id="admin-queue-health" className="scroll-mt-20">
                    <AdminQueueHealthWidget
                      queueHealth={overview.queueHealth}
                      isRefreshing={loadingOverview}
                      onRefresh={loadOverview}
                      onNavigateTab={setActiveTab}
                    />
                  </div>

                  {/* System Health API Latency Trends (Recharts) */}
                  <div id="admin-system-health" className="scroll-mt-20">
                    <AdminSystemHealthPanel
                      systemHealth={overview.systemHealth}
                      onProbeCompleted={loadOverview}
                    />
                  </div>

                  {/* Live System-Wide Orchestrator Log Stream */}
                  <div id="admin-system-logs" className="scroll-mt-20">
                    <AdminSystemLogsWidget />
                  </div>

                  {/* Consolidated Usage Report across all client accounts */}
                  <AdminUsageReport
                    report={overview.usageReport}
                    onNavigateUsers={() => setActiveTab("users")}
                  />

                  {/* Admin Audit Log (Paginated Critical System Actions) */}
                  <AdminAuditLogPanel refreshSignal={auditRefreshSignal} />

                  {/* Operation Distribution + Integration Readiness */}
                  <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
                    <div className="border border-white/10 bg-[#101e25] p-5">
                      <h2 className="text-sm font-medium text-white">
                        Distribuição de Operações
                      </h2>
                      <p className="mt-1 text-xs text-[#8fa19e]">
                        Volume registrado por tipo de pipeline semântico.
                      </p>
                      <div className="mt-5 space-y-3">
                        {[
                          { label: "Mapeamento Semântico (CLP/API)", value: overview.operationBreakdown.mapping },
                          { label: "Extração de Datasheets PDF", value: overview.operationBreakdown.datasheet },
                          { label: "Exportação AAS v3.0 / AASX", value: overview.operationBreakdown.aasx },
                          { label: "Telemetria Node-RED Edge", value: overview.operationBreakdown.telemetry },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between border-b border-white/10 pb-3 last:border-0 last:pb-0 text-sm"
                          >
                            <span className="text-[#c7d9d6]">{row.label}</span>
                            <span className="font-mono tabular-nums text-[#6fe4d4]">
                              {row.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="border border-white/10 bg-[#101e25] p-5">
                      <h2 className="text-sm font-medium text-white">
                        Saúde das Integrações da Infraestrutura
                      </h2>
                      <p className="mt-1 text-xs text-[#8fa19e]">
                        Verificação em servidor das variáveis e provedores conectados ao motor.
                      </p>
                      <div className="mt-5 space-y-3">
                        {overview.integrations.map((item) => (
                          <div
                            key={item.key}
                            className="flex items-center justify-between gap-3 border-b border-white/10 pb-3 last:border-0 last:pb-0"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-white">{item.name}</p>
                              <p className="truncate text-xs text-[#718481]">{item.purpose}</p>
                            </div>
                            <span
                              className={`inline-flex shrink-0 items-center gap-1.5 border px-2.5 py-1 text-[11px] font-medium ${
                                item.configured
                                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                                  : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                              }`}
                            >
                              {item.configured ? (
                                <>
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Configurado
                                </>
                              ) : (
                                <>
                                  <XCircle className="h-3.5 w-3.5" />
                                  Modo Local
                                </>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {activeTab === "api-health" && (
            <AdminApiHealthPanel onHealthUpdated={() => void loadOverview()} />
          )}
          {activeTab === "users" && <AdminUsersPanel onMutated={() => void loadOverview()} />}
          {activeTab === "hitl" && <AdminHitlPanel onMutated={() => void loadOverview()} />}
          {activeTab === "payments" && <AdminPaymentsPanel onMutated={() => void loadOverview()} />}
          {activeTab === "telemetry" && (
            <AdminTelemetryPanel
              usageEvents={overview?.recentUsage ?? []}
              budgetAlerts={overview?.recentAlerts ?? []}
              usageTrends={overview?.usageTrends}
              isLoading={loadingOverview && !overview}
              onSettingsSaved={() => void loadOverview()}
            />
          )}
        </main>
      </div>
    </div>
  )
}
