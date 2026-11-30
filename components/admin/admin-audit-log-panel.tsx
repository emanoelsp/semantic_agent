"use client"

import { useEffect, useState } from "react"
import {
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileClock,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  ShieldPlus,
  SlidersHorizontal,
  UserCheck,
  UserX,
} from "lucide-react"
import type {
  AdminAuditActionType,
  AdminAuditLogRecord,
} from "@/lib/firebase/admin"

interface AuditLogsResponse {
  items: AdminAuditLogRecord[]
  total: number
  totalAll: number
  page: number
  pageSize: number
  totalPages: number
  countsByAction: Record<AdminAuditActionType, number>
  error?: string
}

const ACTION_META: Record<
  AdminAuditActionType,
  {
    label: string
    badgeClass: string
    icon: typeof ShieldPlus
  }
> = {
  user_suspended: {
    label: "Suspensão de Conta",
    badgeClass: "border-red-500/40 bg-red-500/10 text-red-300",
    icon: UserX,
  },
  user_reactivated: {
    label: "Reativação de Conta",
    badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    icon: UserCheck,
  },
  admin_role_assigned: {
    label: "Atribuição de Admin",
    badgeClass: "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]",
    icon: ShieldPlus,
  },
  admin_role_revoked: {
    label: "Revogação de Admin",
    badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    icon: ShieldOff,
  },
  api_key_rotated: {
    label: "Rotação de Chave API",
    badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    icon: KeyRound,
  },
  plan_or_credits_updated: {
    label: "Ajuste Comercial",
    badgeClass: "border-white/20 bg-white/[0.05] text-[#d4e1de]",
    icon: SlidersHorizontal,
  },
  payment_approved: {
    label: "Aprovação Financeira",
    badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    icon: CreditCard,
  },
  hitl_resolved: {
    label: "Decisão HITL",
    badgeClass: "border-sky-500/40 bg-sky-500/10 text-sky-200",
    icon: ShieldCheck,
  },
  alert_settings_updated: {
    label: "Config. de Alertas",
    badgeClass: "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]",
    icon: SlidersHorizontal,
  },
  credit_thresholds_updated: {
    label: "Limites por Plano",
    badgeClass: "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]",
    icon: SlidersHorizontal,
  },
  onboarding_validated: {
    label: "Validação Onboarding",
    badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    icon: ShieldCheck,
  },
}

const FILTER_OPTIONS: Array<{ value: AdminAuditActionType | "all"; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "user_suspended", label: "Suspensões" },
  { value: "admin_role_assigned", label: "Atribuições Admin" },
  { value: "api_key_rotated", label: "Rotações de Chave" },
  { value: "admin_role_revoked", label: "Revogações" },
  { value: "payment_approved", label: "Pagamentos" },
  { value: "hitl_resolved", label: "HITL" },
  { value: "plan_or_credits_updated", label: "Planos & Créditos" },
]

function formatMetadataTag(key: string, value: string | number | boolean): string {
  const labels: Record<string, string> = {
    keyPreview: "Chave",
    initiatedBy: "Origem",
    previousRole: "Perfil anterior",
    newRole: "Novo perfil",
    previousStatus: "Status anterior",
    newStatus: "Novo status",
    plan: "Plano",
    creditsDelta: "Δ Créditos",
    edgeQuotaDelta: "Δ Edge",
    amountBRL: "Valor (R$)",
    creditsAdded: "Créditos",
    decision: "Decisão",
    eclassId: "ECLASS",
    source: "Fluxo",
  }
  const label = labels[key] ?? key
  if (key === "initiatedBy") {
    return `${label}: ${value === "admin" ? "Admin" : "Auto-serviço"}`
  }
  if (key === "amountBRL" && typeof value === "number") {
    return `${label}: ${value.toFixed(2).replace(".", ",")}`
  }
  if ((key === "creditsDelta" || key === "edgeQuotaDelta") && typeof value === "number") {
    return `${label}: ${value > 0 ? `+${value}` : value}`
  }
  return `${label}: ${String(value)}`
}

function buildVisiblePages(current: number, totalPages: number): number[] {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const start = Math.max(1, Math.min(current - 2, totalPages - 4))
  return Array.from({ length: 5 }, (_, i) => start + i)
}

