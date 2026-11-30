"use client"

import { useState, useCallback, useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useAuth } from "@/components/auth-provider"
import { ModuleIngestion } from "@/components/module-ingestion"
import { ModuleReasoning } from "@/components/module-reasoning"
import { ModuleToon } from "@/components/module-toon"
import { ModuleModelagem } from "@/components/module-modelagem"
import { CreditUsageChart } from "@/components/credit-usage-chart"
import { OrchestratorLogConsole } from "@/components/orchestrator-log-console"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Shield,
  Waypoints,
  Wifi,
} from "lucide-react"
import type { ProcessingResult } from "@/lib/mock-data"
import {
  readOrchestratorStream,
  type OrchestratorLogEntry,
} from "@/lib/orchestrator-logs"

type AgentResult = ProcessingResult & {
  source?: "llm" | "rag" | "fallback"
  interpretation?: string
  eclassCandidates?: Array<{ eclassId: string; target: string; unit: string }>
}

const STEPS = [
  { id: 1, name: "Dados", short: "1" },
  { id: 2, name: "Análise", short: "2" },
  { id: 3, name: "TOON", short: "3" },
  { id: 4, name: "Modelagem", short: "4" },
]

export default function AgentePage() {
  const router = useRouter()
  const { user, isLoading, isAuthenticated, isAdmin } = useAuth()
  const [step, setStep] = useState(1)
  const [isProcessing, setIsProcessing] = useState(false)
  const [result, setResult] = useState<AgentResult | null>(null)
  const [lastProcessingTime, setLastProcessingTime] = useState<number | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null)
  const [usageRefreshKey, setUsageRefreshKey] = useState(0)
  const [orchestratorLogs, setOrchestratorLogs] = useState<OrchestratorLogEntry[]>([])
  const [activePipelineLabel, setActivePipelineLabel] = useState<string | null>(null)

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/login?next=/agente")
    }
  }, [isLoading, isAuthenticated, router])

  const pushLogEntry = useCallback((entry: OrchestratorLogEntry) => {
    setOrchestratorLogs((prev) => {
      const last = prev[prev.length - 1]
      if (
        last &&
        last.stage === entry.stage &&
        last.status === "running" &&
        entry.status !== "running"
      ) {
        return [...prev.slice(0, -1), entry]
      }
      return [...prev, entry]
    })
  }, [])

  const handleClearLogs = useCallback(() => {
    setOrchestratorLogs([])
    setActivePipelineLabel(null)
  }, [])

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((d) => setGeminiConfigured(d.geminiConfigured === true))
      .catch(() => setGeminiConfigured(false))
  }, [])

  const handleProcess = useCallback(
    async (
      inputData: string,
      inputType: "brownfield" | "greenfield",
      description?: string,
      datatype?: string
    ) => {
      const startTime = Date.now()
      const clientRunId = `run-${startTime}`
      const label = `Mapeamento ${inputType === "brownfield" ? "Brownfield" : "Greenfield"} · ${inputData.trim()}`

      setIsProcessing(true)
      setResult(null)
      setError(null)
      setLastProcessingTime(undefined)
      setActivePipelineLabel(label)
      setOrchestratorLogs([
        {
          id: `${clientRunId}-init`,
          runId: clientRunId,
          stepIndex: 0,
          timestamp: new Date().toISOString(),
          elapsedMs: 0,
          stage: "request",
          title: "Conectando ao orquestrador semântico",
          detail: `Enviando sinal "${inputData.trim()}" para POST /api/orchestrator.`,
          status: "running",
          meta: {
            modo: inputType,
            ...(datatype?.trim() ? { datatype: datatype.trim() } : {}),
          },
        },
      ])

      try {
        const body: Record<string, string> = { inputData, inputType }
        if (description?.trim()) body.description = description.trim()
        if (datatype?.trim()) body.datatype = datatype.trim()

        const response = await fetch("/api/orchestrator?stream=1", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify(body),
        })

        await readOrchestratorStream<AgentResult>(response, {
          onLog: pushLogEntry,
          onResult: (data) => {
            setResult(data)
            setLastProcessingTime(Date.now() - startTime)
            setUsageRefreshKey((k) => k + 1)
          },
          onError: (streamErr) => {
            const msg = streamErr.error || "Falha ao processar sinal no orquestrador."
            setError(msg)
            setOrchestratorLogs((prev) => {
              const hasErrorEntry = prev.some((item) => item.status === "error")
              if (hasErrorEntry) return prev
              return [
                ...prev,
                {
                  id: `${clientRunId}-err`,
                  runId: clientRunId,
                  stepIndex: prev.length + 1,
                  timestamp: new Date().toISOString(),
                  elapsedMs: Date.now() - startTime,
                  stage: "telemetry",
                  title: "Execução interrompida",
                  detail: msg,
                  status: "error",
                },
              ]
            })
          },
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erro de conexão"
        setError(msg)
        pushLogEntry({
          id: `${clientRunId}-net-err`,
          runId: clientRunId,
          stepIndex: 99,
          timestamp: new Date().toISOString(),
          elapsedMs: Date.now() - startTime,
          stage: "telemetry",
          title: "Erro de comunicação com o orquestrador",
          detail: msg,
          status: "error",
        })
        console.error("Erro:", err)
      } finally {
        setIsProcessing(false)
      }
    },
    [pushLogEntry]
  )

  const handleProcessDatasheet = useCallback(
    async (file: File) => {
      const startTime = Date.now()
      const clientRunId = `datasheet-${startTime}`
      const fileSizeKb = Math.max(1, Math.round(file.size / 1024))

      setIsProcessing(true)
      setResult(null)
      setError(null)
      setLastProcessingTime(undefined)
      setActivePipelineLabel(`Datasheet PDF · ${file.name}`)
      setOrchestratorLogs([
        {
          id: `${clientRunId}-init`,
          runId: clientRunId,
          stepIndex: 0,
          timestamp: new Date().toISOString(),
          elapsedMs: 0,
          stage: "request",
          title: "Enviando datasheet PDF ao orquestrador",
          detail: `Transmitindo "${file.name}" (${fileSizeKb} KB) para POST /api/extract-datasheet.`,
          status: "running",
          meta: { tamanhoKB: fileSizeKb },
        },
      ])

      try {
        const formData = new FormData()
        formData.append("file", file)

        const response = await fetch("/api/extract-datasheet?stream=1", {
          method: "POST",
          headers: {
            Accept: "text/event-stream",
          },
          body: formData,
        })

        await readOrchestratorStream<AgentResult>(response, {
          onLog: pushLogEntry,
          onResult: (data) => {
            setResult(data)
            setLastProcessingTime(Date.now() - startTime)
            setUsageRefreshKey((k) => k + 1)
          },
          onError: (streamErr) => {
            const msg = streamErr.error || "Falha ao processar datasheet PDF."
            setError(msg)
            setOrchestratorLogs((prev) => {
              const hasErrorEntry = prev.some((item) => item.status === "error")
              if (hasErrorEntry) return prev
              return [
                ...prev,
                {
                  id: `${clientRunId}-err`,
                  runId: clientRunId,
                  stepIndex: prev.length + 1,
                  timestamp: new Date().toISOString(),
                  elapsedMs: Date.now() - startTime,
                  stage: "telemetry",
                  title: "Extração interrompida",
                  detail: msg,
                  status: "error",
                },
              ]
            })
          },
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erro de conexão"
        setError(msg)
        pushLogEntry({
          id: `${clientRunId}-net-err`,
          runId: clientRunId,
          stepIndex: 99,
          timestamp: new Date().toISOString(),
          elapsedMs: Date.now() - startTime,
          stage: "telemetry",
          title: "Erro de comunicação ao enviar datasheet",
          detail: msg,
          status: "error",
        })
        console.error("Erro:", err)
      } finally {
        setIsProcessing(false)
      }
    },
    [pushLogEntry]
  )

  const canAdvance = () => {
    if (step === 1) return !!result && !isProcessing
    return !!result
  }

  const handleNext = () => {
    if (step < 4 && canAdvance()) setStep((s) => s + 1)
  }

  const handleBack = () => {
    if (step > 1) setStep((s) => s - 1)
  }

  if (isLoading || !isAuthenticated || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0c151b] text-[#eef4f2]">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#6fe4d4]" />
        <span className="text-sm text-[#9fb1ae]">Verificando sessão...</span>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0c151b]/95 text-[#eef4f2] backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 lg:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/backoffice"
              className="inline-flex h-9 items-center gap-2 border border-white/15 bg-[#101e25] px-3 text-xs font-medium text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#6fe4d4]" />
              Back Office
            </Link>
            <div className="hidden items-center gap-2.5 sm:flex">
              <span className="flex h-7 w-7 items-center justify-center bg-[#6fe4d4] text-[#0c151b]">
                <Waypoints className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold tracking-[-0.02em] text-white">
                Semantic Agent
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="hidden border border-white/10 bg-[#101e25] px-3 py-1.5 text-[#8fa19e] md:inline-flex items-center gap-2">
              Créditos:
              <strong className="font-mono tabular-nums text-[#6fe4d4]">
                {user.creditsBalance.toLocaleString("pt-BR")}
              </strong>
            </span>
            {isAdmin && (
              <Link
                href="/admin"
                className="inline-flex h-9 items-center gap-1.5 border border-[#6fe4d4]/30 bg-[#10252b] px-3 text-xs font-medium text-[#6fe4d4] transition hover:bg-[#14333b] whitespace-nowrap"
              >
                <Shield className="h-3.5 w-3.5" />
                Admin
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col">
        {/* Header */}
        <div className="border-b border-border px-4 py-3 lg:px-6">
          <div className="mx-auto max-w-4xl flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-lg font-bold text-foreground font-sans">
                Workspace Semantic Agent
              </h1>
              <p className="text-xs text-muted-foreground font-sans">
                Transforme um sinal industrial em um ativo pronto para operar.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {lastProcessingTime && (
                <span className="text-xs text-muted-foreground font-mono">
                  {lastProcessingTime}ms
                </span>
              )}
              <Badge
                variant={isProcessing ? "default" : "secondary"}
                className={`flex items-center gap-1.5 font-mono text-xs ${
                  isProcessing ? "bg-primary/20 text-primary border border-primary/30" : "bg-secondary text-secondary-foreground border border-border"
                }`}
              >
                <Activity className={`h-3 w-3 ${isProcessing ? "animate-pulse" : ""}`} />
                {isProcessing ? "Processando" : "Idle"}
              </Badge>
              <Badge
                variant="secondary"
                className="flex items-center gap-1.5 font-mono text-xs bg-primary/20 text-primary border border-primary/30"
              >
                <Wifi className="h-3 w-3" />
                Motor semântico
              </Badge>
            </div>
          </div>
        </div>

        {/* Stepper */}
        <div className="border-b border-border px-4 py-3 lg:px-6 bg-card/50">
          <div className="mx-auto max-w-4xl flex items-center justify-between gap-2">
            {STEPS.map((s, i) => (
              <div key={s.id} className="flex items-center gap-2 flex-1">
                <button
                  onClick={() => result && setStep(s.id)}
                  disabled={!result && s.id > 1}
                  className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    step === s.id
                      ? "bg-primary/20 text-primary"
                      : s.id <= step || result
                        ? "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                        : "text-muted-foreground/50 cursor-not-allowed"
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold font-mono ${
                      step === s.id ? "bg-primary text-primary-foreground" : "bg-secondary border border-border"
                    }`}
                  >
                    {s.short}
                  </span>
                  <span className="hidden sm:inline font-sans">{s.name}</span>
                </button>
                {i < STEPS.length - 1 && (
                  <div className="flex-1 h-px bg-border max-w-8" />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 px-4 py-6 lg:px-6 lg:py-8">
          <div className="mx-auto max-w-4xl flex flex-col gap-8">
            {/* Página 1: Dados */}
            {step === 1 && (
              <>
                {geminiConfigured === false && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-400">
                    API do Gemini não configurada ou indisponível. Configure GEMINI_API_KEY no .env.local ou na Vercel.
                  </div>
                )}
                <ModuleIngestion
                  onProcess={handleProcess}
                  onProcessDatasheet={handleProcessDatasheet}
                  isProcessing={isProcessing}
                />
                {error && (
                  <div className="rounded-md border border-red-500/30 bg-red-950/30 p-3 text-sm text-red-400">
                    {error}
                  </div>
                )}
                {result && !isProcessing && (
                  <Button onClick={handleNext} className="w-full sm:w-auto">
                    Avançar para Análise
                    <ChevronRight className="ml-2 h-4 w-4" />
                  </Button>
                )}
              </>
            )}

            {/* Página 2: Análise */}
            {step === 2 && (
              <>
                <ModuleReasoning
                  steps={result?.reasoningSteps || []}
                  isProcessing={false}
                  confidence={result?.confidence ?? null}
                  interpretation={result?.interpretation}
                  eclassCandidates={result?.eclassCandidates}
                  toonMapping={result?.toonMapping}
                  onSelectEclass={(eclassId, target, unit) => {
                    if (!result) return
                    setResult({
                      ...result,
                      toonMapping: {
                        ...result.toonMapping,
                        eclassId,
                        target,
                        unit: unit ?? result.toonMapping.unit,
                      },
                      aasPreview: {
                        ...result.aasPreview,
                        semanticId: eclassId,
                      },
                      confidence: 0.75,
                    })
                  }}
                />
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={handleBack}>
                    <ChevronLeft className="mr-2 h-4 w-4" />
                    Voltar
                  </Button>
                  <Button onClick={handleNext}>
                    Avançar para TOON
                    <ChevronRight className="ml-2 h-4 w-4" />
                  </Button>
                </div>
              </>
            )}

            {/* Página 3: TOON */}
            {step === 3 && (
              <>
                <ModuleToon
                  toonOutput={result?.toonOutput || null}
                  isProcessing={false}
                />
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={handleBack}>
                    <ChevronLeft className="mr-2 h-4 w-4" />
                    Voltar
                  </Button>
                  <Button onClick={handleNext}>
                    Avançar para Modelagem
                    <ChevronRight className="ml-2 h-4 w-4" />
                  </Button>
                </div>
              </>
            )}

            {/* Página 4: Modelagem */}
            {step === 4 && (
              <>
                <ModuleModelagem result={result} />
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={handleBack}>
                    <ChevronLeft className="mr-2 h-4 w-4" />
                    Voltar
                  </Button>
                </div>
              </>
            )}
            {/* Console de Logs em tempo real do orquestrador */}
            <OrchestratorLogConsole
              logs={orchestratorLogs}
              isProcessing={isProcessing}
              pipelineLabel={activePipelineLabel}
              totalDurationMs={lastProcessingTime}
              onClear={handleClearLogs}
            />

            {/* Consumo mensal acumulado de créditos */}
            <CreditUsageChart refreshKey={usageRefreshKey} />
          </div>
        </div>

        <footer className="border-t border-border px-6 py-3">
          <div className="mx-auto max-w-4xl flex flex-col sm:flex-row items-center justify-between gap-2">
            <p className="text-[10px] text-muted-foreground font-sans">
              Semantic Agent · Workspace de inteligência industrial
            </p>
            <p className="text-[10px] text-muted-foreground font-mono">
              ECLASS · AAS v3.0 · Node-RED
            </p>
          </div>
        </footer>
      </main>
    </div>
  )
}
