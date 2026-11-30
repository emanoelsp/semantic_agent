"use client"

import { useState } from "react"
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Terminal,
} from "lucide-react"

export function ApiKeysPanel() {
  const [apiKey, setApiKey] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function fetchApiKey(): Promise<string | null> {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get_token" }),
      })
      const data = (await res.json()) as { apiKey?: string; error?: string }
      if (!res.ok || !data.apiKey) {
        throw new Error(data.error || "Não foi possível obter a chave de API.")
      }
      setApiKey(data.apiKey)
      return data.apiKey
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar chave.")
      return null
    } finally {
      setLoading(false)
    }
  }

  async function handleToggleReveal() {
    if (!revealed && !apiKey) {
      const key = await fetchApiKey()
      if (key) setRevealed(true)
      return
    }
    setRevealed((v) => !v)
  }

  async function handleRotate() {
    setRotating(true)
    setError(null)
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rotate_token" }),
      })
      const data = (await res.json()) as { apiKey?: string; error?: string }
      if (!res.ok || !data.apiKey) {
        throw new Error(data.error || "Não foi possível rotacionar a chave Edge.")
      }
      setApiKey(data.apiKey)
      setRevealed(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao rotacionar chave.")
    } finally {
      setRotating(false)
    }
  }

  async function handleCopy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(label)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      // ignore
    }
  }

  async function handleCopyKey() {
    const key = apiKey || (await fetchApiKey())
    if (key) {
      await handleCopy("key", key)
    }
  }

  const displayKey = revealed && apiKey ? apiKey : "sk_edge_ind40_••••••••••••••••••••••••••••••••"

  const curlSnippet = `curl -X POST https://seu-dominio/api/orchestrator \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${revealed && apiKey ? apiKey : "SEU_TOKEN_EDGE"}" \\
  -d '{"inputData":"DB1.DBD4","inputType":"brownfield","description":"Velocidade Motor 01","datatype":"REAL"}'`

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-5">
        <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
          Chaves de API & Integração Edge (Node-RED)
        </h2>
        <p className="mt-1 text-sm text-[#8fa19e]">
          Utilize sua chave de licença para autenticar fluxos Node-RED, gateways industriais e integrações REST diretas.
        </p>
      </div>

      {error && (
        <div className="border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="border border-white/10 bg-[#101e25] p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center border border-[#6fe4d4]/30 bg-[#6fe4d4]/10 text-[#6fe4d4]">
              <KeyRound className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-medium text-white">Token de Licença Edge</p>
              <p className="text-xs text-[#8fa19e]">
                Header aceito: <span className="font-mono text-[#d4e1de]">x-api-key</span> ou{" "}
                <span className="font-mono text-[#d4e1de]">Authorization: Bearer</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleToggleReveal()}
              className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-white/30 hover:text-white"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : revealed ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              {revealed ? "Ocultar" : "Revelar"}
            </button>
            <button
              type="button"
              onClick={() => void handleCopyKey()}
              className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white"
            >
              {copied === "key" ? (
                <Check className="h-3.5 w-3.5 text-[#6fe4d4]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === "key" ? "Copiado" : "Copiar"}
            </button>
            <button
              type="button"
              disabled={rotating}
              onClick={() => void handleRotate()}
              className="inline-flex h-9 items-center gap-1.5 border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rotating ? "animate-spin" : ""}`} />
              Rotacionar chave
            </button>
          </div>
        </div>

        <div className="mt-4 border border-white/10 bg-[#0c151b] p-3.5 font-mono text-xs text-[#6fe4d4] break-all">
          {displayKey}
        </div>
        <p className="mt-2.5 text-xs text-[#718481]">
          Ao rotacionar a chave, o token anterior é revogado imediatamente em todos os gateways Edge.
        </p>
      </div>

      <div className="border border-white/10 bg-[#101e25] p-5">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            <Terminal className="h-4 w-4 text-[#6fe4d4]" />
            Exemplo de chamada REST / Node-RED
          </div>
          <button
            type="button"
            onClick={() => void handleCopy("curl", curlSnippet)}
            className="inline-flex h-8 items-center gap-1.5 border border-white/15 px-2.5 text-xs text-[#d4e1de] hover:border-[#6fe4d4]"
          >
            {copied === "curl" ? <Check className="h-3.5 w-3.5 text-[#6fe4d4]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === "curl" ? "Copiado" : "Copiar cURL"}
          </button>
        </div>
        <pre className="mt-4 overflow-x-auto bg-[#070d11] p-4 font-mono text-xs leading-6 text-[#c7d9d6]">
          {curlSnippet}
        </pre>
      </div>
    </div>
  )
}
