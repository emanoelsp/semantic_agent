"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Loader2,
  QrCode,
  RefreshCw,
} from "lucide-react"
import type { PaymentTransactionRecord } from "@/lib/firebase/admin"
import { useAuth } from "@/components/auth-provider"

interface BillingPack {
  id: string
  name: string
  amountBRL: number
  credits: number
  edgeMessages: number
}

export function BillingPanel() {
  const { refreshAuth } = useAuth()
  const [packs, setPacks] = useState<BillingPack[]>([])
  const [transactions, setTransactions] = useState<PaymentTransactionRecord[]>([])
  const [liveMp, setLiveMp] = useState(false)
  const [loading, setLoading] = useState(true)
  const [processingPack, setProcessingPack] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [activePixTx, setActivePixTx] = useState<PaymentTransactionRecord | null>(null)
  const [copiedPix, setCopiedPix] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadBilling = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/billing/checkout", { cache: "no-store" })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error || "Não foi possível carregar dados de faturamento.")
      }
      const data = (await res.json()) as {
        packs?: BillingPack[]
        transactions?: PaymentTransactionRecord[]
        mercadoPagoLiveConfigured?: boolean
      }
      setPacks(data.packs ?? [])
      setTransactions(data.transactions ?? [])
      setLiveMp(Boolean(data.mercadoPagoLiveConfigured))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar faturamento.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBilling()
  }, [loadBilling])

  async function handleCheckout(packId: string, method: "pix" | "credit_card") {
    setProcessingPack(`${packId}:${method}`)
    setError(null)
    setFeedback(null)
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", packId, method }),
      })
      const data = (await res.json()) as {
        transaction?: PaymentTransactionRecord
        error?: string
      }
      if (!res.ok || !data.transaction) {
        throw new Error(data.error || "Falha ao iniciar pagamento.")
      }
      if (data.transaction.status === "approved") {
        setFeedback(
          `Pagamento aprovado! ${data.transaction.creditsAdded.toLocaleString("pt-BR")} créditos adicionados à sua conta.`
        )
        setActivePixTx(null)
      } else if (data.transaction.method === "pix") {
        setActivePixTx(data.transaction)
        setFeedback("Código PIX gerado. Copie o código ou confirme a compensação abaixo.")
      } else if (data.transaction.checkoutUrl) {
        setFeedback("Preferência de pagamento gerada. Conclua o checkout no Mercado Pago.")
      }
      await Promise.all([loadBilling(), refreshAuth()])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar checkout.")
    } finally {
      setProcessingPack(null)
    }
  }

  async function handleConfirmPayment(paymentId: string) {
    setConfirmingId(paymentId)
    setError(null)
    setFeedback(null)
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm_payment", paymentId }),
      })
      const data = (await res.json()) as {
        status?: string
        message?: string
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível confirmar o pagamento.")
      }
      if (data.status === "approved") {
        setFeedback("Pagamento confirmado e créditos creditados na sua conta.")
        setActivePixTx(null)
      } else {
        setFeedback(data.message || "Pagamento ainda pendente de compensação.")
      }
      await Promise.all([loadBilling(), refreshAuth()])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao confirmar pagamento.")
    } finally {
      setConfirmingId(null)
    }
  }

  async function copyPixCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedPix(true)
      setTimeout(() => setCopiedPix(false), 2000)
    } catch {
      // ignore clipboard restrictions
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Faturamento & Recarga de Créditos
          </h2>
          <p className="mt-1 text-sm text-[#8fa19e]">
            Modelo Pay-as-you-go via Mercado Pago ({liveMp ? "Ambiente Produção" : "Ambiente Sandbox"}). Créditos e quota Edge são liberados de forma idempotente.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadBilling()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-white/30 hover:text-white self-start sm:self-auto"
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

      {activePixTx && activePixTx.qrCodeCopyPaste && (
        <div className="border border-[#6fe4d4]/40 bg-[#10252b] p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6fe4d4]">
                PIX aguardando confirmação
              </p>
              <p className="mt-1 text-sm text-white">
                Valor: R$ {activePixTx.amountBRL.toFixed(2).replace(".", ",")} ·{" "}
                {activePixTx.creditsAdded.toLocaleString("pt-BR")} créditos
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void copyPixCode(activePixTx.qrCodeCopyPaste!)}
                className="inline-flex h-9 items-center gap-1.5 border border-white/20 bg-[#0c151b] px-3 text-xs text-white transition hover:border-[#6fe4d4]"
              >
                {copiedPix ? <Check className="h-3.5 w-3.5 text-[#6fe4d4]" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedPix ? "Copiado" : "Copiar PIX"}
              </button>
              <button
                type="button"
                disabled={confirmingId === activePixTx.paymentId}
                onClick={() => void handleConfirmPayment(activePixTx.paymentId)}
                className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50"
              >
                {confirmingId === activePixTx.paymentId ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                Confirmar pagamento
              </button>
            </div>
          </div>
          <p className="mt-3 break-all border border-white/10 bg-[#0c151b] p-3 font-mono text-[11px] text-[#9fb1ae]">
            {activePixTx.qrCodeCopyPaste}
          </p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center border border-white/10 bg-[#101e25] py-16 text-sm text-[#8fa19e]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
          Carregando pacotes...
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {packs.map((pack) => (
            <div
              key={pack.id}
              className="flex flex-col justify-between border border-white/10 bg-[#101e25] p-5"
            >
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6fe4d4]">
                  {pack.name}
                </p>
                <p className="mt-4 font-mono text-3xl font-semibold tabular-nums text-white">
                  R$ {pack.amountBRL.toFixed(2).replace(".", ",")}
                </p>
                <div className="mt-4 space-y-2 border-t border-white/10 pt-4 text-xs text-[#9fb1ae]">
                  <p className="flex justify-between">
                    <span>Créditos semânticos</span>
                    <span className="font-mono text-white">
                      {pack.credits.toLocaleString("pt-BR")}
                    </span>
                  </p>
                  <p className="flex justify-between">
                    <span>Quota Node-RED Edge</span>
                    <span className="font-mono text-white">
                      {pack.edgeMessages.toLocaleString("pt-BR")} msgs
                    </span>
                  </p>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={processingPack !== null}
                  onClick={() => void handleCheckout(pack.id, "pix")}
                  className="inline-flex h-10 items-center justify-center gap-1.5 bg-[#6fe4d4] px-3 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50"
                >
                  {processingPack === `${pack.id}:pix` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <QrCode className="h-3.5 w-3.5" />
                  )}
                  PIX
                </button>
                <button
                  type="button"
                  disabled={processingPack !== null}
                  onClick={() => void handleCheckout(pack.id, "credit_card")}
                  className="inline-flex h-10 items-center justify-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs font-medium text-white transition hover:border-[#6fe4d4] disabled:opacity-50"
                >
                  {processingPack === `${pack.id}:credit_card` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CreditCard className="h-3.5 w-3.5" />
                  )}
                  Cartão
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="border border-white/10 bg-[#101e25]">
        <div className="border-b border-white/10 px-5 py-3.5">
          <h3 className="text-sm font-medium text-white">Histórico de Transações</h3>
        </div>
        {transactions.length === 0 ? (
          <p className="p-6 text-sm text-[#8fa19e]">
            Nenhuma transação registrada ainda. Adquira um pacote acima para ativar sua licença Pay-as-you-go.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-[#0c151b] uppercase tracking-[0.12em] text-[#718481]">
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
                    <td className="px-4 py-3 text-right">
                      {tx.status === "pending" ? (
                        <button
                          type="button"
                          disabled={confirmingId === tx.paymentId}
                          onClick={() => void handleConfirmPayment(tx.paymentId)}
                          className="inline-flex h-7 items-center gap-1 border border-[#6fe4d4]/40 px-2.5 text-[11px] text-[#6fe4d4] transition hover:bg-[#6fe4d4]/10 disabled:opacity-50"
                        >
                          {confirmingId === tx.paymentId ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            "Confirmar"
                          )}
                        </button>
                      ) : (
                        <span className="text-[#718481]">
                          {new Date(tx.processedAt).toLocaleDateString("pt-BR")}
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
    </div>
  )
}
