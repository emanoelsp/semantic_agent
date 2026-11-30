import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  getUserProfileByUid,
  listAllAssetPackages,
  listAllHitlReviews,
  listAllUsageEvents,
  listAllUsers,
  recordAdminAuditLog,
  rotateEdgeToken,
  updateUserByAdmin,
} from "@/lib/firebase/admin"
import { adminUpdateUserSchema } from "@/lib/validation"

function extractClientIp(request: NextRequest): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for")
  if (!forwarded) return undefined
  const first = forwarded.split(",")[0]?.trim()
  return first ? first.slice(0, 64) : undefined
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const [users, usageEvents, hitlItems, assets] = await Promise.all([
    listAllUsers(),
    listAllUsageEvents(500),
    listAllHitlReviews(),
    listAllAssetPackages(300),
  ])

  const usageCountByUid = new Map<string, number>()
  for (const evt of usageEvents) {
    usageCountByUid.set(evt.uid, (usageCountByUid.get(evt.uid) ?? 0) + 1)
  }

  const pendingHitlByUid = new Map<string, number>()
  for (const item of hitlItems) {
    if (item.status === "pending") {
      pendingHitlByUid.set(item.uid, (pendingHitlByUid.get(item.uid) ?? 0) + 1)
    }
  }

  const assetsByUid = new Map<string, number>()
  for (const asset of assets) {
    assetsByUid.set(asset.uid, (assetsByUid.get(asset.uid) ?? 0) + 1)
  }

  return NextResponse.json({
    total: users.length,
    users: users.map((u) => ({
      ...u,
      usageCount: usageCountByUid.get(u.uid) ?? 0,
      pendingHitlCount: pendingHitlByUid.get(u.uid) ?? 0,
      assetsCount: assetsByUid.get(u.uid) ?? 0,
    })),
  })
}

