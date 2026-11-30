"use client"

import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Loader2, RefreshCw } from "lucide-react"
import type { PaymentTransactionRecord } from "@/lib/firebase/admin"

interface AdminPaymentRow extends PaymentTransactionRecord {
  userEmail: string
  userCompany: string
}

export function AdminPaymentsPanel({ onMutated }: { onMutated?: () => void }) {
  const [transactions, setTransactions] = useState<AdminPaymentRow[]>([])
  const [totalApprovedBRL, setTotalApprovedBRL] = useState(0)
  const [loading, setLoading] = useState(true)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadPayments = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/payments", { cache: "no-store" })
      const data = (await res.json()) as {
        transactions?: AdminPaymentRow[]
        totalApprovedBRL?: number
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível carregar transações financeiras.")
      }
      setTransactions(data.transactions ?? [])
      setTotalApprovedBRL(data.totalApprovedBRL ?? 0)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar pagamentos.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPayments()
  }, [loadPayments])

  async function handleApprove(paymentId: string) {
    setApprovingId(paymentId)
    setError(null)
    setFeedback(null)
    try {
      const res = await fetch("/api/admin/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId }),
      })
      const data = (await res.json()) as {
        ok?: boolean
        alreadyProcessed?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Falha ao aprovar transação.")
      }
      setFeedback(
        data.alreadyProcessed
          ? "Transação já havia sido aprovada anteriormente."
          : `Transação ${paymentId} aprovada e créditos creditados ao cliente.`
      )
      await loadPayments()
      onMutated?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao aprovar pagamento.")
    } finally {
      setApprovingId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Financeiro & Transações Mercado Pago
          </h2>
          <p className="mt-1 text-sm text-[#8fa19e]">
            Receita total aprovada:{" "}
            <strong className="font-mono tabular-nums text-[#6fe4d4]">
              R$ {totalApprovedBRL.toFixed(2).replace(".", ",")}
            </strong>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadPayments()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] hover:text-white self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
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
          Carregando ledger de pagamentos...
        </div>
      ) : transactions.length === 0 ? (
        <div className="border border-white/10 bg-[#101e25] p-10 text-center text-sm text-[#8fa19e]">
          Nenhuma transação registrada na plataforma ainda.
        </div>
      ) : (
        <div className="overflow-x-auto border border-white/10 bg-[#101e25]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 bg-[#0c151b] uppercase tracking-[0.12em] text-[#718481]">
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">ID Pagamento</th>
                <th className="px-4 py-3 font-medium">Método</th>
                <th className="px-4 py-3 font-medium text-right">Valor</th>
                <th className="px-4 py-3 font-medium text-right">Créditos</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {transactions.map((tx) => (
                <tr key={tx.paymentId} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3">
                    <p className="font-medium text-white">{tx.userEmail}</p>
                    <p className="text-[11px] text-[#718481]">{tx.userCompany}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-[#d4e1de]">{tx.paymentId}</td>
                  <td className="px-4 py-3 uppercase text-[#9fb1ae]">
                    {tx.method === "pix" ? "PIX" : "Cartão"}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-white">
                    R$ {tx.amountBRL.toFixed(2).replace(".", ",")}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#6fe4d4]">
                    +{tx.creditsAdded.toLocaleString("pt-BR")}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`border px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                        tx.status === "approved"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : tx.status === "rejected"
                            ? "border-red-500/40 bg-red-500/10 text-red-300"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {tx.status === "approved"
                        ? "Aprovado"
                        : tx.status === "rejected"
                          ? "Rejeitado"
                          : "Pendente"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {tx.status === "pending" ? (
                      <button
                        type="button"
                        disabled={approvingId === tx.paymentId}
                        onClick={() => void handleApprove(tx.paymentId)}
                        className="inline-flex h-8 items-center gap-1 bg-[#6fe4d4] px-3 text-[11px] font-semibold text-[#0c151b] hover:bg-[#b6fff3] disabled:opacity-50"
                      >
                        {approvingId === tx.paymentId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          "Aprovar"
                        )}
                      </button>
                    ) : (
                      <span className="text-[#718481]">
                        {new Date(tx.processedAt).toLocaleString("pt-BR")}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
