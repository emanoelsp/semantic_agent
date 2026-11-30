export type BillingOperation = "mapping" | "datasheet" | "telemetry" | "aasx"

export interface BillingQuoteInput {
  operation: BillingOperation
  inputData?: string
  description?: string
  dataPoints?: number
  pdfBytes?: number
  telemetryPoints?: number
  edgeMessages?: number
}

export interface BillingQuote {
  operation: BillingOperation
  credits: number
  priceBRL: number
  creditValueBRL: number
  breakdown: Record<string, number>
  isEstimate: true
}

function envNumber(name: string, fallback: number, min = 0): number {
  const parsed = Number(process.env[name])
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback
}

function clampCredits(value: number): number {
  const min = Math.max(1, Math.floor(envNumber("BILLING_MIN_CHARGE_CREDITS", 1, 1)))
  const max = Math.max(min, Math.floor(envNumber("BILLING_MAX_CHARGE_CREDITS", 10_000, min)))
  return Math.min(max, Math.max(min, Math.ceil(value)))
}

function priceForCredits(credits: number): number {
  const creditValue = envNumber("BILLING_CREDIT_VALUE_BRL", 0.1, 0.0001)
  return Number((credits * creditValue).toFixed(2))
}

export function quoteBilling(input: BillingQuoteInput): BillingQuote {
  const breakdown: Record<string, number> = {}
  let rawCredits = 0

  if (input.operation === "mapping") {
    const base = envNumber("BILLING_MAPPING_BASE_CREDITS", 1, 0)
    const blockChars = Math.max(1, Math.floor(envNumber("BILLING_MAPPING_DESCRIPTION_BLOCK_CHARS", 2_000, 1)))
    const blockCredits = envNumber("BILLING_MAPPING_DESCRIPTION_BLOCK_CREDITS", 1, 0)
    const descriptionChars = (input.description || "").length
    const descriptionBlocks = Math.ceil(descriptionChars / blockChars)

    breakdown.base = base
    breakdown.descriptionBlocks = descriptionBlocks
    breakdown.descriptionCredits = descriptionBlocks * blockCredits
    rawCredits = base + breakdown.descriptionCredits
  }

  if (input.operation === "datasheet") {
    const base = envNumber("BILLING_DATASHEET_BASE_CREDITS", 5, 0)
    const perDataPoint = envNumber("BILLING_DATASHEET_PER_DATAPOINT_CREDITS", 1, 0)
    const perMb = envNumber("BILLING_DATASHEET_PER_MB_CREDITS", 1, 0)
    const dataPoints = Math.max(0, Math.floor(input.dataPoints || 0))
    const pdfMegabytes = Math.ceil(Math.max(0, input.pdfBytes || 0) / (1024 * 1024))

    breakdown.base = base
    breakdown.dataPoints = dataPoints
    breakdown.dataPointCredits = dataPoints * perDataPoint
    breakdown.pdfMegabytes = pdfMegabytes
    breakdown.pdfSizeCredits = pdfMegabytes * perMb
    rawCredits = base + breakdown.dataPointCredits + breakdown.pdfSizeCredits
  }

  if (input.operation === "telemetry") {
    const pointsPerCredit = Math.max(
      1,
      Math.floor(envNumber("BILLING_TELEMETRY_POINTS_PER_CREDIT", 1_000, 1))
    )
    const messagesPerCredit = Math.max(
      1,
      Math.floor(envNumber("BILLING_EDGE_MESSAGES_PER_CREDIT", 1_000, 1))
    )
    const telemetryPoints = Math.max(0, Math.floor(input.telemetryPoints || 0))
    const edgeMessages = Math.max(0, Math.floor(input.edgeMessages || 0))
    const pointCredits = Math.ceil(telemetryPoints / pointsPerCredit)
    const messageCredits = Math.ceil(edgeMessages / messagesPerCredit)

    breakdown.telemetryPoints = telemetryPoints
    breakdown.pointCredits = pointCredits
    breakdown.edgeMessages = edgeMessages
    breakdown.messageCredits = messageCredits
    rawCredits = pointCredits + messageCredits
  }

  if (input.operation === "aasx") {
    const base = envNumber("BILLING_AASX_BASE_CREDITS", 10, 0)
    const perDataPoint = envNumber("BILLING_AASX_PER_DATAPOINT_CREDITS", 1, 0)
    const dataPoints = Math.max(1, Math.floor(input.dataPoints || 1))

    breakdown.base = base
    breakdown.dataPoints = dataPoints
    breakdown.dataPointCredits = dataPoints * perDataPoint
    rawCredits = base + breakdown.dataPointCredits
  }

  // The operation values above are internal cost units. A multiplier of 11x
  // represents 1,000% profit over cost (price = cost + 1,000% of cost).
  // It is deliberately applied in one place so pricing cannot silently ignore
  // the commercial policy configured in the environment.
  const marginMultiplier = envNumber("BILLING_MARGIN_MULTIPLIER", 1, 1)
  const preMarginCredits = rawCredits
  rawCredits = Math.ceil(rawCredits * marginMultiplier)
  breakdown.preMarginCredits = preMarginCredits
  breakdown.marginMultiplier = marginMultiplier
  breakdown.marginCredits = rawCredits

  const credits = clampCredits(rawCredits)
  return {
    operation: input.operation,
    credits,
    priceBRL: priceForCredits(credits),
    creditValueBRL: envNumber("BILLING_CREDIT_VALUE_BRL", 0.1, 0.0001),
    breakdown,
    isEstimate: true,
  }
}

