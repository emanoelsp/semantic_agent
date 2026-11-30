"use client"

import { useMemo, useState } from "react"
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Clock,
  Mail,
  RefreshCw,
  Search,
  Send,
  XCircle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { BudgetAlertItem } from "@/components/credit-usage-budget"

export interface CreditAlertHistoryProps {
  alerts: BudgetAlertItem[]
  accountEmail?: string
  configuredAlertEmail?: string
  hasBudgetLimit: boolean
  emailAlertsProviderConfigured: boolean
  isLoading?: boolean
  onRefresh?: () => void
  onSendTestAlert: (recipientEmail?: string) => Promise<BudgetAlertItem>
  onMarkAlertRead: (alertId: string) => Promise<void>
  onMarkAllAlertsRead: () => Promise<void>
}

type HistoryFilter = "all" | "sent" | "80" | "90" | "100"
type SortDirection = "desc" | "asc"

const FILTER_OPTIONS: Array<{ key: HistoryFilter; label: string }> = [
  { key: "all", label: "Todos" },
  { key: "sent", label: "E-mails enviados" },
  { key: "80", label: "80%" },
  { key: "90", label: "90%" },
  { key: "100", label: "100%" },
]

function formatCredits(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value)
}

function formatChronologicalTimestamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d)
}

function getThresholdDisplay(threshold: 80 | 90 | 100): {
  label: string
  toneClass: string
  critical: boolean
} {
  if (threshold >= 100) {
    return { label: "100% Excedido", toneClass: "text-red-400", critical: true }
  }
  if (threshold >= 90) {
    return { label: "90% Crítico", toneClass: "text-red-400", critical: true }
  }
  return { label: "80% Preventivo", toneClass: "text-orange-400", critical: false }
}

function getDeliveryDisplay(alert: BudgetAlertItem): {
  label: string
  detail: string | null
  toneClass: string
  kind: "sent" | "failed" | "panel"
} {
  if (alert.emailStatus === "sent") {
    return {
      label: "E-mail enviado",
      detail: alert.emailProviderId ? `ID ${alert.emailProviderId.slice(0, 12)}` : "Via Resend",
      toneClass: "text-emerald-400",
      kind: "sent",
    }
  }
  if (alert.emailStatus === "failed") {
    return {
      label: "Falha no envio",
      detail: alert.emailError || "Registrado no painel",
      toneClass: "text-red-400",
      kind: "failed",
    }
  }
  if (alert.emailStatus === "skipped") {
    return {
      label: "Somente painel",
      detail: "Envio por e-mail desativado",
      toneClass: "text-muted-foreground",
      kind: "panel",
    }
  }
  return {
    label: "Registrado no painel",
    detail: "Provedor de e-mail pendente",
    toneClass: "text-orange-300",
    kind: "panel",
  }
}

