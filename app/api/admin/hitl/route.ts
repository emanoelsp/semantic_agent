import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  listAllHitlReviews,
  listAllUsers,
  recordAdminAuditLog,
  resolveHitlReviewByAdmin,
} from "@/lib/firebase/admin"
import { hitlDecisionSchema } from "@/lib/validation"

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const rawStatus = request.nextUrl.searchParams.get("status")
  const statusFilter =
    rawStatus === "pending" || rawStatus === "approved" || rawStatus === "rejected"
      ? rawStatus
      : undefined

  const [items, users] = await Promise.all([
    listAllHitlReviews(statusFilter),
    listAllUsers(),
  ])
  const userMap = new Map(users.map((u) => [u.uid, u]))

  return NextResponse.json({
    total: items.length,
    pendingCount: items.filter((i) => i.status === "pending").length,
    items: items.map((item) => {
      const owner = userMap.get(item.uid)
      return {
        ...item,
        userEmail: owner?.email ?? item.uid,
        userCompany: owner?.company ?? "—",
      }
    }),
  })
}

export async function POST(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const parsed = hitlDecisionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payload de decisão HITL inválido.", details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const { id, decision, finalEclassId, finalTarget, finalUnit } = parsed.data
  const updated = await resolveHitlReviewByAdmin({
    id,
    decision,
    finalEclassId,
    finalTarget,
    finalUnit,
    reviewedBy: `Admin (${guard.admin.displayName || guard.admin.email})`,
  })

  if (!updated) {
    return NextResponse.json({ error: "Item HITL não encontrado." }, { status: 404 })
  }

  const clientIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()?.slice(0, 64)
  await recordAdminAuditLog({
    action: "hitl_resolved",
    severity: "info",
    actorUid: guard.admin.uid,
    actorEmail: guard.admin.email,
    actorRole: "admin",
    targetUid: updated.uid,
    targetLabel: updated.sourceTag,
    summary: `Revisão HITL ${updated.id} (${updated.sourceTag}) marcada como ${decision === "approved" ? "aprovada" : "rejeitada"}.`,
    metadata: {
      hitlId: updated.id,
      decision,
      eclassId: updated.finalEclassId || updated.suggestedEclassId,
    },
    ...(clientIp ? { ipAddress: clientIp } : {}),
  }).catch(() => undefined)

  return NextResponse.json({ ok: true, item: updated })
}
