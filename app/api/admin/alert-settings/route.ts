import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  getAdminAlertSettings,
  listAllHitlReviews,
  listAllUsageEvents,
  recordAdminAuditLog,
  saveAdminAlertSettings,
} from "@/lib/firebase/admin"
import {
  isAlertEmailFromConfigured,
  isResendConfigured,
  sendAdminOverloadAlertEmail,
} from "@/lib/email"
import {
  adminAlertSettingsActionSchema,
  adminAlertSettingsSchema,
} from "@/lib/validation"

async function computeCurrentPlatformMetrics() {
  const [usageEvents, hitlReviews] = await Promise.all([
    listAllUsageEvents(500),
    listAllHitlReviews("pending"),
  ])

  const now = new Date()
  const last24hCutoff = now.getTime() - 24 * 60 * 60 * 1000
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`

  let dailyCreditsUsed = 0
  let monthlyCreditsUsed = 0
  let last24hCount = 0
  let last24hErrors = 0
  let latencySum = 0

  for (const evt of usageEvents) {
    const credits = evt.creditsConsumed ?? 0
    const ts = Date.parse(evt.createdAt)
    latencySum += evt.latencyMs || 0

    if (evt.createdAt.startsWith(currentMonthPrefix)) {
      monthlyCreditsUsed += credits
    }
    if (Number.isFinite(ts) && ts >= last24hCutoff) {
      dailyCreditsUsed += credits
      last24hCount += 1
      if (evt.status === "error") {
        last24hErrors += 1
      }
    }
  }

  const avgLatencyMs =
    usageEvents.length > 0 ? Math.round(latencySum / usageEvents.length) : 0
  const errorRatePercent =
    last24hCount > 0 ? Number(((last24hErrors / last24hCount) * 100).toFixed(1)) : 0

  return {
    dailyCreditsUsed,
    monthlyCreditsUsed,
    avgLatencyMs,
    errorRatePercent,
    pendingHitlQueue: hitlReviews.length,
    sampledAt: now.toISOString(),
  }
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const [settings, currentMetrics] = await Promise.all([
    getAdminAlertSettings(),
    computeCurrentPlatformMetrics(),
  ])

  return NextResponse.json({
    settings,
    currentMetrics,
    resendConfigured: isResendConfigured(),
    alertEmailFromConfigured: isAlertEmailFromConfigured(),
  })
}

export async function PUT(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const parsed = adminAlertSettingsSchema.safeParse(
    await request.json().catch(() => null)
  )
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Configurações de alertas inválidas. Verifique os limites e endereços de e-mail.",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    )
  }

  if (parsed.data.enabled && parsed.data.notificationEmails.length === 0) {
    return NextResponse.json(
      {
        error: "Informe ao menos um e-mail administrativo de notificação enquanto os alertas estiverem ativos.",
      },
      { status: 400 }
    )
  }

  const saved = await saveAdminAlertSettings(parsed.data, guard.admin.email)
  const clientIp = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim()
    ?.slice(0, 64)

  await recordAdminAuditLog({
    action: "alert_settings_updated",
    severity: "info",
    actorUid: guard.admin.uid,
    actorEmail: guard.admin.email,
    actorRole: "admin",
    targetLabel: "Infraestrutura & Alertas",
    summary: `Configurações de alertas de sobrecarga atualizadas (${saved.enabled ? "Ativo" : "Pausado"} · limite 24h: ${saved.dailyCreditsCriticalLimit} créd. · ${saved.notificationEmails.length} destinatário(s)).`,
    metadata: {
      enabled: saved.enabled,
      dailyLimit: saved.dailyCreditsCriticalLimit,
      monthlyLimit: saved.monthlyCreditsCriticalLimit,
      maxLatencyMs: saved.maxAvgLatencyMs,
      recipientsCount: saved.notificationEmails.length,
    },
    ...(clientIp ? { ipAddress: clientIp } : {}),
  }).catch(() => undefined)

  return NextResponse.json({
    ok: true,
    settings: saved,
  })
}

export async function POST(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const parsed = adminAlertSettingsActionSchema.safeParse(
    await request.json().catch(() => null)
  )
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ação de teste inválida.", details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const [settings, metrics] = await Promise.all([
    getAdminAlertSettings(),
    computeCurrentPlatformMetrics(),
  ])

  const recipients =
    parsed.data.recipients && parsed.data.recipients.length > 0
      ? parsed.data.recipients
      : settings.notificationEmails

  if (recipients.length === 0) {
    return NextResponse.json(
      { error: "Adicione ao menos um e-mail de notificação antes de disparar avisos." },
      { status: 400 }
    )
  }

  if (parsed.data.action === "evaluate_and_notify") {
    const breaches: string[] = []
    const warnRatio = settings.warningPercent / 100

    if (settings.notifyOnConsumptionOverload) {
      if (metrics.dailyCreditsUsed >= settings.dailyCreditsCriticalLimit) {
        breaches.push(
          `Consumo 24h atingiu limite crítico (${metrics.dailyCreditsUsed}/${settings.dailyCreditsCriticalLimit} créditos).`
        )
      } else if (metrics.dailyCreditsUsed >= settings.dailyCreditsCriticalLimit * warnRatio) {
        breaches.push(
          `Consumo 24h atingiu patamar preventivo (${metrics.dailyCreditsUsed}/${settings.dailyCreditsCriticalLimit} créditos).`
        )
      }

      if (metrics.monthlyCreditsUsed >= settings.monthlyCreditsCriticalLimit) {
        breaches.push(
          `Consumo mensal atingiu limite crítico (${metrics.monthlyCreditsUsed}/${settings.monthlyCreditsCriticalLimit} créditos).`
        )
      } else if (metrics.monthlyCreditsUsed >= settings.monthlyCreditsCriticalLimit * warnRatio) {
        breaches.push(
          `Consumo mensal atingiu patamar preventivo (${metrics.monthlyCreditsUsed}/${settings.monthlyCreditsCriticalLimit} créditos).`
        )
      }
    }

    if (settings.notifyOnLatencyDegradation && metrics.avgLatencyMs > settings.maxAvgLatencyMs) {
      breaches.push(
        `Latência média (${metrics.avgLatencyMs}ms) superou o limite configurado (${settings.maxAvgLatencyMs}ms).`
      )
    }

    if (settings.notifyOnPipelineFailures) {
      if (metrics.errorRatePercent >= settings.maxErrorRatePercent) {
        breaches.push(
          `Taxa de erro em 24h (${metrics.errorRatePercent}%) atingiu/superou o limite (${settings.maxErrorRatePercent}%).`
        )
      }
      if (metrics.pendingHitlQueue >= settings.maxPendingHitlQueue) {
        breaches.push(
          `Fila HITL pendente (${metrics.pendingHitlQueue}) atingiu/superou o limite (${settings.maxPendingHitlQueue}).`
        )
      }
    }

    if (breaches.length === 0) {
      return NextResponse.json({
        ok: true,
        breached: false,
        breaches: [],
        emailStatus: "skipped",
        deliveredTo: [],
      })
    }

    const dispatch = await sendAdminOverloadAlertEmail({
      recipients,
      adminActorEmail: guard.admin.email,
      dailyCreditsUsed: metrics.dailyCreditsUsed,
      dailyCreditsLimit: settings.dailyCreditsCriticalLimit,
      monthlyCreditsUsed: metrics.monthlyCreditsUsed,
      monthlyCreditsLimit: settings.monthlyCreditsCriticalLimit,
      avgLatencyMs: metrics.avgLatencyMs,
      maxAvgLatencyMs: settings.maxAvgLatencyMs,
      errorRatePercent: metrics.errorRatePercent,
      maxErrorRatePercent: settings.maxErrorRatePercent,
      pendingHitlQueue: metrics.pendingHitlQueue,
      maxPendingHitlQueue: settings.maxPendingHitlQueue,
      isTest: false,
    })

    return NextResponse.json({
      ok: dispatch.emailStatus === "sent" || dispatch.emailStatus === "not_configured",
      breached: true,
      breaches,
      emailStatus: dispatch.emailStatus,
      deliveredTo: dispatch.deliveredTo,
      emailProviderId: dispatch.emailProviderId,
      emailError: dispatch.emailError,
    })
  }

  const dispatch = await sendAdminOverloadAlertEmail({
    recipients,
    adminActorEmail: guard.admin.email,
    dailyCreditsUsed: metrics.dailyCreditsUsed,
    dailyCreditsLimit: settings.dailyCreditsCriticalLimit,
    monthlyCreditsUsed: metrics.monthlyCreditsUsed,
    monthlyCreditsLimit: settings.monthlyCreditsCriticalLimit,
    avgLatencyMs: metrics.avgLatencyMs,
    maxAvgLatencyMs: settings.maxAvgLatencyMs,
    errorRatePercent: metrics.errorRatePercent,
    maxErrorRatePercent: settings.maxErrorRatePercent,
    pendingHitlQueue: metrics.pendingHitlQueue,
    maxPendingHitlQueue: settings.maxPendingHitlQueue,
    isTest: true,
  })

  return NextResponse.json({
    ok: dispatch.emailStatus === "sent" || dispatch.emailStatus === "not_configured",
    emailStatus: dispatch.emailStatus,
    deliveredTo: dispatch.deliveredTo,
    emailProviderId: dispatch.emailProviderId,
    emailError: dispatch.emailError,
  })
}
