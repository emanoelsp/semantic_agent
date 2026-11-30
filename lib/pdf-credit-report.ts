import { jsPDF } from "jspdf"
import type { PricingCatalog } from "@/lib/pricing"
import type { MonthlyBudgetConfig } from "@/components/credit-usage-budget"
import type { MonthlyCreditUsage } from "@/components/credit-usage-chart"

export interface CreditReportInput {
  selectedMonth: MonthlyCreditUsage
  windowSeries: MonthlyCreditUsage[]
  monthsCount: number
  totals: {
    accumulated: number
    windowTotal: number
    creditsBalance?: number
  }
  budget: MonthlyBudgetConfig
  pricing: PricingCatalog | null
}

type RGB = [number, number, number]

const COLOR_SLATE_900: RGB = [15, 23, 42]
const COLOR_SLATE_700: RGB = [51, 65, 85]
const COLOR_SLATE_500: RGB = [100, 116, 139]
const COLOR_BORDER: RGB = [226, 232, 240]
const COLOR_SURFACE: RGB = [248, 250, 252]
const COLOR_TEAL: RGB = [13, 148, 136]
const COLOR_AMBER: RGB = [217, 119, 6]
const COLOR_CRIMSON: RGB = [220, 38, 38]

const OP_ROWS: Array<{
  key: "mapping" | "datasheet" | "aasx"
  cumKey: "cumulativeMapping" | "cumulativeDatasheet" | "cumulativeAasx"
  label: string
  description: string
  swatch: RGB
}> = [
  {
    key: "mapping",
    cumKey: "cumulativeMapping",
    label: "Mapping",
    description: "Mapeamento semântico de tags e endpoints",
    swatch: [13, 148, 136],
  },
  {
    key: "datasheet",
    cumKey: "cumulativeDatasheet",
    label: "Datasheet",
    description: "Extração e alinhamento de datasheets PDF",
    swatch: [217, 119, 6],
  },
  {
    key: "aasx",
    cumKey: "cumulativeAasx",
    label: "AASX",
    description: "Empacotamento binário IDTA AASX v3.0",
    swatch: [59, 130, 246],
  },
]

function formatCredits(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value)
}

function formatBRL(value: number, currency = "BRL"): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatShare(part: number, total: number): string {
  if (total <= 0) return "0%"
  return `${Math.round((part / total) * 100)}%`
}

function formatGeneratedAt(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date)
}

