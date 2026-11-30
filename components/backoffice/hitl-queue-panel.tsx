"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react"
import type { HitlReviewItem } from "@/lib/firebase/admin"

type FilterStatus = "all" | "pending" | "approved" | "rejected"

export function HitlQueuePanel({ onCountChange }: { onCountChange?: (pending: number) => void }) {
  const [items, setItems] = useState<HitlReviewItem[]>([])
  const [filter, setFilter] = useState<FilterStatus>("pending")
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedCandidateByItem, setSelectedCandidateByItem] = useState<
    Record<string, { eclassId: string; target: string; unit: string }>
  >({})

  const loadQueue = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const url = filter === "all" ? "/api/hitl" : `/api/hitl?status=${filter}`
      const res = await fetch(url, { cache: "no-store" })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error || "Não foi possível carregar a fila HITL.")
      }
      const data = (await res.json()) as { items?: HitlReviewItem[] }
      const nextItems = data.items ?? []
      setItems(nextItems)
      if (filter === "pending") {
        onCountChange?.(nextItems.length)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar fila HITL.")
    } finally {
      setLoading(false)
    }
  }, [filter, onCountChange])

  useEffect(() => {
    void loadQueue()
  }, [loadQueue])

  async function handleDecision(item: HitlReviewItem, decision: "approved" | "rejected") {
    setBusyId(item.id)
    setError(null)
    try {
      const override = selectedCandidateByItem[item.id]
      const res = await fetch("/api/hitl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: item.id,
          decision,
          ...(override
            ? {
                finalEclassId: override.eclassId,
                finalTarget: override.target,
                finalUnit: override.unit,
              }
            : {}),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        throw new Error(data.error || "Falha ao registrar decisão HITL.")
      }
      await loadQueue()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao processar decisão.")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Fila de Revisão Humana (HITL)
          </h2>
          <p className="mt-1 text-sm text-[#8fa19e]">
            Mapeamentos com confiança inferior a 85% aguardam validação de engenharia antes da publicação definitiva.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["pending", "approved", "rejected", "all"] as FilterStatus[]).map((statusKey) => {
            const labels: Record<FilterStatus, string> = {
              pending: "Pendentes",
              approved: "Aprovados",
              rejected: "Rejeitados",
              all: "Todos",
            }
            const active = filter === statusKey
            return (
              <button
                key={statusKey}
                type="button"
                onClick={() => setFilter(statusKey)}
                className={`h-9 border px-3 text-xs font-medium transition whitespace-nowrap ${
                  active
                    ? "border-[#6fe4d4] bg-[#6fe4d4]/15 text-[#6fe4d4]"
                    : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:border-white/25 hover:text-white"
                }`}
              >
                {labels[statusKey]}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-white/30 hover:text-white"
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
          Carregando revisões HITL...
        </div>
      ) : items.length === 0 ? (
        <div className="border border-white/10 bg-[#101e25] p-10 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-[#6fe4d4]" />
          <h3 className="mt-4 text-base font-medium text-white">
            Nenhum item nesta fila
          </h3>
          <p className="mt-2 text-sm text-[#8fa19e]">
            Quando o Agente Semântico identificar uma tag ambígua ou de baixa confiança, ela aparecerá aqui para validação.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const chosen = selectedCandidateByItem[item.id]
            const isBusy = busyId === item.id
            return (
              <div
                key={item.id}
                className="border border-white/10 bg-[#101e25] p-5"
              >
                <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-sm font-semibold text-white">
                        {item.sourceTag}
                      </span>
                      <span className="font-mono text-xs text-[#6fe4d4]">
                        {item.assetId}
                      </span>
                      <span className="border border-white/15 px-2 py-0.5 text-[11px] uppercase tracking-[0.12em] text-[#9fb1ae]">
                        {item.inputType}
                      </span>
                    </div>
                    {item.rawDescription && (
                      <p className="mt-1.5 text-sm text-[#9fb1ae]">{item.rawDescription}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-mono tabular-nums text-amber-300">
                      Confiança: {Math.round(item.confidence * 100)}%
                    </span>
                    <span
                      className={`border px-2 py-0.5 text-[11px] uppercase tracking-[0.12em] ${
                        item.status === "approved"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : item.status === "rejected"
                            ? "border-red-500/40 bg-red-500/10 text-red-300"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {item.status === "approved"
                        ? "Aprovado"
                        : item.status === "rejected"
                          ? "Rejeitado"
                          : "Pendente"}
                    </span>
                  </div>
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
                  <div className="space-y-2 border border-white/10 bg-[#0c151b] p-3.5 text-xs">
                    <p className="uppercase tracking-[0.14em] text-[#718481]">
                      Sugestão do Agente
                    </p>
                    <p className="text-sm font-medium text-white">{item.suggestedTarget}</p>
                    <p className="font-mono text-[#6fe4d4]">{item.suggestedEclassId}</p>
                    <p className="text-[#8fa19e]">
                      Unidade sugerida:{" "}
                      <span className="font-mono text-white">{item.suggestedUnit || "—"}</span>
                    </p>
                    {item.uncertaintyReasons.length > 0 && (
                      <div className="mt-2 border-t border-white/10 pt-2">
                        <p className="flex items-center gap-1.5 text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Motivos da revisão:
                        </p>
                        <ul className="mt-1 space-y-1 text-[#9fb1ae]">
                          {item.uncertaintyReasons.map((reason) => (
                            <li key={reason}>• {reason}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col justify-between gap-3">
                    {item.status === "pending" && item.eclassCandidates.length > 0 && (
                      <div>
                        <p className="mb-2 text-xs uppercase tracking-[0.14em] text-[#718481]">
                          Selecionar candidato ECLASS alternativo (opcional)
                        </p>
                        <div className="space-y-1.5">
                          {item.eclassCandidates.slice(0, 4).map((cand) => {
                            const isSelected = chosen?.eclassId === cand.eclassId
                            return (
                              <button
                                key={cand.eclassId}
                                type="button"
                                onClick={() =>
                                  setSelectedCandidateByItem((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      eclassId: cand.eclassId,
                                      target: cand.target,
                                      unit: cand.unit,
                                    },
                                  }))
                                }
                                className={`flex w-full items-center justify-between border px-3 py-2 text-left text-xs transition ${
                                  isSelected
                                    ? "border-[#6fe4d4] bg-[#6fe4d4]/10 text-white"
                                    : "border-white/10 bg-[#0c151b] text-[#9fb1ae] hover:border-white/25 hover:text-white"
                                }`}
                              >
                                <span className="truncate pr-2">
                                  <strong className="font-medium text-white">{cand.target}</strong>{" "}
                                  <span className="font-mono text-[11px] text-[#6fe4d4]">
                                    ({cand.eclassId})
                                  </span>
                                </span>
                                <span className="font-mono shrink-0 text-[11px] text-[#8fa19e]">
                                  {cand.unit || "—"}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {item.status === "pending" ? (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDecision(item, "rejected")}
                          className="inline-flex h-9 items-center gap-1.5 border border-red-500/40 bg-red-500/10 px-3.5 text-xs font-medium text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          Rejeitar
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDecision(item, "approved")}
                          className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          {chosen ? "Aprovar candidato selecionado" : "Aprovar sugestão"}
                        </button>
                      </div>
                    ) : (
                      <div className="border border-white/10 bg-[#0c151b] p-3 text-xs text-[#9fb1ae]">
                        <p>
                          Decisão final:{" "}
                          <span className="font-medium text-white">
                            {item.finalTarget || item.suggestedTarget}
                          </span>{" "}
                          <span className="font-mono text-[#6fe4d4]">
                            ({item.finalEclassId || item.suggestedEclassId})
                          </span>
                        </p>
                        {item.reviewedBy && (
                          <p className="mt-1 text-[#718481]">
                            Revisado por {item.reviewedBy}
                            {item.reviewedAt
                              ? ` em ${new Date(item.reviewedAt).toLocaleString("pt-BR")}`
                              : ""}
                          </p>
                        )}
                      </div>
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