export interface OperationPricingVariable {
  envKey: string
  label: string
  value: number
  unit: string
}

export interface OperationUnitPricing {
  operation: "mapping" | "datasheet" | "aasx"
  label: string
  baseCredits: number
  effectiveBaseCredits: number
  marginMultiplier: number
  creditValueBRL: number
  basePriceFromCreditsBRL: number
  directPriceBRL: number | null
  costCeilingBRL: number | null
  variableRuleSummary: string
  simulatorConfig: {
    primaryLabel: string
    primaryUnit: string
    primaryDefault: number
    primaryStep: number
    primaryMax: number
    primaryBlockSize: number
    primaryBlockCredits: number
    secondaryLabel?: string
    secondaryUnit?: string
    secondaryDefault?: number
    secondaryStep?: number
    secondaryMax?: number
    secondaryUnitCredits?: number
  }
  envBreakdown: OperationPricingVariable[]
}

export interface PricingCatalog {
  currency: string
  priceMode: string
  creditValueBRL: number
  rawCreditValueBRL: number
  marginMultiplier: number
  usdToBrl: number
  minChargeCredits: number
  maxChargeCredits: number
  operations: OperationUnitPricing[]
}

function optionalPositiveEnv(name: string): number | null {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === "") return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/**
 * Returns the server-configured unit pricing breakdown for mapping, datasheet,
 * and aasx operations based strictly on non-secret BILLING_* environment variables.
 */
