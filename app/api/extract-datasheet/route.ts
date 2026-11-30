import { NextRequest, NextResponse } from "next/server"
import { validateIndustrialContext, checkRateLimit } from "@/lib/guardrail"
import {
  extractDatasheetPayloadFromPdf,
  invokeAgentForDatasheetPayload,
  type DatasheetPayload,
} from "@/lib/datasheet-agent"
import { parseToonOrchestrator } from "@/lib/toon-orchestrator-parser"
import { generateAASFromDatasheetMappings } from "@/lib/aas-datasheet"
import { getEclassCandidates } from "@/lib/eclass-fallback"
import {
  type ProcessingResult,
  type ReasoningStep,
  type ToonMapping,
} from "@/lib/mock-data"
import { getInterpretation } from "@/lib/interpretation"
import {
  authenticateRequest,
  consumeQuotaTransactional,
  enqueueHitlReview,
  recordUsageEvent,
  refundQuotaTransactional,
  saveAssetPackage,
} from "@/lib/firebase/admin"
import { generateAasxPackageBuffer } from "@/lib/aas-v3"
import { datasheetMetadataSchema } from "@/lib/validation"
import {
  encodeSseEvent,
  type OrchestratorLogEntry,
  type OrchestratorLogStage,
  type OrchestratorLogStatus,
} from "@/lib/orchestrator-logs"
import {
  mapOrchestratorStatusToSeverity,
  publishSystemLog,
} from "@/lib/system-logs-bus"
import crypto from "crypto"

type DatasheetOutcome =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> }

type EmitLogFn = (event: {
  stage: OrchestratorLogStage
  title: string
  detail: string
  status: OrchestratorLogStatus
  meta?: Record<string, string | number | boolean>
}) => void

