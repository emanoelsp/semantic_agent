import { NextRequest, NextResponse } from "next/server"
import {
  buildIdtaAASEnvironment,
  generateAasxPackageBuffer,
  type AASEnvironmentV3,
} from "@/lib/aas-v3"
import {
  authenticateRequest,
  consumeQuotaTransactional,
  recordUsageEvent,
  refundQuotaTransactional,
  saveAssetPackage,
} from "@/lib/firebase/admin"
import { quoteBilling } from "@/lib/pricing"
import crypto from "crypto"

// POST /api/export-aasx -> Generates an IEC 63278-1 / IDTA-01005-3-0 `.aasx` binary package
export async function POST(request: NextRequest) {
  const startTime = Date.now()
  let chargedUid: string | undefined
  let chargedCredits = 0
  try {
    const auth = await authenticateRequest(request)
    if (!auth.authenticated || !auth.user) {
      return NextResponse.json({ error: "Autenticação necessária" }, { status: 401 })
    }
    const body = await request.json()
    const { aasEnvironment, assetId, sourceTag, eclassIrdi, targetName, unit, confidence } = body as {
      aasEnvironment?: AASEnvironmentV3
      assetId?: string
      sourceTag?: string
      eclassIrdi?: string
      targetName?: string
      unit?: string
      confidence?: number
    }

    const env: AASEnvironmentV3 =
      aasEnvironment ||
      buildIdtaAASEnvironment({
        assetId: assetId || sourceTag || "IndustrialAsset_01",
        variables: [
          {
            sourceTag: sourceTag || "DB10.W2",
            eclassIrdi: eclassIrdi || "0173-1#02-BAA123#003",
            targetName: targetName || "Linear Velocity",
            unit: unit || "m/s",
            confidence: confidence ?? 0.92,
          },
        ],
      })

    const aasxBuffer = await generateAasxPackageBuffer(env)

    const quote = quoteBilling({
      operation: "aasx",
      dataPoints: Math.max(1, env.conceptDescriptions.length),
    })
    const quota = await consumeQuotaTransactional({
      uid: auth.user.uid,
      creditsToConsume: quote.credits,
    })
    if (!quota.allowed || !quota.profile) {
      const isCapacityBlock = quota.code === "CAPACITY_THRESHOLD_EXCEEDED"
      return NextResponse.json(
        {
          error: quota.reason || "Créditos insuficientes para gerar o pacote AASX",
          code: quota.code || "QUOTA_DEPLETED",
          quote,
          ...(isCapacityBlock ? {} : { topupUrl: "/faturamento" }),
        },
        { status: isCapacityBlock ? 429 : 402 }
      )
    }
    chargedUid = auth.user.uid
    chargedCredits = quote.credits

    const shell = env.assetAdministrationShells[0]
    await saveAssetPackage(
      {
        uid: auth.user.uid,
        assetId: assetId || shell?.idShort || "Asset",
        assetIdShort: shell?.idShort || "Asset",
        globalAssetId: shell?.assetInformation.globalAssetId || "urn:asset:01",
        mappingsCount: env.conceptDescriptions.length,
        aasJson: env,
      },
      aasxBuffer
    )

    await recordUsageEvent({
      uid: auth.user.uid,
      operation: "aasx",
      requestId: crypto.randomUUID(),
      creditsConsumed: chargedCredits,
      inputType: "aasx",
      source: "export-aasx",
      status: "success",
      hitl: false,
      latencyMs: Date.now() - startTime,
    }).catch((error) => {
      console.error("[api/export-aasx] Falha ao registrar usage_events", error)
    })

    const safeFilename = (assetId || sourceTag || "industrial-asset")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 40)

    return new NextResponse(new Uint8Array(aasxBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/asset-administration-shell-package+xml",
        "Content-Disposition": `attachment; filename="${safeFilename}.aasx"`,
        "X-Semantic-Agent-Charged-Credits": String(chargedCredits),
      },
    })
  } catch (err) {
    if (chargedUid && chargedCredits > 0) {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: chargedCredits }).catch(() => {})
    }
    console.error("[api/export-aasx]", err)
    return NextResponse.json(
      { error: "Erro ao empacotar arquivo AASX" },
      { status: 500 }
    )
  }
}
