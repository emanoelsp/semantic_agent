export type ExportOperationKey = "mapping" | "datasheet" | "aasx" | "telemetry"

export interface ExportOrganizationUsageRow {
  organization: string
  accountsCount: number
  primaryContactEmail: string
  totalCredits: number
  creditsSharePercent: number
  totalOperations: number
  errorCount: number
  avgLatencyMs: number
  topOperation: ExportOperationKey | "none"
  operationCounts: Record<ExportOperationKey, number>
  remainingCreditsBalance: number
  lastActivityAt: string | null
}

export interface ExportOperationTypeStatRow {
  operation: ExportOperationKey
  label: string
  count: number
  sharePercent: number
  totalCredits: number
  creditsSharePercent: number
  avgLatencyMs: number
  hitlCount: number
  errorCount: number
  uniqueOrganizations: number
}

export interface AdminUsageReportExportInput {
  totalCreditsConsumed: number
  totalOperations: number
  totalOrganizations: number
  activeOrganizationsCount: number
  errorRatePercent: number
  topOrganizations: ExportOrganizationUsageRow[]
  operationStats: ExportOperationTypeStatRow[]
  generatedAt: string
}

export interface TelemetryUsageExportRow {
  id: string
  uid: string
  userEmail: string
  userCompany: string
  operation: ExportOperationKey
  requestId: string
  creditsConsumed?: number
  inputType?: string
  source?: string
  status: "success" | "warning" | "error"
  hitl: boolean
  latencyMs: number
  serviceLatencies?: {
    geminiMs?: number
    pineconeMs?: number
    cohereMs?: number
  }
  createdAt: string
}

export interface TelemetryExportContext {
  operationFilter?: string
  onlyErrors?: boolean
}

const OP_SHORT_LABELS: Record<ExportOperationKey | "none", string> = {
  mapping: "MAPPING",
  datasheet: "DATASHEET",
  aasx: "AASX",
  telemetry: "TELEMETRY",
  none: "—",
}

/**
 * Escapes a single CSV cell and neutralizes spreadsheet formula injection prefixes
 * (=, +, -, @, tab, CR) so exported files are safe when opened in Excel or Sheets.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value == null) return ""
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : ""
  }
  const raw = String(value)
  const neutralized =
    typeof value === "string" && /^[=+\-@\t\r]/.test(raw.trimStart()) ? `'${raw}` : raw
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

export function toCsvRow(
  values: Array<string | number | boolean | null | undefined>
): string {
  return values.map(escapeCsvCell).join(",")
}

export function buildCsvDocument(lines: string[]): string {
  return `\uFEFF${lines.join("\r\n")}\r\n`
}

export function buildTimestampSuffix(dateInput?: string | Date): string {
  const parsed = dateInput ? new Date(dateInput) : new Date()
  const ts = Number.isNaN(parsed.getTime()) ? new Date() : parsed
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${ts.getFullYear()}-${pad(ts.getMonth() + 1)}-${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}`
}

export function downloadCsvFile(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.setAttribute("download", filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Formats AdminUsageReport data (summary KPIs, top-consuming organizations,
 * and most frequent operation types) into a UTF-8 CSV document.
 */
