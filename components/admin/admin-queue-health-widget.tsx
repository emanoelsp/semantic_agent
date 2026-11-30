"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Layers,
  RefreshCw,
} from "lucide-react"

export interface FailedPipelineTask {
  id: string
  type: "pipeline_error" | "alert_delivery_error"
  operation: string
  title: string
  detail: string
  userEmail: string
  userCompany: string
  createdAt: string
  targetTab: "telemetry" | "hitl" | "payments"
}

export interface AdminQueueHealthData {
  healthStatus: "healthy" | "degraded" | "critical"
  activeQueueCount: number
  pendingHitlCount: number
  pendingPaymentsCount: number
  recentProcessedLast24h: number
  avgTimeInQueueMs: number
  timeInQueueBasis: "pending" | "resolved" | "latency"
  oldestPendingAgeMs: number
  avgPipelineLatencyMs: number
  failedTasksCount: number
  failedTasks: FailedPipelineTask[]
  sampledAt: string
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms"
  if (ms < 1000) return `${Math.round(ms)}ms`
  const totalSeconds = Math.floor(ms / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const totalMinutes = Math.floor(totalSeconds / 60)
  const remSeconds = totalSeconds % 60
  if (totalMinutes < 60) {
    return remSeconds > 0 ? `${totalMinutes}m ${remSeconds}s` : `${totalMinutes}m`
  }
  const totalHours = Math.floor(totalMinutes / 60)
  const remMinutes = totalMinutes % 60
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours}h ${remMinutes}m` : `${totalHours}h`
  }
  const days = Math.floor(totalHours / 24)
  const remHours = totalHours % 24
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value == null ? "" : String(value)
  const neutralized = /^[=+\-@\t\r]/.test(raw.trimStart()) ? `'${raw}` : raw
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

function toCsvRow(values: Array<string | number | null | undefined>): string {
  return values.map(escapeCsvCell).join(",")
}

function formatStatusPtBr(status: AdminQueueHealthData["healthStatus"]): string {
  if (status === "critical") return "Intervenção Necessária"
  if (status === "degraded") return "Atenção na Fila"
  return "Operacional"
}

function formatTimeBasisPtBr(basis: AdminQueueHealthData["timeInQueueBasis"]): string {
  if (basis === "pending") return "Itens pendentes na fila"
  if (basis === "resolved") return "Média das revisões concluídas"
  return "Latência média de execução"
}

function formatDatePtBr(isoString: string): string {
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return isoString
  return d.toLocaleString("pt-BR")
}

function buildQueueHealthCsv(queueHealth: AdminQueueHealthData): string {
  const lines: string[] = [
    toCsvRow(["Relatório Administrativo — Saúde da Fila (Queue Health)"]),
    toCsvRow(["Amostrado em (Local)", formatDatePtBr(queueHealth.sampledAt)]),
    toCsvRow(["Amostrado em (ISO)", queueHealth.sampledAt]),
    "",
    toCsvRow(["Indicador", "Valor Bruto", "Valor Formatado", "Observação"]),
    toCsvRow([
      "Status Geral da Fila",
      queueHealth.healthStatus,
      formatStatusPtBr(queueHealth.healthStatus),
      "Classificação operacional atual",
    ]),
    toCsvRow([
      "Solicitações Ativas na Fila",
      queueHealth.activeQueueCount,
      String(queueHealth.activeQueueCount),
      "Total aguardando processamento/aprovação",
    ]),
    toCsvRow([
      "Pendências HITL",
      queueHealth.pendingHitlCount,
      String(queueHealth.pendingHitlCount),
      "Revisões humanas pendentes",
    ]),
    toCsvRow([
      "Pagamentos Pendentes",
      queueHealth.pendingPaymentsCount,
      String(queueHealth.pendingPaymentsCount),
      "Aguardando confirmação ou conciliação",
    ]),
    toCsvRow([
      "Processados nas Últimas 24h",
      queueHealth.recentProcessedLast24h,
      String(queueHealth.recentProcessedLast24h),
      "Volume concluído nas últimas 24 horas",
    ]),
    toCsvRow([
      "Tempo Médio na Fila (ms)",
      queueHealth.avgTimeInQueueMs,
      formatDurationMs(queueHealth.avgTimeInQueueMs),
      `Base de cálculo: ${formatTimeBasisPtBr(queueHealth.timeInQueueBasis)}`,
    ]),
    toCsvRow([
      "Item Pendente Mais Antigo (ms)",
      queueHealth.oldestPendingAgeMs,
      formatDurationMs(queueHealth.oldestPendingAgeMs),
      "Idade da pendência mais antiga ativa",
    ]),
    toCsvRow([
      "Latência Média de Pipeline (ms)",
      queueHealth.avgPipelineLatencyMs,
      formatDurationMs(queueHealth.avgPipelineLatencyMs),
      "Tempo médio de execução do orquestrador",
    ]),
    toCsvRow([
      "Falhas de Pipeline",
      queueHealth.failedTasksCount,
      String(queueHealth.failedTasksCount),
      queueHealth.failedTasksCount > 0
        ? "Requerem intervenção manual"
        : "Nenhuma falha pendente",
    ]),
  ]

  lines.push("")
  lines.push(toCsvRow(["Tarefas com Falha (Intervenção Manual)"]))
  lines.push(
    toCsvRow([
      "ID da Tarefa",
      "Tipo",
      "Operação",
      "Título",
      "Detalhes",
      "E-mail do Usuário",
      "Empresa",
      "Registrado em (Local)",
      "Registrado em (ISO)",
      "Aba de Destino",
    ])
  )

  if (queueHealth.failedTasks.length === 0) {
    lines.push(
      toCsvRow([
        "-",
        "-",
        "-",
        "Nenhuma falha registrada no momento",
        "-",
        "-",
        "-",
        "-",
        "-",
        "-",
      ])
    )
  } else {
    for (const task of queueHealth.failedTasks) {
      lines.push(
        toCsvRow([
          task.id,
          task.type,
          task.operation,
          task.title,
          task.detail,
          task.userEmail,
          task.userCompany,
          formatDatePtBr(task.createdAt),
          task.createdAt,
          task.targetTab,
        ])
      )
    }
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`
}

export function AdminQueueHealthWidget({
  queueHealth,
  isRefreshing,
  onRefresh,
  onNavigateTab,
}: {
  queueHealth: AdminQueueHealthData
  isRefreshing: boolean
  onRefresh: () => void
  onNavigateTab: (tab: "hitl" | "payments" | "telemetry") => void
}) {
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [recentlyExported, setRecentlyExported] = useState(false)

  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      onRefresh()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [autoRefresh, onRefresh])

  useEffect(() => {
    if (!recentlyExported) return
    const timer = window.setTimeout(() => {
      setRecentlyExported(false)
    }, 2000)
    return () => window.clearTimeout(timer)
  }, [recentlyExported])

  const handleExportCsv = useCallback(() => {
    const csvContent = buildQueueHealthCsv(queueHealth)
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)

    const parsedDate = new Date(queueHealth.sampledAt)
    const ts = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate
    const pad = (n: number) => String(n).padStart(2, "0")
    const fileStamp = `${ts.getFullYear()}-${pad(ts.getMonth() + 1)}-${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}`

    const link = document.createElement("a")
    link.href = url
    link.setAttribute("download", `saude-da-fila-${fileStamp}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    setRecentlyExported(true)
  }, [queueHealth])

