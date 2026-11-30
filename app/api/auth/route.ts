import { NextRequest, NextResponse } from "next/server"
import {
  registerUserAccount,
  loginUserAccount,
  authenticateRequest,
  rotateEdgeToken,
  publicUser,
  hasAnyAdminUser,
  claimInitialAdmin,
  recordAdminAuditLog,
} from "@/lib/firebase/admin"
import { verifySameOriginMutation } from "@/lib/admin-auth"
import { authRequestSchema } from "@/lib/validation"

// GET /api/auth -> Returns current logged-in user profile, role, and quota/payment status
export async function GET(request: NextRequest) {
  const authResult = await authenticateRequest(request)
  if (!authResult.authenticated || !authResult.user) {
    return NextResponse.json({ authenticated: false, user: null, canClaimAdmin: false }, { status: 200 })
  }
  const anyAdmin = await hasAnyAdminUser()
  return NextResponse.json({
    authenticated: true,
    user: publicUser(authResult.user),
    canClaimAdmin: !anyAdmin,
  })
}

// POST /api/auth -> Register, Login, Logout, Get/Rotate API Key, or Initial Admin Claim
export async function POST(request: NextRequest) {
  try {
    const originErr = verifySameOriginMutation(request)
    if (originErr) return originErr

    const parsed = authRequestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados de autenticação inválidos. Verifique e-mail e senha (mínimo 8 caracteres).", details: parsed.error.flatten() },
        { status: 400 }
      )
    }
    const { action, email, password, displayName, company, firebaseIdToken } = parsed.data

    const isHttps =
      request.nextUrl.protocol === "https:" ||
      request.headers.get("x-forwarded-proto") === "https" ||
      process.env.NODE_ENV === "production"

    if (action === "logout") {
      const res = NextResponse.json({ ok: true })
      res.cookies.set("sa_session", "", {
        httpOnly: true,
        sameSite: isHttps ? "none" : "lax",
        path: "/",
        maxAge: 0,
        secure: isHttps,
        partitioned: isHttps,
      })
      return res
    }

    if (action === "get_token") {
      const authResult = await authenticateRequest(request)
      if (!authResult.authenticated || !authResult.user) {
        return NextResponse.json({ error: "Não autenticado" }, { status: 401 })
      }
      return NextResponse.json({ apiKey: authResult.user.apiKey })
    }

    if (action === "rotate_token") {
      const authResult = await authenticateRequest(request)
      if (!authResult.authenticated || !authResult.user) {
        return NextResponse.json({ error: "Não autenticado" }, { status: 401 })
      }
      const newToken = await rotateEdgeToken(authResult.user.uid)
      const maskedPreview = `sk_edge_...${newToken.slice(-4)}`
      const clientIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()?.slice(0, 64)
      await recordAdminAuditLog({
        action: "api_key_rotated",
        severity: "warning",
        actorUid: authResult.user.uid,
        actorEmail: authResult.user.email,
        actorRole: authResult.user.role === "admin" ? "admin" : "user",
        targetUid: authResult.user.uid,
        targetEmail: authResult.user.email,
        targetLabel: authResult.user.displayName,
        summary: `Rotação de chave de API / Licença Edge executada por ${authResult.user.email} (${maskedPreview}).`,
        metadata: {
          keyPreview: maskedPreview,
          initiatedBy: "self_service",
        },
        ...(clientIp ? { ipAddress: clientIp } : {}),
      }).catch(() => undefined)
      return NextResponse.json({ apiKey: newToken })
    }

    if (action === "claim_admin") {
      const authResult = await authenticateRequest(request)
      if (!authResult.authenticated || !authResult.user) {
        return NextResponse.json({ error: "Não autenticado" }, { status: 401 })
      }
      const updatedUser = await claimInitialAdmin(authResult.user.uid)
      const clientIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()?.slice(0, 64)
      await recordAdminAuditLog({
        action: "admin_role_assigned",
        severity: "critical",
        actorUid: authResult.user.uid,
        actorEmail: authResult.user.email,
        actorRole: "admin",
        targetUid: updatedUser.uid,
        targetEmail: updatedUser.email,
        targetLabel: updatedUser.displayName,
        summary: `Perfil inicial de Administrador reivindicado por ${updatedUser.email}.`,
        metadata: {
          previousRole: "user",
          newRole: "admin",
          source: "initial_admin_claim",
        },
        ...(clientIp ? { ipAddress: clientIp } : {}),
      }).catch(() => undefined)
      return NextResponse.json({ ok: true, user: updatedUser })
    }

    if (action === "register") {
      if (!email || !password || password.length < 8) {
        return NextResponse.json(
          { error: "Informe um e-mail válido e uma senha com pelo menos 8 caracteres." },
          { status: 400 }
        )
      }
      const { user, sessionToken } = await registerUserAccount({
        email,
        password,
        displayName: displayName || email.split("@")[0]!,
        company,
      })
      const anyAdmin = await hasAnyAdminUser()
      const res = NextResponse.json({
        authenticated: true,
        user: publicUser(user),
        canClaimAdmin: !anyAdmin,
      })
      res.cookies.set("sa_session", sessionToken, {
        httpOnly: true,
        sameSite: isHttps ? "none" : "lax",
        path: "/",
        maxAge: 7 * 24 * 60 * 60,
        secure: isHttps,
        partitioned: isHttps,
      })
      return res
    }

    if (action === "login") {
      if (!email && !firebaseIdToken) {
        return NextResponse.json({ error: "Informe e-mail e senha." }, { status: 400 })
      }
      const { user, sessionToken } = await loginUserAccount({
        email: email || "",
        password,
        firebaseIdToken,
      })
      const anyAdmin = await hasAnyAdminUser()
      const res = NextResponse.json({
        authenticated: true,
        user: publicUser(user),
        canClaimAdmin: !anyAdmin,
      })
      res.cookies.set("sa_session", sessionToken, {
        httpOnly: true,
        sameSite: isHttps ? "none" : "lax",
        path: "/",
        maxAge: 7 * 24 * 60 * 60,
        secure: isHttps,
        partitioned: isHttps,
      })
      return res
    }

    return NextResponse.json({ error: "Ação inválida" }, { status: 400 })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro na autenticação"
    return NextResponse.json({ error: msg }, { status: 400 })
  }
}
