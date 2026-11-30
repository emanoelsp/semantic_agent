"use client"

import { Fragment, memo, useCallback, useMemo, useState } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, SlidersHorizontal } from "lucide-react"
import type { OperationUnitPricing, PricingCatalog } from "@/lib/pricing"

export type UnitCostOperationKey = "mapping" | "datasheet" | "aasx"

interface CreditUnitCostTableProps {
  pricing: PricingCatalog | null
  isLoading?: boolean
  consumedByOperation: Record<UnitCostOperationKey, number>
  visibleOps: Record<UnitCostOperationKey, boolean>
  seriesMode: "cumulative" | "monthly"
  months: 3 | 6 | 12
  showUsageColumns?: boolean
}

type SortField = "label" | "effectiveBaseCredits" | "unitPrice" | "consumed" | "estimatedTotal"

const OPERATION_COLORS: Record<UnitCostOperationKey, string> = {
  mapping: "#6fe4d4",
  datasheet: "#f0c674",
  aasx: "#7aa2f7",
}

function formatCurrency(value: number, currency = "BRL"): string {
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    return `${currency} ${value.toFixed(2)}`
  }
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value)
}

function formatPriceMode(mode: string): string {
  if (mode === "one_time_integration") return "Integração avulsa + créditos"
  if (mode === "credits") return "Baseado em créditos"
  return mode
}

function computeUnitReferenceBRL(item: OperationUnitPricing): number {
  return item.directPriceBRL ?? item.basePriceFromCreditsBRL
}

function simulateOperationCredits(
  item: OperationUnitPricing,
  primaryValue: number,
  secondaryValue: number,
  minCredits: number,
  maxCredits: number
): number {
  const cfg = item.simulatorConfig
  let raw = item.baseCredits

  if (item.operation === "mapping") {
    const blocks = primaryValue > 0 ? Math.ceil(primaryValue / Math.max(1, cfg.primaryBlockSize)) : 0
    raw += blocks * cfg.primaryBlockCredits
  } else if (item.operation === "datasheet") {
    raw += Math.max(0, primaryValue) * cfg.primaryBlockCredits
    raw += Math.max(0, secondaryValue) * (cfg.secondaryUnitCredits ?? 0)
  } else {
    raw += Math.max(1, primaryValue) * cfg.primaryBlockCredits
  }

  const withMargin = Math.ceil(raw * item.marginMultiplier)
  return Math.min(maxCredits, Math.max(minCredits, withMargin))
}

