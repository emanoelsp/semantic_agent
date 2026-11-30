import { NextRequest, NextResponse } from "next/server"
import {
  validateIndustrialContext,
  validatePhysicalDimensionalSafety,
} from "@/lib/guardrail"
import { invokeAgent, type AgentOutput } from "@/lib/agent"
import { parseToonOrchestrator } from "@/lib/toon-orchestrator-parser"
import { applyEclassFallback, getEclassCandidates } from "@/lib/eclass-fallback"
import {
  generateAASJson,
  generateNodeRedFlow,
  getMockResult,
  type ProcessingResult,
  type ReasoningStep,
  type ToonMapping as MockToonMapping,
} from "@/lib/mock-data"
import { getInterpretation } from "@/lib/interpretation"
import { buildIdtaAASEnvironment } from "@/lib/aas-v3"
import {
  authenticateRequest,
  consumeQuotaTransactional,
  enqueueHitlReview,
  refundQuotaTransactional,
  recordUsageEvent,
} from "@/lib/firebase/admin"
import {
  buildRateLimitHeaders,
  getOrganizationRateLimitSnapshot,
  withOrganizationRateLimit,
  type OrganizationRateLimitContext,
} from "@/lib/rate-limit-middleware"
import { semanticMappingRequestSchema } from "@/lib/validation"
import { assessEvidence } from "@/lib/rag/evidence-gate"
import { estimateProviderCost, type AgentUsage } from "@/lib/usage"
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

const ORCHESTRATOR_MAX_BODY_BYTES = 32_768

type BoundedJsonBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; reason: "too_large" | "invalid_json" }

/**
 * Reads and parses the JSON body with a hard byte ceiling even when clients
 * use Transfer-Encoding: chunked without a Content-Length header.
 */
async function readBoundedJsonBody(
  request: NextRequest,
  maxBytes: number
): Promise<BoundedJsonBodyResult> {
  if (!request.body) {
    return { ok: false, reason: "invalid_json" }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue

      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, reason: "too_large" }
      }
      chunks.push(value)
    }
  } catch {
    return { ok: false, reason: "invalid_json" }
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(combined)
    return { ok: true, data: JSON.parse(text) as unknown }
  } catch {
    return { ok: false, reason: "invalid_json" }
  }
}

type OrchestrationOutcome =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> }

type EmitLogFn = (event: {
  stage: OrchestratorLogStage
  title: string
  detail: string
  status: OrchestratorLogStatus
  meta?: Record<string, string | number | boolean>
}) => void