export function getOperationPricingCatalog(): PricingCatalog {
  const currency = (process.env.BILLING_CURRENCY || "BRL").trim().toUpperCase()
  const priceMode = (process.env.BILLING_PRICE_MODE || "credits").trim()
  const rawCreditValueBRL = envNumber("BILLING_CREDIT_VALUE_BRL", 0.1, 0)
  const creditValueBRL = envNumber("BILLING_CREDIT_VALUE_BRL", 0.1, 0.0001)
  const marginMultiplier = envNumber("BILLING_MARGIN_MULTIPLIER", 1, 1)
  const usdToBrl = envNumber("BILLING_USD_TO_BRL", 5.8, 0.01)
  const minChargeCredits = Math.max(1, Math.floor(envNumber("BILLING_MIN_CHARGE_CREDITS", 1, 1)))
  const maxChargeCredits = Math.max(
    minChargeCredits,
    Math.floor(envNumber("BILLING_MAX_CHARGE_CREDITS", 10_000, minChargeCredits))
  )

  const mappingBase = envNumber("BILLING_MAPPING_BASE_CREDITS", 1, 0)
  const mappingBlockChars = Math.max(
    1,
    Math.floor(envNumber("BILLING_MAPPING_DESCRIPTION_BLOCK_CHARS", 2_000, 1))
  )
  const mappingBlockCredits = envNumber("BILLING_MAPPING_DESCRIPTION_BLOCK_CREDITS", 1, 0)
  const mappingEffectiveBase = clampCredits(Math.ceil(mappingBase * marginMultiplier))
  const mappingDirectPrice = optionalPositiveEnv("BILLING_SEMANTIC_EVENT_BRL")
  const mappingCostCeiling = optionalPositiveEnv("BILLING_SEMANTIC_EVENT_COST_CEILING_BRL")

  const datasheetBase = envNumber("BILLING_DATASHEET_BASE_CREDITS", 5, 0)
  const datasheetPerDataPoint = envNumber("BILLING_DATASHEET_PER_DATAPOINT_CREDITS", 1, 0)
  const datasheetPerMb = envNumber("BILLING_DATASHEET_PER_MB_CREDITS", 1, 0)
  const datasheetEffectiveBase = clampCredits(Math.ceil(datasheetBase * marginMultiplier))
  const datasheetDirectPrice = optionalPositiveEnv("BILLING_DATASHEET_JOB_BRL")
  const datasheetCostCeiling = optionalPositiveEnv("BILLING_DATASHEET_COST_CEILING_BRL")

  const aasxBase = envNumber("BILLING_AASX_BASE_CREDITS", 10, 0)
  const aasxPerDataPoint = envNumber("BILLING_AASX_PER_DATAPOINT_CREDITS", 1, 0)
  const aasxEffectiveBase = clampCredits(Math.ceil((aasxBase + aasxPerDataPoint) * marginMultiplier))
  const aasxDirectPrice = optionalPositiveEnv("BILLING_AASX_DELIVERY_BRL")

  const operations: OperationUnitPricing[] = [
    {
      operation: "mapping",
      label: "Mapping",
      baseCredits: mappingBase,
      effectiveBaseCredits: mappingEffectiveBase,
      marginMultiplier,
      creditValueBRL,
      basePriceFromCreditsBRL: Number((mappingEffectiveBase * creditValueBRL).toFixed(2)),
      directPriceBRL: mappingDirectPrice,
      costCeilingBRL: mappingCostCeiling,
      variableRuleSummary: `+${mappingBlockCredits} cr / ${mappingBlockChars.toLocaleString("pt-BR")} chars`,
      simulatorConfig: {
        primaryLabel: "Caracteres da descrição",
        primaryUnit: "chars",
        primaryDefault: 0,
        primaryStep: 500,
        primaryMax: 10_000,
        primaryBlockSize: mappingBlockChars,
        primaryBlockCredits: mappingBlockCredits,
      },
      envBreakdown: [
        { envKey: "BILLING_MAPPING_BASE_CREDITS", label: "Créditos base", value: mappingBase, unit: "cr" },
        {
          envKey: "BILLING_MAPPING_DESCRIPTION_BLOCK_CHARS",
          label: "Tamanho do bloco de descrição",
          value: mappingBlockChars,
          unit: "chars",
        },
        {
          envKey: "BILLING_MAPPING_DESCRIPTION_BLOCK_CREDITS",
          label: "Adicional por bloco",
          value: mappingBlockCredits,
          unit: "cr/bloco",
        },
        ...(mappingDirectPrice !== null
          ? [
              {
                envKey: "BILLING_SEMANTIC_EVENT_BRL",
                label: "Tarifa de evento avulso",
                value: mappingDirectPrice,
                unit: currency,
              },
            ]
          : []),
        ...(mappingCostCeiling !== null
          ? [
              {
                envKey: "BILLING_SEMANTIC_EVENT_COST_CEILING_BRL",
                label: "Teto de custo operacional",
                value: mappingCostCeiling,
                unit: currency,
              },
            ]
          : []),
      ],
    },
    {
      operation: "datasheet",
      label: "Datasheet",
      baseCredits: datasheetBase,
      effectiveBaseCredits: datasheetEffectiveBase,
      marginMultiplier,
      creditValueBRL,
      basePriceFromCreditsBRL: Number((datasheetEffectiveBase * creditValueBRL).toFixed(2)),
      directPriceBRL: datasheetDirectPrice,
      costCeilingBRL: datasheetCostCeiling,
      variableRuleSummary: `+${datasheetPerDataPoint} cr/variável · +${datasheetPerMb} cr/MB`,
      simulatorConfig: {
        primaryLabel: "Variáveis extraídas",
        primaryUnit: "vars",
        primaryDefault: 5,
        primaryStep: 1,
        primaryMax: 100,
        primaryBlockSize: 1,
        primaryBlockCredits: datasheetPerDataPoint,
        secondaryLabel: "Tamanho do PDF",
        secondaryUnit: "MB",
        secondaryDefault: 2,
        secondaryStep: 1,
        secondaryMax: 20,
        secondaryUnitCredits: datasheetPerMb,
      },
      envBreakdown: [
        { envKey: "BILLING_DATASHEET_BASE_CREDITS", label: "Créditos base", value: datasheetBase, unit: "cr" },
        {
          envKey: "BILLING_DATASHEET_PER_DATAPOINT_CREDITS",
          label: "Por variável extraída",
          value: datasheetPerDataPoint,
          unit: "cr/var",
        },
        {
          envKey: "BILLING_DATASHEET_PER_MB_CREDITS",
          label: "Por megabyte do PDF",
          value: datasheetPerMb,
          unit: "cr/MB",
        },
        ...(datasheetDirectPrice !== null
          ? [
              {
                envKey: "BILLING_DATASHEET_JOB_BRL",
                label: "Tarifa por job PDF",
                value: datasheetDirectPrice,
                unit: currency,
              },
            ]
          : []),
        ...(datasheetCostCeiling !== null
          ? [
              {
                envKey: "BILLING_DATASHEET_COST_CEILING_BRL",
                label: "Teto de custo operacional",
                value: datasheetCostCeiling,
                unit: currency,
              },
            ]
          : []),
      ],
    },
    {
      operation: "aasx",
      label: "AASX",
      baseCredits: aasxBase,
      effectiveBaseCredits: aasxEffectiveBase,
      marginMultiplier,
      creditValueBRL,
      basePriceFromCreditsBRL: Number((aasxEffectiveBase * creditValueBRL).toFixed(2)),
      directPriceBRL: aasxDirectPrice,
      costCeilingBRL: null,
      variableRuleSummary: `+${aasxPerDataPoint} cr / datapoint`,
      simulatorConfig: {
        primaryLabel: "Datapoints no pacote",
        primaryUnit: "pts",
        primaryDefault: 1,
        primaryStep: 1,
        primaryMax: 100,
        primaryBlockSize: 1,
        primaryBlockCredits: aasxPerDataPoint,
      },
      envBreakdown: [
        { envKey: "BILLING_AASX_BASE_CREDITS", label: "Créditos base", value: aasxBase, unit: "cr" },
        {
          envKey: "BILLING_AASX_PER_DATAPOINT_CREDITS",
          label: "Por datapoint no pacote",
          value: aasxPerDataPoint,
          unit: "cr/pt",
        },
        ...(aasxDirectPrice !== null
          ? [
              {
                envKey: "BILLING_AASX_DELIVERY_BRL",
                label: "Tarifa de entrega AASX",
                value: aasxDirectPrice,
                unit: currency,
              },
            ]
          : []),
      ],
    },
  ]

  return {
    currency,
    priceMode,
    creditValueBRL,
    rawCreditValueBRL,
    marginMultiplier,
    usdToBrl,
    minChargeCredits,
    maxChargeCredits,
    operations,
  }
}