export const CreditUnitCostTable = memo(function CreditUnitCostTable({
  pricing,
  isLoading = false,
  consumedByOperation,
  visibleOps,
  seriesMode,
  months,
  showUsageColumns = true,
}: CreditUnitCostTableProps) {
  const [sortField, setSortField] = useState<SortField>("effectiveBaseCredits")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc")
  const [expandedOp, setExpandedOp] = useState<UnitCostOperationKey | null>(null)
  const [simValues, setSimValues] = useState<
    Record<UnitCostOperationKey, { primary: number; secondary: number }>
  >({
    mapping: { primary: 0, secondary: 0 },
    datasheet: { primary: 5, secondary: 2 },
    aasx: { primary: 1, secondary: 0 },
  })

  const handleSort = useCallback((field: SortField) => {
    setSortField((prevField) => {
      if (prevField === field) {
        setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"))
        return prevField
      }
      setSortDirection(field === "label" ? "asc" : "desc")
      return field
    })
  }, [])

  const handleToggleExpand = useCallback((op: UnitCostOperationKey) => {
    setExpandedOp((current) => (current === op ? null : op))
  }, [])

  const handleSimValueChange = useCallback(
    (op: UnitCostOperationKey, axis: "primary" | "secondary", next: number) => {
      setSimValues((prev) => ({
        ...prev,
        [op]: { ...prev[op], [axis]: next },
      }))
    },
    []
  )

  const rows = useMemo(() => {
    if (!pricing) return []
    const totalConsumed =
      consumedByOperation.mapping + consumedByOperation.datasheet + consumedByOperation.aasx

    const enriched = pricing.operations.map((op) => {
      const consumed = consumedByOperation[op.operation] ?? 0
      const unitPrice = computeUnitReferenceBRL(op)
      // When estimating total spend from consumed credits, convert via active credit value
      // (or proportional to effective base credits when a direct tariff is configured)
      const estimatedTotal =
        op.directPriceBRL !== null && op.effectiveBaseCredits > 0
          ? Number(((consumed / op.effectiveBaseCredits) * op.directPriceBRL).toFixed(2))
          : Number((consumed * op.creditValueBRL).toFixed(2))

      return {
        ...op,
        consumed,
        sharePct: totalConsumed > 0 ? Math.round((consumed / totalConsumed) * 100) : 0,
        unitPrice,
        estimatedTotal,
      }
    })

    return enriched.sort((a, b) => {
      const factor = sortDirection === "asc" ? 1 : -1
      if (sortField === "label") return a.label.localeCompare(b.label) * factor
      return (a[sortField] - b[sortField]) * factor
    })
  }, [pricing, consumedByOperation, sortField, sortDirection])

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, row) => ({
        consumed: acc.consumed + row.consumed,
        estimatedTotal: Number((acc.estimatedTotal + row.estimatedTotal).toFixed(2)),
      }),
      { consumed: 0, estimatedTotal: 0 }
    )
  }, [rows])

  const simulatedByOperation = useMemo(() => {
    const result: Record<
      UnitCostOperationKey,
      { credits: number; creditCostBRL: number }
    > = {
      mapping: { credits: 0, creditCostBRL: 0 },
      datasheet: { credits: 0, creditCostBRL: 0 },
      aasx: { credits: 0, creditCostBRL: 0 },
    }
    if (!pricing) return result

    for (const op of pricing.operations) {
      const sim = simValues[op.operation]
      const credits = simulateOperationCredits(
        op,
        sim.primary,
        sim.secondary,
        pricing.minChargeCredits,
        pricing.maxChargeCredits
      )
      result[op.operation] = {
        credits,
        creditCostBRL: Number((credits * pricing.creditValueBRL).toFixed(2)),
      }
    }
    return result
  }, [pricing, simValues])

  const renderSortIcon = useCallback(
    (field: SortField) => {
      if (sortField !== field) {
        return <ArrowUpDown className="h-3 w-3 text-muted-foreground/60" />
      }
      return sortDirection === "asc" ? (
        <ArrowUp className="h-3 w-3 text-primary" />
      ) : (
        <ArrowDown className="h-3 w-3 text-primary" />
      )
    },
    [sortField, sortDirection]
  )

  if (isLoading && !pricing) {
    return (
      <div className="border-t border-border px-5 py-5">
        <div className="h-4 w-56 animate-pulse rounded bg-secondary" />
        <div className="mt-4 space-y-2.5">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="h-10 w-full animate-pulse rounded bg-secondary/50" />
          ))}
        </div>
      </div>
    )
  }

  if (!pricing) return null

  return (
    <div className="border-t border-border">
      {/* Sub-header */}
      <div className="flex flex-col gap-2 border-b border-border px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-foreground">
            Composição de custos unitários por operação
          </h3>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Regras carregadas das variáveis de ambiente · clique em uma linha para inspecionar e simular
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span>{formatPriceMode(pricing.priceMode)}</span>
          <span aria-hidden="true">·</span>
          <span>
            Margem:{" "}
            <span className="font-mono tabular-nums text-foreground">
              {pricing.marginMultiplier}x
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Ref. crédito:{" "}
            <span className="font-mono tabular-nums text-foreground">
              {formatCurrency(pricing.creditValueBRL, pricing.currency)}
            </span>
          </span>
        </div>
      </div>

      {/* Interactive table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-background/40 text-[11px] font-medium text-muted-foreground">
              <th scope="col" className="py-2.5 pl-5 pr-3">
                <button
                  type="button"
                  onClick={() => handleSort("label")}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap hover:text-foreground"
                >
                  Operação
                  {renderSortIcon("label")}
                </button>
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => handleSort("effectiveBaseCredits")}
                  className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap hover:text-foreground"
                >
                  Créditos base
                  {renderSortIcon("effectiveBaseCredits")}
                </button>
              </th>
              <th scope="col" className="hidden px-3 py-2.5 md:table-cell">
                Regra variável
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => handleSort("unitPrice")}
                  className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap hover:text-foreground"
                >
                  Custo unitário
                  {renderSortIcon("unitPrice")}
                </button>
              </th>
              {showUsageColumns && (
                <>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("consumed")}
                      className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap hover:text-foreground"
                    >
                      {seriesMode === "cumulative" ? "Acumulado" : `Últimos ${months}m`}
                      {renderSortIcon("consumed")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("estimatedTotal")}
                      className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap hover:text-foreground"
                    >
                      Subtotal est.
                      {renderSortIcon("estimatedTotal")}
                    </button>
                  </th>
                </>
              )}
              <th scope="col" className="w-10 py-2.5 pl-2 pr-5 text-right">
                <span className="sr-only">Detalhes</span>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border">
            {rows.map((row) => {
              const isExpanded = expandedOp === row.operation
              const isVisibleInChart = visibleOps[row.operation]
              const sim = simValues[row.operation]
              const simulated = simulatedByOperation[row.operation]
              const simulatedCredits = simulated.credits
              const simulatedCreditCostBRL = simulated.creditCostBRL

              return (
                <Fragment key={row.operation}>
                  <tr
                    onClick={() => handleToggleExpand(row.operation)}
                    className={`cursor-pointer transition-colors hover:bg-secondary/35 ${
                      isExpanded ? "bg-secondary/25" : ""
                    } ${!isVisibleInChart ? "opacity-55" : ""}`}
                  >
                    <td className="py-3 pl-5 pr-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                          style={{ backgroundColor: OPERATION_COLORS[row.operation] }}
                        />
                        <div className="min-w-0">
                          <span className="font-medium text-foreground">{row.label}</span>
                          <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                            {row.operation}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3 text-right font-mono tabular-nums text-foreground">
                      {formatNumber(row.effectiveBaseCredits)} cr
                    </td>

                    <td className="hidden px-3 py-3 text-[11px] text-muted-foreground md:table-cell">
                      {row.variableRuleSummary}
                    </td>

                    <td className="px-3 py-3 text-right">
                      <div className="font-mono font-medium tabular-nums text-foreground">
                        {formatCurrency(row.unitPrice, pricing.currency)}
                      </div>
                      {row.directPriceBRL !== null && (
                        <div className="font-mono text-[10px] tabular-nums text-muted-foreground">
                          {formatCurrency(row.basePriceFromCreditsBRL, pricing.currency)} via créditos
                        </div>
                      )}
                    </td>

                    {showUsageColumns && (
                      <>
                        <td className="px-3 py-3 text-right">
                          <span className="font-mono tabular-nums text-foreground">
                            {formatNumber(row.consumed)} cr
                          </span>
                          <span className="ml-1.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                            ({row.sharePct}%)
                          </span>
                        </td>

                        <td className="px-3 py-3 text-right font-mono font-medium tabular-nums text-foreground">
                          {formatCurrency(row.estimatedTotal, pricing.currency)}
                        </td>
                      </>
                    )}

                    <td className="py-3 pl-2 pr-5 text-right text-muted-foreground">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={
                          isExpanded
                            ? `Recolher detalhes de ${row.label}`
                            : `Expandir detalhes de ${row.label}`
                        }
                        onClick={(e) => {
                          e.stopPropagation()
                          handleToggleExpand(row.operation)
                        }}
                        className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-secondary hover:text-foreground"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </td>
                  </tr>

                  {isExpanded && (
                    <tr className="bg-background/55">
                      <td
                        colSpan={showUsageColumns ? 7 : 5}
                        className="px-5 py-4"
                      >
                        <div className="grid gap-6 lg:grid-cols-2">
                          {/* Left: Exact env variables */}
                          <div>
                            <p className="text-[11px] font-semibold text-foreground">
                              Variáveis de ambiente aplicadas
                            </p>
                            <div className="mt-2.5 divide-y divide-border/70 border-y border-border/70">
                              {row.envBreakdown.map((item) => (
                                <div
                                  key={item.envKey}
                                  className="flex items-center justify-between gap-3 py-2 text-[11px]"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-mono text-foreground">
                                      {item.envKey}
                                    </p>
                                    <p className="text-[10px] text-muted-foreground">
                                      {item.label}
                                    </p>
                                  </div>
                                  <span className="shrink-0 font-mono font-medium tabular-nums text-primary">
                                    {item.unit === pricing.currency
                                      ? formatCurrency(item.value, pricing.currency)
                                      : `${formatNumber(item.value)} ${item.unit}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Right: Interactive unit cost simulator */}
                          <div>
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                              <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
                              <span>Simulador de custo por execução</span>
                            </div>

                            <div className="mt-3 space-y-3">
                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <label
                                    htmlFor={`sim-primary-${row.operation}`}
                                    className="text-muted-foreground"
                                  >
                                    {row.simulatorConfig.primaryLabel}
                                  </label>
                                  <span className="font-mono tabular-nums text-foreground">
                                    {formatNumber(sim.primary)} {row.simulatorConfig.primaryUnit}
                                  </span>
                                </div>
                                <input
                                  id={`sim-primary-${row.operation}`}
                                  type="range"
                                  min={row.operation === "aasx" ? 1 : 0}
                                  max={row.simulatorConfig.primaryMax}
                                  step={row.simulatorConfig.primaryStep}
                                  value={sim.primary}
                                  onChange={(e) =>
                                    handleSimValueChange(
                                      row.operation,
                                      "primary",
                                      Number(e.target.value)
                                    )
                                  }
                                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#6fe4d4]"
                                />
                              </div>

                              {row.simulatorConfig.secondaryLabel && (
                                <div>
                                  <div className="flex items-center justify-between text-[11px]">
                                    <label
                                      htmlFor={`sim-secondary-${row.operation}`}
                                      className="text-muted-foreground"
                                    >
                                      {row.simulatorConfig.secondaryLabel}
                                    </label>
                                    <span className="font-mono tabular-nums text-foreground">
                                      {formatNumber(sim.secondary)}{" "}
                                      {row.simulatorConfig.secondaryUnit}
                                    </span>
                                  </div>
                                  <input
                                    id={`sim-secondary-${row.operation}`}
                                    type="range"
                                    min={1}
                                    max={row.simulatorConfig.secondaryMax ?? 20}
                                    step={row.simulatorConfig.secondaryStep ?? 1}
                                    value={sim.secondary}
                                    onChange={(e) =>
                                      handleSimValueChange(
                                        row.operation,
                                        "secondary",
                                        Number(e.target.value)
                                      )
                                    }
                                    className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#f0c674]"
                                  />
                                </div>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs">
                                <div>
                                  <span className="text-[11px] text-muted-foreground">
                                    Consumo simulado
                                  </span>
                                  <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                                    {formatNumber(simulatedCredits)} créditos
                                  </p>
                                </div>
                                <div className="text-right">
                                  <span className="text-[11px] text-muted-foreground">
                                    Equivalente via créditos
                                  </span>
                                  <p className="font-mono text-sm font-semibold tabular-nums text-primary">
                                    {formatCurrency(simulatedCreditCostBRL, pricing.currency)}
                                  </p>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>

          {showUsageColumns && (
            <tfoot>
              <tr className="border-t border-border bg-background/30 text-xs font-semibold text-foreground">
                <td className="py-3 pl-5 pr-3">Total ({seriesMode === "cumulative" ? "acumulado" : `últimos ${months}m`})</td>
                <td className="px-3 py-3 text-right font-mono text-[11px] font-normal tabular-nums text-muted-foreground">
                  —
                </td>
                <td className="hidden px-3 py-3 md:table-cell" />
                <td className="px-3 py-3 text-right font-mono text-[11px] font-normal tabular-nums text-muted-foreground">
                  —
                </td>
                <td className="px-3 py-3 text-right font-mono tabular-nums">
                  {formatNumber(totals.consumed)} cr
                </td>
                <td className="px-3 py-3 text-right font-mono tabular-nums text-primary">
                  {formatCurrency(totals.estimatedTotal, pricing.currency)}
                </td>
                <td className="py-3 pl-2 pr-5" />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
})