  const statusMeta =
    queueHealth.healthStatus === "critical"
      ? {
          label: "Intervenção Necessária",
          badgeClass: "border-red-500/40 bg-red-500/10 text-red-300",
          icon: AlertOctagon,
        }
      : queueHealth.healthStatus === "degraded"
        ? {
            label: "Atenção na Fila",
            badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-200",
            icon: AlertTriangle,
          }
        : {
            label: "Operacional",
            badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
            icon: CheckCircle2,
          }

  const StatusIcon = statusMeta.icon

  const timeBasisLabel =
    queueHealth.timeInQueueBasis === "pending"
      ? `Mais antigo: ${formatDurationMs(queueHealth.oldestPendingAgeMs)}`
      : queueHealth.timeInQueueBasis === "resolved"
        ? "Média das revisões concluídas"
        : "Latência média de execução"

  const sampledTime = new Date(queueHealth.sampledAt).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })

  return (
    <section
      aria-label="Queue Health"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <Layers className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Saúde da Fila (Queue Health)
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
              >
                <StatusIcon className="h-3 w-3" />
                {statusMeta.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Monitoramento em tempo real de solicitações em fila, tempo médio de espera e falhas de pipeline · atualizado às{" "}
              <span className="font-mono tabular-nums text-[#c7d9d6]">{sampledTime}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition whitespace-nowrap ${
              autoRefresh
                ? "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]"
                : "border-white/15 bg-[#0c151b] text-[#8fa19e] hover:text-white"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Auto 15s: {autoRefresh ? "Ativo" : "Pausado"}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            title="Exportar relatório administrativo de saúde da fila em CSV"
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition whitespace-nowrap ${
              recentlyExported
                ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300"
                : "border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
            }`}
          >
            {recentlyExported ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {recentlyExported ? "CSV Exportado" : "Exportar CSV"}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* Real-time Metrics Strip */}
      <div className="grid divide-y divide-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            Em Fila / Aguardando
          </p>
          <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-white">
            {queueHealth.activeQueueCount}
          </p>
          <p className="mt-1.5 text-xs text-[#8fa19e]">
            <span className="font-mono tabular-nums text-[#d4e1de]">
              {queueHealth.pendingHitlCount}
            </span>{" "}
            HITL ·{" "}
            <span className="font-mono tabular-nums text-[#d4e1de]">
              {queueHealth.pendingPaymentsCount}
            </span>{" "}
            pagamentos
          </p>
        </div>

        <div className="p-5">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            Processados (24h)
          </p>
          <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-white">
            {queueHealth.recentProcessedLast24h}
          </p>
          <p className="mt-1.5 text-xs text-[#8fa19e]">
            Latência média:{" "}
            <span className="font-mono tabular-nums text-[#6fe4d4]">
              {formatDurationMs(queueHealth.avgPipelineLatencyMs)}
            </span>
          </p>
        </div>

        <div className="p-5">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            <Clock className="h-3.5 w-3.5 text-[#6fe4d4]" />
            Tempo Médio na Fila
          </div>
          <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-white">
            {formatDurationMs(queueHealth.avgTimeInQueueMs)}
          </p>
          <p className="mt-1.5 text-xs text-[#8fa19e]">{timeBasisLabel}</p>
        </div>

        <div className="p-5">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#718481]">
            Falhas de Pipeline
          </p>
          <p
            className={`mt-2.5 font-mono text-2xl font-semibold tabular-nums ${
              queueHealth.failedTasksCount > 0 ? "text-red-300" : "text-emerald-300"
            }`}
          >
            {queueHealth.failedTasksCount}
          </p>
          <p className="mt-1.5 text-xs text-[#8fa19e]">
            {queueHealth.failedTasksCount > 0
              ? "Requerem intervenção manual"
              : "Nenhuma falha pendente"}
          </p>
        </div>
      </div>

      {/* Failed Pipeline Tasks Needing Manual Intervention */}
      <div className="border-t border-white/10 bg-[#0c151b]/70 px-5 py-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9fb1ae]">
            Tarefas com Falha (Intervenção Manual)
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {queueHealth.pendingHitlCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab("hitl")}
                className="inline-flex items-center gap-1 text-amber-200 transition hover:text-white"
              >
                Abrir {queueHealth.pendingHitlCount} pendência(s) HITL
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {queueHealth.pendingPaymentsCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab("payments")}
                className="inline-flex items-center gap-1 text-[#6fe4d4] transition hover:text-white"
              >
                Revisar {queueHealth.pendingPaymentsCount} pagamento(s)
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {queueHealth.failedTasks.length === 0 ? (
          <div className="mt-3 flex flex-col gap-2 border border-white/10 bg-[#101e25] px-4 py-3 text-xs text-[#9fb1ae] sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              Nenhuma tarefa de pipeline com falha registrada no momento.
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab("telemetry")}
              className="inline-flex items-center gap-1 text-[#6fe4d4] hover:text-white self-start sm:self-auto whitespace-nowrap"
            >
              Ver telemetria completa
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="mt-3 divide-y divide-white/10 border border-red-500/30 bg-[#101e25]">
            {queueHealth.failedTasks.map((task) => (
              <div
                key={task.id}
                className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-mono text-[10px] uppercase text-red-300">
                      {task.operation}
                    </span>
                    <p className="text-sm font-medium text-white">{task.title}</p>
                  </div>
                  <p className="mt-1 text-xs text-[#9fb1ae]">{task.detail}</p>
                  <p className="mt-1 text-[11px] text-[#718481]">
                    {task.userEmail} ({task.userCompany}) ·{" "}
                    {new Date(task.createdAt).toLocaleString("pt-BR")}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigateTab(task.targetTab)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 border border-red-400/40 bg-red-500/10 px-3 text-xs font-medium text-red-200 transition hover:bg-red-500/20 self-start sm:self-auto whitespace-nowrap"
                >
                  Inspecionar
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