async function runOrchestration(
  request: NextRequest,
  requestId: string,
  startTime: number,
  emitLog: EmitLogFn,
  rateContext: OrganizationRateLimitContext
): Promise<OrchestrationOutcome> {
  const { user, organizationId, organizationLabel, rateLimit } = rateContext
  let chargedUid: string | undefined
  let retrieval: AgentOutput["retrieval"] | undefined
  let retrievedContext: AgentOutput["retrievedContext"] = []
  let usage: AgentUsage | undefined
  let serviceLatencies: AgentOutput["serviceLatencies"] | undefined

  try {
    // 1. Per-organization rate limit verified by middleware
    emitLog({
      stage: "request",
      title: "Rate limit da organização aprovado",
      detail: `Organização "${organizationLabel}" dentro do limite (${rateLimit.remaining}/${rateLimit.limit} req restantes na janela de ${rateLimit.windowSeconds}s).`,
      status: "success",
      meta: {
        organizationId,
        organizacao: organizationLabel,
        plano: rateLimit.plan,
        restanteMinuto: rateLimit.burst.remaining,
        limiteMinuto: rateLimit.burst.limit,
        emExecucao: rateLimit.concurrency.active,
        limiteParalelo: rateLimit.concurrency.limit,
      },
    })

    const boundedBody = await readBoundedJsonBody(request, ORCHESTRATOR_MAX_BODY_BYTES)
    if (!boundedBody.ok) {
      if (boundedBody.reason === "too_large") {
        emitLog({
          stage: "request",
          title: "Payload excede o limite de tamanho",
          detail: `Corpo da requisição ultrapassou o teto de ${Math.round(ORCHESTRATOR_MAX_BODY_BYTES / 1024)} KB.`,
          status: "error",
        })
        return {
          ok: false,
          status: 413,
          body: {
            error: `Payload excede o limite máximo permitido (${Math.round(ORCHESTRATOR_MAX_BODY_BYTES / 1024)} KB).`,
            code: "PAYLOAD_TOO_LARGE",
          },
        }
      }
      emitLog({
        stage: "request",
        title: "Payload JSON malformado",
        detail: "Não foi possível interpretar o corpo JSON da requisição.",
        status: "error",
      })
      return {
        ok: false,
        status: 400,
        body: { error: "Payload JSON inválido" },
      }
    }

    const parsedBody = semanticMappingRequestSchema.safeParse(boundedBody.data)
    if (!parsedBody.success) {
      emitLog({
        stage: "request",
        title: "Payload inválido rejeitado",
        detail: "Verifique o formato da tag/endpoint e dos campos opcionais.",
        status: "error",
      })
      return {
        ok: false,
        status: 400,
        body: { error: "Payload inválido", details: parsedBody.error.flatten() },
      }
    }
    const { inputData, inputType, description, datatype, exportFormat } = parsedBody.data

    emitLog({
      stage: "request",
      title: "Payload validado",
      detail: `Sinal "${String(inputData).trim()}" pronto para inspeção de domínio.`,
      status: "success",
      meta: {
        modo: inputType,
        ...(datatype?.trim() ? { datatype: datatype.trim() } : {}),
      },
    })

    // Validate before charging: malformed or out-of-domain requests are free.
    emitLog({
      stage: "guardrail",
      title: "Executando Guardrail Industrial OT/IT",
      detail: "Inspecionando contexto industrial e proteção contra injeção de prompt.",
      status: "running",
    })

    const guardrailResult = validateIndustrialContext({ inputData, description })
    if (!guardrailResult.valid) {
      const reason = guardrailResult.reason ?? "Contexto fora do escopo industrial"
      emitLog({
        stage: "guardrail",
        title: "Bloqueado pelo Guardrail Industrial",
        detail: reason,
        status: "error",
      })
      return {
        ok: false,
        status: 400,
        body: { error: reason },
      }
    }

    emitLog({
      stage: "guardrail",
      title: "Guardrail Industrial aprovado",
      detail: "Contexto OT/IT verificado com segurança sem consumo prévio de créditos.",
      status: "success",
    })

    // 2. Enforce Paid Access & Reserve Credit (user verified by organization rate-limit middleware)
    emitLog({
      stage: "auth",
      title: "Reservando crédito da organização",
      detail: `Validando saldo e limites de capacidade para ${user.email || "conta autenticada"} (1 crédito).`,
      status: "running",
    })

    const quotaCheck = await consumeQuotaTransactional({
      uid: user.uid,
      creditsToConsume: 1,
    })

    if (!quotaCheck.allowed || !quotaCheck.profile) {
      const isCapacityBlock = quotaCheck.code === "CAPACITY_THRESHOLD_EXCEEDED"
      const msg =
        quotaCheck.reason ||
        "Pagamento necessário: Ative sua licença Pay-as-you-go via Mercado Pago (PIX ou Cartão) para usar a API do Agente Semântico."
      emitLog({
        stage: "auth",
        title: isCapacityBlock
          ? "Limite de capacidade da infraestrutura atingido"
          : "Saldo de créditos insuficiente",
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
    chargedUid = user.uid

    emitLog({
      stage: "auth",
      title: "Sessão autenticada e 1 crédito reservado",
      detail: `Transação confirmada para ${user.email || "conta autenticada"}.`,
      status: "success",
      meta: {
        creditosDebitados: 1,
        saldoRestante: quotaCheck.profile.creditsBalance,
      },
    })

    // 3. Invoke LLM. The deterministic fallback is development-only.
    let toonOutput = ""
    let processingSource: "llm" | "rag" | "fallback" = "llm"
    const allowDemoFallback =
      process.env.NODE_ENV !== "production" && process.env.ALLOW_DEMO_FALLBACK !== "false"

    if (process.env.GEMINI_API_KEY) {
      try {
        const agentResult = await invokeAgent({
          inputData,
          inputType,
          ...(description?.trim() && { description: String(description).trim() }),
          ...(datatype?.trim() && { datatype: String(datatype).trim() }),
          onProgress: (ev) => emitLog(ev),
        })
        toonOutput = agentResult.toonOutput
        processingSource = agentResult.source
        retrieval = agentResult.retrieval
        retrievedContext = agentResult.retrievedContext
        usage = agentResult.usage
        serviceLatencies = agentResult.serviceLatencies
      } catch (agentError) {
        if (!allowDemoFallback) throw agentError
        const fallbackMock = getMockResult(inputData, inputType)
        toonOutput = fallbackMock.toonOutput
        processingSource = "fallback"
        emitLog({
          stage: "llm",
          title: "Motor LLM indisponível — fallback determinístico aplicado",
          detail: "Mapeamento local de desenvolvimento utilizado após falha temporária do provedor.",
          status: "warning",
          meta: { origem: "fallback" },
        })
      }
    } else if (allowDemoFallback) {
      const fallbackMock = getMockResult(inputData, inputType)
      toonOutput = fallbackMock.toonOutput
      processingSource = "fallback"
      emitLog({
        stage: "llm",
        title: "Inferência via fallback determinístico (ambiente local)",
        detail: "GEMINI_API_KEY ausente; resposta gerada pelo motor local de demonstração.",
        status: "warning",
        meta: { origem: "fallback" },
      })
    } else {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 1 })
      chargedUid = undefined
      emitLog({
        stage: "llm",
        title: "Motor Gemini não configurado",
        detail: "1 crédito estornado automaticamente devido à ausência de GEMINI_API_KEY.",
        status: "error",
      })
      return {
        ok: false,
        status: 503,
        body: { error: "Motor Gemini não configurado", code: "GEMINI_API_KEY_MISSING" },
      }
    }

    // 5. Parse TOON & Apply ECLASS 14.0 Calibration
    emitLog({
      stage: "parser",
      title: "Interpretando protocolo TOON e calibrando ECLASS 14.0",
      detail: "Extraindo pares origem/destino e verificando IRDI canônico.",
      status: "running",
    })

    const parsed = parseToonOrchestrator(toonOutput)
    const primaryMapping = parsed.mappings[0]

    if (!primaryMapping) {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 1 })
      chargedUid = undefined
      emitLog({
        stage: "parser",
        title: "Falha ao extrair mapeamento TOON",
        detail: "Nenhum mapeamento TOON válido retornado; 1 crédito foi estornado.",
        status: "error",
      })
      return {
        ok: false,
        status: 422,
        body: { error: "Nenhum mapeamento TOON válido retornado", raw: toonOutput },
      }
    }

    const enriched = applyEclassFallback(
      primaryMapping.source,
      primaryMapping.eclassId,
      primaryMapping.target,
      primaryMapping.confidence,
      description
    )

    emitLog({
      stage: "parser",
      title: "Mapeamento TOON extraído e alinhado ao ECLASS 14.0",
      detail: `${primaryMapping.source} → ${enriched.eclassId} (${enriched.target}).`,
      status: "success",
      meta: {
        eclass: enriched.eclassId,
        unidade: enriched.unit,
      },
    })

    // 6. Physical & Dimensional Guardrail Check
    emitLog({
      stage: "validation",
      title: "Validação dimensional física e gate de evidências",
      detail: "Conferindo compatibilidade de tipo de dado, unidade UNECE e suporte RAG.",
      status: "running",
    })

    const physicalCheck = validatePhysicalDimensionalSafety({
      sourceTag: primaryMapping.source,
      description,
      dataType: datatype,
      eclassIrdi: enriched.eclassId,
      proposedUnit: enriched.unit,
    })

    const evidenceGate = assessEvidence({
      eclassIrdi: enriched.eclassId,
      candidates: retrievedContext,
    })
    const finalConfidence = Math.max(
      0.35,
      Number(
        (
          enriched.confidence -
          physicalCheck.confidencePenalty -
          evidenceGate.confidencePenalty
        ).toFixed(2)
      )
    )

    const eclassCandidates = getEclassCandidates(primaryMapping.source, description)
    const uncertaintyReasons = [...enriched.uncertaintyReasons]
    if (physicalCheck.warning) {
      uncertaintyReasons.push(physicalCheck.warning)
    }
    if (evidenceGate.reason) {
      uncertaintyReasons.push(evidenceGate.reason)
    }

    emitLog({
      stage: "validation",
      title:
        physicalCheck.warning || evidenceGate.reason
          ? "Validação concluída com ressalvas"
          : "Validação dimensional e de evidências aprovada",
      detail:
        physicalCheck.warning ||
        evidenceGate.reason ||
        `Unidade canônica UNECE validada (${physicalCheck.adjustedUnit}) com confiança calibrada em ${Math.round(
          finalConfidence * 100
        )}%.`,
      status: physicalCheck.warning || evidenceGate.reason ? "warning" : "success",
      meta: {
        confianca: `${Math.round(finalConfidence * 100)}%`,
        unidadeFinal: physicalCheck.adjustedUnit,
      },
    })

    // 7. Automatically Enqueue in Firestore HITL Queue if Confidence < 0.85
    let hitlReviewId: string | undefined
    const requiresHitl = finalConfidence < 0.85 || evidenceGate.requireHumanReview
    if (requiresHitl) {
      emitLog({
        stage: "hitl",
        title: "Encaminhando item para fila de revisão HITL",
        detail: "Confiança abaixo de 85% ou revisão exigida pelo gate de evidências.",
        status: "running",
      })
      const hitlRecord = await enqueueHitlReview({
        uid: user.uid,
        assetId: primaryMapping.source,
        sourceTag: primaryMapping.source,
        rawDescription: description,
        dataType: datatype,
        inputType,
        suggestedEclassId: enriched.eclassId,
        suggestedTarget: enriched.target,
        suggestedUnit: physicalCheck.adjustedUnit,
        confidence: finalConfidence,
        uncertaintyReasons,
        eclassCandidates,
      })
      hitlReviewId = hitlRecord.id
      emitLog({
        stage: "hitl",
        title: "Item registrado na fila HITL",
        detail: `Revisão #${hitlReviewId} enfileirada para validação de engenharia.`,
        status: "warning",
        meta: { hitlId: hitlReviewId },
      })
    } else {
      emitLog({
        stage: "hitl",
        title: "Auto-aprovação semântica confirmada",
        detail: `Confiança ${Math.round(finalConfidence * 100)}% >= 85%: dispensada revisão manual.`,
        status: "success",
        meta: { hitl: false },
      })
    }

    const reasoningSteps: ReasoningStep[] = [
      {
        step: 1,
        action: "Guardrail Industrial & Segurança",
        detail: "Contexto OT/IT validado e higienizado contra injeção.",
        timestamp: "0.10s",
      },
      {
        step: 2,
        action: "Inferência Semântica ECLASS 14.0",
        detail: `Mapeamento: ${primaryMapping.source} → ${enriched.eclassId} (${enriched.target})`,
        timestamp: "0.65s",
      },
      {
        step: 3,
        action: "Validação Dimensional & Física",
        detail: physicalCheck.warning
          ? physicalCheck.warning
          : `Unidade canônica UNECE validada: ${physicalCheck.adjustedUnit}`,
        timestamp: "0.85s",
      },
      {
        step: 4,
        action: requiresHitl ? "Encaminhamento Fila HITL" : "Auto-Aprovação IDTA v3.0",
        detail:
          !requiresHitl
            ? `Confiança ${(finalConfidence * 100).toFixed(0)}% >= 85%: Submodelos IDTA AAS v3.0 instanciados.`
            : evidenceGate.requireHumanReview
              ? `Gate de evidência exige revisão: Item #${hitlReviewId} registrado na fila HITL.`
              : `Confiança ${(finalConfidence * 100).toFixed(0)}% < 85%: Item #${hitlReviewId} registrado na fila HITL para revisão de engenharia.`,
        timestamp: "1.05s",
      },
    ]

    const toonMapping: MockToonMapping = {
      source: primaryMapping.source,
      target: enriched.target,
      eclassId: enriched.eclassId,
      action: "DirectMap",
      unit: physicalCheck.adjustedUnit,
    }

    // Build full IDTA AAS v3.0 JSON environment
    emitLog({
      stage: "aas",
      title: "Montando ambiente IDTA AAS v3.0 e interpretação",
      detail: `Instanciando submodelos AAS v3.0 para "${primaryMapping.source}".`,
      status: "running",
    })

    const aasJson = buildIdtaAASEnvironment({
      assetId: primaryMapping.source,
      variables: [
        {
          sourceTag: primaryMapping.source,
          description: description || enriched.target,
          dataType: datatype,
          eclassIrdi: enriched.eclassId,
          targetName: enriched.target,
          unit: physicalCheck.adjustedUnit,
          action: "DirectMap",
          confidence: finalConfidence,
        },
      ],
    })

    let interpretation: string | undefined
    if (process.env.GEMINI_API_KEY) {
      try {
        interpretation = await getInterpretation({
          inputData: String(inputData).trim(),
          inputType,
          mapping: {
            source: primaryMapping.source,
            target: enriched.target,
            eclassId: enriched.eclassId,
          },
        })
      } catch {
        // ignore
      }
    }
    if (!interpretation) {
      interpretation = `Variável industrial '${primaryMapping.source}' (${
        inputType === "brownfield" ? "CLP / Rede de Campo" : "Endpoint CPS"
      }) alinhada à propriedade ECLASS ${enriched.eclassId} (${enriched.target}) com unidade ${
        physicalCheck.adjustedUnit
      }.`
    }

    emitLog({
      stage: "aas",
      title: "Ambiente IDTA AAS v3.0 montado",
      detail: "Estrutura JSON AAS v3.0 e resumo interpretativo prontos para exportação.",
      status: "success",
      meta: {
        idShort: primaryMapping.source.replace(/[^a-zA-Z0-9_]/g, "_"),
        origem: processingSource,
      },
    })

    const result: ProcessingResult & {
      source?: "llm" | "rag" | "fallback"
      retrieval?: AgentOutput["retrieval"]
      eclassCandidates?: Array<{ eclassId: string; target: string; unit: string; definition?: string }>
      interpretation?: string
      aasJson?: object
      evidenceGate?: ReturnType<typeof assessEvidence>
      usage?: AgentUsage
      providerCostEstimate?: ReturnType<typeof estimateProviderCost>
      requestId?: string
    } = {
      status: requiresHitl ? "warning" : "success",
      inputType,
      inputData: String(inputData).trim(),
      source: processingSource,
      retrieval,
      eclassCandidates,
      interpretation,
      reasoningSteps,
      toonOutput,
      toonMapping,
      confidence: finalConfidence,
      hitlReviewId,
      uncertaintyReasons,
      physicalWarning: physicalCheck.warning,
      evidenceGate,
      usage,
      providerCostEstimate: usage ? { ...estimateProviderCost(usage) } : undefined,
      requestId,
      remainingCredits: quotaCheck.profile.creditsBalance,
      aasJson,
      aasPreview: {
        idShort: primaryMapping.source.replace(/[^a-zA-Z0-9_]/g, "_"),
        semanticId: enriched.eclassId,
        valueType: datatype === "BOOL" ? "xs:boolean" : "xs:double",
        value: "dynamic",
        qualifiers: [{ type: "Unit", value: toonMapping.unit }],
      },
      processingTimeMs: Date.now() - startTime,
    }

    await recordUsageEvent({
      uid: user.uid,
      operation: "mapping",
      requestId,
      creditsConsumed: 1,
      inputType,
      source: processingSource,
      status: result.status,
      hitl: requiresHitl,
      latencyMs: result.processingTimeMs,
      ...(serviceLatencies && Object.keys(serviceLatencies).length > 0
        ? { serviceLatencies }
        : {}),
      usage: usage
        ? {
            geminiInputTokens: usage.geminiInputTokens,
            geminiOutputTokens: usage.geminiOutputTokens,
            geminiTotalTokens: usage.geminiTotalTokens,
            cohereSearchUnits: usage.cohereSearchUnits,
          }
        : undefined,
      providerCostEstimate: usage ? { ...estimateProviderCost(usage) } : undefined,
    }).catch((error) => {
      console.error("[api/orchestrator] Falha ao registrar usage_events", { requestId, error })
    })

    emitLog({
      stage: "telemetry",
      title: "Pipeline do orquestrador finalizado",
      detail: `Processamento concluído em ${result.processingTimeMs}ms e consumo registrado no histórico.`,
      status: requiresHitl ? "warning" : "success",
      meta: {
        latenciaMs: result.processingTimeMs,
        creditosRestantes: quotaCheck.profile.creditsBalance,
      },
    })

    if (exportFormat === "aas") {
      return {
        ok: true,
        payload: {
          ...result,
          exportData: generateAASJson(result),
          exportFormat: "aas",
        },
      }
    }
    if (exportFormat === "nodered") {
      return {
        ok: true,
        payload: {
          ...result,
          exportData: generateNodeRedFlow(result, {
            edgeToken: quotaCheck.profile.apiKey,
            platformUrl:
              process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "http://localhost:3000",
          }),
          exportFormat: "nodered",
        },
      }
    }

    return { ok: true, payload: result as unknown as Record<string, unknown> }
  } catch (err) {
    if (chargedUid) {
      await refundQuotaTransactional({ uid: chargedUid, creditsToRefund: 1 }).catch(() => {})
    }
    console.error("[api/orchestrator]", err)
    emitLog({
      stage: "telemetry",
      title: "Erro interno no motor de orquestração",
      detail: chargedUid
        ? "Falha inesperada durante a execução; 1 crédito foi estornado automaticamente."
        : "Falha inesperada durante a execução do orquestrador semântico.",
      status: "error",
    })
    return {
      ok: false,
      status: 500,
      body: { error: "Erro interno no motor de orquestração semântica" },
    }
  }
}

