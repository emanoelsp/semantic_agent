"use client"

import { useEffect, useState } from "react"
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Loader2,
  Mail,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react"
import type { AdminAlertSettings } from "@/lib/firebase/admin"

interface PlatformMetricsSnapshot {
  dailyCreditsUsed: number
  monthlyCreditsUsed: number
  avgLatencyMs: number
  errorRatePercent: number
  pendingHitlQueue: number
  sampledAt: string
}

interface AlertSettingsPayload {
  settings: AdminAlertSettings
  currentMetrics: PlatformMetricsSnapshot
  resendConfigured: boolean
  alertEmailFromConfigured: boolean
  error?: string
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function computeUsageTone(ratio: number, warningRatio: number): {
  barClass: string
  textClass: string
} {
  if (ratio >= 1) {
    return { barClass: "bg-red-500", textClass: "text-red-300" }
  }
  if (ratio >= warningRatio) {
    return { barClass: "bg-amber-400", textClass: "text-amber-200" }
  }
  return { barClass: "bg-[#6fe4d4]", textClass: "text-[#6fe4d4]" }
}

export function AdminAlertSettingsPanel({
  onSettingsSaved,
}: {
  onSettingsSaved?: () => void
}) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [resendConfigured, setResendConfigured] = useState(false)
  const [metrics, setMetrics] = useState<PlatformMetricsSnapshot | null>(null)
  const [lastUpdatedInfo, setLastUpdatedInfo] = useState<{
    by?: string
    at?: string
  }>({})

