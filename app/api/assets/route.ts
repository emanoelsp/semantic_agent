import { NextRequest, NextResponse } from "next/server"
import { authenticateRequest, listAssetPackages } from "@/lib/firebase/admin"

export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request)
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json(
      { error: auth.error || "Autenticação obrigatória." },
      { status: auth.statusCode || 401 }
    )
  }

  const assets = await listAssetPackages(auth.user.uid)
  return NextResponse.json({
    total: assets.length,
    assets,
  })
}
