"use client"

import { Fragment, useCallback, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  Filter,
  Flame,
  Gauge,
  Search,
  Trophy,
  X,
} from "lucide-react"
import { exportAdminUsageReportToCsv } from "@/utils/export"

export type UsageOperationKey = "mapping" | "datasheet" | "aasx" | "telemetry"

export interface OrganizationUsageRow {
  organization: string
  accountsCount: number
  primaryContactEmail: string
  totalCredits: number
  creditsSharePercent: number
  totalOperations: number
  errorCount: number
  avgLatencyMs: number
  topOperation: UsageOperationKey | "none"
  operationCounts: Record<UsageOperationKey, number>
  remainingCreditsBalance: number
  lastActivityAt: string | null
}

export interface OperationTypeStatRow {
  operation: UsageOperationKey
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

export interface AdminUsageReportData {
  totalCreditsConsumed: number
  totalOperations: number
  totalOrganizations: number
  activeOrganizationsCount: number
  errorRatePercent: number
  topOrganizations: OrganizationUsageRow[]
  operationStats: OperationTypeStatRow[]
  generatedAt: string
}

type OrgSortKey = "credits" | "operations" | "latency" | "errors"
type OperationFilter = "all" | UsageOperationKey
type OperationShareMetric = "count" | "credits"

const OP_SHORT_LABELS: Record<UsageOperationKey | "none", string> = {
  mapping: "MAPPING",
  datasheet: "DATASHEET",
  aasx: "AASX",
  telemetry: "TELEMETRY",
  none: "—",
}

const OP_FULL_LABELS: Record<UsageOperationKey, string> = {
  mapping: "Mapeamento Semântico (CLP/API)",
  datasheet: "Extração de Datasheets PDF",
  aasx: "Exportação AAS v3.0 / AASX",
  telemetry: "Telemetria Node-RED Edge",
}

const OP_BAR_COLORS: Record<UsageOperationKey, string> = {
  mapping: "bg-[#6fe4d4]",
  datasheet: "bg-amber-400",
  aasx: "bg-sky-400",
  telemetry: "bg-emerald-400",
}

const OP_TEXT_COLORS: Record<UsageOperationKey, string> = {
  mapping: "text-[#6fe4d4]",
  datasheet: "text-amber-300",
  aasx: "text-sky-300",
  telemetry: "text-emerald-300",
}

const OPERATION_KEYS: UsageOperationKey[] = ["mapping", "datasheet", "aasx", "telemetry"]

function isOrgHotspot(org: OrganizationUsageRow): {
  isHotspot: boolean
  reasons: string[]
} {
  const reasons: string[] = []
  const errorRate =
    org.totalOperations > 0 ? (org.errorCount / org.totalOperations) * 100 : 0

  if (org.creditsSharePercent >= 25 && org.totalCredits > 0) {
    reasons.push(`${org.creditsSharePercent}% dos créditos`)
  }
  if (org.errorCount > 0 && errorRate >= 5) {
    reasons.push(`${errorRate.toFixed(1)}% erro`)
  }
  if (org.totalOperations > 0 && org.avgLatencyMs >= 2000) {
    reasons.push(`${org.avgLatencyMs}ms latência`)
  }

  return {
    isHotspot: reasons.length > 0,
    reasons,
  }
}

export function AdminUsageReport({
  report,
  onNavigateUsers,
}: {
  report: AdminUsageReportData
  onNavigateUsers?: () => void
}) {
  const [search, setSearch] = useState("")
  const [sortBy, setSortBy] = useState<OrgSortKey>("credits")
  const [operationFilter, setOperationFilter] = useState<OperationFilter>("all")
  const [activeOnly, setActiveOnly] = useState(false)
  const [hotspotsOnly, setHotspotsOnly] = useState(false)
  const [opShareMetric, setOpShareMetric] = useState<OperationShareMetric>("count")
  const [showAllOrgs, setShowAllOrgs] = useState(false)
  const [expandedOrgKey, setExpandedOrgKey] = useState<string | null>(null)
  const [exported, setExported] = useState(false)

  const hotspotCount = useMemo(
    () => report.topOrganizations.filter((org) => isOrgHotspot(org).isHotspot).length,
    [report.topOrganizations]
  )

  const matchingOrgs = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = report.topOrganizations.filter((org) => {
      if (activeOnly && org.totalOperations === 0 && org.totalCredits === 0) {
        return false
      }
      if (hotspotsOnly && !isOrgHotspot(org).isHotspot) {
        return false
      }
      if (operationFilter !== "all" && (org.operationCounts[operationFilter] ?? 0) === 0) {
        return false
      }
      if (q) {
        const matchesQuery =
          org.organization.toLowerCase().includes(q) ||
          org.primaryContactEmail.toLowerCase().includes(q)
        if (!matchesQuery) return false
      }
      return true
    })

    return [...filtered].sort((a, b) => {
      if (operationFilter !== "all") {
        const opDiff =
          (b.operationCounts[operationFilter] ?? 0) - (a.operationCounts[operationFilter] ?? 0)
        if (opDiff !== 0) return opDiff
      }
      if (sortBy === "operations") {
        if (b.totalOperations !== a.totalOperations) return b.totalOperations - a.totalOperations
        return b.totalCredits - a.totalCredits
      }
      if (sortBy === "latency") {
        return b.avgLatencyMs - a.avgLatencyMs
      }
      if (sortBy === "errors") {
        if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount
        return b.totalOperations - a.totalOperations
      }
      if (b.totalCredits !== a.totalCredits) return b.totalCredits - a.totalCredits
      return b.totalOperations - a.totalOperations
    })
  }, [report.topOrganizations, search, sortBy, operationFilter, activeOnly, hotspotsOnly])

  const visibleOrgs = useMemo(
    () => (showAllOrgs ? matchingOrgs : matchingOrgs.slice(0, 8)),
    [matchingOrgs, showAllOrgs]
  )

  const sortedOperationStats = useMemo(() => {
    return [...report.operationStats].sort((a, b) => {
      if (opShareMetric === "credits") {
        if (b.totalCredits !== a.totalCredits) return b.totalCredits - a.totalCredits
        return b.count - a.count
      }
      if (b.count !== a.count) return b.count - a.count
      return b.totalCredits - a.totalCredits
    })
  }, [report.operationStats, opShareMetric])

  const topConsumer = useMemo(
    () =>
      report.topOrganizations.find((org) => org.totalCredits > 0 || org.totalOperations > 0) ??
      null,
    [report.topOrganizations]
  )

  const topOperation = report.operationStats[0]

  const resourceHotspots = useMemo(() => {
    const activeOrgs = report.topOrganizations.filter(
      (org) => org.totalCredits > 0 || org.totalOperations > 0
    )
    const top3Share = Number(
      activeOrgs
        .slice(0, 3)
        .reduce((sum, org) => sum + org.creditsSharePercent, 0)
        .toFixed(1)
    )

    const slowestOp =
      [...report.operationStats]
        .filter((op) => op.count > 0)
        .sort((a, b) => b.avgLatencyMs - a.avgLatencyMs)[0] ?? null

    const highestErrorOrg =
      [...activeOrgs]
        .filter((org) => org.errorCount > 0)
        .sort((a, b) => b.errorCount - a.errorCount)[0] ?? null

    return {
      hasActivity: activeOrgs.length > 0,
      top3Share,
      isConcentrated: top3Share >= 65 && activeOrgs.length > 1,
      slowestOp,
      highestErrorOrg,
    }
  }, [report.topOrganizations, report.operationStats])

  const hasActiveFilters =
    search.trim().length > 0 || operationFilter !== "all" || activeOnly || hotspotsOnly

  const handleResetFilters = useCallback(() => {
    setSearch("")
    setOperationFilter("all")
    setActiveOnly(false)
    setHotspotsOnly(false)
    setSortBy("credits")
  }, [])

  const handleToggleExpand = useCallback((key: string) => {
    setExpandedOrgKey((prev) => (prev === key ? null : key))
  }, [])

  const handleExportCsv = useCallback(() => {
    exportAdminUsageReportToCsv(report)
    setExported(true)
    window.setTimeout(() => setExported(false), 2000)
  }, [report])

  return (
    <section
      aria-label="Relatório de Uso por Organização"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <BarChart3 className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Relatório de Uso por Organização
              </h2>
              <span aria-hidden="true" className="text-[#4c615f]">
                ·
              </span>
              <span className="font-mono text-xs tabular-nums text-[#8fa19e]">
                {report.totalOrganizations}{" "}
                {report.totalOrganizations === 1 ? "organização" : "organizações"}
              </span>
              {hotspotCount > 0 && (
                <>
                  <span aria-hidden="true" className="text-[#4c615f]">
                    ·
                  </span>
                  <span className="font-mono text-xs tabular-nums text-amber-300">
                    {hotspotCount} {hotspotCount === 1 ? "hotspot" : "hotspots"}
                  </span>
                </>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Agrupamento executivo de consumo por organização, ranking dos maiores consumidores e
              distribuição dos tipos de operação para identificação de hotspots de recursos.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onNavigateUsers && (
            <button
              type="button"
              onClick={onNavigateUsers}
              className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0"
            >
              Gerenciar Contas
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            aria-label="Export to CSV"
            title="Export to CSV"
            className={`inline-flex h-9 items-center gap-1.5 border px-3 text-xs transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
              exported
                ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300"
                : "border-white/15 bg-[#0c151b] text-[#d4e1de] hover:border-[#6fe4d4] hover:text-white"
            }`}
          >
            {exported ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Download className="h-3.5 w-3.5 shrink-0" />
            )}
            {exported ? "CSV Exportado" : "Exportar CSV"}
          </button>
        </div>
      </div>

      {/* Consolidated Executive KPI Strip */}
      <div className="grid divide-y divide-white/10 border-b border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <div className="p-4">
          <p className="text-xs text-[#718481]">Créditos consumidos</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {report.totalCreditsConsumed.toLocaleString("pt-BR")}
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">
            <span className="font-mono tabular-nums">
              {report.totalOperations.toLocaleString("pt-BR")}
            </span>{" "}
            execuções · erro global{" "}
            <span
              className={`font-mono tabular-nums ${
                report.errorRatePercent > 5 ? "text-red-300" : "text-emerald-300"
              }`}
            >
              {report.errorRatePercent}%
            </span>
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#718481]">Maior consumidor</p>
          <p className="mt-2 truncate text-base font-semibold text-white">
            {topConsumer ? topConsumer.organization : "—"}
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">
            {topConsumer
              ? `${topConsumer.totalCredits.toLocaleString("pt-BR")} créditos (${topConsumer.creditsSharePercent}% do total)`
              : "Sem consumo registrado"}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#718481]">Organizações ativas</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {report.activeOrganizationsCount}
            <span className="ml-1.5 text-xs font-normal text-[#718481]">
              / {report.totalOrganizations}
            </span>
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">Com atividade registrada na plataforma</p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#718481]">Operação mais frequente</p>
          <p className="mt-2 font-mono text-lg font-semibold uppercase text-[#6fe4d4]">
            {topOperation && topOperation.count > 0
              ? OP_SHORT_LABELS[topOperation.operation]
              : "—"}
          </p>
          <p className="mt-1 text-xs text-[#8fa19e]">
            {topOperation && topOperation.count > 0
              ? `${topOperation.count.toLocaleString("pt-BR")} execuções (${topOperation.sharePercent}%)`
              : "Aguardando primeiras execuções"}
          </p>
        </div>
      </div>

      {/* Actionable Resource Hotspots Strip */}
      {resourceHotspots.hasActivity && (
        <div className="grid divide-y divide-white/10 border-b border-white/10 bg-[#0c151b]/55 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <button
            type="button"
            onClick={() => {
              setSearch("")
              setOperationFilter("all")
              setActiveOnly(true)
              setHotspotsOnly(false)
              setSortBy("credits")
            }}
            className="flex items-start gap-2.5 px-5 py-3 text-left transition hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4]"
          >
            <Flame
              className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                resourceHotspots.isConcentrated ? "text-amber-300" : "text-[#6fe4d4]"
              }`}
            />
            <div className="min-w-0">
              <p className="text-[11px] text-[#718481]">Concentração de consumo (Top 3)</p>
              <p className="mt-0.5 text-xs text-white">
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    resourceHotspots.isConcentrated ? "text-amber-200" : "text-[#6fe4d4]"
                  }`}
                >
                  {resourceHotspots.top3Share}%
                </span>{" "}
                <span className="text-[#8fa19e]">dos créditos totais</span>
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={!resourceHotspots.slowestOp}
            onClick={() => {
              if (!resourceHotspots.slowestOp) return
              setOperationFilter(resourceHotspots.slowestOp.operation)
              setSortBy("latency")
              setHotspotsOnly(false)
            }}
            className="flex items-start gap-2.5 px-5 py-3 text-left transition hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] disabled:cursor-default"
          >
            <Gauge className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6fe4d4]" />
            <div className="min-w-0">
              <p className="text-[11px] text-[#718481]">Hotspot de latência por operação</p>
              <p className="mt-0.5 truncate text-xs text-white">
                {resourceHotspots.slowestOp ? (
                  <>
                    <span className="font-mono text-[#6fe4d4]">
                      {OP_SHORT_LABELS[resourceHotspots.slowestOp.operation]}
                    </span>{" "}
                    <span className="font-mono tabular-nums text-[#d4e1de]">
                      ({resourceHotspots.slowestOp.avgLatencyMs}ms média)
                    </span>
                  </>
                ) : (
                  "—"
                )}
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={!resourceHotspots.highestErrorOrg}
            onClick={() => {
              if (!resourceHotspots.highestErrorOrg) return
              const org = resourceHotspots.highestErrorOrg
              setSearch(org.organization)
              setOperationFilter("all")
              setActiveOnly(false)
              setHotspotsOnly(false)
              setSortBy("errors")
              setExpandedOrgKey(`${org.organization}-${org.primaryContactEmail}`)
            }}
            className="flex items-start gap-2.5 px-5 py-3 text-left transition hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] disabled:cursor-default"
          >
            <AlertTriangle
              className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                resourceHotspots.highestErrorOrg ? "text-red-300" : "text-emerald-300"
              }`}
            />
            <div className="min-w-0">
              <p className="text-[11px] text-[#718481]">Hotspot de erros por organização</p>
              <p className="mt-0.5 truncate text-xs text-white">
                {resourceHotspots.highestErrorOrg ? (
                  <>
                    {resourceHotspots.highestErrorOrg.organization}{" "}
                    <span className="font-mono font-semibold tabular-nums text-red-300">
                      ({resourceHotspots.highestErrorOrg.errorCount} erro
                      {resourceHotspots.highestErrorOrg.errorCount === 1 ? "" : "s"})
                    </span>
                  </>
                ) : (
                  <span className="text-emerald-300">Nenhum erro registrado</span>
                )}
              </p>
            </div>
          </button>
        </div>
      )}

      {/* Section 1: Top-Consuming Organizations Table */}
      <div className="border-b border-white/10">
        <div className="flex flex-col gap-3 bg-[#0c151b]/60 px-5 py-3.5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Building2 className="h-4 w-4 text-[#6fe4d4]" />
            <h3 className="text-xs font-semibold text-[#c7d9d6]">
              Maiores Consumidores por Organização
            </h3>
            {operationFilter !== "all" && (
              <button
                type="button"
                onClick={() => setOperationFilter("all")}
                className="inline-flex h-7 items-center gap-1 border border-[#6fe4d4]/40 bg-[#6fe4d4]/10 px-2 font-mono text-[11px] uppercase text-[#6fe4d4] transition hover:bg-[#6fe4d4]/20 whitespace-nowrap shrink-0"
              >
                <Filter className="h-3 w-3 shrink-0" />
                {OP_SHORT_LABELS[operationFilter]}
                <X className="h-3 w-3 shrink-0" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#718481]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar organização ou e-mail..."
                className="h-8 w-full border border-white/15 bg-[#101e25] pl-8 pr-3 text-xs text-white placeholder:text-[#657976] focus-visible:border-[#6fe4d4] focus-visible:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setHotspotsOnly((v) => !v)}
              aria-pressed={hotspotsOnly}
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-xs transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
                hotspotsOnly
                  ? "border-amber-400/50 bg-amber-500/15 font-medium text-amber-200"
                  : "border-white/15 bg-[#101e25] text-[#8fa19e] hover:text-white"
              }`}
            >
              <Flame className="h-3.5 w-3.5 shrink-0" />
              Hotspots ({hotspotCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveOnly((v) => !v)}
              aria-pressed={activeOnly}
              className={`h-8 border px-2.5 text-xs transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
                activeOnly
                  ? "border-[#6fe4d4]/50 bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                  : "border-white/15 bg-[#101e25] text-[#8fa19e] hover:text-white"
              }`}
            >
              Somente ativas
            </button>

            <div className="flex items-center border border-white/15 bg-[#101e25]">
              {(
                [
                  { id: "credits", label: "Créditos" },
                  { id: "operations", label: "Operações" },
                  { id: "latency", label: "Latência" },
                  { id: "errors", label: "Erros" },
                ] as Array<{ id: OrgSortKey; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`h-8 px-2.5 text-xs transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] whitespace-nowrap shrink-0 ${
                    sortBy === opt.id
                      ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                      : "text-[#8fa19e] hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {visibleOrgs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-5 py-10 text-center text-xs text-[#8fa19e]">
            <p>Nenhuma organização encontrada para os filtros selecionados.</p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex h-8 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white whitespace-nowrap shrink-0"
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-y border-white/10 bg-[#0c151b] text-[#718481]">
                  <th className="w-14 px-4 py-3 font-medium">Rank</th>
                  <th className="px-4 py-3 font-medium">Organização</th>
                  <th className="px-4 py-3 font-medium text-right">Créditos</th>
                  <th className="px-4 py-3 font-medium text-right">Operações</th>
                  <th className="px-4 py-3 font-medium">Principal Operação</th>
                  <th className="px-4 py-3 font-medium text-right">Latência Média</th>
                  <th className="px-4 py-3 font-medium text-right">Erros</th>
                  <th className="px-4 py-3 font-medium text-right">Saldo Atual</th>
                  <th className="px-4 py-3 font-medium text-right">Última Atividade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {visibleOrgs.map((org, idx) => {
                  const rowKey = `${org.organization}-${org.primaryContactEmail}`
                  const isExpanded = expandedOrgKey === rowKey
                  const isTopConsumer =
                    idx === 0 &&
                    org.totalCredits > 0 &&
                    sortBy === "credits" &&
                    operationFilter === "all" &&
                    !hotspotsOnly
                  const hotspot = isOrgHotspot(org)
                  const orgErrorRate =
                    org.totalOperations > 0
                      ? Number(((org.errorCount / org.totalOperations) * 100).toFixed(1))
                      : 0
                  const avgCreditsPerOp =
                    org.totalOperations > 0
                      ? Number((org.totalCredits / org.totalOperations).toFixed(2))
                      : 0

                  return (
                    <Fragment key={rowKey}>
                      <tr
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={() => handleToggleExpand(rowKey)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            handleToggleExpand(rowKey)
                          }
                        }}
                        className={`cursor-pointer transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] ${
                          isExpanded ? "bg-white/[0.04]" : "hover:bg-white/[0.02]"
                        }`}
                      >
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div className="flex items-center gap-1.5">
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 text-[#6fe4d4]" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-[#718481]" />
                            )}
                            <span
                              className={
                                isTopConsumer
                                  ? "font-semibold text-amber-300"
                                  : idx < 3 && org.totalCredits > 0
                                    ? "font-semibold text-[#6fe4d4]"
                                    : "text-[#718481]"
                              }
                            >
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <p className="font-medium text-white">{org.organization}</p>
                            {isTopConsumer && (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-300">
                                <Trophy className="h-3 w-3 shrink-0" />
                                Top 1
                              </span>
                            )}
                            {hotspot.isHotspot && (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-200">
                                <Flame className="h-3 w-3 shrink-0 text-amber-300" />
                                {hotspot.reasons[0]}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#718481]">
                            {org.primaryContactEmail} · {org.accountsCount}{" "}
                            {org.accountsCount === 1 ? "conta" : "contas"}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-col items-end">
                            <span className="font-mono font-semibold tabular-nums text-white">
                              {org.totalCredits.toLocaleString("pt-BR")}
                            </span>
                            <div className="mt-1 flex items-center gap-1.5">
                              <div className="h-1 w-16 bg-[#0c151b]">
                                <div
                                  className={`h-full ${
                                    org.creditsSharePercent >= 25 ? "bg-amber-400" : "bg-[#6fe4d4]"
                                  }`}
                                  style={{
                                    width: `${Math.min(100, Math.round(org.creditsSharePercent))}%`,
                                  }}
                                />
                              </div>
                              <span className="font-mono text-[10px] tabular-nums text-[#8fa19e]">
                                {org.creditsSharePercent}%
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <p className="font-mono tabular-nums text-[#d4e1de]">
                            {org.totalOperations.toLocaleString("pt-BR")}
                          </p>
                          <p className="font-mono text-[10px] tabular-nums text-[#718481]">
                            M:{org.operationCounts.mapping} · P:{org.operationCounts.datasheet} · A:
                            {org.operationCounts.aasx} · E:{org.operationCounts.telemetry}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-mono text-[11px] font-medium uppercase ${
                              org.topOperation === "none"
                                ? "text-[#718481]"
                                : OP_TEXT_COLORS[org.topOperation]
                            }`}
                          >
                            {OP_SHORT_LABELS[org.topOperation]}
                          </span>
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums ${
                            org.avgLatencyMs >= 2000 ? "font-semibold text-amber-200" : "text-[#9fb1ae]"
                          }`}
                        >
                          {org.totalOperations > 0 ? `${org.avgLatencyMs}ms` : "—"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span
                            className={`font-mono tabular-nums ${
                              org.errorCount > 0 ? "font-semibold text-red-300" : "text-[#718481]"
                            }`}
                          >
                            {org.errorCount}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#c7d9d6]">
                          {org.remainingCreditsBalance.toLocaleString("pt-BR")}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap text-[#8fa19e]">
                          {org.lastActivityAt
                            ? new Date(org.lastActivityAt).toLocaleString("pt-BR")
                            : "Sem atividade"}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#0c151b]/75">
                          <td colSpan={9} className="px-6 py-4">
                            <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
                              <div>
                                <p className="text-xs font-medium text-[#c7d9d6]">
                                  Detalhamento de operações — {org.organization}
                                </p>
                                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                                  {OPERATION_KEYS.map((opKey) => {
                                    const count = org.operationCounts[opKey] ?? 0
                                    const pct =
                                      org.totalOperations > 0
                                        ? Math.round((count / org.totalOperations) * 100)
                                        : 0
                                    return (
                                      <div
                                        key={opKey}
                                        className="border border-white/10 bg-[#101e25] px-3 py-2"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="truncate text-[11px] text-[#c7d9d6]">
                                            {OP_FULL_LABELS[opKey]}
                                          </span>
                                          <span className="font-mono text-xs font-semibold tabular-nums text-white">
                                            {count.toLocaleString("pt-BR")}
                                          </span>
                                        </div>
                                        <div className="mt-1.5 flex items-center gap-2">
                                          <div className="h-1 flex-1 bg-[#0c151b]">
                                            <div
                                              className={`h-full ${OP_BAR_COLORS[opKey]}`}
                                              style={{ width: `${pct}%` }}
                                            />
                                          </div>
                                          <span className="w-9 text-right font-mono text-[10px] tabular-nums text-[#718481]">
                                            {pct}%
                                          </span>
                                        </div>
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>

                              <div className="border border-white/10 bg-[#101e25] p-3.5">
                                <p className="text-xs font-medium text-[#c7d9d6]">
                                  Indicadores da organização
                                </p>
                                <dl className="mt-3 space-y-2 text-xs">
                                  <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                                    <dt className="text-[#8fa19e]">Média de créditos / operação</dt>
                                    <dd className="font-mono tabular-nums text-white">
                                      {avgCreditsPerOp}
                                    </dd>
                                  </div>
                                  <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                                    <dt className="text-[#8fa19e]">Taxa de erro da organização</dt>
                                    <dd
                                      className={`font-mono tabular-nums ${
                                        orgErrorRate > 5 ? "text-red-300" : "text-emerald-300"
                                      }`}
                                    >
                                      {orgErrorRate}%
                                    </dd>
                                  </div>
                                  <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                                    <dt className="text-[#8fa19e]">Contas vinculadas</dt>
                                    <dd className="font-mono tabular-nums text-white">
                                      {org.accountsCount}
                                    </dd>
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <dt className="text-[#8fa19e]">Saldo restante consolidado</dt>
                                    <dd className="font-mono tabular-nums text-[#6fe4d4]">
                                      {org.remainingCreditsBalance.toLocaleString("pt-BR")} cr
                                    </dd>
                                  </div>
                                </dl>
                                {hotspot.reasons.length > 0 && (
                                  <p className="mt-3 border-t border-white/10 pt-2 text-[11px] text-amber-200">
                                    Sinais de hotspot: {hotspot.reasons.join(" · ")}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#0c151b]/40 px-5 py-2.5 text-[11px] text-[#8fa19e]">
          <span>
            Clique em uma organização para expandir o detalhamento por tipo de operação. Legenda: M
            (Mapping) · P (Datasheet PDF) · A (AASX) · E (Edge Telemetry).
          </span>
          {matchingOrgs.length > 8 && (
            <button
              type="button"
              onClick={() => setShowAllOrgs((v) => !v)}
              className="text-xs font-medium text-[#6fe4d4] transition hover:text-white whitespace-nowrap shrink-0"
            >
              {showAllOrgs ? "Mostrar Top 8" : `Ver todas (${matchingOrgs.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Section 2: Most Frequent Operation Types Table + Visual Share Bar */}
      <div>
        <div className="flex flex-col gap-3 bg-[#0c151b]/60 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#6fe4d4]" />
            <h3 className="text-xs font-semibold text-[#c7d9d6]">
              Tipos de Operação Mais Frequentes
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center border border-white/15 bg-[#101e25]">
              <button
                type="button"
                onClick={() => setOpShareMetric("count")}
                className={`h-7 px-2.5 text-[11px] transition whitespace-nowrap shrink-0 ${
                  opShareMetric === "count"
                    ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                    : "text-[#8fa19e] hover:text-white"
                }`}
              >
                Por execuções
              </button>
              <button
                type="button"
                onClick={() => setOpShareMetric("credits")}
                className={`h-7 px-2.5 text-[11px] transition whitespace-nowrap shrink-0 ${
                  opShareMetric === "credits"
                    ? "bg-[#6fe4d4]/15 font-medium text-[#6fe4d4]"
                    : "text-[#8fa19e] hover:text-white"
                }`}
              >
                Por créditos
              </button>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#718481]">
              Clique na linha para filtrar ·{" "}
              {new Date(report.generatedAt).toLocaleTimeString("pt-BR", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
        </div>

        {/* Proportional Operation Mix Bar */}
        {report.totalOperations > 0 && (
          <div className="border-t border-white/10 bg-[#0c151b]/35 px-5 py-3">
            <div className="flex h-2 w-full overflow-hidden bg-[#0c151b]">
              {sortedOperationStats.map((op) => {
                const pct =
                  opShareMetric === "credits" ? op.creditsSharePercent : op.sharePercent
                if (pct <= 0) return null
                return (
                  <button
                    key={op.operation}
                    type="button"
                    onClick={() =>
                      setOperationFilter((prev) =>
                        prev === op.operation ? "all" : op.operation
                      )
                    }
                    title={`${OP_SHORT_LABELS[op.operation]}: ${pct}%`}
                    style={{ width: `${pct}%` }}
                    className={`h-full transition-opacity ${OP_BAR_COLORS[op.operation]} ${
                      operationFilter !== "all" && operationFilter !== op.operation
                        ? "opacity-35"
                        : "opacity-100"
                    }`}
                  />
                )
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
              {sortedOperationStats.map((op) => {
                const pct =
                  opShareMetric === "credits" ? op.creditsSharePercent : op.sharePercent
                return (
                  <span key={op.operation} className="inline-flex items-center gap-1.5 text-[#9fb1ae]">
                    <span className={`font-mono font-medium ${OP_TEXT_COLORS[op.operation]}`}>
                      {OP_SHORT_LABELS[op.operation]}
                    </span>
                    <span className="font-mono tabular-nums text-[#718481]">{pct}%</span>
                  </span>
                )
              })}
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-y border-white/10 bg-[#0c151b] text-[#718481]">
                <th className="px-4 py-3 font-medium">Tipo de Operação</th>
                <th className="px-4 py-3 font-medium text-right">Execuções</th>
                <th className="px-4 py-3 font-medium text-right">Créditos</th>
                <th className="px-4 py-3 font-medium text-right">Organizações</th>
                <th className="px-4 py-3 font-medium text-right">Latência Média</th>
                <th className="px-4 py-3 font-medium text-right">Encaminh. HITL</th>
                <th className="px-4 py-3 font-medium text-right">Falhas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {sortedOperationStats.map((op) => {
                const isSelected = operationFilter === op.operation
                return (
                  <tr
                    key={op.operation}
                    tabIndex={0}
                    aria-selected={isSelected}
                    onClick={() =>
                      setOperationFilter((prev) => (prev === op.operation ? "all" : op.operation))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        setOperationFilter((prev) =>
                          prev === op.operation ? "all" : op.operation
                        )
                      }
                    }}
                    className={`cursor-pointer transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6fe4d4] ${
                      isSelected ? "bg-[#6fe4d4]/10" : "hover:bg-white/[0.02]"
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-[11px] font-semibold uppercase ${OP_TEXT_COLORS[op.operation]}`}
                        >
                          {OP_SHORT_LABELS[op.operation]}
                        </span>
                        <span aria-hidden="true" className="text-[#4c615f]">
                          ·
                        </span>
                        <span className="font-medium text-white">{op.label}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-col items-end">
                        <span className="font-mono font-semibold tabular-nums text-white">
                          {op.count.toLocaleString("pt-BR")}
                        </span>
                        <div className="mt-1 flex items-center gap-1.5">
                          <div className="h-1 w-16 bg-[#0c151b]">
                            <div
                              className={`h-full ${OP_BAR_COLORS[op.operation]}`}
                              style={{ width: `${Math.min(100, Math.round(op.sharePercent))}%` }}
                            />
                          </div>
                          <span className="font-mono text-[10px] tabular-nums text-[#8fa19e]">
                            {op.sharePercent}%
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <p className="font-mono tabular-nums text-[#d4e1de]">
                        {op.totalCredits.toLocaleString("pt-BR")}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#718481]">
                        {op.creditsSharePercent}% dos créditos
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#c7d9d6]">
                      {op.uniqueOrganizations}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums ${
                        op.avgLatencyMs >= 2000 ? "font-semibold text-amber-200" : "text-[#9fb1ae]"
                      }`}
                    >
                      {op.count > 0 ? `${op.avgLatencyMs}ms` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-200">
                      {op.hitlCount}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`font-mono tabular-nums ${
                          op.errorCount > 0 ? "font-semibold text-red-300" : "text-[#718481]"
                        }`}
                      >
                        {op.errorCount}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}

export default AdminUsageReport