export function AdminAuditLogPanel({
  refreshSignal = 0,
}: {
  refreshSignal?: number
}) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(8)
  const [actionFilter, setActionFilter] = useState<AdminAuditActionType | "all">("all")
  const [searchInput, setSearchInput] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [reloadNonce, setReloadNonce] = useState(0)

  const [data, setData] = useState<AuditLogsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function fetchLogs() {
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(pageSize),
          action: actionFilter,
        })
        if (debouncedSearch) {
          params.set("search", debouncedSearch)
        }

        const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        })
        const payload = (await res.json()) as AuditLogsResponse
        if (!active) return
        if (!res.ok) {
          throw new Error(payload.error || "Não foi possível carregar o log de auditoria.")
        }
        setData(payload)
        setError(null)
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) {
          return
        }
        setError(err instanceof Error ? err.message : "Erro ao carregar log de auditoria.")
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    void fetchLogs()
    return () => {
      active = false
      controller.abort()
    }
  }, [page, pageSize, actionFilter, debouncedSearch, reloadNonce, refreshSignal])

  function handleSelectAction(next: AdminAuditActionType | "all") {
    setLoading(true)
    setActionFilter(next)
    setPage(1)
  }

  function handlePageChange(nextPage: number) {
    setLoading(true)
    setPage(nextPage)
  }

  function handlePageSizeChange(nextSize: number) {
    setLoading(true)
    setPageSize(nextSize)
    setPage(1)
  }

  function handleManualRefresh() {
    setLoading(true)
    setReloadNonce((n) => n + 1)
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const totalAll = data?.totalAll ?? 0
  const currentPage = data?.page ?? page
  const totalPages = data?.totalPages ?? 1
  const counts = data?.countsByAction

  const startRow = total === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const endRow = Math.min(total, currentPage * pageSize)
  const visiblePages = buildVisiblePages(currentPage, totalPages)

  return (
    <section
      aria-label="Admin Audit Log"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <FileClock className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Log de Auditoria Administrativa (Admin Audit Log)
              </h2>
              <span className="border border-white/15 bg-[#0c151b] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#9fb1ae]">
                {totalAll} {totalAll === 1 ? "evento" : "eventos"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Trilha auditável de ações críticas: suspensões de conta, atribuições de administrador, rotações de chave API e decisões operacionais.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleManualRefresh}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-50 self-start sm:self-auto whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      {/* Critical Action Counters Strip */}
      <div className="grid divide-y divide-white/10 border-b border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <button
          type="button"
          onClick={() =>
            handleSelectAction(
              actionFilter === "user_suspended" ? "all" : "user_suspended"
            )
          }
          className={`p-4 text-left transition ${
            actionFilter === "user_suspended"
              ? "bg-red-500/10"
              : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>Suspensões de Conta</span>
            <UserX className="h-3.5 w-3.5 text-red-300" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {counts?.user_suspended ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            handleSelectAction(
              actionFilter === "admin_role_assigned" ? "all" : "admin_role_assigned"
            )
          }
          className={`p-4 text-left transition ${
            actionFilter === "admin_role_assigned"
              ? "bg-[#6fe4d4]/10"
              : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>Atribuições de Admin</span>
            <ShieldPlus className="h-3.5 w-3.5 text-[#6fe4d4]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {counts?.admin_role_assigned ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            handleSelectAction(
              actionFilter === "api_key_rotated" ? "all" : "api_key_rotated"
            )
          }
          className={`p-4 text-left transition ${
            actionFilter === "api_key_rotated"
              ? "bg-amber-500/10"
              : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>Rotações de Chave API</span>
            <KeyRound className="h-3.5 w-3.5 text-amber-300" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {counts?.api_key_rotated ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectAction("all")}
          className={`p-4 text-left transition ${
            actionFilter === "all" ? "bg-white/[0.03]" : "hover:bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <span>Total Auditado</span>
            <FileClock className="h-3.5 w-3.5 text-[#9fb1ae]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {totalAll}
          </p>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 border-b border-white/10 bg-[#0c151b]/60 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = actionFilter === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectAction(opt.value)}
                className={`h-8 border px-2.5 text-xs transition whitespace-nowrap ${
                  active
                    ? "border-[#6fe4d4] bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                    : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:border-white/25 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>

        <div className="relative w-full lg:w-72 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#718481]" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Filtrar por ator, alvo ou descrição..."
            className="h-8 w-full border border-white/15 bg-[#101e25] pl-8 pr-3 text-xs text-white placeholder:text-[#657976] focus:border-[#6fe4d4] focus:outline-none"
          />
        </div>
      </div>

      {/* Body */}
      {error && (
        <div className="border-b border-red-500/30 bg-red-500/10 px-5 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center justify-center py-14 text-xs text-[#8fa19e]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
          Carregando registros de auditoria...
        </div>
      ) : items.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <FileClock className="mx-auto h-7 w-7 text-[#5b6f6c]" />
          <p className="mt-3 text-sm font-medium text-[#d4e1de]">
            {totalAll === 0
              ? "Nenhum evento crítico registrado ainda"
              : "Nenhum registro corresponde aos filtros aplicados"}
          </p>
          <p className="mx-auto mt-1 max-w-lg text-xs text-[#718481]">
            {totalAll === 0
              ? "Ações como suspensões de conta, promoções para Administrador, rotações de chave API, aprovações financeiras e decisões HITL serão registradas automaticamente aqui."
              : "Limpe o filtro de categoria ou o termo de busca para visualizar o histórico completo."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/10">
          {items.map((record) => {
            const meta = ACTION_META[record.action]
            const ActionIcon = meta.icon
            const metadataEntries = record.metadata
              ? Object.entries(record.metadata).filter(
                  ([, v]) => v !== undefined && v !== null && v !== ""
                )
              : []

            return (
              <div
                key={record.id}
                className={`flex flex-col gap-3 px-5 py-4 transition sm:flex-row sm:items-start sm:justify-between ${
                  record.severity === "critical"
                    ? "bg-red-500/[0.03] hover:bg-red-500/[0.06]"
                    : "hover:bg-white/[0.02]"
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center border ${meta.badgeClass}`}
                  >
                    <ActionIcon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center border px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.1em] ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {record.severity === "critical" && (
                        <span className="border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-red-200">
                          Crítico
                        </span>
                      )}
                    </div>

                    <p className="mt-1.5 text-sm text-white">{record.summary}</p>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8fa19e]">
                      <span>
                        Ator:{" "}
                        <strong className="font-normal text-[#d4e1de]">
                          {record.actorEmail}
                        </strong>{" "}
                        <span className="text-[#657976]">({record.actorRole})</span>
                      </span>
                      {record.targetEmail && (
                        <span>
                          Alvo:{" "}
                          <strong className="font-normal text-[#d4e1de]">
                            {record.targetEmail}
                          </strong>
                        </span>
                      )}
                      {record.ipAddress && (
                        <span className="font-mono text-[11px] text-[#718481]">
                          IP: {record.ipAddress}
                        </span>
                      )}
                    </div>

                    {metadataEntries.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {metadataEntries.map(([k, v]) => (
                          <span
                            key={k}
                            className="border border-white/10 bg-[#0c151b] px-2 py-0.5 font-mono text-[11px] text-[#9fb1ae]"
                          >
                            {formatMetadataTag(k, v)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="shrink-0 text-left sm:text-right">
                  <p className="font-mono text-xs tabular-nums text-[#c7d9d6]">
                    {new Date(record.createdAt).toLocaleString("pt-BR")}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#657976]">
                    {record.id}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Pagination Footer */}
      <div className="flex flex-col gap-3 border-t border-white/10 bg-[#0c151b]/70 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#8fa19e]">
          <span className="font-mono tabular-nums">
            {total === 0
              ? "0 registros"
              : `Mostrando ${startRow}–${endRow} de ${total} registro${total === 1 ? "" : "s"}`}
          </span>
          <label className="inline-flex items-center gap-1.5 text-[#718481]">
            <span>Por página:</span>
            <select
              aria-label="Registros por página"
              value={pageSize}
              onChange={(e) => handlePageSizeChange(Number(e.target.value))}
              className="h-7 border border-white/15 bg-[#101e25] px-2 font-mono text-xs text-white focus:border-[#6fe4d4] focus:outline-none"
            >
              <option value={5}>5</option>
              <option value={8}>8</option>
              <option value={15}>15</option>
            </select>
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1 || loading}
            onClick={() => handlePageChange(Math.max(1, currentPage - 1))}
            className="inline-flex h-8 items-center gap-1 border border-white/15 bg-[#101e25] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-40 whitespace-nowrap"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Anterior
          </button>

          {visiblePages.map((p) => (
            <button
              key={p}
              type="button"
              disabled={loading}
              onClick={() => handlePageChange(p)}
              className={`h-8 min-w-8 border px-2 font-mono text-xs tabular-nums transition ${
                p === currentPage
                  ? "border-[#6fe4d4] bg-[#6fe4d4]/15 font-semibold text-[#6fe4d4]"
                  : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:border-white/25 hover:text-white"
              }`}
            >
              {p}
            </button>
          ))}

          <button
            type="button"
            disabled={currentPage >= totalPages || loading}
            onClick={() => handlePageChange(Math.min(totalPages, currentPage + 1))}
            className="inline-flex h-8 items-center gap-1 border border-white/15 bg-[#101e25] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-40 whitespace-nowrap"
          >
            Próxima
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  )
}