async function handleOrchestratorPost(
  request: NextRequest,
  rateContext: OrganizationRateLimitContext
): Promise<Response> {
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
      source: "orchestrator",
      stage: entry.stage,
      runId: entry.runId,
      title: entry.title,
      detail: entry.detail,
      actorEmail: rateContext.user.email,
      latencyMs: entry.elapsedMs,
      ...(entry.meta ? { meta: entry.meta } : {}),
    })
    return entry
  }

  if (!wantsStream) {
    const outcome = await runOrchestration(
      request,
      requestId,
      startTime,
      (event) => {
        publishEntry(event)
      },
      rateContext
    )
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

      const outcome = await runOrchestration(
        request,
        requestId,
        startTime,
        emitLog,
        rateContext
      )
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

/**
 * Middleware de rate limiting por ID de organização aplicado ao endpoint /api/orchestrator.
 * Bloqueia abusos e picos (janela de 10s, 1 min, 1h, concorrência paralela e cooldown adaptativo)
 * utilizando exclusivamente a identidade organizacional verificada no servidor.
 */
function orchestratorRateLimitMiddleware(
  handler: (
    request: NextRequest,
    context: OrganizationRateLimitContext
  ) => Promise<Response>
): (request: NextRequest) => Promise<Response> {
  return withOrganizationRateLimit(handler, {
    endpoint: "orchestrator",
    maxBodyBytes: ORCHESTRATOR_MAX_BODY_BYTES,
  })
}

export const POST = orchestratorRateLimitMiddleware(handleOrchestratorPost)

/**
 * Consulta somente leitura do estado atual do rate limit da organização autenticada
 * sem consumir cota nem abrir lease de concorrência.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const auth = await authenticateRequest(request)
  if (!auth.authenticated || !auth.user) {
    const status = auth.statusCode || 401
    return NextResponse.json(
      {
        error: auth.error || "Autenticação obrigatória para consultar limites do orquestrador.",
        code: status === 403 ? "ACCOUNT_SUSPENDED" : "AUTH_REQUIRED",
      },
      { status }
    )
  }

  const snapshot = getOrganizationRateLimitSnapshot(auth.user, "orchestrator")
  const headers = buildRateLimitHeaders(snapshot)

  return NextResponse.json(
    {
      endpoint: "/api/orchestrator",
      organizationId: snapshot.organizationId,
      organization: snapshot.organizationLabel,
      plan: snapshot.plan,
      allowed: snapshot.allowed,
      cooldownActive: snapshot.cooldownActive,
      windows: {
        spike: snapshot.spike,
        burst: snapshot.burst,
        hourly: snapshot.hourly,
      },
      concurrency: snapshot.concurrency,
    },
    { status: 200, headers }
  )
}