export function exportMonthlyCreditReportPDF(input: CreditReportInput): string {
  const { selectedMonth, windowSeries, monthsCount, totals, budget, pricing } = input
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 15
  const contentWidth = pageWidth - margin * 2
  const currency = pricing?.currency ?? "BRL"
  const creditValueBRL = pricing?.creditValueBRL ?? null

  let y = 0

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 18) {
      doc.addPage()
      y = margin
    }
  }

  // ---------------------------------------------------------------------------
  // Header Banner
  // ---------------------------------------------------------------------------
  doc.setFillColor(...COLOR_SLATE_900)
  doc.rect(0, 0, pageWidth, 34, "F")

  doc.setFillColor(111, 228, 212)
  doc.rect(0, 34, pageWidth, 1.2, "F")

  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(15)
  doc.text("Relatório Mensal de Consumo de Créditos", margin, 14)

  doc.setFont("helvetica", "normal")
  doc.setFontSize(9.5)
  doc.setTextColor(203, 213, 225)
  doc.text(
    `Mês de referência: ${selectedMonth.fullLabel} (${selectedMonth.monthKey})`,
    margin,
    21.5
  )
  doc.text(
    `Gerado em ${formatGeneratedAt(new Date())}  ·  Janela analisada: ${monthsCount} meses`,
    margin,
    27.5
  )

  y = 43

  // ---------------------------------------------------------------------------
  // Section 1: Executive Summary Cards
  // ---------------------------------------------------------------------------
  doc.setTextColor(...COLOR_SLATE_900)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text("1. Resumo Executivo do Mês", margin, y)
  y += 5

  const hasBudget = typeof budget.limitCredits === "number" && budget.limitCredits > 0
  const budgetLimit = hasBudget ? budget.limitCredits! : 0
  const budgetPct = hasBudget ? Math.round((selectedMonth.monthlyTotal / budgetLimit) * 100) : 0
  const budgetStatusLabel = !hasBudget
    ? "Sem limite definido"
    : budgetPct >= 100
      ? selectedMonth.monthlyTotal > budgetLimit
        ? "Orçamento excedido"
        : "Limite atingido"
      : budgetPct >= budget.warningThresholdPercent
        ? "Próximo do limite"
        : "Dentro do orçamento"

  const budgetAccent: RGB = !hasBudget
    ? COLOR_SLATE_500
    : budgetPct >= 100
      ? COLOR_CRIMSON
      : budgetPct >= budget.warningThresholdPercent
        ? COLOR_AMBER
        : COLOR_TEAL

  const cardGap = 3.5
  const cardWidth = (contentWidth - cardGap * 3) / 4
  const cardHeight = 23

  const kpiCards: Array<{
    label: string
    value: string
    subtext: string
    accent?: RGB
  }> = [
    {
      label: "Consumo no mês",
      value: `${formatCredits(selectedMonth.monthlyTotal)} cr`,
      subtext:
        creditValueBRL && creditValueBRL > 0
          ? `Est. ${formatBRL(selectedMonth.monthlyTotal * creditValueBRL, currency)}`
          : selectedMonth.fullLabel,
    },
    {
      label: "Acumulado até o mês",
      value: `${formatCredits(selectedMonth.cumulativeTotal)} cr`,
      subtext: `Total histórico: ${formatCredits(totals.accumulated)} cr`,
    },
    {
      label: "Orçamento mensal",
      value: hasBudget ? `${budgetPct}%` : "—",
      subtext: hasBudget
        ? `${formatCredits(selectedMonth.monthlyTotal)} / ${formatCredits(budgetLimit)} cr`
        : "Não configurado",
      accent: budgetAccent,
    },
    {
      label: "Saldo atual",
      value:
        typeof totals.creditsBalance === "number"
          ? `${formatCredits(totals.creditsBalance)} cr`
          : "—",
      subtext: `Janela ${monthsCount}m: ${formatCredits(totals.windowTotal)} cr`,
    },
  ]

  kpiCards.forEach((card, index) => {
    const x = margin + index * (cardWidth + cardGap)
    doc.setFillColor(...COLOR_SURFACE)
    doc.setDrawColor(...COLOR_BORDER)
    doc.setLineWidth(0.3)
    doc.roundedRect(x, y, cardWidth, cardHeight, 1.5, 1.5, "FD")

    doc.setFont("helvetica", "normal")
    doc.setFontSize(7.5)
    doc.setTextColor(...COLOR_SLATE_500)
    doc.text(card.label, x + 3, y + 6)

    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.setTextColor(...(card.accent ?? COLOR_SLATE_900))
    doc.text(card.value, x + 3, y + 14)

    doc.setFont("helvetica", "normal")
    doc.setFontSize(7)
    doc.setTextColor(...COLOR_SLATE_500)
    const subLines = doc.splitTextToSize(card.subtext, cardWidth - 6)
    doc.text(subLines[0] ?? "", x + 3, y + 19.5)
  })

  y += cardHeight + 6

  // Budget status bar when a monthly budget is configured
  if (hasBudget) {
    ensureSpace(18)
    doc.setFillColor(...COLOR_SURFACE)
    doc.setDrawColor(...COLOR_BORDER)
    doc.setLineWidth(0.3)
    doc.roundedRect(margin, y, contentWidth, 14, 1.5, 1.5, "FD")

    doc.setFont("helvetica", "bold")
    doc.setFontSize(8)
    doc.setTextColor(...budgetAccent)
    doc.text(`Status do orçamento: ${budgetStatusLabel}`, margin + 3.5, y + 5.2)

    doc.setFont("helvetica", "normal")
    doc.setTextColor(...COLOR_SLATE_700)
    const remaining = Math.max(0, budgetLimit - selectedMonth.monthlyTotal)
    const exceeded = Math.max(0, selectedMonth.monthlyTotal - budgetLimit)
    const rightSummary =
      exceeded > 0
        ? `Excedido em ${formatCredits(exceeded)} cr (alerta em ${budget.warningThresholdPercent}%)`
        : `Restam ${formatCredits(remaining)} cr (alerta em ${budget.warningThresholdPercent}%)`
    doc.text(rightSummary, margin + contentWidth - 3.5, y + 5.2, { align: "right" })

    const barX = margin + 3.5
    const barY = y + 8.5
    const barW = contentWidth - 7
    const barH = 2.6
    const fillRatio = Math.min(1, Math.max(0, selectedMonth.monthlyTotal / budgetLimit))

    doc.setFillColor(226, 232, 240)
    doc.roundedRect(barX, barY, barW, barH, 1, 1, "F")

    if (fillRatio > 0) {
      doc.setFillColor(...budgetAccent)
      doc.roundedRect(barX, barY, Math.max(2, barW * fillRatio), barH, 1, 1, "F")
    }

    // Threshold marker
    const markerX = barX + barW * (budget.warningThresholdPercent / 100)
    doc.setDrawColor(...COLOR_SLATE_900)
    doc.setLineWidth(0.4)
    doc.line(markerX, barY - 0.6, markerX, barY + barH + 0.6)

    y += 19
  }

  // ---------------------------------------------------------------------------
  // Section 2: Detailed Breakdown by Operation Type
  // ---------------------------------------------------------------------------
  ensureSpace(58)
  doc.setTextColor(...COLOR_SLATE_900)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text(`2. Detalhamento por Tipo de Operação (${selectedMonth.fullLabel})`, margin, y)
  y += 5

  const colOp = margin + 3
  const colMonthCr = margin + 78
  const colShare = margin + 102
  const colCumCr = margin + 130
  const colUnitRef = margin + 154
  const colSubtotal = margin + contentWidth - 3

  // Table Header
  doc.setFillColor(...COLOR_SLATE_900)
  doc.rect(margin, y, contentWidth, 8, "F")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.5)
  doc.setTextColor(255, 255, 255)
  doc.text("Operação", colOp, y + 5.3)
  doc.text("Créditos (Mês)", colMonthCr, y + 5.3, { align: "right" })
  doc.text("Partic.", colShare, y + 5.3, { align: "right" })
  doc.text("Acumulado", colCumCr, y + 5.3, { align: "right" })
  doc.text("Unitário (Ref.)", colUnitRef, y + 5.3, { align: "right" })
  doc.text("Subtotal Est.", colSubtotal, y + 5.3, { align: "right" })
  y += 8

  const pricingByOp = new Map(
    (pricing?.operations ?? []).map((item) => [item.operation, item])
  )

  let estimatedMonthTotalBRL = 0

  OP_ROWS.forEach((op, idx) => {
    const monthCredits = selectedMonth[op.key]
    const cumulativeCredits = selectedMonth[op.cumKey] ?? monthCredits
    const opPricing = pricingByOp.get(op.key)
    const unitRate = opPricing?.creditValueBRL ?? creditValueBRL
    const estBRL = unitRate && unitRate > 0 ? monthCredits * unitRate : null
    if (estBRL !== null) estimatedMonthTotalBRL += estBRL

    const rowHeight = 11
    if (idx % 2 === 1) {
      doc.setFillColor(...COLOR_SURFACE)
      doc.rect(margin, y, contentWidth, rowHeight, "F")
    }
    doc.setDrawColor(...COLOR_BORDER)
    doc.setLineWidth(0.2)
    doc.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight)

    // Color swatch + operation name + description
    doc.setFillColor(...op.swatch)
    doc.rect(colOp, y + 3, 2.5, 2.5, "F")

    doc.setFont("helvetica", "bold")
    doc.setFontSize(8.5)
    doc.setTextColor(...COLOR_SLATE_900)
    doc.text(op.label, colOp + 4.5, y + 5.2)

    doc.setFont("helvetica", "normal")
    doc.setFontSize(6.8)
    doc.setTextColor(...COLOR_SLATE_500)
    doc.text(op.description, colOp + 4.5, y + 9.1)

    // Tabular figures
    doc.setFont("courier", "bold")
    doc.setFontSize(8.5)
    doc.setTextColor(...COLOR_SLATE_900)
    doc.text(`${formatCredits(monthCredits)} cr`, colMonthCr, y + 6.5, { align: "right" })

    doc.setFont("courier", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...COLOR_SLATE_700)
    doc.text(formatShare(monthCredits, selectedMonth.monthlyTotal), colShare, y + 6.5, {
      align: "right",
    })
    doc.text(`${formatCredits(cumulativeCredits)} cr`, colCumCr, y + 6.5, { align: "right" })

    const unitText = opPricing
      ? opPricing.directPriceBRL !== null
        ? formatBRL(opPricing.directPriceBRL, currency)
        : formatBRL(opPricing.basePriceFromCreditsBRL, currency)
      : unitRate && unitRate > 0
        ? `${formatBRL(unitRate, currency)}/cr`
        : "—"
    doc.text(unitText, colUnitRef, y + 6.5, { align: "right" })

    doc.setFont("courier", "bold")
    doc.setTextColor(...COLOR_SLATE_900)
    doc.text(
      estBRL !== null ? formatBRL(estBRL, currency) : "—",
      colSubtotal,
      y + 6.5,
      { align: "right" }
    )

    y += rowHeight
  })

  // Totals Footer Row
  doc.setFillColor(241, 245, 249)
  doc.rect(margin, y, contentWidth, 9, "F")
  doc.setDrawColor(...COLOR_SLATE_700)
  doc.setLineWidth(0.3)
  doc.line(margin, y, margin + contentWidth, y)

  doc.setFont("helvetica", "bold")
  doc.setFontSize(8.5)
  doc.setTextColor(...COLOR_SLATE_900)
  doc.text(`Total em ${selectedMonth.fullLabel}`, colOp, y + 5.8)

  doc.setFont("courier", "bold")
  doc.text(`${formatCredits(selectedMonth.monthlyTotal)} cr`, colMonthCr, y + 5.8, {
    align: "right",
  })
  doc.text(selectedMonth.monthlyTotal > 0 ? "100%" : "0%", colShare, y + 5.8, {
    align: "right",
  })
  doc.text(`${formatCredits(selectedMonth.cumulativeTotal)} cr`, colCumCr, y + 5.8, {
    align: "right",
  })
  doc.text(
    creditValueBRL && creditValueBRL > 0 ? formatBRL(estimatedMonthTotalBRL, currency) : "—",
    colSubtotal,
    y + 5.8,
    { align: "right" }
  )

  y += 15

  // ---------------------------------------------------------------------------
  // Section 3: Pricing Policy & Unit Costs (when pricing catalog is available)
  // ---------------------------------------------------------------------------
  if (pricing && pricing.operations.length > 0) {
    ensureSpace(48)
    doc.setTextColor(...COLOR_SLATE_900)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(11)
    doc.text("3. Política Comercial e Custos Unitários Configurados", margin, y)
    y += 4.8

    doc.setFont("helvetica", "normal")
    doc.setFontSize(7.8)
    doc.setTextColor(...COLOR_SLATE_500)
    doc.text(
      `Moeda: ${pricing.currency}  ·  Valor por crédito: ${formatBRL(pricing.creditValueBRL, currency)}  ·  Multiplicador de margem: ${pricing.marginMultiplier}x  ·  Faixa por cobrança: ${formatCredits(pricing.minChargeCredits)} a ${formatCredits(pricing.maxChargeCredits)} cr`,
      margin,
      y
    )
    y += 4.5

    const pColOp = margin + 3
    const pColBase = margin + 52
    const pColEff = margin + 82
    const pColPrice = margin + 118
    const pColRule = margin + 124

    doc.setFillColor(241, 245, 249)
    doc.rect(margin, y, contentWidth, 7, "F")
    doc.setFont("helvetica", "bold")
    doc.setFontSize(7.5)
    doc.setTextColor(...COLOR_SLATE_700)
    doc.text("Operação", pColOp, y + 4.8)
    doc.text("Base (cr)", pColBase, y + 4.8, { align: "right" })
    doc.text("Efetivo (cr)", pColEff, y + 4.8, { align: "right" })
    doc.text("Tarifa Unit.", pColPrice, y + 4.8, { align: "right" })
    doc.text("Regra Variável", pColRule, y + 4.8)
    y += 7

    pricing.operations.forEach((op) => {
      ensureSpace(9)
      doc.setDrawColor(...COLOR_BORDER)
      doc.setLineWidth(0.2)
      doc.line(margin, y + 7.5, margin + contentWidth, y + 7.5)

      doc.setFont("helvetica", "bold")
      doc.setFontSize(8)
      doc.setTextColor(...COLOR_SLATE_900)
      doc.text(op.label, pColOp, y + 5)

      doc.setFont("courier", "normal")
      doc.setFontSize(8)
      doc.setTextColor(...COLOR_SLATE_700)
      doc.text(`${formatCredits(op.baseCredits)} cr`, pColBase, y + 5, { align: "right" })
      doc.text(`${formatCredits(op.effectiveBaseCredits)} cr`, pColEff, y + 5, { align: "right" })

      const unitPrice =
        op.directPriceBRL !== null
          ? formatBRL(op.directPriceBRL, currency)
          : formatBRL(op.basePriceFromCreditsBRL, currency)
      doc.text(unitPrice, pColPrice, y + 5, { align: "right" })

      doc.setFont("helvetica", "normal")
      doc.setFontSize(7.5)
      doc.setTextColor(...COLOR_SLATE_500)
      const ruleText = doc.splitTextToSize(op.variableRuleSummary, contentWidth - 126)
      doc.text(ruleText[0] ?? "", pColRule, y + 5)

      y += 7.5
    })

    y += 7
  }

  // ---------------------------------------------------------------------------
  // Section 4: Historical Window Comparison Table
  // ---------------------------------------------------------------------------
  if (windowSeries.length > 0) {
    ensureSpace(32)
    doc.setTextColor(...COLOR_SLATE_900)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(11)
    doc.text(
      `${pricing ? "4" : "3"}. Comparativo Histórico da Janela (${monthsCount} meses)`,
      margin,
      y
    )
    y += 5

    const hColMonth = margin + 3
    const hColMap = margin + 72
    const hColDs = margin + 100
    const hColAasx = margin + 126
    const hColTotal = margin + 153
    const hColCum = margin + contentWidth - 3

    doc.setFillColor(...COLOR_SLATE_900)
    doc.rect(margin, y, contentWidth, 7.5, "F")
    doc.setFont("helvetica", "bold")
    doc.setFontSize(7.5)
    doc.setTextColor(255, 255, 255)
    doc.text("Mês", hColMonth, y + 5)
    doc.text("Mapping", hColMap, y + 5, { align: "right" })
    doc.text("Datasheet", hColDs, y + 5, { align: "right" })
    doc.text("AASX", hColAasx, y + 5, { align: "right" })
    doc.text("Total Mês", hColTotal, y + 5, { align: "right" })
    doc.text("Acumulado", hColCum, y + 5, { align: "right" })
    y += 7.5

    windowSeries.forEach((row) => {
      ensureSpace(8)
      const isSelected = row.monthKey === selectedMonth.monthKey
      if (isSelected) {
        doc.setFillColor(236, 253, 245)
        doc.rect(margin, y, contentWidth, 7, "F")
      }
      doc.setDrawColor(...COLOR_BORDER)
      doc.setLineWidth(0.2)
      doc.line(margin, y + 7, margin + contentWidth, y + 7)

      doc.setFont("helvetica", isSelected ? "bold" : "normal")
      doc.setFontSize(8)
      doc.setTextColor(...(isSelected ? COLOR_TEAL : COLOR_SLATE_900))
      doc.text(
        isSelected ? `${row.fullLabel} (selecionado)` : row.fullLabel,
        hColMonth,
        y + 4.8
      )

      doc.setFont("courier", isSelected ? "bold" : "normal")
      doc.setFontSize(8)
      doc.setTextColor(...COLOR_SLATE_700)
      doc.text(formatCredits(row.mapping), hColMap, y + 4.8, { align: "right" })
      doc.text(formatCredits(row.datasheet), hColDs, y + 4.8, { align: "right" })
      doc.text(formatCredits(row.aasx), hColAasx, y + 4.8, { align: "right" })

      doc.setTextColor(...COLOR_SLATE_900)
      doc.text(formatCredits(row.monthlyTotal), hColTotal, y + 4.8, { align: "right" })
      doc.text(formatCredits(row.cumulativeTotal), hColCum, y + 4.8, { align: "right" })

      y += 7
    })
  }

  // ---------------------------------------------------------------------------
  // Page Footer across all pages
  // ---------------------------------------------------------------------------
  const pageCount = doc.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page)
    doc.setDrawColor(...COLOR_BORDER)
    doc.setLineWidth(0.25)
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13)

    doc.setFont("helvetica", "normal")
    doc.setFontSize(7.5)
    doc.setTextColor(...COLOR_SLATE_500)
    doc.text(
      "Semantic Agent — Relatório de Consumo de Créditos",
      margin,
      pageHeight - 8.5
    )
    doc.text(
      `Página ${page} de ${pageCount}`,
      pageWidth - margin,
      pageHeight - 8.5,
      { align: "right" }
    )
  }

  const safeMonthKey = selectedMonth.monthKey.replace(/[^0-9-]/g, "") || "mensal"
  const fileName = `relatorio-consumo-creditos-${safeMonthKey}.pdf`
  doc.save(fileName)
  return fileName
}
