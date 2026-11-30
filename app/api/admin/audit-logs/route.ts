import { NextRequest, NextResponse } from "next/server"
import { requireAdmin } from "@/lib/admin-auth"
import {
  listAdminAuditLogs,
  type AdminAuditActionType,
} from "@/lib/firebase/admin"

const ALLOWED_ACTIONS = new Set<AdminAuditActionType>([
  "user_suspended",
  "user_reactivated",
  "admin_role_assigned",
  "admin_role_revoked",
  "api_key_rotated",
  "plan_or_credits_updated",
  "payment_approved",
  "hitl_resolved",
  "alert_settings_updated",
  "credit_thresholds_updated",
  "onboarding_validated",
])

const ALLOWED_SEVERITIES = new Set<"critical" | "warning" | "info">([
  "critical",
  "warning",
  "info",
])

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const params = request.nextUrl.searchParams
  const rawPage = Number.parseInt(params.get("page") || "1", 10)
  const rawPageSize = Number.parseInt(params.get("pageSize") || "8", 10)
  const rawAction = (params.get("action") || "all").trim()
  const rawSeverity = (params.get("severity") || "all").trim()
  const rawSearch = (params.get("search") || "").trim().slice(0, 120)

  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize > 0
      ? Math.min(50, Math.max(1, rawPageSize))
      : 8

  const action: AdminAuditActionType | "all" = ALLOWED_ACTIONS.has(
    rawAction as AdminAuditActionType
  )
    ? (rawAction as AdminAuditActionType)
    : "all"

  const severity: "critical" | "warning" | "info" | "all" = ALLOWED_SEVERITIES.has(
    rawSeverity as "critical" | "warning" | "info"
  )
    ? (rawSeverity as "critical" | "warning" | "info")
    : "all"

  const result = await listAdminAuditLogs({
    page,
    pageSize,
    action,
    severity,
    search: rawSearch,
  })

  return NextResponse.json(result)
}