async function runDatasheetExtraction(
  request: NextRequest,
  requestId: string,
  startTime: number,
  emitLog: EmitLogFn
): Promise<DatasheetOutcome> {
  let chargedUid: string | undefined

  try {
    emitLog({
      stage: "request",
      title: "Validando arquivo PDF e limite de taxa",
      detail: "Verificando assinatura binária %PDF- e limites de tamanho (máx. 20 MB).",
      status: "running",
    })

    const ip = request.headers.get("x-forwarded-for") || "local-client"
    const rate = checkRateLimit(ip, 15, 60_000)
    if (!rate.allowed) {
      const msg = `Rate limit excedido. Aguarde ${rate.resetInSeconds}s.`
      emitLog({
        stage: "request",
        title: "Limite de taxa excedido",
        detail: msg,
        status: "error",
      })
      return { ok: false, status: 429, body: { error: msg } }
    }

    // Validate the upload before authentication/charging.
    const formData = await request.formData()
    const file = formData.get("file")
    if (!(file instanceof File) || file.type !== "application/pdf") {
      emitLog({
        stage: "request",
        title: "Arquivo inválido",
        detail: "Envie um documento com tipo MIME application/pdf.",
        status: "error",
      })
      return { ok: false, status: 400, body: { error: "Envie um arquivo PDF válido" } }
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    if (buffer.length === 0 || buffer.length > 20 * 1024 * 1024) {
      const errMsg = buffer.length === 0 ? "PDF vazio" : "PDF muito grande (máx. 20 MB)"
      emitLog({
        stage: "request",
        title: "Tamanho de PDF fora do permitido",
        detail: errMsg,
        status: "error",
      })
      return {
        ok: false,
        status: buffer.length === 0 ? 400 : 413,
        body: { error: errMsg },
      }
    }
    if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      emitLog({
        stage: "request",
        title: "Assinatura PDF inválida",
        detail: "O cabeçalho binário do arquivo não corresponde a um PDF válido.",
        status: "error",
      })
      return {
        ok: false,
        status: 400,
        body: { error: "O arquivo não possui uma assinatura PDF válida" },
      }
    }

    const fileSizeKb = Math.max(1, Math.round(buffer.length / 1024))
    emitLog({
      stage: "request",
      title: "Datasheet PDF validado",
      detail: `Documento "${file.name}" (${fileSizeKb} KB) aceito para extração.`,
      status: "success",
      meta: { tamanhoKB: fileSizeKb },
    })

    // 1. Authenticate & Enforce Paid Access (2 credits per full PDF datasheet extraction)
    emitLog({
      stage: "auth",
      title: "Autenticando conta e reservando 2 créditos",
      detail: "Validando sessão e saldo disponível para extração completa de datasheet.",
      status: "running",
    })

    const auth = await authenticateRequest(request)
    if (!auth.authenticated || !auth.user) {
      const msg = "Autenticação obrigatória. Crie sua conta e faça login para extrair datasheets."
      emitLog({
        stage: "auth",
        title: "Autenticação obrigatória",
        detail: msg,
        status: "error",
      })
      return { ok: false, status: 401, body: { error: msg, code: "AUTH_REQUIRED" } }
    }

    const quotaCheck = await consumeQuotaTransactional({
      uid: auth.user.uid,
      creditsToConsume: 2,
    })

    if (!quotaCheck.allowed || !quotaCheck.profile) {
      const isCapacityBlock = quotaCheck.code === "CAPACITY_THRESHOLD_EXCEEDED"
      const msg =
        quotaCheck.reason ||
        "Pagamento necessário: A extração automática de Datasheet PDF consome 2 créditos. Ative o Pay-as-you-go via Mercado Pago."
      emitLog({
        stage: "auth",
        title: isCapacityBlock
          ? "Limite de capacidade da infraestrutura atingido"
          : "Saldo insuficiente para extração",
        detail: msg,
        status: "error",
      })
      return {
        ok: false,
        status: isCapacityBlock ? 429 : 402,
        body: {
          error: msg,
          code: quotaCheck.code || "PAYMENT_REQUIRED",
          ...(isCapacityBlock ? {} : { topupUrl: "/faturamento" }),
        },
      }
    }
    chargedUid = auth.user.uid

    emitLog({
      stage: "auth",
      title: "Sessão autenticada e 2 créditos reservados",
      detail: `Saldo atualizado para ${quotaCheck.profile.creditsBalance} créditos.`,
      status: "success",
      meta: {
        creditosDebitados: 2,
        saldoRestante: quotaCheck.profile.creditsBalance,
      },
    })

    const pdfBase64 = buffer.toString("base64")

    let payload: DatasheetPayload
    let toonOutput: string

    const allowDemoFallback =
      process.env.NODE_ENV !== "production" && process.env.ALLOW_DEMO_FALLBACK !== "false"
    let processingSource: "llm" | "rag" | "fallback" = "llm"

    if (process.env.GEMINI_API_KEY) {
      try {
        emitLog({
          stage: "llm",
          title: "Extraindo metadados e variáveis do PDF (Gemini)",
          detail: "Analisando tabelas técnicas, fabricante e lista de sinais do datasheet.",
          status: "running",
        })
        payload = await extractDatasheetPayloadFromPdf(pdfBase64)
        payload = datasheetMetadataSchema.parse(payload)
        emitLog({
          stage: "llm",
          title: "Estrutura técnica extraída do datasheet",
          detail: `Ativo "${payload.asset_id}" identificado com ${payload.data_points.length} variáveis.`,
          status: "success",
          meta: {
            ativo: payload.asset_id,
            variaveis: payload.data_points.length,
          },
        })

        emitLog({
          stage: "rag",
          title: "Alinhando variáveis em lote ao padrão ECLASS 14.0",
          detail: `Mapeando ${payload.data_points.length} sinais extraídos para protocolo TOON.`,
          status: "running",
        })
        toonOutput = await invokeAgentForDatasheetPayload(payload)
        emitLog({
          stage: "rag",
          title: "Alinhamento semântico em lote concluído",
          detail: "Mapeamentos TOON gerados para as variáveis do datasheet.",
          status: "success",
        })
      } catch (extractErr) {
        if (allowDemoFallback) {
          payload = {
            asset_id:
              file.name.replace(/\.pdf$/i, "").replace(/[^a-zA-Z0-9_-]/g, "_") || "industrial_asset",
            manufacturer_name: "Unknown manufacturer",
            product_designation: file.name.replace(/\.pdf$/i, ""),
            target_standard: "ECLASS_14.0",
            data_points: [
              {
                source_tag: "UNKNOWN_01",
                description: "Industrial variable requiring engineering review",
                data_type: "REAL",
                unit: "unitless",
              },
            ],
          }
          toonOutput = "⟨MAP_START⟩⟨SRC:UNKNOWN_01⟩⟨TGT:UNKNOWN⟩⟨CONF:0.50⟩⟨MAP_END⟩"
          processingSource = "fallback"
          emitLog({
            stage: "llm",
            title: "Fallback estruturado aplicado na extração",
            detail: "Extração via Gemini indisponível; estrutura mínima de desenvolvimento utilizada.",
            status: "warning",
          })
        } else {
          await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 2 })
          chargedUid = undefined
          const msg = extractErr instanceof Error ? extractErr.message : "Falha ao extrair payload"
          emitLog({
            stage: "llm",
            title: "Erro na extração do datasheet",
            detail: `${msg} (2 créditos estornados).`,
            status: "error",
          })
          return { ok: false, status: 502, body: { error: msg, code: "EXTRACT_ERROR" } }
        }
      }
    } else if (allowDemoFallback) {
      // Structured industrial fallback when testing locally before GEMINI_API_KEY is added
      payload = {
        asset_id:
          file.name.replace(/\.pdf$/i, "").replace(/[^a-zA-Z0-9_-]/g, "_") ||
          "Siemens_S7_1500_Station01",
        manufacturer_name: "Siemens AG / Industrial Automation",
        product_designation: file.name.replace(/\.pdf$/i, ""),
        serial_number: "SN-IND40-2026",
        year_of_construction: "2026",
        target_standard: "ECLASS_14.0",
        data_points: [
          { source_tag: "I1", description: "Phototransistor light barrier sensor", data_type: "BOOL", unit: "boolean" },
          { source_tag: "I2", description: "Limit switch end position", data_type: "BOOL", unit: "boolean" },
          { source_tag: "Q1", description: "Conveyor drive motor forward actuation", data_type: "BOOL", unit: "boolean" },
          { source_tag: "DB10.W2", description: "Linear conveyor belt velocity", data_type: "REAL", unit: "m/s" },
          { source_tag: "Mtr_Tmp_01", description: "Main spindle bearing temperature", data_type: "REAL", unit: "degC" },
        ],
      }
      toonOutput =
        "⟨MAP_START⟩⟨SRC:I1⟩⟨TGT:ECLASS:0173-1#02-BAA014#002⟩⟨CONF:0.95⟩⟨MAP_END⟩" +
        "⟨MAP_START⟩⟨SRC:I2⟩⟨TGT:ECLASS:0173-1#02-BAA283#002⟩⟨CONF:0.93⟩⟨MAP_END⟩" +
        "⟨MAP_START⟩⟨SRC:Q1⟩⟨TGT:ECLASS:0173-1#02-BAB014#005⟩⟨CONF:0.96⟩⟨MAP_END⟩" +
        "⟨MAP_START⟩⟨SRC:DB10.W2⟩⟨TGT:ECLASS:0173-1#02-BAA123#003⟩⟨CONF:0.92⟩⟨MAP_END⟩" +
        "⟨MAP_START⟩⟨SRC:Mtr_Tmp_01⟩⟨TGT:ECLASS:0173-1#02-AAB713#005⟩⟨CONF:0.94⟩⟨MAP_END⟩" +
        "⟨ACTION:GENERATE_NODE_RED⟩"
      processingSource = "fallback"
      emitLog({
        stage: "llm",
        title: "Extração via fallback local de demonstração",
        detail: `GEMINI_API_KEY ausente; ativo "${payload.asset_id}" simulado com ${payload.data_points.length} sinais.`,
        status: "warning",
      })
    } else {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 2 })
      chargedUid = undefined
      emitLog({
        stage: "llm",
        title: "Motor Gemini não configurado",
        detail: "2 créditos estornados automaticamente devido à ausência de GEMINI_API_KEY.",
        status: "error",
      })
      return {
        ok: false,
        status: 503,
        body: { error: "Motor Gemini não configurado", code: "GEMINI_API_KEY_MISSING" },
      }
    }

    emitLog({
      stage: "guardrail",
      title: "Validando escopo industrial das variáveis extraídas",
      detail: `Inspecionando ${payload.data_points.length} variáveis no guardrail OT/IT.`,
      status: "running",
    })

    const sampleText = payload.data_points
      .map((dp) => `${dp.source_tag} ${dp.description}`)
      .join(" ")
    const guardrailResult = validateIndustrialContext({ inputData: sampleText })
    if (!guardrailResult.valid) {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 2 })
      chargedUid = undefined
      const reason = guardrailResult.reason ?? "Conteúdo fora do escopo industrial"
      emitLog({
        stage: "guardrail",
        title: "Datasheet rejeitado pelo Guardrail",
        detail: `${reason} (2 créditos estornados).`,
        status: "error",
      })
      return { ok: false, status: 400, body: { error: reason } }
    }

    emitLog({
      stage: "guardrail",
      title: "Escopo industrial confirmado",
      detail: "Todas as variáveis extraídas pertencem ao domínio OT/IT.",
      status: "success",
    })

    emitLog({
      stage: "parser",
      title: "Interpretando mapeamentos TOON do datasheet",
      detail: "Consolidando tags, unidades e tipos de dados extraídos.",
      status: "running",
    })

    const parsed = parseToonOrchestrator(toonOutput)
    if (parsed.mappings.length === 0) {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 2 })
      chargedUid = undefined
      emitLog({
        stage: "parser",
        title: "Nenhum mapeamento TOON válido",
        detail: "Falha no parser TOON; 2 créditos estornados automaticamente.",
        status: "error",
      })
      return {
        ok: false,
        status: 422,
        body: { error: "Nenhum mapeamento TOON válido", raw: toonOutput },
      }
    }

    const descriptionMap = new Map(payload.data_points.map((dp) => [dp.source_tag, dp.description]))
    const dataTypeMap = new Map(payload.data_points.map((dp) => [dp.source_tag, dp.data_type]))
    const unitMap = new Map(payload.data_points.map((dp) => [dp.source_tag, dp.unit]))

    const datasheetMappings = parsed.mappings.map((m) => ({
      ...m,
      description: descriptionMap.get(m.source),
      dataType: dataTypeMap.get(m.source),
      unit: unitMap.get(m.source),
    }))

    emitLog({
      stage: "parser",
      title: "Mapeamentos TOON consolidados",
      detail: `${datasheetMappings.length} variáveis alinhadas a IRDIs ECLASS 14.0.`,
      status: "success",
      meta: { mapeamentos: datasheetMappings.length },
    })

    // Enqueue any low-confidence datasheet variables (< 0.85) into HITL queue
    let hitlCount = 0
    for (const dm of datasheetMappings) {
      if ((dm.confidence ?? 0.9) < 0.85) {
        hitlCount += 1
        await enqueueHitlReview({
          uid: auth.user.uid,
          assetId: payload.asset_id,
          sourceTag: dm.source,
          rawDescription: dm.description,
          dataType: dm.dataType,
          inputType: "datasheet",
          suggestedEclassId: dm.eclassId,
          suggestedTarget: dm.target,
          suggestedUnit: dm.unit || "unitless",
          confidence: dm.confidence ?? 0.78,
          uncertaintyReasons: ["Variável de datasheet com confiança abaixo de 85%."],
          eclassCandidates: getEclassCandidates(dm.source, dm.description),
        })
      }
    }

    emitLog({
      stage: "hitl",
      title:
        hitlCount > 0
          ? `${hitlCount} variável(is) encaminhada(s) para revisão HITL`
          : "Triagem HITL concluída sem pendências",
      detail:
        hitlCount > 0
          ? "Sinais com confiança inferior a 85% foram registrados na fila HITL."
          : "Todas as variáveis atingiram confiança >= 85%.",
      status: hitlCount > 0 ? "warning" : "success",
      meta: { itensHitl: hitlCount },
    })

    emitLog({
      stage: "aas",
      title: "Gerando submodelos IDTA AAS v3.0 e pacote AASX",
      detail: "Construindo Nameplate, TechnicalData, Capabilities, OperationalData e binário .aasx.",
      status: "running",
    })

    const assetIdShort = payload.asset_id.split("_").slice(-2).join("_") || payload.asset_id
    const aasJson = generateAASFromDatasheetMappings(
      payload.asset_id,
      assetIdShort,
      datasheetMappings,
      payload.data_points,
      {
        manufacturerName: payload.manufacturer_name,
        productDesignation: payload.product_designation,
        serialNumber: payload.serial_number,
        yearOfConstruction: payload.year_of_construction,
      }
    )

    // Persist AASX package to Firebase Storage / Firestore
    const aasxBuf = await generateAasxPackageBuffer(aasJson).catch(() => undefined)
    await saveAssetPackage(
      {
        uid: auth.user.uid,
        assetId: payload.asset_id,
        assetIdShort,
        globalAssetId:
          aasJson.assetAdministrationShells[0]?.assetInformation.globalAssetId || payload.asset_id,
        mappingsCount: datasheetMappings.length,
        aasJson,
      },
      aasxBuf
    ).catch(() => {})

    const primary = parsed.mappings[0]!
    const toonMapping: ToonMapping = {
      source: primary.source,
      target: primary.target,
      eclassId: primary.eclassId,
      action: "DirectMap",
      unit: unitMap.get(primary.source) || "boolean",
    }

    let interpretation: string | undefined
    if (process.env.GEMINI_API_KEY) {
      try {
        interpretation = await getInterpretation({
          inputData: payload.asset_id,
          inputType: "datasheet",
          mapping: {
            source: primary.source,
            target: primary.target,
            eclassId: primary.eclassId,
          },
          datasheetContext: {
            asset_id: payload.asset_id,
            data_points_count: payload.data_points.length,
          },
        })
      } catch {
        // ignore
      }
    }
    if (!interpretation) {
      interpretation = `Ativo '${payload.asset_id}' (${payload.manufacturer_name || "OEM Industrial"}) processado com ${datasheetMappings.length} variáveis mapeadas para os submodelos IDTA Nameplate, TechnicalData, OperationalCapabilities e OperationalData.`
    }

    emitLog({
      stage: "aas",
      title: "Pacote IDTA AAS v3.0 & AASX gerado",
      detail: `Submodelos do ativo "${assetIdShort}" prontos para inspeção e download.`,
      status: "success",
      meta: {
        ativo: assetIdShort,
        pacoteAasx: Boolean(aasxBuf),
      },
    })

    const reasoningSteps: ReasoningStep[] = [
      {
        step: 1,
        action: "Ingestão Datasheet PDF",
        detail: `Ativo ${payload.asset_id} (${payload.data_points.length} variáveis extraídas)`,
        timestamp: "0.5s",
      },
      {
        step: 2,
        action: "Alinhamento Semântico ECLASS 14.0",
        detail: `${parsed.mappings.length} tags mapeadas com ConceptDescriptions IEC 61360`,
        timestamp: "1.2s",
      },
      {
        step: 3,
        action: "Empacotamento IDTA AAS v3.0 & AASX",
        detail: "Submodelos Nameplate, TechnicalData, Capabilities e OperationalData gerados",
        timestamp: "1.6s",
      },
    ]

    const result: ProcessingResult & {
      source?: "llm" | "rag" | "fallback"
      datasheetPayload?: DatasheetPayload
      datasheetMappings?: typeof datasheetMappings
      aasJson?: object
      interpretation?: string
    } = {
      status: "success",
      inputType: "brownfield",
      inputData: payload.asset_id,
      source: processingSource,
      reasoningSteps,
      toonOutput,
      toonMapping,
      confidence: 0.95,
      remainingCredits: quotaCheck.profile.creditsBalance,
      aasPreview: {
        idShort: assetIdShort,
        semanticId: primary.eclassId,
        valueType: "object",
        value: "multi-mapping",
        qualifiers: [{ type: "Mapping_Count", value: String(parsed.mappings.length) }],
      },
      processingTimeMs: Date.now() - startTime,
      datasheetPayload: payload,
      datasheetMappings,
      aasJson,
      interpretation,
    }

    const hasHitl = hitlCount > 0
    await recordUsageEvent({
      uid: auth.user.uid,
      operation: "datasheet",
      requestId,
      creditsConsumed: 2,
      inputType: "datasheet",
      source: processingSource,
      status: "success",
      hitl: hasHitl,
      latencyMs: result.processingTimeMs,
    }).catch((error) => {
      console.error("[api/extract-datasheet] Falha ao registrar usage_events", error)
    })

    emitLog({
      stage: "telemetry",
      title: "Extração de datasheet finalizada",
      detail: `Processamento completo concluído em ${result.processingTimeMs}ms.`,
      status: hasHitl ? "warning" : "success",
      meta: {
        latenciaMs: result.processingTimeMs,
        creditosRestantes: quotaCheck.profile.creditsBalance,
      },
    })

    return { ok: true, payload: result as unknown as Record<string, unknown> }
  } catch (err) {
    if (chargedUid) {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 2 }).catch(() => {})
    }
    console.error("[api/extract-datasheet]", err)
    emitLog({
      stage: "telemetry",
      title: "Erro ao processar datasheet PDF",
      detail: chargedUid
        ? "Falha inesperada na extração; 2 créditos foram estornados automaticamente."
        : "Falha inesperada ao processar o documento PDF.",
      status: "error",
    })
    return {
      ok: false,
      status: 500,
      body: { error: "Erro ao processar datasheet PDF" },
    }
  }
}

