"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Cpu,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Waypoints,
  X,
} from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { CreditUsageChart } from "@/components/credit-usage-chart"
import { HitlQueuePanel } from "@/components/backoffice/hitl-queue-panel"
import { AssetsRepositoryPanel } from "@/components/backoffice/assets-repository-panel"
import { BillingPanel } from "@/components/backoffice/billing-panel"
import { ApiKeysPanel } from "@/components/backoffice/api-keys-panel"
import { PRODUCT_NAME } from "@/lib/brand"

type BackOfficeTab = "overview" | "usage" | "hitl" | "assets" | "billing" | "apikeys"

const NAV_TABS: Array<{
  id: BackOfficeTab
  label: string
  icon: typeof LayoutDashboard
}> = [
  { id: "overview", label: "Visão Geral", icon: LayoutDashboard },
  { id: "usage", label: "Consumo & Alertas", icon: Activity },
  { id: "hitl", label: "Fila HITL", icon: ShieldCheck },
  { id: "assets", label: "Ativos AASX", icon: Boxes },
  { id: "billing", label: "Faturamento & Créditos", icon: CreditCard },
  { id: "apikeys", label: "Chaves & Edge", icon: KeyRound },
]

export default function BackOfficePage() {
  const router = useRouter()
  const { user, isLoading, isAuthenticated, isAdmin, canClaimAdmin, logout, claimAdmin } = useAuth()

  const [activeTab, setActiveTab] = useState<BackOfficeTab>("overview")
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [pendingHitlCount, setPendingHitlCount] = useState<number>(0)
  const [assetsCount, setAssetsCount] = useState<number>(0)
  const [claimingAdmin, setClaimingAdmin] = useState(false)
  const [claimError, setClaimError] = useState<string | null>(null)

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/login?next=/backoffice")
    }
  }, [isLoading, isAuthenticated, router])

  const loadOverviewCounts = useCallback(async () => {
    try {
      const [hitlRes, assetsRes] = await Promise.all([
        fetch("/api/hitl?status=pending", { cache: "no-store" }),
        fetch("/api/assets", { cache: "no-store" }),
      ])
      if (hitlRes.ok) {
        const hitlData = (await hitlRes.json()) as { items?: unknown[] }
        setPendingHitlCount(hitlData.items?.length ?? 0)
      }
      if (assetsRes.ok) {
        const assetsData = (await assetsRes.json()) as { total?: number }
        setAssetsCount(assetsData.total ?? 0)
      }
    } catch {
      // ignore non-fatal overview counters
    }
  }, [])

  useEffect(() => {
    if (isAuthenticated) {
      void loadOverviewCounts()
    }
  }, [isAuthenticated, loadOverviewCounts])

  async function handleLogout() {
    await logout()
    router.replace("/")
  }

  async function handleClaimAdmin() {
    setClaimingAdmin(true)
    setClaimError(null)
    try {
      await claimAdmin()
      router.push("/admin")
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : "Erro ao ativar perfil administrador.")
    } finally {
      setClaimingAdmin(false)
    }
  }

  if (isLoading || !isAuthenticated || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0c151b] text-[#eef4f2]">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#6fe4d4]" />
        <span className="text-sm text-[#9fb1ae]">Carregando Back Office...</span>
      </div>
    )
  }

  const planLabel =
    user.plan === "enterprise"
      ? "Enterprise"
      : user.plan === "pay_as_you_go"
        ? "Pay-as-you-go"
        : "Sem licença ativa"

  return (
    <div className="min-h-screen bg-[#0c151b] text-[#eef4f2] flex flex-col lg:flex-row">
      {/* Sidebar Desktop & Mobile */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-68 shrink-0 border-r border-white/10 bg-[#091116] flex flex-col transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
          <Link href="/backoffice" className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center bg-[#6fe4d4] text-[#0c151b]">
              <Waypoints className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-semibold tracking-[-0.02em] text-white">
                {PRODUCT_NAME}
              </p>
              <p className="text-[10px] uppercase tracking-[0.16em] text-[#6fe4d4]">
                Back Office Cliente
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

        <nav className="flex-1 space-y-1 p-3" aria-label="Navegação do Back Office">
          {NAV_TABS.map((tab) => {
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
                {tab.id === "hitl" && pendingHitlCount > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-amber-300">
                    {pendingHitlCount}
                  </span>
                )}
              </button>
            )
          })}

          <div className="my-3 border-t border-white/10 pt-3">
            <Link
              href="/agente"
              className="flex w-full items-center justify-between bg-[#6fe4d4] px-3 py-2.5 text-sm font-semibold text-[#0c151b] transition hover:bg-[#b6fff3]"
            >
              <span className="flex items-center gap-2.5">
                <Cpu className="h-4 w-4 shrink-0" />
                <span>Agente Semântico</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0" />
            </Link>
          </div>

          {isAdmin && (
            <div className="pt-1">
              <Link
                href="/admin"
                className="flex w-full items-center justify-between border border-[#6fe4d4]/30 bg-[#10252b] px-3 py-2.5 text-sm font-medium text-[#6fe4d4] transition hover:bg-[#14333b]"
              >
                <span className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4 shrink-0" />
                  <span>Admin Back Office</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </Link>
            </div>
          )}
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="mb-3">
            <p className="truncate text-sm font-medium text-white">{user.displayName}</p>
            <p className="truncate text-xs text-[#718481]">{user.email}</p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.12em] text-[#6fe4d4]">
              {user.company || "Operação Industrial"} · {isAdmin ? "Admin" : "Cliente"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex h-9 w-full items-center justify-center gap-2 border border-white/15 bg-[#0c151b] text-xs text-[#d4e1de] transition hover:border-red-400/50 hover:text-red-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair da conta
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
            <div>
              <h1 className="text-base font-medium text-white">
                {NAV_TABS.find((t) => t.id === activeTab)?.label ?? "Visão Geral"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-4 border border-white/10 bg-[#101e25] px-3.5 py-1.5 text-xs sm:flex">
              <span className="text-[#8fa19e]">
                Créditos:{" "}
                <strong className="font-mono tabular-nums text-[#6fe4d4]">
                  {user.creditsBalance.toLocaleString("pt-BR")}
                </strong>
              </span>
              <span className="h-3.5 w-px bg-white/10" />
              <span className="text-[#8fa19e]">
                Plano: <strong className="font-medium text-white">{planLabel}</strong>
              </span>
            </div>
            <Link
              href="/agente"
              className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-3.5 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] whitespace-nowrap"
            >
              Executar Agente
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8 lg:px-8">
          {canClaimAdmin && !isAdmin && (
            <div className="mb-6 flex flex-col gap-3 border border-[#6fe4d4]/40 bg-[#10252b] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#6fe4d4]" />
                <div>
                  <p className="text-sm font-medium text-white">
                    Nenhum administrador configurado ainda nesta instância
                  </p>
                  <p className="mt-0.5 text-xs text-[#9fb1ae]">
                    Como primeiro usuário autenticado, você pode assumir o perfil Administrador para liberar o Admin Back Office.
                  </p>
                  {claimError && <p className="mt-1 text-xs text-red-300">{claimError}</p>}
                </div>
              </div>
              <button
                type="button"
                disabled={claimingAdmin}
                onClick={() => void handleClaimAdmin()}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50"
              >
                {claimingAdmin ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Shield className="h-3.5 w-3.5" />
                )}
                Ativar perfil Administrador
              </button>
            </div>
          )}

          {activeTab === "overview" && (
            <div className="space-y-8">
              {!user.hasPaidAccess && (
                <div className="flex flex-col gap-4 border border-amber-500/35 bg-amber-500/10 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-amber-100">
                      Sua conta ainda não possui créditos ativos para chamadas de produção
                    </p>
                    <p className="mt-1 text-xs text-amber-200/80">
                      Adquira um pacote Pay-as-you-go via PIX ou cartão para liberar o Agente Semântico e o nó Node-RED Edge.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("billing")}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 bg-amber-300 px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-amber-200"
                  >
                    Ativar créditos agora
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* KPI Strip */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="border border-white/10 bg-[#101e25] p-5">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                    Saldo de Créditos
                  </p>
                  <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                    {user.creditsBalance.toLocaleString("pt-BR")}
                  </p>
                  <p className="mt-2 text-xs text-[#6fe4d4]">{planLabel}</p>
                </div>

                <div className="border border-white/10 bg-[#101e25] p-5">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                    Quota Node-RED Edge
                  </p>
                  <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                    {user.edgeTelemetryQuota.toLocaleString("pt-BR")}
                  </p>
                  <p className="mt-2 text-xs text-[#8fa19e]">Mensagens disponíveis</p>
                </div>

                <div className="border border-white/10 bg-[#101e25] p-5">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                    Fila HITL Pendente
                  </p>
                  <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                    {pendingHitlCount}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab("hitl")}
                    className="mt-2 inline-flex items-center gap-1 text-xs text-[#6fe4d4] hover:text-white"
                  >
                    Revisar fila
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="border border-white/10 bg-[#101e25] p-5">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                    Pacotes AAS v3.0
                  </p>
                  <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-white">
                    {assetsCount}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab("assets")}
                    className="mt-2 inline-flex items-center gap-1 text-xs text-[#6fe4d4] hover:text-white"
                  >
                    Abrir repositório
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* System Features Launcher Grid */}
              <div>
                <h2 className="mb-4 text-sm font-semibold uppercase tracking-[0.16em] text-[#718481]">
                  Recursos da Plataforma
                </h2>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <Link
                    href="/agente"
                    className="group flex flex-col justify-between border border-[#6fe4d4]/30 bg-[#10252b] p-5 transition hover:border-[#6fe4d4]"
                  >
                    <div>
                      <Cpu className="h-5 w-5 text-[#6fe4d4]" />
                      <h3 className="mt-4 text-base font-medium text-white">
                        Agente Semântico & Console
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#9fb1ae]">
                        Mapeie tags Brownfield/Greenfield, extraia datasheets PDF, acompanhe o console de logs em tempo real e exporte AASX.
                      </p>
                    </div>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#6fe4d4] group-hover:text-white">
                      Abrir workspace do agente
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </Link>

                  <button
                    type="button"
                    onClick={() => setActiveTab("hitl")}
                    className="group flex flex-col justify-between border border-white/10 bg-[#101e25] p-5 text-left transition hover:border-white/25"
                  >
                    <div>
                      <ShieldCheck className="h-5 w-5 text-[#6fe4d4]" />
                      <h3 className="mt-4 text-base font-medium text-white">
                        Validação HITL & Ontologia
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#9fb1ae]">
                        Aprove ou ajuste candidatos ECLASS 14.0 em sinais de baixa confiança antes da publicação no data space.
                      </p>
                    </div>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#d4e1de] group-hover:text-[#6fe4d4]">
                      Gerenciar revisões
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("usage")}
                    className="group flex flex-col justify-between border border-white/10 bg-[#101e25] p-5 text-left transition hover:border-white/25"
                  >
                    <div>
                      <Activity className="h-5 w-5 text-[#6fe4d4]" />
                      <h3 className="mt-4 text-base font-medium text-white">
                        Consumo & Alertas de Orçamento
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#9fb1ae]">
                        Monitore créditos mensais, configure tetos com aviso automático em 80% e 90% via Resend e consulte o histórico.
                      </p>
                    </div>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#d4e1de] group-hover:text-[#6fe4d4]">
                      Ver telemetria de uso
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("assets")}
                    className="group flex flex-col justify-between border border-white/10 bg-[#101e25] p-5 text-left transition hover:border-white/25"
                  >
                    <div>
                      <Boxes className="h-5 w-5 text-[#6fe4d4]" />
                      <h3 className="mt-4 text-base font-medium text-white">
                        Repositório AAS v3.0
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#9fb1ae]">
                        Inspecione e baixe todos os pacotes Asset Administration Shell gerados para seus ativos industriais.
                      </p>
                    </div>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#d4e1de] group-hover:text-[#6fe4d4]">
                      Explorar ativos salvos
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("billing")}
                    className="group flex flex-col justify-between border border-white/10 bg-[#101e25] p-5 text-left transition hover:border-white/25"
                  >
                    <div>
                      <CreditCard className="h-5 w-5 text-[#6fe4d4]" />
                      <h3 className="mt-4 text-base font-medium text-white">
                        Faturamento Pay-as-you-go
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#9fb1ae]">
                        Recarregue créditos semânticos e quota Edge via PIX ou cartão de crédito com extrato auditável.
                      </p>
                    </div>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#d4e1de] group-hover:text-[#6fe4d4]">
                      Gerenciar faturamento
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("apikeys")}
                    className="group flex flex-col justify-between border border-white/10 bg-[#101e25] p-5 text-left transition hover:border-white/25"
                  >
                    <div>
                      <KeyRound className="h-5 w-5 text-[#6fe4d4]" />
                      <h3 className="mt-4 text-base font-medium text-white">
                        Chaves de API & Node-RED
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#9fb1ae]">
                        Copie ou rotacione seu token Edge para conectar CLPs, gateways MQTT e fluxos Node-RED com segurança.
                      </p>
                    </div>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#d4e1de] group-hover:text-[#6fe4d4]">
                      Gerenciar credenciais
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "usage" && <CreditUsageChart />}
          {activeTab === "hitl" && <HitlQueuePanel onCountChange={setPendingHitlCount} />}
          {activeTab === "assets" && <AssetsRepositoryPanel onCountChange={setAssetsCount} />}
          {activeTab === "billing" && <BillingPanel />}
          {activeTab === "apikeys" && <ApiKeysPanel />}
        </main>
      </div>
    </div>
  )
}
