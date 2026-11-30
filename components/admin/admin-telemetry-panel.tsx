"use client"

import { useCallback, useMemo, useState } from "react"
import { Activity, AlertOctagon, BellRing, CheckCircle2, Download, HeartPulse } from "lucide-react"
import type { BudgetAlertRecord, UsageEventRecord } from "@/lib/firebase/admin"
import { AdminAlertSettingsPanel } from "@/components/admin/admin-alert-settings-panel"
import { AdminCreditThresholdManager } from "@/components/admin/admin-credit-threshold-manager"
import { AdminApiHealthPanel } from "@/components/admin/admin-api-health-panel"
import {
  AdminUsageTrends,
  type AdminUsageTrendsData,
} from "@/components/admin/admin-usage-trends"
import { exportTelemetryUsageEventsToCsv } from "@/utils/export"

export interface EnrichedUsageEvent extends UsageEventRecord {
  userEmail: string
  userCompany: string
}

export interface EnrichedBudgetAlert extends BudgetAlertRecord {
  userEmail: string
  userCompany: string
}

export function AdminTelemetryPanel({
  usageEvents,
  budgetAlerts,
  usageTrends,
  isLoading = false,
  onSettingsSaved,
}: {
  usageEvents: EnrichedUsageEvent[]
  budgetAlerts: EnrichedBudgetAlert[]
  usageTrends?: AdminUsageTrendsData
  isLoading?: boolean
  onSettingsSaved?: () => void
}) {
  const [subTab, setSubTab] = useState<"telemetry" | "api-health">("telemetry")
  const [opFilter, setOpFilter] = useState<"all" | "mapping" | "datasheet" | "aasx" | "telemetry">(
    "all"
  )
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [exportedCsv, setExportedCsv] = useState(false)

  const errorEventsCount = useMemo(
    () => usageEvents.filter((evt) => evt.status === "error").length,
    [usageEvents]
  )

  const filteredEvents = useMemo(() => {
    return usageEvents.filter((evt) => {
      if (opFilter !== "all" && evt.operation !== opFilter) return false
      if (onlyErrors && evt.status !== "error") return false
      return true
    })
  }, [usageEvents, opFilter, onlyErrors])

  const handleExportTelemetryCsv = useCallback(() => {
    if (filteredEvents.length === 0) return
    exportTelemetryUsageEventsToCsv(filteredEvents, {
      operationFilter: opFilter,
      onlyErrors,
    })
    setExportedCsv(true)
    window.setTimeout(() => setExportedCsv(false), 2000)
  }, [filteredEvents, opFilter, onlyErrors])

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Sub-abas de Telemetria"
        className="inline-flex items-center border border-white/15 bg-[#0c151b] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "telemetry"}
          onClick={() => setSubTab("telemetry")}
          className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 px-3 text-xs font-medium transition ${
            subTab === "telemetry"
              ? "bg-[#6fe4d4]/15 text-[#6fe4d4]"
              : "text-[#8fa19e] hover:text-white"
          }`}
        >
          <Activity className="h-3.5 w-3.5 shrink-0" />
          Telemetria &amp; Limites
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "api-health"}
          onClick={() => setSubTab("api-health")}
          className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 px-3 text-xs font-medium transition ${
            subTab === "api-health"
              ? "bg-[#6fe4d4]/15 text-[#6fe4d4]"
              : "text-[#8fa19e] hover:text-white"
          }`}
        >
          <HeartPulse className="h-3.5 w-3.5 shrink-0" />
          API Health
        </button>
      </div>

      {subTab === "api-health" ? (
        <AdminApiHealthPanel onHealthUpdated={onSettingsSaved} />
      ) : (
        <div className="space-y-8">
          <AdminUsageTrends
            trends={usageTrends}
            fallbackEvents={usageEvents}
            isLoading={isLoading}
            onRefresh={onSettingsSaved}
          />
          <AdminAlertSettingsPanel onSettingsSaved={onSettingsSaved} />
          <AdminCreditThresholdManager onSettingsSaved={onSettingsSaved} />

      <div className="space-y-4">
        <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Activity className="h-5 w-5 text-[#6fe4d4]" />
            <div>
              <h2 className="text-lg font-medium text-white">Telemetria Global de Execuções</h2>
              <p className="text-xs text-[#8fa19e]">
                Registro cronológico de operações semânticas, latência e consumo por cliente.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyErrors((prev) => !prev)}
              aria-pressed={onlyErrors}
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs font-medium transition whitespace-nowrap ${
                onlyErrors
                  ? "border-red-500/60 bg-red-500/20 text-red-200"
                  : errorEventsCount > 0
                    ? "border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500/15"
                    : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:text-white"
              }`}
            >
              <AlertOctagon className="h-3.5 w-3.5 shrink-0" />
              Apenas Erros ({errorEventsCount})
            </button>

            {(["all", "mapping", "datasheet", "aasx", "telemetry"] as const).map((op) => (
              <button
                key={op}
                type="button"
                onClick={() => setOpFilter(op)}
                className={`h-8 border px-2.5 text-xs transition whitespace-nowrap ${
                  opFilter === op
                    ? "border-[#6fe4d4] bg-[#6fe4d4]/15 text-[#6fe4d4]"
                    : "border-white/10 bg-[#101e25] text-[#8fa19e] hover:text-white"
                }`}
              >
                {op === "all" ? "Todas" : op.toUpperCase()}
              </button>
            ))}

            <button
              type="button"
              onClick={handleExportTelemetryCsv}
              disabled={filteredEvents.length === 0}
              aria-label="Export to CSV"
              title="Export to CSV"
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition disabled:opacity-40 whitespace-nowrap ${
                exportedCsv
                  ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300"
                  : "border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
              }`}
            >
              {exportedCsv ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {exportedCsv ? "CSV Exportado" : "Exportar CSV"}
            </button>
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="border border-white/10 bg-[#101e25] p-8 text-center text-sm text-[#8fa19e]">
            {onlyErrors
              ? "Nenhum evento com status 'error' encontrado para o filtro selecionado."
              : "Nenhum evento de telemetria registrado para este filtro."}
          </div>
        ) : (
          <div className="overflow-x-auto border border-white/10 bg-[#101e25]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-[#0c151b] uppercase tracking-[0.12em] text-[#718481]">
                  <th className="px-4 py-3 font-medium">Data</th>
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Operação</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Créditos</th>
                  <th className="px-4 py-3 font-medium text-right">Latência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filteredEvents.map((evt) => {
                  const isError = evt.status === "error"
                  return (
                    <tr
                      key={evt.id}
                      className={
                        isError
                          ? "bg-red-500/12 text-red-100 hover:bg-red-500/18"
                          : "hover:bg-white/[0.02]"
                      }
                    >
                      <td
                        className={`px-4 py-3 whitespace-nowrap ${
                          isError ? "text-red-200" : "text-[#9fb1ae]"
                        }`}
                      >
                        {new Date(evt.createdAt).toLocaleString("pt-BR")}
                      </td>
                      <td className="px-4 py-3">
                        <p className={isError ? "font-medium text-red-100" : "text-white"}>
                          {evt.userEmail}
                        </p>
                        <p className={`text-[11px] ${isError ? "text-red-300/80" : "text-[#718481]"}`}>
                          {evt.userCompany}
                        </p>
                      </td>
                      <td
                        className={`px-4 py-3 font-mono uppercase ${
                          isError ? "font-semibold text-red-300" : "text-[#6fe4d4]"
                        }`}
                      >
                        {evt.operation}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            isError
                              ? "border-red-500/50 bg-red-500/20 text-red-200"
                              : evt.hitl
                                ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          }`}
                        >
                          {isError ? "ERROR" : evt.hitl ? "HITL" : "OK"}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono tabular-nums ${
                          isError ? "text-red-100" : "text-white"
                        }`}
                      >
                        {evt.creditsConsumed ?? 0}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono tabular-nums ${
                          isError ? "text-red-200" : "text-[#9fb1ae]"
                        }`}
                      >
                        {evt.latencyMs}ms
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div className="flex items-center gap-2.5 border-b border-white/10 pb-4">
          <BellRing className="h-5 w-5 text-[#6fe4d4]" />
          <div>
            <h2 className="text-lg font-medium text-white">Alertas de Orçamento Disparados</h2>
            <p className="text-xs text-[#8fa19e]">
              Histórico global de notificações enviadas via Resend quando clientes atingem 80%, 90% ou 100% do limite mensal.
            </p>
          </div>
        </div>

        {budgetAlerts.length === 0 ? (
          <div className="border border-white/10 bg-[#101e25] p-8 text-center text-sm text-[#8fa19e]">
            Nenhum alerta de orçamento registrado na plataforma ainda.
          </div>
        ) : (
          <div className="overflow-x-auto border border-white/10 bg-[#101e25]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-[#0c151b] uppercase tracking-[0.12em] text-[#718481]">
                  <th className="px-4 py-3 font-medium">Data</th>
                  <th className="px-4 py-3 font-medium">Destinatário</th>
                  <th className="px-4 py-3 font-medium">Mês</th>
                  <th className="px-4 py-3 font-medium text-right">Patamar</th>
                  <th className="px-4 py-3 font-medium text-right">Consumo</th>
                  <th className="px-4 py-3 font-medium">Envio E-mail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {budgetAlerts.map((alert) => (
                  <tr key={alert.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 whitespace-nowrap text-[#9fb1ae]">
                      {new Date(alert.createdAt).toLocaleString("pt-BR")}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-white">{alert.recipientEmail}</p>
                      <p className="text-[11px] text-[#718481]">{alert.userCompany}</p>
                    </td>
                    <td className="px-4 py-3 text-[#d4e1de]">{alert.monthLabel}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-300">
                      {alert.thresholdPercent}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-white">
                      {alert.consumedCredits} / {alert.limitCredits}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`border px-2 py-0.5 text-[10px] uppercase ${
                          alert.emailStatus === "sent"
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                            : alert.emailStatus === "failed"
                              ? "border-red-500/40 bg-red-500/10 text-red-300"
                              : "border-white/15 text-[#9fb1ae]"
                        }`}
                      >
                        {alert.emailStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </div>
      )}
    </div>
  )
}

