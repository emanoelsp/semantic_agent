"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  UserCheck,
  UserX,
} from "lucide-react"
import type { PublicUserProfile } from "@/lib/firebase/admin"
import { useAuth } from "@/components/auth-provider"

interface AdminUserRow extends PublicUserProfile {
  usageCount: number
  pendingHitlCount: number
  assetsCount: number
}

export function AdminUsersPanel({ onMutated }: { onMutated?: () => void }) {
  const { user: currentAdmin, refreshAuth } = useAuth()
  const [users, setUsers] = useState<AdminUserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyUid, setBusyUid] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<"all" | "admin" | "user">("all")
  const [creditInputs, setCreditInputs] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadUsers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/users", { cache: "no-store" })
      const data = (await res.json()) as { users?: AdminUserRow[]; error?: string }
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível carregar os usuários.")
      }
      setUsers(data.users ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar usuários.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter !== "all" && (u.role ?? "user") !== roleFilter) return false
      if (!q) return true
      return (
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        (u.company || "").toLowerCase().includes(q)
      )
    })
  }, [users, search, roleFilter])

  async function patchUser(
    uid: string,
    payload: {
      role?: "user" | "admin"
      status?: "active" | "suspended"
      plan?: "unpaid" | "pay_as_you_go" | "enterprise"
      hasPaidAccess?: boolean
      creditsDelta?: number
      edgeQuotaDelta?: number
      rotateApiKey?: boolean
    },
    successMessage: string
  ) {
    setBusyUid(uid)
    setError(null)
    setFeedback(null)
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid, ...payload }),
      })
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Não foi possível atualizar o usuário.")
      }
      setFeedback(successMessage)
      await Promise.all([loadUsers(), refreshAuth()])
      onMutated?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao atualizar usuário.")
    } finally {
      setBusyUid(null)
    }
  }

  async function handleCustomCredits(u: AdminUserRow) {
    const raw = (creditInputs[u.uid] || "").trim()
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed) || parsed === 0) {
      setError("Informe um número inteiro positivo ou negativo de créditos para ajuste.")
      return
    }
    await patchUser(
      u.uid,
      {
        creditsDelta: parsed,
        ...(parsed > 0 && !u.hasPaidAccess
          ? { hasPaidAccess: true, plan: u.plan === "unpaid" ? "pay_as_you_go" : u.plan }
          : {}),
      },
      `Saldo de ${u.email} ajustado em ${parsed > 0 ? `+${parsed}` : parsed} créditos.`
    )
    setCreditInputs((prev) => ({ ...prev, [u.uid]: "" }))
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Gestão de Usuários, Licenças & Créditos
          </h2>
          <p className="mt-1 text-sm text-[#8fa19e]">
            Gerencie contas cadastradas, ajuste créditos manualmente, altere planos e controle privilégios administrativos.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadUsers()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-white/30 hover:text-white self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#718481]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por e-mail, nome ou empresa..."
            className="h-10 w-full border border-white/15 bg-[#101e25] pl-9 pr-3 text-sm text-white placeholder:text-[#657976] focus:border-[#6fe4d4] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          {(["all", "user", "admin"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRoleFilter(r)}
              className={`h-9 border px-3 text-xs font-medium transition whitespace-nowrap ${
                roleFilter === r
                  ? "border-[#6fe4d4] bg-[#6fe4d4]/15 text-[#6fe4d4]"
                  : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:text-white"
              }`}
            >
              {r === "all" ? "Todos" : r === "admin" ? "Administradores" : "Clientes"}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-200">
          {error}
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-sm text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center border border-white/10 bg-[#101e25] py-16 text-sm text-[#8fa19e]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
          Carregando usuários...
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="border border-white/10 bg-[#101e25] p-8 text-center text-sm text-[#8fa19e]">
          Nenhum usuário encontrado com os filtros aplicados.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredUsers.map((u) => {
            const isSelf = u.uid === currentAdmin?.uid
            const isBusy = busyUid === u.uid
            const isSuspended = u.status === "suspended"
            const isRowAdmin = u.role === "admin"

            return (
              <div
                key={u.uid}
                className="border border-white/10 bg-[#101e25] p-4 sm:p-5"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-white">{u.displayName}</p>
                      <span
                        className={`border px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                          isRowAdmin
                            ? "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]"
                            : "border-white/15 text-[#9fb1ae]"
                        }`}
                      >
                        {isRowAdmin ? "Admin" : "Cliente"}
                      </span>
                      <span
                        className={`border px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                          isSuspended
                            ? "border-red-500/40 bg-red-500/10 text-red-300"
                            : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {isSuspended ? "Suspenso" : "Ativo"}
                      </span>
                      {isSelf && (
                        <span className="text-[11px] text-[#6fe4d4]">(Você)</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#9fb1ae]">
                      {u.email} · {u.company || "Sem empresa"}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#718481]">
                      <span>
                        Créditos:{" "}
                        <strong className="font-mono tabular-nums text-white">
                          {u.creditsBalance.toLocaleString("pt-BR")}
                        </strong>
                      </span>
                      <span>
                        Edge Quota:{" "}
                        <strong className="font-mono tabular-nums text-white">
                          {u.edgeTelemetryQuota.toLocaleString("pt-BR")}
                        </strong>
                      </span>
                      <span>
                        Execuções: <strong className="font-mono text-[#d4e1de]">{u.usageCount}</strong>
                      </span>
                      <span>
                        HITL Pendente:{" "}
                        <strong className="font-mono text-amber-300">{u.pendingHitlCount}</strong>
                      </span>
                      <span>
                        AAS: <strong className="font-mono text-[#d4e1de]">{u.assetsCount}</strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Plano de ${u.email}`}
                      value={u.plan}
                      disabled={isBusy}
                      onChange={(e) => {
                        const nextPlan = e.target.value as "unpaid" | "pay_as_you_go" | "enterprise"
                        void patchUser(
                          u.uid,
                          {
                            plan: nextPlan,
                            hasPaidAccess: nextPlan !== "unpaid",
                          },
                          `Plano de ${u.email} atualizado para ${nextPlan}.`
                        )
                      }}
                      className="h-9 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-white focus:border-[#6fe4d4] focus:outline-none"
                    >
                      <option value="unpaid">Unpaid</option>
                      <option value="pay_as_you_go">Pay-as-you-go</option>
                      <option value="enterprise">Enterprise</option>
                    </select>

                    <div className="flex items-center">
                      <input
                        type="number"
                        value={creditInputs[u.uid] ?? ""}
                        onChange={(e) =>
                          setCreditInputs((prev) => ({ ...prev, [u.uid]: e.target.value }))
                        }
                        placeholder="+/- créd."
                        className="h-9 w-24 border border-white/15 bg-[#0c151b] px-2 text-xs font-mono text-white placeholder:text-[#617572] focus:border-[#6fe4d4] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCustomCredits(u)}
                        className="inline-flex h-9 items-center gap-1 border border-l-0 border-white/15 bg-[#13262e] px-2.5 text-xs text-[#6fe4d4] transition hover:bg-[#19343f] disabled:opacity-50"
                        title="Aplicar ajuste de créditos"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Aplicar
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void patchUser(
                          u.uid,
                          {
                            creditsDelta: 100,
                            edgeQuotaDelta: 25000,
                            hasPaidAccess: true,
                            plan: u.plan === "unpaid" ? "pay_as_you_go" : u.plan,
                          },
                          `+100 créditos e +25.000 msgs Edge concedidos a ${u.email}.`
                        )
                      }
                      className="inline-flex h-9 items-center border border-[#6fe4d4]/30 bg-[#6fe4d4]/10 px-2.5 text-xs font-medium text-[#6fe4d4] transition hover:bg-[#6fe4d4]/20 disabled:opacity-50 whitespace-nowrap"
                    >
                      +100 Créd.
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void patchUser(
                          u.uid,
                          { rotateApiKey: true },
                          `Chave de API / Licença Edge de ${u.email} rotacionada e registrada no Log de Auditoria.`
                        )
                      }
                      title="Rotacionar chave de API / Licença Edge desta conta"
                      className="inline-flex h-9 items-center gap-1 border border-amber-500/35 bg-amber-500/10 px-2.5 text-xs text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Rotacionar Chave
                    </button>

                    {!isSelf && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void patchUser(
                              u.uid,
                              { role: isRowAdmin ? "user" : "admin" },
                              `${u.email} agora possui perfil ${isRowAdmin ? "Cliente" : "Administrador"}.`
                            )
                          }
                          className="inline-flex h-9 items-center gap-1 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-50 whitespace-nowrap"
                        >
                          {isRowAdmin ? (
                            <>
                              <ShieldOff className="h-3.5 w-3.5" />
                              Rebaixar
                            </>
                          ) : (
                            <>
                              <Shield className="h-3.5 w-3.5" />
                              Promover Admin
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void patchUser(
                              u.uid,
                              { status: isSuspended ? "active" : "suspended" },
                              isSuspended
                                ? `Conta de ${u.email} reativada.`
                                : `Conta de ${u.email} suspensa.`
                            )
                          }
                          className={`inline-flex h-9 items-center gap-1 border px-2.5 text-xs transition disabled:opacity-50 whitespace-nowrap ${
                            isSuspended
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                              : "border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20"
                          }`}
                        >
                          {isSuspended ? (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
                              Reativar
                            </>
                          ) : (
                            <>
                              <UserX className="h-3.5 w-3.5" />
                              Suspender
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
