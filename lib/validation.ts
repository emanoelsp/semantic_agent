import { z } from "zod"

const boundedText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value), {
      message: "O texto contém caracteres de controle inválidos.",
    })

export const semanticMappingRequestSchema = z
  .object({
    inputData: boundedText(512),
    inputType: z.enum(["brownfield", "greenfield"]),
    description: boundedText(2000).optional(),
    datatype: z.enum(["BOOL", "INT", "REAL", "DINT", "WORD", "STRING"]).optional(),
    exportFormat: z.enum(["aas", "nodered"]).optional(),
  })
  .strict()

export const billingQuoteSchema = z
  .object({
    operation: z.enum(["mapping", "datasheet", "telemetry", "aasx"]),
    inputData: boundedText(512).optional(),
    description: boundedText(2000).optional(),
    pdfBytes: z.number().int().min(0).max(20 * 1024 * 1024).optional(),
    telemetryPoints: z.number().int().min(0).max(10_000_000).optional(),
    edgeMessages: z.number().int().min(0).max(10_000_000).optional(),
    dataPoints: z.number().int().min(0).max(2000).optional(),
  })
  .strict()

export const hitlDecisionSchema = z
  .object({
    id: boundedText(128),
    decision: z.enum(["approved", "rejected"]),
    finalEclassId: boundedText(128).optional(),
    finalTarget: boundedText(256).optional(),
    finalUnit: boundedText(64).optional(),
  })
  .strict()

export const authRequestSchema = z
  .object({
    action: z.enum(["register", "login", "logout", "rotate_token", "get_token", "claim_admin"]),
    email: z.string().trim().email().max(320).optional(),
    password: z.string().min(8).max(128).optional(),
    displayName: boundedText(120).optional(),
    company: boundedText(160).optional(),
    firebaseIdToken: z.string().trim().min(20).max(8192).optional(),
  })
  .strict()

export const datasheetMetadataSchema = z.object({
  asset_id: boundedText(256),
  manufacturer_name: boundedText(256).optional(),
  product_designation: boundedText(256).optional(),
  serial_number: boundedText(256).optional(),
  year_of_construction: boundedText(16).optional(),
  target_standard: z.literal("ECLASS_14.0"),
  data_points: z
    .array(
      z.object({
        source_tag: boundedText(256),
        description: boundedText(1000),
        data_type: z.enum(["BOOL", "INT", "REAL", "DINT", "WORD", "STRING"]),
        unit: boundedText(64).optional(),
      })
    )
    .min(1)
    .max(2000),
})

export const monthlyBudgetUpdateSchema = z
  .object({
    limitCredits: z.number().int().min(1).max(1_000_000).nullable(),
    warningThresholdPercent: z.number().int().min(50).max(95).optional(),
    emailAlertsEnabled: z.boolean().optional(),
    alertEmail: z.string().trim().email().max(320).nullable().optional(),
    notifyAt80: z.boolean().optional(),
    notifyAt90: z.boolean().optional(),
  })
  .strict()

export const budgetAlertActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("test"),
      recipientEmail: z.string().trim().email().max(320).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("mark_read"),
      alertId: boundedText(160),
    })
    .strict(),
  z
    .object({
      action: z.literal("mark_all_read"),
    })
    .strict(),
])

export const notifyBudgetRequestSchema = z
  .object({
    monthKey: z
      .string()
      .trim()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Formato de mês inválido (use AAAA-MM).")
      .optional(),
    thresholdPercent: z.union([z.literal(80), z.literal(90), z.literal(100)]).optional(),
    recipientEmail: z.string().trim().email().max(320).optional(),
    evaluateThresholds: z.boolean().optional(),
    isTest: z.boolean().optional(),
  })
  .strict()

export const adminUpdateUserSchema = z
  .object({
    uid: boundedText(128),
    role: z.enum(["user", "admin"]).optional(),
    status: z.enum(["active", "suspended"]).optional(),
    plan: z.enum(["unpaid", "pay_as_you_go", "enterprise"]).optional(),
    hasPaidAccess: z.boolean().optional(),
    creditsDelta: z.number().int().min(-100_000).max(1_000_000).optional(),
    edgeQuotaDelta: z.number().int().min(-1_000_000).max(10_000_000).optional(),
    rotateApiKey: z.boolean().optional(),
  })
  .strict()

export const adminApprovePaymentSchema = z
  .object({
    paymentId: boundedText(160),
  })
  .strict()

export const adminAlertSettingsSchema = z
  .object({
    enabled: z.boolean(),
    dailyCreditsCriticalLimit: z.number().int().min(10).max(10_000_000),
    monthlyCreditsCriticalLimit: z.number().int().min(50).max(100_000_000),
    warningPercent: z.number().int().min(50).max(95),
    maxAvgLatencyMs: z.number().int().min(500).max(60_000),
    maxPendingHitlQueue: z.number().int().min(1).max(1000),
    maxErrorRatePercent: z.number().int().min(1).max(100),
    notificationEmails: z.array(z.string().trim().email().max(254)).max(10),
    notifyOnConsumptionOverload: z.boolean(),
    notifyOnLatencyDegradation: z.boolean(),
    notifyOnPipelineFailures: z.boolean(),
  })
  .strict()

export const adminAlertSettingsActionSchema = z
  .object({
    action: z.enum(["send_test", "evaluate_and_notify"]),
    recipients: z.array(z.string().trim().email().max(254)).max(10).optional(),
  })
  .strict()

const planCreditThresholdRuleSchema = z
  .object({
    dailyGlobalLimitCredits: z.number().int().min(0).max(100_000_000),
    monthlyGlobalLimitCredits: z.number().int().min(0).max(1_000_000_000),
    maxCreditsPerAccountMonth: z.number().int().min(0).max(100_000_000),
    maxCreditsPerRequest: z.number().int().min(1).max(1_000_000),
    warningPercent: z.number().int().min(50).max(95),
    enforceHardCap: z.boolean(),
  })
  .strict()
  .refine(
    (rule) =>
      rule.monthlyGlobalLimitCredits === 0 ||
      rule.monthlyGlobalLimitCredits >= rule.dailyGlobalLimitCredits,
    {
      message: "O limite global mensal deve ser 0 (ilimitado) ou maior/igual ao limite diário.",
      path: ["monthlyGlobalLimitCredits"],
    }
  )

export const adminCreditThresholdsSchema = z
  .object({
    contractedInfraMonthlyCapacity: z.number().int().min(100).max(1_000_000_000),
    enforcementEnabled: z.boolean(),
    plans: z
      .object({
        unpaid: planCreditThresholdRuleSchema,
        pay_as_you_go: planCreditThresholdRuleSchema,
        enterprise: planCreditThresholdRuleSchema,
      })
      .strict(),
  })
  .strict()

export type SemanticMappingRequest = z.infer<typeof semanticMappingRequestSchema>
export type MonthlyBudgetUpdateRequest = z.infer<typeof monthlyBudgetUpdateSchema>
export type BudgetAlertActionRequest = z.infer<typeof budgetAlertActionSchema>
export type NotifyBudgetRequest = z.infer<typeof notifyBudgetRequestSchema>
export type AdminUpdateUserRequest = z.infer<typeof adminUpdateUserSchema>
export type AdminAlertSettingsRequest = z.infer<typeof adminAlertSettingsSchema>
export type AdminCreditThresholdsRequest = z.infer<typeof adminCreditThresholdsSchema>
