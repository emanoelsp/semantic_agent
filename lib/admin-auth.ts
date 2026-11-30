import { NextRequest, NextResponse } from "next/server"
import { authenticateRequest, type UserProfile } from "@/lib/firebase/admin"

export interface AdminAuthResult {
  ok: true
  admin: UserProfile
}

export interface AdminAuthFailure {
  ok: false
  response: NextResponse
}

/**
 * Verifies same-origin intent on cookie-authenticated state-changing endpoints
 * to mitigate CSRF attacks.
 */
export function verifySameOriginMutation(request: NextRequest): NextResponse | null {
  const origin = request.headers.get("origin")
  const host = request.headers.get("host")
  if (origin && host) {
    try {
      const originHost = new URL(origin).host
      if (originHost !== host) {
        return NextResponse.json(
          { error: "Origem da requisição não autorizada." },
          { status: 403 }
        )
      }
    } catch {
      return NextResponse.json(
        { error: "Cabeçalho Origin inválido." },
        { status: 403 }
      )
    }
  }
  return null
}

/**
 * Enforces server-side session authentication and admin role authorization.
 */
export async function requireAdmin(
  request: NextRequest
): Promise<AdminAuthResult | AdminAuthFailure> {
  const authResult = await authenticateRequest(request)
  if (!authResult.authenticated || !authResult.user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: authResult.error || "Autenticação obrigatória." },
        { status: authResult.statusCode || 401 }
      ),
    }
  }

  if (authResult.user.status === "suspended") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Conta suspensa." },
        { status: 403 }
      ),
    }
  }

  if (authResult.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Acesso restrito a administradores da plataforma." },
        { status: 403 }
      ),
    }
  }

  return { ok: true, admin: authResult.user }
}