export async function POST(request: NextRequest) {
  const startTime = Date.now()
  const requestId = crypto.randomUUID()
  const wantsStream =
    request.headers.get("accept")?.includes("text/event-stream") ||
    request.nextUrl.searchParams.get("stream") === "1"

  let stepCounter = 0
  const publishEntry = (event: Parameters<EmitLogFn>[0]): OrchestratorLogEntry => {
    stepCounter += 1
    const timestamp = new Date().toISOString()
    const elapsedMs = Date.now() - startTime
    const entry: OrchestratorLogEntry = {
      id: `${requestId}-${stepCounter}`,
      runId: requestId,
      stepIndex: stepCounter,
      timestamp,
      elapsedMs,
      stage: event.stage,
      title: event.title,
      detail: event.detail,
      status: event.status,
      ...(event.meta ? { meta: event.meta } : {}),
    }
    publishSystemLog({
      id: entry.id,
      timestamp: entry.timestamp,
      severity: mapOrchestratorStatusToSeverity(entry.status),
      source: "datasheet",
      stage: entry.stage,
      runId: entry.runId,
      title: entry.title,
      detail: entry.detail,
      latencyMs: entry.elapsedMs,
      ...(entry.meta ? { meta: entry.meta } : {}),
    })
    return entry
  }

  if (!wantsStream) {
    const outcome = await runDatasheetExtraction(request, requestId, startTime, (event) => {
      publishEntry(event)
    })
    if (!outcome.ok) {
      return NextResponse.json(outcome.body, { status: outcome.status })
    }
    return NextResponse.json(outcome.payload)
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const safeEnqueue = (chunk: Uint8Array) => {
        try {
          controller.enqueue(chunk)
        } catch {
          // Stream closed by client
        }
      }

      const emitLog: EmitLogFn = (event) => {
        const entry = publishEntry(event)
        safeEnqueue(encodeSseEvent("log", entry))
      }

      const outcome = await runDatasheetExtraction(request, requestId, startTime, emitLog)
      if (!outcome.ok) {
        safeEnqueue(
          encodeSseEvent("error", {
            ...outcome.body,
            status: outcome.status,
          })
        )
      } else {
        safeEnqueue(encodeSseEvent("result", outcome.payload))
      }

      try {
        controller.close()
      } catch {
        // Already closed
      }
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
