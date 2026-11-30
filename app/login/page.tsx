"use client"

import { Suspense, useEffect, useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  Waypoints,
} from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useBudgetAlerts } from "@/components/budget-alerts-provider"
import { PRODUCT_NAME } from "@/lib/brand"

function resolveSafeNextPath(rawNext: string | null): string | null {
  if (!rawNext) return null
  if (!rawNext.startsWith("/") || rawNext.startsWith("//") || rawNext.startsWith("/login")) {
    return null
  }
  return rawNext
}

function LoginFormContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, isLoading, isAuthenticated, login, register } = useAuth()
  const budgetAlerts = useBudgetAlerts()

  const initialMode = searchParams.get("mode") === "register" ? "register" : "login"
  const safeNext = resolveSafeNextPath(searchParams.get("next"))

  const [mode, setMode] = useState<"login" | "register">(initialMode)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [company, setCompany] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setMode(searchParams.get("mode") === "register" ? "register" : "login")
  }, [searchParams])

  useEffect(() => {
    if (!isLoading && isAuthenticated && user) {
      const target = safeNext || "/backoffice"
      router.replace(target)
    }
  }, [isLoading, isAuthenticated, user, safeNext, router])

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)

    const cleanEmail = email.trim()
    if (!cleanEmail) {
      setError("Informe um e-mail corporativo válido.")
      return
    }
    if (password.length < 8) {
      setError("A senha deve ter pelo menos 8 caracteres.")
      return
    }
    if (mode === "register" && !displayName.trim()) {
      setError("Informe seu nome completo para criar a conta.")
      return
    }

    setSubmitting(true)
    try {
      if (mode === "register") {
        await register({
          email: cleanEmail,
          password,
          displayName: displayName.trim(),
          company: company.trim() || undefined,
        })
      } else {
        await login({
          email: cleanEmail,
          password,
        })
      }
      await budgetAlerts?.refreshFromNotifyBudget()
      const target = safeNext || "/backoffice"
      router.push(target)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao autenticar.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#0c151b] text-[#eef4f2] flex flex-col">
      <header className="border-b border-white/10 bg-[#0c151b]/95">
        <div className="mx-auto flex h-[4.5rem] max-w-7xl items-center justify-between px-5 lg:px-8">
          <Link href="/" className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center bg-[#6fe4d4] text-[#0c151b]">
              <Waypoints className="h-4.5 w-4.5" />
            </span>
            <span className="text-sm font-semibold tracking-[-0.02em] text-[#eef4f2]">
              {PRODUCT_NAME}
            </span>
          </Link>

          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-[#8fa19e] transition hover:text-white whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar ao site
          </Link>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-14 px-5 py-14 lg:grid-cols-[1.05fr_0.95fr] lg:px-8">
        <section className="hidden lg:block">
          <p className="mb-6 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6fe4d4]">
            <span className="h-px w-8 bg-[#6fe4d4]" />
            Acesso ao Back Office
          </p>
          <h1 className="max-w-xl text-4xl font-medium leading-[1.03] tracking-[-0.05em] text-white xl:text-5xl">
            Sua camada semântica industrial em um único painel.
          </h1>
          <p className="mt-6 max-w-md text-base leading-7 text-[#9fb1ae]">
            Entre ou crie sua conta para acessar o Back Office do cliente, executar o Agente
            Semântico, validar revisões HITL, gerenciar créditos e controlar suas chaves Edge.
          </p>

          <div className="mt-10 space-y-4 border-t border-white/10 pt-8">
            {[
              "Mapeamento de tags CLP, datasheets PDF e exportação AAS v3.0 / AASX",
              "Fila HITL com rastreabilidade ECLASS 14.0 para baixa confiança",
              "Gestão de créditos Pay-as-you-go, alertas de orçamento e chaves Node-RED",
              "Sessão protegida com cookies HttpOnly e controle de acesso por perfil",
            ].map((item) => (
              <div key={item} className="flex items-start gap-3 text-sm text-[#d4e1de]">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#6fe4d4]" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto w-full max-w-md border border-white/15 bg-[#101e25] p-6 sm:p-8">
          <div className="grid grid-cols-2 border border-white/10 bg-[#0c151b] p-1">
            <button
              type="button"
              onClick={() => {
                setMode("login")
                setError(null)
              }}
              className={`h-10 text-sm font-medium transition whitespace-nowrap ${
                mode === "login"
                  ? "bg-[#6fe4d4] text-[#0c151b]"
                  : "text-[#8fa19e] hover:text-white"
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register")
                setError(null)
              }}
              className={`h-10 text-sm font-medium transition whitespace-nowrap ${
                mode === "register"
                  ? "bg-[#6fe4d4] text-[#0c151b]"
                  : "text-[#8fa19e] hover:text-white"
              }`}
            >
              Criar conta
            </button>
          </div>

          <div className="mt-6">
            <h2 className="text-2xl font-medium tracking-[-0.03em] text-white">
              {mode === "login" ? "Acessar Back Office" : "Criar conta corporativa"}
            </h2>
            <p className="mt-2 text-sm text-[#8fa19e]">
              {mode === "login"
                ? "Autentique-se para abrir o painel da sua operação."
                : "Cadastre-se em segundos para acessar os recursos da plataforma."}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === "register" && (
              <>
                <div>
                  <label
                    htmlFor="displayName"
                    className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-[#9fb1ae]"
                  >
                    Nome completo
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f8380]" />
                    <input
                      id="displayName"
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ex.: Mariana Silva"
                      className="h-11 w-full border border-white/15 bg-[#0c151b] pl-10 pr-3.5 text-sm text-white placeholder:text-[#5c706d] focus:border-[#6fe4d4] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="company"
                    className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-[#9fb1ae]"
                  >
                    Empresa / Planta industrial
                  </label>
                  <div className="relative">
                    <Building2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f8380]" />
                    <input
                      id="company"
                      type="text"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Ex.: Planta Automação Sul"
                      className="h-11 w-full border border-white/15 bg-[#0c151b] pl-10 pr-3.5 text-sm text-white placeholder:text-[#5c706d] focus:border-[#6fe4d4] focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="email"
                className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-[#9fb1ae]"
              >
                E-mail corporativo
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f8380]" />
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engenharia@empresa.com.br"
                  className="h-11 w-full border border-white/15 bg-[#0c151b] pl-10 pr-3.5 text-sm text-white placeholder:text-[#5c706d] focus:border-[#6fe4d4] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-[#9fb1ae]"
              >
                Senha
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f8380]" />
                <input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo de 8 caracteres"
                  className="h-11 w-full border border-white/15 bg-[#0c151b] pl-10 pr-3.5 text-sm text-white placeholder:text-[#5c706d] focus:border-[#6fe4d4] focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 bg-[#6fe4d4] px-5 text-sm font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {mode === "login" ? "Validando acesso..." : "Criando sua conta..."}
                </>
              ) : (
                <>
                  {mode === "login" ? "Entrar no Back Office" : "Criar conta e acessar Back Office"}
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-center gap-2 border-t border-white/10 pt-5 text-xs text-[#7c908d]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#6fe4d4]" />
            <span>
              Redirecionamento automático para o Back Office após a autenticação.
            </span>
          </div>
        </section>
      </main>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#0c151b] text-[#eef4f2]">
          <Loader2 className="h-6 w-6 animate-spin text-[#6fe4d4]" />
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  )
}