export function formatAdminUsageReportCsv(report: AdminUsageReportExportInput): string {
  const lines: string[] = [
    toCsvRow(["Relatório Consolidado de Uso por Organização (AdminUsageReport)"]),
    toCsvRow(["Gerado em", new Date(report.generatedAt).toLocaleString("pt-BR")]),
    toCsvRow(["Créditos Consumidos", report.totalCreditsConsumed]),
    toCsvRow(["Total de Operações", report.totalOperations]),
    toCsvRow(["Organizações Ativas", report.activeOrganizationsCount]),
    toCsvRow(["Total de Organizações", report.totalOrganizations]),
    toCsvRow(["Taxa de Erro Global (%)", report.errorRatePercent]),
    "",
    toCsvRow(["Maiores Consumidores por Organização"]),
    toCsvRow([
      "Posição",
      "Organização",
      "Contato Principal",
      "Contas",
      "Créditos Consumidos",
      "Participação (%)",
      "Total Operações",
      "Operação Mais Frequente",
      "Mapping",
      "Datasheet",
      "AASX",
      "Telemetry",
      "Latência Média (ms)",
      "Erros",
      "Saldo Atual (Créditos)",
      "Última Atividade",
    ]),
  ]

  report.topOrganizations.forEach((org, index) => {
    lines.push(
      toCsvRow([
        index + 1,
        org.organization,
        org.primaryContactEmail,
        org.accountsCount,
        org.totalCredits,
        org.creditsSharePercent,
        org.totalOperations,
        OP_SHORT_LABELS[org.topOperation],
        org.operationCounts.mapping,
        org.operationCounts.datasheet,
        org.operationCounts.aasx,
        org.operationCounts.telemetry,
        org.avgLatencyMs,
        org.errorCount,
        org.remainingCreditsBalance,
        org.lastActivityAt
          ? new Date(org.lastActivityAt).toLocaleString("pt-BR")
          : "Sem atividade",
      ])
    )
  })

  lines.push("")
  lines.push(toCsvRow(["Tipos de Operação Mais Frequentes"]))
  lines.push(
    toCsvRow([
      "Operação",
      "Descrição",
      "Execuções",
      "Participação Execuções (%)",
      "Créditos Consumidos",
      "Participação Créditos (%)",
      "Organizações Únicas",
      "Latência Média (ms)",
      "Encaminhamentos HITL",
      "Falhas",
    ])
  )

  for (const op of report.operationStats) {
    lines.push(
      toCsvRow([
        op.operation.toUpperCase(),
        op.label,
        op.count,
        op.sharePercent,
        op.totalCredits,
        op.creditsSharePercent,
        op.uniqueOrganizations,
        op.avgLatencyMs,
        op.hitlCount,
        op.errorCount,
      ])
    )
  }

  return buildCsvDocument(lines)
}

export function exportAdminUsageReportToCsv(report: AdminUsageReportExportInput): string {
  const csv = formatAdminUsageReportCsv(report)
  const filename = `relatorio-uso-organizacoes-${buildTimestampSuffix(report.generatedAt)}.csv`
  downloadCsvFile(csv, filename)
  return filename
}

/**
 * Formats recentUsage telemetry events from AdminTelemetryPanel into a UTF-8 CSV document.
 */
export function formatTelemetryUsageEventsCsv(
  events: TelemetryUsageExportRow[],
  context?: TelemetryExportContext
): string {
  const totalCredits = events.reduce((sum, evt) => sum + (evt.creditsConsumed ?? 0), 0)
  const errorCount = events.filter((evt) => evt.status === "error").length
  const hitlCount = events.filter((evt) => evt.hitl).length
  const avgLatencyMs =
    events.length > 0
      ? Math.round(events.reduce((sum, evt) => sum + (evt.latencyMs || 0), 0) / events.length)
      : 0

  const lines: string[] = [
    toCsvRow(["Telemetria Global de Execuções (recentUsage)"]),
    toCsvRow(["Exportado em", new Date().toLocaleString("pt-BR")]),
    toCsvRow(["Filtro de Operação", (context?.operationFilter ?? "all").toUpperCase()]),
    toCsvRow(["Apenas Erros", context?.onlyErrors ? "Sim" : "Não"]),
    toCsvRow(["Total de Eventos", events.length]),
    toCsvRow(["Total de Créditos", totalCredits]),
    toCsvRow(["Latência Média (ms)", avgLatencyMs]),
    toCsvRow(["Eventos com Erro", errorCount]),
    toCsvRow(["Encaminhamentos HITL", hitlCount]),
    "",
    toCsvRow([
      "Event ID",
      "Data/Hora",
      "E-mail do Cliente",
      "Organização",
      "Operação",
      "Status",
      "HITL",
      "Créditos Consumidos",
      "Latência Total (ms)",
      "Gemini (ms)",
      "Pinecone (ms)",
      "Cohere (ms)",
      "Motor / Fonte",
      "Request ID",
    ]),
  ]

  for (const evt of events) {
    lines.push(
      toCsvRow([
        evt.id,
        new Date(evt.createdAt).toLocaleString("pt-BR"),
        evt.userEmail,
        evt.userCompany,
        evt.operation.toUpperCase(),
        evt.status.toUpperCase(),
        evt.hitl ? "SIM" : "NÃO",
        evt.creditsConsumed ?? 0,
        evt.latencyMs,
        evt.serviceLatencies?.geminiMs ?? "",
        evt.serviceLatencies?.pineconeMs ?? "",
        evt.serviceLatencies?.cohereMs ?? "",
        evt.source ?? "",
        evt.requestId,
      ])
    )
  }

  return buildCsvDocument(lines)
}

