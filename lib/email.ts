import { Resend } from "resend"

export type BudgetAlertThreshold = 80 | 90 | 100

export interface EmailDispatchResult {
  emailStatus: "sent" | "not_configured" | "failed" | "skipped"
  triggeredThreshold?: BudgetAlertThreshold
  emailProviderId?: string
  emailError?: string
}

export interface SendBudgetAlertParams {
  to: string
  displayName?: string
  monthLabel?: string
  thresholdPercent?: BudgetAlertThreshold
  consumedCredits: number
  limitCredits: number
  usagePercent?: number
  isTest?: boolean
}

const DEFAULT_FROM_ADDRESS = "Semantic Agent <onboarding@resend.dev>"
const EMAIL_ADDRESS_REGEX =
  /^[^\s@<>()[\]\\,;:"\r\n]+@[^\s@<>()[\]\\,;:"\r\n]+\.[^\s@<>()[\]\\,;:"\r\n]+$/

function stripHeaderLineBreaks(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim()
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function formatCredits(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0
  return new Intl.NumberFormat("pt-BR").format(safe)
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim())
}

export function isAlertEmailFromConfigured(): boolean {
  return Boolean(process.env.ALERT_EMAIL_FROM?.trim())
}

export function getAlertEmailFrom(): string {
  const configured = process.env.ALERT_EMAIL_FROM?.trim()
  if (!configured) return DEFAULT_FROM_ADDRESS
  const sanitized = stripHeaderLineBreaks(configured)
  return sanitized || DEFAULT_FROM_ADDRESS
}

export function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey) return null
  return new Resend(apiKey)
}

/**
 * Resolves the highest reached budget alert threshold (80%, 90%, or 100%)
 * from consumed and monthly limit credits. Returns null below 80%.
 */
export function resolveBudgetAlertThreshold(
  consumedCredits: number,
  limitCredits: number
): BudgetAlertThreshold | null {
  if (!Number.isFinite(consumedCredits) || !Number.isFinite(limitCredits) || limitCredits <= 0) {
    return null
  }
  const rawPercent = (Math.max(0, consumedCredits) / limitCredits) * 100
  if (rawPercent >= 100) return 100
  if (rawPercent >= 90) return 90
  if (rawPercent >= 80) return 80
  return null
}

/**
 * Dispatches a monthly credit budget alert email through Resend using
 * server-side `RESEND_API_KEY` and `ALERT_EMAIL_FROM` environment variables
 * whenever usage reaches 80% or 90% (or 100% exceeded) of the configured budget.
 */
