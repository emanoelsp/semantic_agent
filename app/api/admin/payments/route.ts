import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  approvePaymentByAdmin,
  listAllPaymentTransactions,
  listAllUsers,
  recordAdminAuditLog,
} from "@/lib/firebase/admin"
import { adminApprovePaymentSchema } from "@/lib/validation"

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const [transactions, users] = await Promise.all([
    listAllPaymentTransactions(),
    listAllUsers(),
  ])
  const userMap = new Map(users.map((u) => [u.uid, u]))

  return NextResponse.json({
    total: transactions.length,
    totalApprovedBRL: transactions
      .filter((t) => t.status === "approved")
      .reduce((sum, t) => sum + t.amountBRL, 0),
    transactions: transactions.map((tx) => {
      const owner = userMap.get(tx.uid)
      return {
        ...tx,
        userEmail: owner?.email ?? tx.uid,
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

  const parsed = adminApprovePaymentSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Informe um paymentId válido.", details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const result = await approvePaymentByAdmin(parsed.data.paymentId)
  if (!result) {
    return NextResponse.json({ error: "Transação não encontrada." }, { status: 404 })
  }

  if (!result.alreadyProcessed) {
    const clientIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()?.slice(0, 64)
    await recordAdminAuditLog({
      action: "payment_approved",
      severity: "warning",
      actorUid: guard.admin.uid,
      actorEmail: guard.admin.email,
      actorRole: "admin",
      targetUid: result.profile.uid,
      targetEmail: result.profile.email,
      targetLabel: result.payment.paymentId,
      summary: `Pagamento ${result.payment.paymentId} (R$ ${result.payment.amountBRL.toFixed(2).replace(".", ",")}) aprovado manualmente para ${result.profile.email}.`,
      metadata: {
        paymentId: result.payment.paymentId,
        amountBRL: result.payment.amountBRL,
        creditsAdded: result.payment.creditsAdded,
      },
      ...(clientIp ? { ipAddress: clientIp } : {}),
    }).catch(() => undefined)
  }

  return NextResponse.json({
    ok: true,
    alreadyProcessed: result.alreadyProcessed,
    payment: result.payment,
    profile: result.profile,
  })
}