  const [enabled, setEnabled] = useState(true)
  const [dailyLimit, setDailyLimit] = useState("5000")
  const [monthlyLimit, setMonthlyLimit] = useState("50000")
  const [warningPercent, setWarningPercent] = useState("80")
  const [maxLatencyMs, setMaxLatencyMs] = useState("5000")
  const [maxPendingHitl, setMaxPendingHitl] = useState("5")
  const [maxErrorRate, setMaxErrorRate] = useState("10")
  const [emails, setEmails] = useState<string[]>([])
  const [newEmailInput, setNewEmailInput] = useState("")
  const [notifyOnConsumption, setNotifyOnConsumption] = useState(true)
  const [notifyOnLatency, setNotifyOnLatency] = useState(true)
  const [notifyOnPipeline, setNotifyOnPipeline] = useState(true)

  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadSettings() {
      try {
        const res = await fetch("/api/admin/alert-settings", {
          cache: "no-store",
          signal: controller.signal,
        })
        const data = (await res.json()) as AlertSettingsPayload
        if (!active) return
        if (!res.ok) {
          throw new Error(data.error || "Não foi possível carregar as configurações de alertas.")
        }

        const s = data.settings
        setEnabled(s.enabled)
        setDailyLimit(String(s.dailyCreditsCriticalLimit))
        setMonthlyLimit(String(s.monthlyCreditsCriticalLimit))
        setWarningPercent(String(s.warningPercent))
        setMaxLatencyMs(String(s.maxAvgLatencyMs))
        setMaxPendingHitl(String(s.maxPendingHitlQueue))
        setMaxErrorRate(String(s.maxErrorRatePercent))
        setEmails(s.notificationEmails)
        setNotifyOnConsumption(s.notifyOnConsumptionOverload)
        setNotifyOnLatency(s.notifyOnLatencyDegradation)
        setNotifyOnPipeline(s.notifyOnPipelineFailures)
        setLastUpdatedInfo({ by: s.updatedBy, at: s.updatedAt })
        setMetrics(data.currentMetrics)
        setResendConfigured(Boolean(data.resendConfigured))
        setError(null)
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) {
          return
        }
        setError(
          err instanceof Error
            ? err.message
            : "Erro ao carregar configurações de alertas."
        )
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    void loadSettings()
    return () => {
      active = false
      controller.abort()
    }
  }, [])

  function handleAddEmail() {
    setError(null)
    const candidates = newEmailInput
      .split(/[,;\s]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)

    if (candidates.length === 0) return

    const invalid = candidates.find(
      (addr) => !SIMPLE_EMAIL_REGEX.test(addr) || addr.length > 254
    )
    if (invalid) {
      setError(`Endereço de e-mail inválido: "${invalid}".`)
      return
    }

    const next = [...emails]
    for (const addr of candidates) {
      if (!next.includes(addr)) {
        if (next.length >= 10) {
          setError("O limite máximo é de 10 e-mails administrativos cadastrados.")
          break
        }
        next.push(addr)
      }
    }
    setEmails(next)
    setNewEmailInput("")
  }

  function handleRemoveEmail(target: string) {
    setEmails((prev) => prev.filter((item) => item !== target))
  }

  function handleResetDefaults() {
    setError(null)
    setFeedback(null)
    setEnabled(true)
    setDailyLimit("5000")
    setMonthlyLimit("50000")
    setWarningPercent("80")
    setMaxLatencyMs("5000")
    setMaxPendingHitl("5")
    setMaxErrorRate("10")
    setNotifyOnConsumption(true)
    setNotifyOnLatency(true)
    setNotifyOnPipeline(true)
    setFeedback("Limites padrão carregados no formulário. Clique em \"Salvar Configurações\" para aplicar.")
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setFeedback(null)

    const parsedDaily = Number.parseInt(dailyLimit, 10)
    const parsedMonthly = Number.parseInt(monthlyLimit, 10)
    const parsedWarning = Number.parseInt(warningPercent, 10)
    const parsedLatency = Number.parseInt(maxLatencyMs, 10)
    const parsedHitl = Number.parseInt(maxPendingHitl, 10)
    const parsedErrorRate = Number.parseInt(maxErrorRate, 10)

    if (
      !Number.isFinite(parsedDaily) ||
      parsedDaily < 10 ||
      !Number.isFinite(parsedMonthly) ||
      parsedMonthly < 50
    ) {
      setError("Informe limites críticos de consumo válidos (mínimo 10/dia e 50/mês).")
      return
    }
    if (parsedMonthly < parsedDaily) {
      setError("O limite crítico mensal deve ser maior ou igual ao limite crítico diário.")
      return
    }
    if (!Number.isFinite(parsedWarning) || parsedWarning < 50 || parsedWarning > 95) {
      setError("O patamar preventivo deve estar entre 50% e 95%.")
      return
    }
    if (!Number.isFinite(parsedLatency) || parsedLatency < 500) {
      setError("A latência média máxima deve ser de pelo menos 500ms.")
      return
    }
    if (!Number.isFinite(parsedHitl) || parsedHitl < 1) {
      setError("O limite da fila HITL deve ser de pelo menos 1 pendência.")
      return
    }
    if (!Number.isFinite(parsedErrorRate) || parsedErrorRate < 1 || parsedErrorRate > 100) {
      setError("A taxa de erro máxima deve estar entre 1% e 100%.")
      return
    }

    // Automatically include any valid email currently typed in the input field
    const effectiveEmails = [...emails]
    const pendingInput = newEmailInput.trim()
    if (pendingInput) {
      const candidates = pendingInput
        .split(/[,;\s]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
      const invalid = candidates.find(
        (addr) => !SIMPLE_EMAIL_REGEX.test(addr) || addr.length > 254
      )
      if (invalid) {
        setError(`Endereço de e-mail inválido no campo de entrada: "${invalid}".`)
        return
      }
      for (const addr of candidates) {
        if (!effectiveEmails.includes(addr) && effectiveEmails.length < 10) {
          effectiveEmails.push(addr)
        }
      }
      setEmails(effectiveEmails)
      setNewEmailInput("")
    }

    if (enabled && effectiveEmails.length === 0) {
      setError("Cadastre ao menos um e-mail administrativo enquanto os alertas estiverem ativos.")
      return
    }

    setSaving(true)
    try {
      const res = await fetch("/api/admin/alert-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          dailyCreditsCriticalLimit: parsedDaily,
          monthlyCreditsCriticalLimit: parsedMonthly,
          warningPercent: parsedWarning,
          maxAvgLatencyMs: parsedLatency,
          maxPendingHitlQueue: parsedHitl,
          maxErrorRatePercent: parsedErrorRate,
          notificationEmails: effectiveEmails,
          notifyOnConsumptionOverload: notifyOnConsumption,
          notifyOnLatencyDegradation: notifyOnLatency,
          notifyOnPipelineFailures: notifyOnPipeline,
        }),
      })
      const data = (await res.json()) as {
        ok?: boolean
        settings?: AdminAlertSettings
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Não foi possível salvar as configurações de alertas.")
      }
      if (data.settings) {
        setLastUpdatedInfo({
          by: data.settings.updatedBy,
          at: data.settings.updatedAt,
        })
      }
      setFeedback("Configurações de alertas de infraestrutura salvas e registradas no Log de Auditoria.")
      onSettingsSaved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar configurações.")
    } finally {
      setSaving(false)
    }
  }

  async function handleSendTestAlert() {
    setError(null)
    setFeedback(null)
    if (emails.length === 0) {
      setError("Adicione ao menos um e-mail administrativo antes de testar o envio.")
      return
    }

    setTesting(true)
    try {
      const res = await fetch("/api/admin/alert-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_test",
          recipients: emails,
        }),
      })
      const data = (await res.json()) as {
        ok?: boolean
        emailStatus?: string
        deliveredTo?: string[]
        emailError?: string
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || "Falha ao enviar alerta de teste.")
      }

      if (data.emailStatus === "sent") {
        setFeedback(
          `Alerta de teste enviado com sucesso via Resend para ${data.deliveredTo?.join(", ") || emails.join(", ")}.`
        )
      } else if (data.emailStatus === "not_configured") {
        setFeedback(
          "Simulação concluída: configure RESEND_API_KEY e ALERT_EMAIL_FROM no servidor para entregas reais por e-mail."
        )
      } else {
        throw new Error(data.emailError || "Não foi possível entregar o e-mail de teste.")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao testar envio de alerta.")
    } finally {
      setTesting(false)
    }
  }

  async function handleEvaluateAndNotify() {
    setError(null)
    setFeedback(null)
    if (emails.length === 0) {
      setError("Adicione ao menos um e-mail administrativo antes de verificar e notificar.")
      return
    }

    setEvaluating(true)
    try {
      const res = await fetch("/api/admin/alert-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "evaluate_and_notify",
          recipients: emails,
        }),
      })
      const data = (await res.json()) as {
        ok?: boolean
        breached?: boolean
        breaches?: string[]
        emailStatus?: string
        deliveredTo?: string[]
        emailError?: string
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || "Falha ao avaliar sobrecarga da infraestrutura.")
      }

      if (!data.breached) {
        setFeedback(
          "Verificação concluída: nenhum limite crítico de consumo ou sobrecarga foi violado no momento."
        )
      } else if (data.emailStatus === "sent") {
        setFeedback(
          `Sobrecarga detectada (${data.breaches?.length ?? 1} alerta(s)) — aviso enviado via Resend para ${data.deliveredTo?.join(", ") || emails.join(", ")}.`
        )
      } else if (data.emailStatus === "not_configured") {
        setFeedback(
          `Sobrecarga detectada (${data.breaches?.join(" ")}) — configure RESEND_API_KEY e ALERT_EMAIL_FROM no servidor para disparo automático por e-mail.`
        )
      } else {
        throw new Error(data.emailError || "Sobrecarga detectada, mas o envio de e-mail falhou.")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao verificar sobrecarga.")
    } finally {
      setEvaluating(false)
    }
  }

  const parsedDailyNum = Math.max(1, Number.parseInt(dailyLimit, 10) || 5000)
  const parsedMonthlyNum = Math.max(1, Number.parseInt(monthlyLimit, 10) || 50000)
  const parsedWarningRatio = Math.min(0.95, Math.max(0.5, (Number.parseInt(warningPercent, 10) || 80) / 100))
  const parsedLatencyNum = Math.max(500, Number.parseInt(maxLatencyMs, 10) || 5000)
  const parsedErrorNum = Math.max(1, Number.parseInt(maxErrorRate, 10) || 10)

  const dailyRatio = metrics ? metrics.dailyCreditsUsed / parsedDailyNum : 0
  const monthlyRatio = metrics ? metrics.monthlyCreditsUsed / parsedMonthlyNum : 0
  const latencyRatio = metrics ? metrics.avgLatencyMs / parsedLatencyNum : 0
  const errorRatio = metrics ? metrics.errorRatePercent / parsedErrorNum : 0

  const dailyTone = computeUsageTone(dailyRatio, parsedWarningRatio)
  const monthlyTone = computeUsageTone(monthlyRatio, parsedWarningRatio)
  const latencyTone = computeUsageTone(latencyRatio, parsedWarningRatio)
  const errorTone = computeUsageTone(errorRatio, parsedWarningRatio)

  return (
    <section
      aria-label="Configurações de Alertas"
      className="border border-white/10 bg-[#101e25]"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-white/15 bg-[#0c151b] text-[#6fe4d4]">
            <SlidersHorizontal className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-medium tracking-[-0.01em] text-white">
                Configurações de Alertas
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[11px] font-medium ${
                  enabled
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : "border-white/15 bg-[#0c151b] text-[#8fa19e]"
                }`}
              >
                <BellRing className="h-3 w-3" />
                {enabled ? "Monitoramento Ativo" : "Pausado"}
              </span>
              <span
                className={`border px-2 py-0.5 text-[10px] uppercase tracking-[0.1em] ${
                  resendConfigured
                    ? "border-[#6fe4d4]/40 bg-[#6fe4d4]/10 text-[#6fe4d4]"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                }`}
              >
                {resendConfigured ? "Resend Conectado" : "Resend em Modo Local"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#8fa19e]">
              Defina limites críticos de consumo da plataforma, patamares de sobrecarga e os e-mails de administradores que devem receber avisos urgentes.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          disabled={loading}
          className={`inline-flex h-8 items-center gap-1.5 border px-3 text-xs font-medium transition self-start sm:self-auto whitespace-nowrap ${
            enabled
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
              : "border-white/15 bg-[#0c151b] text-[#9fb1ae] hover:text-white"
          }`}
        >
          {enabled ? "Alertas Ativos" : "Ativar Alertas"}
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-[#8fa19e]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
          Carregando configurações de alertas da infraestrutura...
        </div>
      ) : (
        <form onSubmit={(e) => void handleSave(e)}>
          {/* Live Threshold Proximity Strip */}
          {metrics && (
            <div className="grid divide-y divide-white/10 border-b border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
              <div className="p-4">
                <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.12em] text-[#718481]">
                  <span>Consumo 24h</span>
                  <span className={`font-mono tabular-nums ${dailyTone.textClass}`}>
                    {Math.round(dailyRatio * 100)}%
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-sm tabular-nums text-white">
                  {metrics.dailyCreditsUsed.toLocaleString("pt-BR")} /{" "}
                  <span className="text-[#8fa19e]">
                    {parsedDailyNum.toLocaleString("pt-BR")}
                  </span>
                </p>
                <div className="mt-2 h-1.5 w-full bg-[#0c151b]">
                  <div
                    className={`h-full transition-all ${dailyTone.barClass}`}
                    style={{ width: `${Math.min(100, Math.round(dailyRatio * 100))}%` }}
                  />
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.12em] text-[#718481]">
                  <span>Consumo Mensal</span>
                  <span className={`font-mono tabular-nums ${monthlyTone.textClass}`}>
                    {Math.round(monthlyRatio * 100)}%
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-sm tabular-nums text-white">
                  {metrics.monthlyCreditsUsed.toLocaleString("pt-BR")} /{" "}
                  <span className="text-[#8fa19e]">
                    {parsedMonthlyNum.toLocaleString("pt-BR")}
                  </span>
                </p>
                <div className="mt-2 h-1.5 w-full bg-[#0c151b]">
                  <div
                    className={`h-full transition-all ${monthlyTone.barClass}`}
                    style={{ width: `${Math.min(100, Math.round(monthlyRatio * 100))}%` }}
                  />
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.12em] text-[#718481]">
                  <span>Latência Média</span>
                  <span className={`font-mono tabular-nums ${latencyTone.textClass}`}>
                    {Math.round(latencyRatio * 100)}%
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-sm tabular-nums text-white">
                  {metrics.avgLatencyMs}ms /{" "}
                  <span className="text-[#8fa19e]">{parsedLatencyNum}ms</span>
                </p>
                <div className="mt-2 h-1.5 w-full bg-[#0c151b]">
                  <div
                    className={`h-full transition-all ${latencyTone.barClass}`}
                    style={{ width: `${Math.min(100, Math.round(latencyRatio * 100))}%` }}
                  />
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.12em] text-[#718481]">
                  <span>Taxa de Erro (24h)</span>
                  <span className={`font-mono tabular-nums ${errorTone.textClass}`}>
                    {metrics.errorRatePercent}%
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-sm tabular-nums text-white">
                  {metrics.errorRatePercent}% /{" "}
                  <span className="text-[#8fa19e]">limite {parsedErrorNum}%</span>
                </p>
                <div className="mt-2 h-1.5 w-full bg-[#0c151b]">
                  <div
                    className={`h-full transition-all ${errorTone.barClass}`}
                    style={{ width: `${Math.min(100, Math.round(errorRatio * 100))}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Feedback Banners */}
          {error && (
            <div className="flex items-center gap-2 border-b border-red-500/40 bg-red-500/10 px-5 py-3 text-xs text-red-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-300" />
              <span>{error}</span>
            </div>
          )}
          {feedback && (
            <div className="flex items-center gap-2 border-b border-emerald-500/40 bg-emerald-500/10 px-5 py-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{feedback}</span>
            </div>
          )}

          {/* Main Form Grid */}
          <div className="grid divide-y divide-white/10 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            {/* Left Column: Critical Consumption & Infra Overload Thresholds */}
            <div className="space-y-5 p-5">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9fb1ae]">
                  Limites Críticos de Consumo & Sobrecarga
                </h3>
                <p className="mt-1 text-xs text-[#718481]">
                  Quando qualquer indicador atingir o patamar crítico, os alertas são escalonados para os administradores.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs text-[#c7d9d6]">
                    Limite Crítico Diário (créditos / 24h)
                  </span>
                  <input
                    type="number"
                    min={10}
                    max={10000000}
                    value={dailyLimit}
                    onChange={(e) => setDailyLimit(e.target.value)}
                    className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm tabular-nums text-white focus:border-[#6fe4d4] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-[#c7d9d6]">
                    Limite Crítico Mensal (créditos)
                  </span>
                  <input
                    type="number"
                    min={50}
                    max={100000000}
                    value={monthlyLimit}
                    onChange={(e) => setMonthlyLimit(e.target.value)}
                    className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm tabular-nums text-white focus:border-[#6fe4d4] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-[#c7d9d6]">
                    Patamar Preventivo de Aviso (%)
                  </span>
                  <input
                    type="number"
                    min={50}
                    max={95}
                    value={warningPercent}
                    onChange={(e) => setWarningPercent(e.target.value)}
                    className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm tabular-nums text-white focus:border-[#6fe4d4] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-[#c7d9d6]">
                    Latência Média Máxima (ms)
                  </span>
                  <input
                    type="number"
                    min={500}
                    max={60000}
                    step={100}
                    value={maxLatencyMs}
                    onChange={(e) => setMaxLatencyMs(e.target.value)}
                    className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm tabular-nums text-white focus:border-[#6fe4d4] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-[#c7d9d6]">
                    Acúmulo Máximo na Fila HITL
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={maxPendingHitl}
                    onChange={(e) => setMaxPendingHitl(e.target.value)}
                    className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm tabular-nums text-white focus:border-[#6fe4d4] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-[#c7d9d6]">
                    Taxa de Erro Máxima (24h, %)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={maxErrorRate}
                    onChange={(e) => setMaxErrorRate(e.target.value)}
                    className="mt-1.5 h-9 w-full border border-white/15 bg-[#0c151b] px-3 font-mono text-sm tabular-nums text-white focus:border-[#6fe4d4] focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* Right Column: Admin Notification Emails & Trigger Rules */}
            <div className="space-y-5 p-5">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9fb1ae]">
                  E-mails de Notificação para Administradores
                </h3>
                <p className="mt-1 text-xs text-[#718481]">
                  Destinatários que receberão avisos de sobrecarga na infraestrutura (máximo 10 endereços).
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#718481]" />
                  <input
                    type="text"
                    inputMode="email"
                    value={newEmailInput}
                    onChange={(e) => setNewEmailInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        handleAddEmail()
                      }
                    }}
                    placeholder="admin@suaempresa.com.br (ou vários separados por vírgula)"
                    className="h-9 w-full border border-white/15 bg-[#0c151b] pl-8 pr-3 text-xs text-white placeholder:text-[#657976] focus:border-[#6fe4d4] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddEmail}
                  className="inline-flex h-9 items-center gap-1 border border-[#6fe4d4]/40 bg-[#6fe4d4]/10 px-3 text-xs font-medium text-[#6fe4d4] transition hover:bg-[#6fe4d4]/20 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar
                </button>
              </div>

              {emails.length === 0 ? (
                <div className="border border-dashed border-white/15 bg-[#0c151b]/60 px-3.5 py-3 text-xs text-[#718481]">
                  Nenhum e-mail administrativo adicionado. Inclua ao menos um destinatário para receber avisos de sobrecarga.
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {emails.map((addr) => (
                    <span
                      key={addr}
                      className="inline-flex items-center gap-1.5 border border-white/15 bg-[#0c151b] px-2.5 py-1 font-mono text-xs text-[#d4e1de]"
                    >
                      <span>{addr}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveEmail(addr)}
                        aria-label={`Remover ${addr}`}
                        className="text-[#718481] transition hover:text-red-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 border-t border-white/10 pt-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#718481]">
                  Gatilhos de Notificação por E-mail
                </p>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#c7d9d6]">
                  <input
                    type="checkbox"
                    checked={notifyOnConsumption}
                    onChange={(e) => setNotifyOnConsumption(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#6fe4d4]"
                  />
                  <span>
                    <strong className="font-medium text-white">Sobrecarga de consumo:</strong>{" "}
                    notificar ao atingir o patamar preventivo ou limite crítico diário/mensal.
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#c7d9d6]">
                  <input
                    type="checkbox"
                    checked={notifyOnLatency}
                    onChange={(e) => setNotifyOnLatency(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#6fe4d4]"
                  />
                  <span>
                    <strong className="font-medium text-white">Degradação de latência:</strong>{" "}
                    avisar quando a média de resposta superar o SLA configurado (Gemini, Pinecone, Cohere).
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#c7d9d6]">
                  <input
                    type="checkbox"
                    checked={notifyOnPipeline}
                    onChange={(e) => setNotifyOnPipeline(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#6fe4d4]"
                  />
                  <span>
                    <strong className="font-medium text-white">Falhas de pipeline & fila HITL:</strong>{" "}
                    disparar alerta ao exceder a taxa máxima de erros ou backlog humano.
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Footer Action Bar */}
          <div className="flex flex-col gap-3 border-t border-white/10 bg-[#0c151b]/70 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] text-[#718481]">
              {lastUpdatedInfo.at ? (
                <>
                  Última atualização:{" "}
                  <span className="font-mono text-[#9fb1ae]">
                    {new Date(lastUpdatedInfo.at).toLocaleString("pt-BR")}
                  </span>
                  {lastUpdatedInfo.by ? ` por ${lastUpdatedInfo.by}` : ""}
                </>
              ) : (
                "Valores padrão ativos — salve para personalizar os limiares da plataforma."
              )}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={evaluating || testing || saving}
                onClick={handleResetDefaults}
                className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#9fb1ae] transition hover:border-white/30 hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restaurar Padrões
              </button>

              <button
                type="button"
                disabled={evaluating || testing || saving || emails.length === 0}
                onClick={() => void handleEvaluateAndNotify()}
                className="inline-flex h-9 items-center gap-1.5 border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap"
              >
                {evaluating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                Verificar & Notificar
              </button>

              <button
                type="button"
                disabled={testing || evaluating || saving || emails.length === 0}
                onClick={() => void handleSendTestAlert()}
                className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#101e25] px-3 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Enviar Alerta de Teste
              </button>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 bg-[#6fe4d4] px-4 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Salvar Configurações
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  )
}