export async function sendBudgetAlert(
  params: SendBudgetAlertParams
): Promise<EmailDispatchResult> {
  const sanitizedTo = stripHeaderLineBreaks(params.to || "").toLowerCase()
  if (!sanitizedTo || sanitizedTo.length > 254 || !EMAIL_ADDRESS_REGEX.test(sanitizedTo)) {
    return {
      emailStatus: "skipped",
      emailError: "Endereço de e-mail de destino inválido.",
    }
  }

  const safeConsumedNumber = Number.isFinite(params.consumedCredits)
    ? Math.max(0, params.consumedCredits)
    : 0
  const safeLimitNumber = Number.isFinite(params.limitCredits)
    ? Math.max(0, params.limitCredits)
    : 0
  const rawPercent =
    safeLimitNumber > 0
      ? (safeConsumedNumber / safeLimitNumber) * 100
      : typeof params.usagePercent === "number" && Number.isFinite(params.usagePercent)
        ? Math.max(0, params.usagePercent)
        : 0
  const computedPercent =
    typeof params.usagePercent === "number" && Number.isFinite(params.usagePercent)
      ? Math.max(0, Math.round(params.usagePercent))
      : Math.round(rawPercent)

  const inferredThreshold = resolveBudgetAlertThreshold(safeConsumedNumber, safeLimitNumber)
  const resolvedThreshold: BudgetAlertThreshold | null =
    params.thresholdPercent ?? inferredThreshold ?? (params.isTest ? 80 : null)

  if (!params.isTest && (!resolvedThreshold || rawPercent < resolvedThreshold)) {
    return {
      emailStatus: "skipped",
      emailError: "Consumo atual abaixo do gatilho de alerta configurado (80%/90%).",
    }
  }

  const effectiveThreshold: BudgetAlertThreshold = resolvedThreshold ?? 80

  const resend = getResendClient()
  if (!resend) {
    return {
      emailStatus: "not_configured",
      triggeredThreshold: effectiveThreshold,
    }
  }

  const from = getAlertEmailFrom()
  const isExceeded = effectiveThreshold >= 100
  const isCritical90 = effectiveThreshold === 90
  const severity = isExceeded
    ? "Orçamento Excedido (100%)"
    : isCritical90
      ? "Alerta Crítico (90%)"
      : "Aviso Preventivo (80%)"
  const prefix = params.isTest ? "[Teste] " : ""
  const cleanMonthLabel = stripHeaderLineBreaks(params.monthLabel || "Mês atual")

  const subject = stripHeaderLineBreaks(
    isExceeded
      ? `${prefix}Orçamento mensal excedido (${computedPercent}%) — ${cleanMonthLabel}`
      : isCritical90
        ? `${prefix}Alerta crítico: 90% do orçamento mensal atingido — ${cleanMonthLabel}`
        : `${prefix}Aviso de orçamento: 80% do limite mensal atingido — ${cleanMonthLabel}`
  )

  const safeName = escapeHtml((params.displayName || "Usuário").trim())
  const safeMonth = escapeHtml(cleanMonthLabel)
  const safeConsumed = escapeHtml(formatCredits(safeConsumedNumber))
  const safeLimit = escapeHtml(formatCredits(safeLimitNumber))
  const safePercent = escapeHtml(String(computedPercent))
  const exceededCredits = Math.max(0, safeConsumedNumber - safeLimitNumber)
  const safeExceeded = escapeHtml(formatCredits(exceededCredits))
  const accentColor = effectiveThreshold >= 90 ? "#dc2626" : "#ea580c"

  const introParagraph = params.isTest
    ? "Esta é uma notificação de teste enviada via Resend confirmando que os alertas por e-mail de 80% e 90% do seu orçamento mensal estão ativos."
    : isExceeded
      ? exceededCredits > 0
        ? `O consumo acumulado em <strong>${safeMonth}</strong> ultrapassou o orçamento mensal configurado em <strong>${safeExceeded} créditos</strong> (${safePercent}%).`
        : `O consumo acumulado em <strong>${safeMonth}</strong> atingiu <strong>100%</strong> do orçamento mensal configurado.`
      : isCritical90
        ? `Atenção: o consumo acumulado em <strong>${safeMonth}</strong> atingiu a marca crítica de <strong>90%</strong> do orçamento mensal configurado.`
        : `O consumo acumulado em <strong>${safeMonth}</strong> atingiu a marca preventiva de <strong>80%</strong> do orçamento mensal configurado.`

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 560px; margin: 0 auto; padding: 24px;">
      <div style="border-bottom: 2px solid ${accentColor}; padding-bottom: 12px; margin-bottom: 18px;">
        <p style="margin: 0; font-size: 12px; color: #64748b;">Semantic Agent · Monitoramento de Créditos</p>
        <h2 style="margin: 6px 0 0; font-size: 18px; color: #0f172a;">${escapeHtml(prefix)}${escapeHtml(severity)} — ${safeMonth}</h2>
      </div>
      <p style="font-size: 14px; line-height: 1.6; margin: 0 0 14px;">
        Olá, ${safeName}. ${introParagraph}
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 14px; margin-bottom: 16px;">
        <p style="margin: 0 0 6px; font-size: 13px;"><strong>Consumo no mês:</strong> ${safeConsumed} créditos (${safePercent}%)</p>
        <p style="margin: 0 0 6px; font-size: 13px;"><strong>Limite mensal configurado:</strong> ${safeLimit} créditos</p>
        ${
          exceededCredits > 0
            ? `<p style="margin: 0 0 6px; font-size: 13px; color: #dc2626;"><strong>Créditos acima do limite:</strong> +${safeExceeded} créditos</p>`
            : ""
        }
        <p style="margin: 0; font-size: 13px;"><strong>Gatilho disparado:</strong> ${effectiveThreshold}% do orçamento</p>
      </div>
      <p style="font-size: 12px; color: #64748b; margin: 0;">
        Você pode ajustar o teto mensal ou gerenciar alertas de orçamento diretamente no painel de consumo de créditos.
      </p>
    </div>
  `.trim()

  const text = [
    `${prefix}${severity} — ${cleanMonthLabel}`,
    "",
    params.isTest
      ? "Notificação de teste enviada via Resend confirmando que seus alertas por e-mail de 80% e 90% estão ativos."
      : isExceeded
        ? `Seu consumo em ${cleanMonthLabel} atingiu/excedeu o orçamento mensal (${computedPercent}%).`
        : `Seu consumo em ${cleanMonthLabel} atingiu ${computedPercent}% do limite mensal configurado (gatilho de ${effectiveThreshold}%).`,
    `Consumo no mês: ${formatCredits(safeConsumedNumber)} créditos`,
    `Limite mensal: ${formatCredits(safeLimitNumber)} créditos`,
    ...(exceededCredits > 0 ? [`Excedente: +${formatCredits(exceededCredits)} créditos`] : []),
    `Gatilho: ${effectiveThreshold}%`,
  ].join("\n")

  try {
    const { data, error } = await resend.emails.send({
      from,
      to: [sanitizedTo],
      subject,
      html,
      text,
    })

    if (error) {
      return {
        emailStatus: "failed",
        triggeredThreshold: effectiveThreshold,
        emailError: error.message || "Erro retornado pela API do Resend",
      }
    }

    return {
      emailStatus: "sent",
      triggeredThreshold: effectiveThreshold,
      emailProviderId: data?.id,
    }
  } catch (err) {
    return {
      emailStatus: "failed",
      triggeredThreshold: effectiveThreshold,
      emailError:
        err instanceof Error ? err.message : "Falha de rede ao enviar alerta via Resend",
    }
  }
}

export interface SendAdminOverloadAlertParams {
  recipients: string[]
  adminActorEmail: string
  dailyCreditsUsed: number
  dailyCreditsLimit: number
  monthlyCreditsUsed: number
  monthlyCreditsLimit: number
  avgLatencyMs: number
  maxAvgLatencyMs: number
  errorRatePercent: number
  maxErrorRatePercent: number
  pendingHitlQueue: number
  maxPendingHitlQueue: number
  isTest?: boolean
}

/**
 * Dispatches an infrastructure overload or critical consumption alert email
 * to configured platform administrators via Resend.
 */
export async function sendAdminOverloadAlertEmail(
  params: SendAdminOverloadAlertParams
): Promise<EmailDispatchResult & { deliveredTo: string[] }> {
  const validRecipients = Array.from(
    new Set(
      params.recipients
        .map((r) => stripHeaderLineBreaks(r || "").toLowerCase())
        .filter((r) => r.length > 0 && r.length <= 254 && EMAIL_ADDRESS_REGEX.test(r))
    )
  ).slice(0, 10)

  if (validRecipients.length === 0) {
    return {
      emailStatus: "skipped",
      emailError: "Nenhum endereço de e-mail administrativo válido configurado.",
      deliveredTo: [],
    }
  }

  const resend = getResendClient()
  if (!resend) {
    return {
      emailStatus: "not_configured",
      deliveredTo: [],
    }
  }

  const from = getAlertEmailFrom()
  const prefix = params.isTest ? "[Teste] " : "[URGENTE] "
  const subject = stripHeaderLineBreaks(
    `${prefix}Alerta de Infraestrutura & Consumo Crítico — Semantic Agent Admin`
  )

  const safeActor = escapeHtml(stripHeaderLineBreaks(params.adminActorEmail || "Administrador"))
  const safeDaily = `${escapeHtml(formatCredits(params.dailyCreditsUsed))} / ${escapeHtml(formatCredits(params.dailyCreditsLimit))} créditos`
  const safeMonthly = `${escapeHtml(formatCredits(params.monthlyCreditsUsed))} / ${escapeHtml(formatCredits(params.monthlyCreditsLimit))} créditos`
  const safeLatency = `${Math.round(params.avgLatencyMs)}ms (limite: ${Math.round(params.maxAvgLatencyMs)}ms)`
  const safeErrorRate = `${params.errorRatePercent.toFixed(1)}% (limite: ${params.maxErrorRatePercent}%)`
  const safeHitl = `${params.pendingHitlQueue} pendências (limite: ${params.maxPendingHitlQueue})`

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px;">
      <div style="border-bottom: 2px solid #dc2626; padding-bottom: 12px; margin-bottom: 18px;">
        <p style="margin: 0; font-size: 12px; color: #64748b;">Semantic Agent · Monitoramento Administrativo de Infraestrutura</p>
        <h2 style="margin: 6px 0 0; font-size: 18px; color: #0f172a;">${escapeHtml(prefix)}Aviso de Sobrecarga &amp; Consumo Crítico</h2>
      </div>
      <p style="font-size: 14px; line-height: 1.6; margin: 0 0 14px;">
        ${
          params.isTest
            ? `Este é um disparo de teste solicitado por <strong>${safeActor}</strong> para validar o recebimento de avisos críticos de sobrecarga da infraestrutura.`
            : "O monitoramento administrativo detectou um ou mais indicadores próximos ou acima dos limites críticos configurados na plataforma."
        }
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 14px; margin-bottom: 16px;">
        <p style="margin: 0 0 6px; font-size: 13px;"><strong>Consumo 24h:</strong> ${safeDaily}</p>
        <p style="margin: 0 0 6px; font-size: 13px;"><strong>Consumo Mensal:</strong> ${safeMonthly}</p>
        <p style="margin: 0 0 6px; font-size: 13px;"><strong>Latência Média:</strong> ${escapeHtml(safeLatency)}</p>
        <p style="margin: 0 0 6px; font-size: 13px;"><strong>Taxa de Erro (24h):</strong> ${escapeHtml(safeErrorRate)}</p>
        <p style="margin: 0; font-size: 13px;"><strong>Fila HITL Pendente:</strong> ${escapeHtml(safeHitl)}</p>
      </div>
      <p style="font-size: 12px; color: #64748b; margin: 0;">
        Ajuste os limiares ou destinatários na aba Telemetria &amp; Alertas do Admin Back Office.
      </p>
    </div>
  `.trim()

  const text = [
    `${prefix}Alerta de Infraestrutura & Consumo Crítico — Semantic Agent Admin`,
    "",
    params.isTest
      ? `Disparo de teste solicitado por ${params.adminActorEmail}.`
      : "Indicadores críticos de consumo ou sobrecarga atingiram os limiares configurados.",
    `Consumo 24h: ${formatCredits(params.dailyCreditsUsed)} / ${formatCredits(params.dailyCreditsLimit)} créditos`,
    `Consumo Mensal: ${formatCredits(params.monthlyCreditsUsed)} / ${formatCredits(params.monthlyCreditsLimit)} créditos`,
    `Latência Média: ${Math.round(params.avgLatencyMs)}ms (limite: ${Math.round(params.maxAvgLatencyMs)}ms)`,
    `Taxa de Erro (24h): ${params.errorRatePercent.toFixed(1)}% (limite: ${params.maxErrorRatePercent}%)`,
    `Fila HITL Pendente: ${params.pendingHitlQueue} (limite: ${params.maxPendingHitlQueue})`,
  ].join("\n")

  try {
    const { data, error } = await resend.emails.send({
      from,
      to: validRecipients,
      subject,
      html,
      text,
    })

    if (error) {
      return {
        emailStatus: "failed",
        emailError: error.message || "Erro retornado pela API do Resend",
        deliveredTo: [],
      }
    }

    return {
      emailStatus: "sent",
      emailProviderId: data?.id,
      deliveredTo: validRecipients,
    }
  } catch (err) {
    return {
      emailStatus: "failed",
      emailError:
        err instanceof Error ? err.message : "Falha de rede ao enviar alerta via Resend",
      deliveredTo: [],
    }
  }
}