export async function PATCH(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const parsed = adminUpdateUserSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload de atualização inválido.", details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const {
    uid,
    role,
    status,
    plan,
    hasPaidAccess,
    creditsDelta,
    edgeQuotaDelta,
    rotateApiKey,
  } = parsed.data

  if (uid === guard.admin.uid) {
    if (role === "user") {
      return NextResponse.json(
        { error: "Você não pode remover seu próprio perfil de administrador." },
        { status: 400 }
      )
    }
    if (status === "suspended") {
      return NextResponse.json(
        { error: "Você não pode suspender sua própria conta administrativa." },
        { status: 400 }
      )
    }
  }

  const previousUser = await getUserProfileByUid(uid)
  if (!previousUser) {
    return NextResponse.json({ error: "Usuário não encontrado." }, { status: 404 })
  }

  const updated = await updateUserByAdmin(uid, {
    role,
    status,
    plan,
    hasPaidAccess,
    creditsDelta,
    edgeQuotaDelta,
  })

  if (!updated) {
    return NextResponse.json({ error: "Usuário não encontrado." }, { status: 404 })
  }

  const clientIp = extractClientIp(request)
  const auditPromises: Promise<unknown>[] = []

  if (status && status !== previousUser.status) {
    if (status === "suspended") {
      auditPromises.push(
        recordAdminAuditLog({
          action: "user_suspended",
          severity: "critical",
          actorUid: guard.admin.uid,
          actorEmail: guard.admin.email,
          actorRole: "admin",
          targetUid: updated.uid,
          targetEmail: updated.email,
          targetLabel: updated.displayName,
          summary: `Conta de usuário suspensa: ${updated.email} (${updated.company || "Sem empresa"}).`,
          metadata: {
            previousStatus: previousUser.status ?? "active",
            newStatus: "suspended",
          },
          ...(clientIp ? { ipAddress: clientIp } : {}),
        })
      )
    } else {
      auditPromises.push(
        recordAdminAuditLog({
          action: "user_reactivated",
          severity: "info",
          actorUid: guard.admin.uid,
          actorEmail: guard.admin.email,
          actorRole: "admin",
          targetUid: updated.uid,
          targetEmail: updated.email,
          targetLabel: updated.displayName,
          summary: `Conta de usuário reativada: ${updated.email}.`,
          metadata: {
            previousStatus: previousUser.status ?? "suspended",
            newStatus: "active",
          },
          ...(clientIp ? { ipAddress: clientIp } : {}),
        })
      )
    }
  }

  if (role && role !== previousUser.role) {
    if (role === "admin") {
      auditPromises.push(
        recordAdminAuditLog({
          action: "admin_role_assigned",
          severity: "critical",
          actorUid: guard.admin.uid,
          actorEmail: guard.admin.email,
          actorRole: "admin",
          targetUid: updated.uid,
          targetEmail: updated.email,
          targetLabel: updated.displayName,
          summary: `Privilégio de Administrador atribuído a ${updated.email}.`,
          metadata: {
            previousRole: previousUser.role ?? "user",
            newRole: "admin",
          },
          ...(clientIp ? { ipAddress: clientIp } : {}),
        })
      )
    } else {
      auditPromises.push(
        recordAdminAuditLog({
          action: "admin_role_revoked",
          severity: "warning",
          actorUid: guard.admin.uid,
          actorEmail: guard.admin.email,
          actorRole: "admin",
          targetUid: updated.uid,
          targetEmail: updated.email,
          targetLabel: updated.displayName,
          summary: `Privilégio de Administrador revogado de ${updated.email}.`,
          metadata: {
            previousRole: previousUser.role ?? "admin",
            newRole: "user",
          },
          ...(clientIp ? { ipAddress: clientIp } : {}),
        })
      )
    }
  }

  let rotatedKeyMasked: string | undefined
  if (rotateApiKey) {
    const newToken = await rotateEdgeToken(uid)
    rotatedKeyMasked = `sk_edge_...${newToken.slice(-4)}`
    auditPromises.push(
      recordAdminAuditLog({
        action: "api_key_rotated",
        severity: "warning",
        actorUid: guard.admin.uid,
        actorEmail: guard.admin.email,
        actorRole: "admin",
        targetUid: updated.uid,
        targetEmail: updated.email,
        targetLabel: updated.displayName,
        summary: `Chave de API / Licença Edge rotacionada pelo administrador para ${updated.email} (${rotatedKeyMasked}).`,
        metadata: {
          keyPreview: rotatedKeyMasked,
          initiatedBy: "admin",
        },
        ...(clientIp ? { ipAddress: clientIp } : {}),
      })
    )
  }

  const changedCommercial =
    (plan && plan !== previousUser.plan) ||
    (typeof creditsDelta === "number" && creditsDelta !== 0) ||
    (typeof edgeQuotaDelta === "number" && edgeQuotaDelta !== 0)

  if (changedCommercial) {
    const parts: string[] = []
    if (plan && plan !== previousUser.plan) {
      parts.push(`plano ${previousUser.plan} → ${plan}`)
    }
    if (typeof creditsDelta === "number" && creditsDelta !== 0) {
      parts.push(`créditos ${creditsDelta > 0 ? `+${creditsDelta}` : creditsDelta}`)
    }
    if (typeof edgeQuotaDelta === "number" && edgeQuotaDelta !== 0) {
      parts.push(`edge quota ${edgeQuotaDelta > 0 ? `+${edgeQuotaDelta}` : edgeQuotaDelta}`)
    }

    auditPromises.push(
      recordAdminAuditLog({
        action: "plan_or_credits_updated",
        severity: "info",
        actorUid: guard.admin.uid,
        actorEmail: guard.admin.email,
        actorRole: "admin",
        targetUid: updated.uid,
        targetEmail: updated.email,
        targetLabel: updated.displayName,
        summary: `Ajuste comercial aplicado em ${updated.email}: ${parts.join(", ")}.`,
        metadata: {
          ...(plan ? { plan } : {}),
          ...(creditsDelta ? { creditsDelta } : {}),
          ...(edgeQuotaDelta ? { edgeQuotaDelta } : {}),
        },
        ...(clientIp ? { ipAddress: clientIp } : {}),
      })
    )
  }

  if (auditPromises.length > 0) {
    await Promise.allSettled(auditPromises)
  }

  return NextResponse.json({
    ok: true,
    user: updated,
    ...(rotatedKeyMasked ? { rotatedKeyMasked } : {}),
  })
}