export function CreditAlertHistory({
  alerts,
  accountEmail,
  configuredAlertEmail,
  hasBudgetLimit,
  emailAlertsProviderConfigured,
  isLoading = false,
  onRefresh,
  onSendTestAlert,
  onMarkAlertRead,
  onMarkAllAlertsRead,
}: CreditAlertHistoryProps) {
  const [filter, setFilter] = useState<HistoryFilter>("all")
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc")
  const [searchQuery, setSearchQuery] = useState("")
  const [isSendingTest, setIsSendingTest] = useState(false)
  const [feedback, setFeedback] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  const stats = useMemo(() => {
    const total = alerts.length
    const sentEmails = alerts.filter((item) => item.emailStatus === "sent").length
    const unread = alerts.filter((item) => !item.read).length
    return { total, sentEmails, unread }
  }, [alerts])

  const filteredAlerts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()

    const matching = alerts.filter((item) => {
      if (filter === "sent" && item.emailStatus !== "sent") return false
      if (filter === "80" && item.thresholdPercent !== 80) return false
      if (filter === "90" && item.thresholdPercent !== 90) return false
      if (filter === "100" && item.thresholdPercent !== 100) return false

      if (query) {
        const haystack = [
          item.recipientEmail,
          item.monthLabel,
          item.monthKey,
          `${item.thresholdPercent}%`,
          item.isTest ? "teste" : "",
        ]
          .join(" ")
          .toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })

    return [...matching].sort((a, b) => {
      const timeA = Date.parse(a.createdAt) || 0
      const timeB = Date.parse(b.createdAt) || 0
      return sortDirection === "desc" ? timeB - timeA : timeA - timeB
    })
  }, [alerts, filter, searchQuery, sortDirection])

  const handleTriggerTestEmail = async () => {
    setIsSendingTest(true)
    setFeedback(null)
    try {
      const targetEmail = (configuredAlertEmail || accountEmail || "").trim() || undefined
      const result = await onSendTestAlert(targetEmail)
      if (result.emailStatus === "sent") {
        setFeedback({
          tone: "ok",
          text: `E-mail de teste enviado para ${result.recipientEmail}.`,
        })
      } else if (result.emailStatus === "failed") {
        setFeedback({
          tone: "error",
          text: `Alerta salvo no histórico; falha ao enviar e-mail${result.emailError ? `: ${result.emailError}` : "."}`,
        })
      } else {
        setFeedback({
          tone: "ok",
          text: "Aviso de teste registrado no histórico. Configure RESEND_API_KEY no servidor para entrega por e-mail.",
        })
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Não foi possível enviar o alerta de teste.",
      })
    } finally {
      setIsSendingTest(false)
    }
  }

  return (
    <div className="px-5 py-5" role="region" aria-label="Histórico cronológico de alertas de orçamento">
      {/* Header & metadata summary */}
      <div className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-foreground">
            Histórico de Alertas de Orçamento
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">
              {stats.total} {stats.total === 1 ? "registro" : "registros"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <span className="font-mono tabular-nums text-foreground">{stats.sentEmails}</span>{" "}
              {stats.sentEmails === 1 ? "e-mail enviado" : "e-mails enviados"}
            </span>
            {stats.unread > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-orange-300">
                  <span className="font-mono tabular-nums">{stats.unread}</span> não{" "}
                  {stats.unread === 1 ? "lido" : "lidos"}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {emailAlertsProviderConfigured
                ? "Envio via Resend ativo"
                : "Envio por e-mail aguardando RESEND_API_KEY"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {stats.unread > 0 && (
            <button
              type="button"
              onClick={() => void onMarkAllAlertsRead()}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
            >
              <Check className="h-3.5 w-3.5 text-primary" />
              Marcar todas como lidas
            </button>
          )}

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isSendingTest}
            onClick={() => void handleTriggerTestEmail()}
            className="h-8 whitespace-nowrap px-3 text-xs"
          >
            <Send className="mr-1.5 h-3 w-3" />
            {isSendingTest ? "Enviando..." : "Enviar teste"}
          </Button>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Atualizar histórico de alertas"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/70 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <p
          role="status"
          className={`mt-3 text-xs ${
            feedback.tone === "error" ? "text-red-400" : "text-primary"
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* Filter bar + search + chronological order */}
      {alerts.length > 0 && (
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="group"
            aria-label="Filtrar histórico de alertas"
            className="inline-flex w-fit flex-wrap items-center rounded-md border border-border bg-background/70 p-0.5"
          >
            {FILTER_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilter(option.key)}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  filter === option.key
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-56 sm:flex-initial">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar destinatário ou mês..."
                aria-label="Buscar no histórico de alertas"
                className="h-8 bg-input pl-8 text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() =>
                setSortDirection((prev) => (prev === "desc" ? "asc" : "desc"))
              }
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-border bg-background/70 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {sortDirection === "desc" ? "Mais recentes" : "Mais antigos"}
            </button>
          </div>
        </div>
      )}

      {/* Empty states vs Chronological list */}
      {alerts.length === 0 ? (
        <div className="mt-5 flex min-h-[240px] flex-col items-center justify-center rounded-md border border-dashed border-border bg-background/40 px-6 py-8 text-center">
          <Mail className="h-7 w-7 text-muted-foreground/70" />
          <p className="mt-3 text-sm font-medium text-foreground">
            Nenhum e-mail de aviso de orçamento enviado ainda
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
            {hasBudgetLimit
              ? "Assim que o consumo mensal atingir 80% ou 90% do limite configurado, os e-mails de aviso serão listados aqui em ordem cronológica."
              : "Defina um limite de orçamento mensal acima para ativar os avisos automáticos de 80% e 90%, ou envie uma notificação de teste agora."}
          </p>
          <Button
            type="button"
            size="sm"
            disabled={isSendingTest}
            onClick={() => void handleTriggerTestEmail()}
            className="mt-4 h-8 whitespace-nowrap bg-primary px-3.5 text-xs text-primary-foreground hover:bg-primary/90"
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {isSendingTest ? "Enviando teste..." : "Enviar e-mail de teste"}
          </Button>
        </div>
      ) : filteredAlerts.length === 0 ? (
        <div className="mt-5 flex min-h-[180px] flex-col items-center justify-center rounded-md border border-dashed border-border bg-background/40 px-6 py-6 text-center">
          <p className="text-sm font-medium text-foreground">
            Nenhum alerta encontrado para o filtro selecionado
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Ajuste o termo de busca ou volte para a visualização completa dos registros.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter("all")
              setSearchQuery("")
            }}
            className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
          >
            Limpar filtros
          </button>
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-md border border-border">
          {/* Desktop tabular chronological view */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-background/60 text-[11px] font-medium text-muted-foreground">
                  <th className="px-4 py-2.5">Data e hora</th>
                  <th className="px-4 py-2.5">Aviso / Referência</th>
                  <th className="px-4 py-2.5">Destinatário</th>
                  <th className="px-4 py-2.5 text-right">Consumo no disparo</th>
                  <th className="px-4 py-2.5">Status do envio</th>
                  <th className="px-4 py-2.5 text-right">Leitura</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredAlerts.map((alert) => {
                  const threshold = getThresholdDisplay(alert.thresholdPercent)
                  const delivery = getDeliveryDisplay(alert)

                  return (
                    <tr
                      key={alert.id}
                      className={`transition-colors hover:bg-secondary/35 ${
                        !alert.read ? "bg-secondary/15" : ""
                      }`}
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatChronologicalTimestamp(alert.createdAt)}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {threshold.critical ? (
                            <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-red-400" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                          )}
                          <span className={`font-medium ${threshold.toneClass}`}>
                            {threshold.label}
                          </span>
                          <span aria-hidden="true" className="text-muted-foreground">
                            ·
                          </span>
                          <span className="text-foreground">{alert.monthLabel}</span>
                          {alert.isTest && (
                            <>
                              <span aria-hidden="true" className="text-muted-foreground">
                                ·
                              </span>
                              <span className="text-[11px] text-muted-foreground">Teste</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="max-w-[220px] truncate px-4 py-3 text-foreground">
                        {alert.recipientEmail || (
                          <span className="text-muted-foreground">Não informado</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                        <span className="font-medium text-foreground">
                          {formatCredits(alert.consumedCredits)}
                        </span>
                        <span className="text-muted-foreground">
                          {" "}
                          / {formatCredits(alert.limitCredits)} cr
                        </span>
                        <span className={`ml-1.5 font-semibold ${threshold.toneClass}`}>
                          ({alert.usagePercent}%)
                        </span>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {delivery.kind === "sent" ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : delivery.kind === "failed" ? (
                            <XCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                          ) : (
                            <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <span className={`font-medium ${delivery.toneClass}`}>
                            {delivery.label}
                          </span>
                        </div>
                        {delivery.detail && (
                          <p className="mt-0.5 max-w-[240px] truncate font-mono text-[11px] text-muted-foreground">
                            {delivery.detail}
                          </p>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {!alert.read ? (
                          <button
                            type="button"
                            onClick={() => void onMarkAlertRead(alert.id)}
                            className="rounded-md border border-border bg-background/80 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
                          >
                            Marcar lida
                          </button>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Lida</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile chronological list */}
          <ul className="divide-y divide-border md:hidden">
            {filteredAlerts.map((alert) => {
              const threshold = getThresholdDisplay(alert.thresholdPercent)
              const delivery = getDeliveryDisplay(alert)

              return (
                <li
                  key={alert.id}
                  className={`px-4 py-3 text-xs ${!alert.read ? "bg-secondary/15" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {threshold.critical ? (
                        <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-red-400" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                      )}
                      <span className={`font-semibold ${threshold.toneClass}`}>
                        {threshold.label}
                      </span>
                      {alert.isTest && (
                        <span className="text-[11px] text-muted-foreground">· Teste</span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatChronologicalTimestamp(alert.createdAt)}
                    </span>
                  </div>

                  <p className="mt-1 text-foreground">
                    {alert.monthLabel}
                    <span aria-hidden="true" className="text-muted-foreground">
                      {" "}
                      ·{" "}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatCredits(alert.consumedCredits)} / {formatCredits(alert.limitCredits)} cr
                      ({alert.usagePercent}%)
                    </span>
                  </p>

                  <p className="mt-1 truncate text-[11px] text-muted-foreground">
                    Destinatário: {alert.recipientEmail || "Não informado"}
                  </p>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${delivery.toneClass}`}>
                      {delivery.kind === "sent" ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                      ) : delivery.kind === "failed" ? (
                        <XCircle className="h-3 w-3 shrink-0" />
                      ) : (
                        <Clock className="h-3 w-3 shrink-0" />
                      )}
                      {delivery.label}
                    </span>

                    {!alert.read ? (
                      <button
                        type="button"
                        onClick={() => void onMarkAlertRead(alert.id)}
                        className="rounded-md border border-border bg-background/80 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        Marcar lida
                      </button>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">Lida</span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
