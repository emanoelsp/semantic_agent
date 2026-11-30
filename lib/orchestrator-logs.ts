export type OrchestratorLogStatus = "running" | "success" | "warning" | "error" | "info"

export type OrchestratorLogStage =
  | "request"
  | "guardrail"
  | "auth"
  | "rag"
  | "llm"
  | "parser"
  | "validation"
  | "hitl"
  | "aas"
  | "telemetry"

export interface OrchestratorLogEntry {
  id: string
  runId: string
  stepIndex: number
  timestamp: string
  elapsedMs: number
  stage: OrchestratorLogStage
  title: string
  detail: string
  status: OrchestratorLogStatus
  meta?: Record<string, string | number | boolean>
}

export interface OrchestratorStreamErrorPayload {
  error: string
  code?: string
  status?: number
  topupUrl?: string
}

const textEncoder = new TextEncoder()

export function encodeSseEvent(
  event: "log" | "result" | "error",
  payload: unknown
): Uint8Array {
  const serialized = JSON.stringify(payload)
  return textEncoder.encode(`event: ${event}\ndata: ${serialized}\n\n`)
}

export interface ReadOrchestratorStreamCallbacks<TResult> {
  onLog: (entry: OrchestratorLogEntry) => void
  onResult: (result: TResult) => void
  onError: (err: OrchestratorStreamErrorPayload) => void
}

/**
 * Consumes a Server-Sent Events stream returned by POST /api/orchestrator or
 * POST /api/extract-datasheet, falling back transparently to plain JSON when
 * a non-streaming response is received.
 */
export async function readOrchestratorStream<TResult>(
  response: Response,
  callbacks: ReadOrchestratorStreamCallbacks<TResult>
): Promise<void> {
  const contentType = response.headers.get("content-type") ?? ""

  if (!contentType.includes("text/event-stream") || !response.body) {
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      callbacks.onError({
        error:
          typeof data?.error === "string"
            ? data.error
            : `Erro ${response.status}: ${response.statusText}`,
        code: typeof data?.code === "string" ? data.code : undefined,
        status: response.status,
        topupUrl: typeof data?.topupUrl === "string" ? data.topupUrl : undefined,
      })
      return
    }
    callbacks.onResult(data as TResult)
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let receivedTerminalEvent = false

  const dispatchBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/)
    let eventName = "message"
    const dataLines: string[] = []

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart())
      }
    }

    if (dataLines.length === 0) return
    const rawData = dataLines.join("\n")

    try {
      const parsed = JSON.parse(rawData)
      if (eventName === "log") {
        callbacks.onLog(parsed as OrchestratorLogEntry)
      } else if (eventName === "result") {
        receivedTerminalEvent = true
        callbacks.onResult(parsed as TResult)
      } else if (eventName === "error") {
        receivedTerminalEvent = true
        callbacks.onError(parsed as OrchestratorStreamErrorPayload)
      }
    } catch {
      // Ignore malformed chunk
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      let separatorIndex = buffer.indexOf("\n\n")
      while (separatorIndex !== -1) {
        const block = buffer.slice(0, separatorIndex)
        buffer = buffer.slice(separatorIndex + 2)
        if (block.trim().length > 0) {
          dispatchBlock(block)
        }
        separatorIndex = buffer.indexOf("\n\n")
      }
    }

    buffer += decoder.decode()
    if (buffer.trim().length > 0) {
      dispatchBlock(buffer)
    }

    if (!receivedTerminalEvent) {
      callbacks.onError({
        error: "Conexão de streaming encerrada antes da conclusão do orquestrador.",
      })
    }
  } finally {
    reader.releaseLock()
  }
}
