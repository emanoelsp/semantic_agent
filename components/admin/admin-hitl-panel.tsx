"use client"

import { useCallback, useEffect, useState } from "react"
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react"
import type { HitlReviewItem } from "@/lib/firebase/admin"

interface AdminHitlRow extends HitlReviewItem {
  userEmail: string
  userCompany: string
}

type StatusFilter = "pending" | "approved" | "rejected" | "all"

export function AdminHitlPanel({ onMutated }: { onMutated?: () => void }) {
  const [items, setItems] = useState<AdminHitlRow[]>([])
  const [filter, setFilter] = useState<StatusFilter>("pending")
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedCandidate, setSelectedCandidate] = useState<
    Record<string, { eclassId: string; target: string; unit: string }>
  >({})

  const loadItems = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const url = filter === "all" ? "/api/admin/hitl" : `/api/admin/hitl?status=${filter}`
      const res = await fetch(url, { cache: "no-store" })
      const data = (await res.json()) as { items?: AdminHitlRow[]; error?: string }
      if (!res.ok) {
        throw new Error(data.error || "Falha ao carregar fila HITL global.")
      }
      setItems(data.items ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar fila HITL.")
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    void loadItems()
  }, [loadItems])

  async function resolveItem(item: AdminHitlRow, decision: "approved" | "rejected") {
    setBusyId(item.id)
    setError(null)
    try {
      const chosen = selectedCandidate[item.id]
      const res = await fetch("/api/admin/hitl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: item.id,
          decision,
          ...(chosen
            ? {
                finalEclassId: chosen.eclassId,
                finalTarget: chosen.target,
                finalUnit: chosen.unit,
              }
            : {}),
        }),
      })
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Falha ao registrar decisão.")
      }
      await loadItems()
      onMutated?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao resolver item HITL.")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Governança HITL Global
          </h2>
          <p className="mt-1 text-sm text-[#8fa19e]">
            Revise e valide mapeamentos de baixa confiança de todas as plantas e organizações da plataforma.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["pending", "approved", "rejected", "all"] as StatusFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`h-9 border px-3 text-xs font-medium transition whitespace-nowrap ${
                filter === key
                  ? "border-[#6fe4d4] bg-[#6fe4d4]/15 text-[#6fe4d4]"
                  : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:text-white"
              }`}
            >
              {key === "pending"
                ? "Pendentes"
                : key === "approved"
                  ? "Aprovados"
                  : key === "rejected"
                    ? "Rejeitados"
                    : "Todos"}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadItems()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center border border-white/10 bg-[#101e25] py-16 text-sm text-[#8fa19e]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
          Carregando fila HITL global...
        </div>
      ) : items.length === 0 ? (
        <div className="border border-white/10 bg-[#101e25] p-10 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-[#6fe4d4]" />
          <p className="mt-3 text-sm text-[#9fb1ae]">
            Nenhum item HITL encontrado para o filtro selecionado.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const isBusy = busyId === item.id
            const chosen = selectedCandidate[item.id]
            return (
              <div key={item.id} className="border border-white/10 bg-[#101e25] p-5">
                <div className="flex flex-col gap-2 border-b border-white/10 pb-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-white">
                        {item.sourceTag}
                      </span>
                      <span className="font-mono text-xs text-[#6fe4d4]">{item.assetId}</span>
                      <span className="text-xs text-[#8fa19e]">
                        · {item.userEmail} ({item.userCompany})
                      </span>
                    </div>
                    {item.rawDescription && (
                      <p className="mt-1 text-xs text-[#9fb1ae]">{item.rawDescription}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-mono tabular-nums text-amber-300">
                      {Math.round(item.confidence * 100)}%
                    </span>
                    <span className="border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-[#d4e1de]">
                      {item.status}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <div className="space-y-1 text-xs">
                    <p className="text-[#718481]">
                      Sugestão:{" "}
                      <strong className="font-medium text-white">{item.suggestedTarget}</strong>{" "}
                      <span className="font-mono text-[#6fe4d4]">({item.suggestedEclassId})</span> ·{" "}
                      <span className="font-mono text-white">{item.suggestedUnit || "—"}</span>
                    </p>
                    {item.status === "pending" && item.eclassCandidates.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-2">
                        {item.eclassCandidates.slice(0, 4).map((cand) => {
                          const active = chosen?.eclassId === cand.eclassId
                          return (
                            <button
                              key={cand.eclassId}
                              type="button"
                              onClick={() =>
                                setSelectedCandidate((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    eclassId: cand.eclassId,
                                    target: cand.target,
                                    unit: cand.unit,
                                  },
                                }))
                              }
                              className={`border px-2.5 py-1 text-[11px] transition ${
                                active
                                  ? "border-[#6fe4d4] bg-[#6fe4d4]/15 text-white"
                                  : "border-white/10 bg-[#0c151b] text-[#9fb1ae] hover:text-white"
                              }`}
                            >
                              {cand.target} ({cand.eclassId})
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {item.reviewedBy && (
                      <p className="pt-1 text-[#718481]">
                        Revisado por {item.reviewedBy}
                      </p>
                    )}
                  </div>

                  {item.status === "pending" && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void resolveItem(item, "rejected")}
                        className="inline-flex h-9 items-center gap-1.5 border border-red-500/40 bg-red-500/10 px-3 text-xs font-medium text-red-200 hover:bg-red-500/20 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Rejeitar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void resolveItem(item, "approved")}
                        className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-3.5 text-xs font-semibold text-[#0c151b] hover:bg-[#b6fff3] disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        Aprovar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