export function exportTelemetryUsageEventsToCsv(
  events: TelemetryUsageExportRow[],
  context?: TelemetryExportContext
): string {
  const csv = formatTelemetryUsageEventsCsv(events, context)
  const filename = `telemetria-execucoes-admin-${buildTimestampSuffix()}.csv`
  downloadCsvFile(csv, filename)
  return filename
}

export interface UsageTrendMonthExportRow {
  monthKey: string
  label: string
  fullLabel: string
  monthlyCredits: number
  cumulativeCredits: number
  operationsCount: number
  activeOrganizations: number
  mappingCredits: number
  datasheetCredits: number
  aasxCredits: number
  telemetryCredits: number
  momGrowthPercent: number | null
}

export interface UsageTrendsExportInput {
  totalCumulativeCredits: number
  currentMonthCredits: number
  previousMonthCredits: number
  momDeltaPercent: number | null
  avgMonthlyCredits: number
  contractedMonthlyCapacity: number
  months: UsageTrendMonthExportRow[]
  sampledAt: string
}

/**
 * Formats AdminUsageTrends monthly cumulative credit consumption data into a UTF-8 CSV document.
 */
export function formatUsageTrendsCsv(
  trends: UsageTrendsExportInput,
  windowMonths?: number
): string {
  const rows =
    windowMonths && trends.months.length > windowMonths
      ? trends.months.slice(trends.months.length - windowMonths)
      : trends.months

  const lines: string[] = [
    toCsvRow(["Tendências Mensais de Consumo Cumulativo (AdminUsageTrends)"]),
    toCsvRow(["Amostrado em", new Date(trends.sampledAt).toLocaleString("pt-BR")]),
    toCsvRow(["Janela (Meses)", rows.length]),
    toCsvRow(["Consumo Cumulativo Total (Créditos)", trends.totalCumulativeCredits]),
    toCsvRow(["Consumo Mês Atual (Créditos)", trends.currentMonthCredits]),
    toCsvRow(["Consumo Mês Anterior (Créditos)", trends.previousMonthCredits]),
    toCsvRow([
      "Variação Mensal MoM (%)",
      trends.momDeltaPercent !== null ? trends.momDeltaPercent : "N/A",
    ]),
    toCsvRow(["Capacidade Mensal Contratada (Créditos)", trends.contractedMonthlyCapacity]),
    "",
    toCsvRow([
      "Mês (YYYY-MM)",
      "Período",
      "Organizações Ativas",
      "Operações",
      "Créditos no Mês",
      "Variação MoM (%)",
      "Créditos Cumulativos",
      "Mapping (cr)",
      "Datasheet (cr)",
      "AASX (cr)",
      "Telemetry (cr)",
    ]),
  ]

  for (const m of rows) {
    lines.push(
      toCsvRow([
        m.monthKey,
        m.fullLabel,
        m.activeOrganizations,
        m.operationsCount,
        m.monthlyCredits,
        m.momGrowthPercent !== null ? m.momGrowthPercent : "",
        m.cumulativeCredits,
        m.mappingCredits,
        m.datasheetCredits,
        m.aasxCredits,
        m.telemetryCredits,
      ])
    )
  }

  return buildCsvDocument(lines)
}

export function exportUsageTrendsToCsv(
  trends: UsageTrendsExportInput,
  windowMonths?: number
): string {
  const csv = formatUsageTrendsCsv(trends, windowMonths)
  const filename = `tendencias-consumo-mensal-${buildTimestampSuffix(trends.sampledAt)}.csv`
  downloadCsvFile(csv, filename)
  return filename
}
