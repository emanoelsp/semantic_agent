import { NextRequest, NextResponse } from "next/server"
import { requireAdmin, verifySameOriginMutation } from "@/lib/admin-auth"
import {
  completeAdminOnboarding,
  getAdminOnboardingState,
  getFirebaseAdmin,
  recordAdminAuditLog,
  resetAdminOnboardingState,
  saveAdminOnboardingStepValidation,
  type AdminOnboardingState,
  type OnboardingStepId,
} from "@/lib/firebase/admin"

export interface OnboardingEnvVarStatus {
  name: string
  scope: "server" | "public"
  required: boolean
  secret: boolean
  present: boolean
  formatValid: boolean
  /** Safe non-secret diagnostic value (always null for secret variables) */
  safePreview: string | null
  description: string
}

export interface OnboardingValidationCheckItem {
  id: string
  label: string
  passed: boolean
  detail: string
  latencyMs?: number | null
}

export interface OnboardingStepDefinitionSnapshot {
  id: OnboardingStepId
  order: number
  title: string
  shortLabel: string
  description: string
  remediationGuide: string
  envVars: OnboardingEnvVarStatus[]
  allRequiredPresent: boolean
  validated: boolean
  validatedAt?: string
  validatedBy?: string
  latencyMs?: number | null
  summary?: string
}

const VALID_STEPS: ReadonlyArray<OnboardingStepId> = [
  "firebase",
  "resend",
  "pinecone",
  "gemini",
]

function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return typeof value === "string" && (VALID_STEPS as ReadonlyArray<string>).includes(value)
}

function normalizeEnvValue(name: string): string {
  const raw = process.env[name]
  return typeof raw === "string" ? raw.trim() : ""
}

function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 254) return false
  // Supports both plain "ops@domain.com" and RFC-5322 "Display Name <ops@domain.com>"
  const angleMatch = trimmed.match(/<([^<>]+)>$/)
  const candidate = angleMatch ? angleMatch[1]!.trim() : trimmed
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidate)
}

function isValidEmailList(value: string): boolean {
  const items = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
  return items.length > 0 && items.every((email) => isValidEmailAddress(email))
}

function isValidPemPrivateKey(value: string): boolean {
  const normalized = value.replace(/\\n/g, "\n")
  return (
    normalized.includes("-----BEGIN PRIVATE KEY-----") &&
    normalized.includes("-----END PRIVATE KEY-----") &&
    normalized.length >= 120
  )
}

/**
 * Strictly validates PINECONE_INDEX_HOST against an HTTPS *.pinecone.io allowlist
 * and blocks loopback, IP literals, credentials, and private/metadata addresses.
 */
function parseSafePineconeHost(rawHost: string): { valid: true; origin: string; hostname: string } | { valid: false; reason: string } {
  const trimmed = rawHost.trim()
  if (!trimmed) {
    return { valid: false, reason: "PINECONE_INDEX_HOST não configurada no servidor." }
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    return { valid: false, reason: "Formato de URL inválido em PINECONE_INDEX_HOST." }
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "PINECONE_INDEX_HOST deve usar HTTPS." }
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: "PINECONE_INDEX_HOST não pode conter credenciais na URL." }
  }
  const hostname = parsed.hostname.toLowerCase()
  const isIpLiteral = /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(":")
  if (
    isIpLiteral ||
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return { valid: false, reason: "Endereços locais ou IPs diretos não são permitidos." }
  }
  if (!hostname.endsWith(".pinecone.io") || hostname === ".pinecone.io") {
    return {
      valid: false,
      reason: "O host do índice deve pertencer ao domínio oficial *.pinecone.io.",
    }
  }
  return { valid: true, origin: `https://${hostname}`, hostname }
}

function buildStepSnapshots(state: AdminOnboardingState): OnboardingStepDefinitionSnapshot[] {
  // Step 1: Firebase Auth & Admin SDK
  const fbProjectId = normalizeEnvValue("FIREBASE_PROJECT_ID")
  const fbClientEmail = normalizeEnvValue("FIREBASE_CLIENT_EMAIL")
  const fbPrivateKey = normalizeEnvValue("FIREBASE_PRIVATE_KEY")
  const fbWebApiKey = normalizeEnvValue("NEXT_PUBLIC_FIREBASE_API_KEY")
  const fbWebAuthDomain = normalizeEnvValue("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN")
  const fbWebProjectId = normalizeEnvValue("NEXT_PUBLIC_FIREBASE_PROJECT_ID")
  const adminEmails = normalizeEnvValue("ADMIN_EMAILS")

  const firebaseVars: OnboardingEnvVarStatus[] = [
    {
      name: "FIREBASE_PROJECT_ID",
      scope: "server",
      required: true,
      secret: false,
      present: Boolean(fbProjectId),
      formatValid: /^[a-z0-9-]{4,64}$/i.test(fbProjectId),
      safePreview: fbProjectId || null,
      description: "ID do projeto Firebase utilizado pelo Admin SDK.",
    },
    {
      name: "FIREBASE_CLIENT_EMAIL",
      scope: "server",
      required: true,
      secret: false,
      present: Boolean(fbClientEmail),
      formatValid: isValidEmailAddress(fbClientEmail),
      safePreview: fbClientEmail || null,
      description: "Conta de serviço IAM com permissão de Auth e Firestore.",
    },
    {
      name: "FIREBASE_PRIVATE_KEY",
      scope: "server",
      required: true,
      secret: true,
      present: Boolean(fbPrivateKey),
      formatValid: isValidPemPrivateKey(fbPrivateKey),
      safePreview: null,
      description: "Chave privada PEM da conta de serviço (exclusiva do servidor).",
    },
    {
      name: "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
      scope: "public",
      required: true,
      secret: false,
      present: Boolean(fbWebAuthDomain),
      formatValid: /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(fbWebAuthDomain),
      safePreview: fbWebAuthDomain || null,
      description: "Domínio público de autenticação Firebase Auth no cliente.",
    },
    {
      name: "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
      scope: "public",
      required: true,
      secret: false,
      present: Boolean(fbWebProjectId),
      formatValid: Boolean(fbWebProjectId) && (!fbProjectId || fbWebProjectId === fbProjectId),
      safePreview: fbWebProjectId || null,
      description: "Deve corresponder ao mesmo projeto configurado no Admin SDK.",
    },
    {
      name: "NEXT_PUBLIC_FIREBASE_API_KEY",
      scope: "public",
      required: true,
      secret: false,
      present: Boolean(fbWebApiKey),
      formatValid: fbWebApiKey.length >= 20,
      safePreview: fbWebApiKey ? "Configurada (chave pública web)" : null,
      description: "Chave pública do app Web para fluxo de login Firebase Auth.",
    },
    {
      name: "ADMIN_EMAILS",
      scope: "server",
      required: false,
      secret: false,
      present: Boolean(adminEmails),
      formatValid: !adminEmails || isValidEmailList(adminEmails),
      safePreview: adminEmails
        ? `${adminEmails.split(",").filter((s) => s.trim()).length} e-mail(s) autorizado(s)`
        : null,
      description: "Lista separada por vírgula de administradores iniciais da plataforma.",
    },
  ]

  // Step 2: Resend API Key & Alert Sender
  const resendApiKey = normalizeEnvValue("RESEND_API_KEY")
  const alertEmailFrom = normalizeEnvValue("ALERT_EMAIL_FROM")

  const resendVars: OnboardingEnvVarStatus[] = [
    {
      name: "RESEND_API_KEY",
      scope: "server",
      required: true,
      secret: true,
      present: Boolean(resendApiKey),
      formatValid: resendApiKey.startsWith("re_") && resendApiKey.length >= 16,
      safePreview: null,
      description: "Chave de API do Resend para alertas de orçamento e sobrecarga.",
    },
    {
      name: "ALERT_EMAIL_FROM",
      scope: "server",
      required: true,
      secret: false,
      present: Boolean(alertEmailFrom),
      formatValid: isValidEmailAddress(alertEmailFrom),
      safePreview: alertEmailFrom || null,
      description: "Endereço remetente verificado no domínio configurado no Resend.",
    },
  ]

  // Step 3: Pinecone Vector DB Credentials
  const pineconeApiKey = normalizeEnvValue("PINECONE_API_KEY")
  const pineconeHost = normalizeEnvValue("PINECONE_INDEX_HOST")
  const pineconeNamespace = normalizeEnvValue("PINECONE_NAMESPACE")
  const parsedPineconeHost = parseSafePineconeHost(pineconeHost)

  const pineconeVars: OnboardingEnvVarStatus[] = [
    {
      name: "PINECONE_API_KEY",
      scope: "server",
      required: true,
      secret: true,
      present: Boolean(pineconeApiKey),
      formatValid: pineconeApiKey.length >= 16,
      safePreview: null,
      description: "Chave de autenticação do índice vetorial ECLASS 14.0 no Pinecone.",
    },
    {
      name: "PINECONE_INDEX_HOST",
      scope: "server",
      required: true,
      secret: false,
      present: Boolean(pineconeHost),
      formatValid: parsedPineconeHost.valid,
      safePreview: parsedPineconeHost.valid ? parsedPineconeHost.hostname : pineconeHost || null,
      description: "Endpoint HTTPS do índice Pinecone (*.pinecone.io).",
    },
    {
      name: "PINECONE_NAMESPACE",
      scope: "server",
      required: false,
      secret: false,
      present: Boolean(pineconeNamespace),
      formatValid: true,
      safePreview: pineconeNamespace || "default (padrão)",
      description: "Namespace opcional para isolar vetores da ontologia ECLASS.",
    },
  ]

  // Step 4: Gemini AI & Runtime Security Readiness
  const geminiApiKey = normalizeEnvValue("GEMINI_API_KEY")
  const sessionSecret = normalizeEnvValue("SESSION_SECRET")
  const cohereApiKey = normalizeEnvValue("COHERE_API_KEY")

  const geminiVars: OnboardingEnvVarStatus[] = [
    {
      name: "GEMINI_API_KEY",
      scope: "server",
      required: true,
      secret: true,
      present: Boolean(geminiApiKey),
      formatValid: geminiApiKey.length >= 20,
      safePreview: null,
      description: "Chave server-side do Google Gemini para raciocínio semântico e extração PDF.",
    },
    {
      name: "SESSION_SECRET",
      scope: "server",
      required: false,
      secret: true,
      present: Boolean(sessionSecret),
      formatValid: !sessionSecret || sessionSecret.length >= 16,
      safePreview: null,
      description: "Segredo de assinatura de sessão HTTP-only (recomendado ≥ 32 caracteres).",
    },
    {
      name: "COHERE_API_KEY",
      scope: "server",
      required: false,
      secret: true,
      present: Boolean(cohereApiKey),
      formatValid: !cohereApiKey || cohereApiKey.length >= 16,
      safePreview: null,
      description: "Opcional — acelera reordenação semântica de candidatos ECLASS.",
    },
  ]

  const buildDef = (
    id: OnboardingStepId,
    order: number,
    title: string,
    shortLabel: string,
    description: string,
    remediationGuide: string,
    envVars: OnboardingEnvVarStatus[]
  ): OnboardingStepDefinitionSnapshot => {
    const saved = state.steps[id]
    const allRequiredPresent = envVars.filter((v) => v.required).every((v) => v.present)
    return {
      id,
      order,
      title,
      shortLabel,
      description,
      remediationGuide,
      envVars,
      allRequiredPresent,
      validated: Boolean(saved?.validated),
      validatedAt: saved?.validatedAt,
      validatedBy: saved?.validatedBy,
      latencyMs: saved?.latencyMs ?? null,
      summary: saved?.summary,
    }
  }

  return [
    buildDef(
      "firebase",
      1,
      "Firebase Auth & Admin SDK",
      "Firebase Auth",
      "Valida a conta de serviço do Firebase Admin, a consistência do projeto web e a conectividade ativa com Firebase Auth e Firestore.",
      "Defina as variáveis do Firebase Admin e Web App em Settings → Secrets (ou .env.local), reinicie o servidor e clique em Validar credenciais.",
      firebaseVars
    ),
    buildDef(
      "resend",
      2,
      "Resend API Key & Remetente de Alertas",
      "Resend E-mail",
      "Valida a chave server-side do Resend e o endereço remetente responsável pelos alertas de orçamento (80%, 90%, 100%) e sobrecarga.",
      "Configure RESEND_API_KEY e ALERT_EMAIL_FROM nos segredos do servidor com um domínio verificado no painel do Resend.",
      resendVars
    ),
    buildDef(
      "pinecone",
      3,
      "Credenciais Pinecone Vector DB",
      "Pinecone RAG",
      "Verifica o host oficial *.pinecone.io e autentica em tempo real contra /describe_index_stats para confirmar o acesso ao índice ECLASS 14.0.",
      "Configure PINECONE_API_KEY e PINECONE_INDEX_HOST (formato https://<index>.svc.<env>.pinecone.io) nos segredos do servidor.",
      pineconeVars
    ),
    buildDef(
      "gemini",
      4,
      "Google Gemini AI & Prontidão Operacional",
      "Gemini & Conclusão",
      "Confirma a conectividade com o modelo Gemini server-side e consolida a prontidão do ambiente antes de concluir o onboarding administrativo.",
      "Configure GEMINI_API_KEY (e opcionalmente SESSION_SECRET e COHERE_API_KEY) nos segredos do servidor e valide para liberar a conclusão.",
      geminiVars
    ),
  ]
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 5500
): Promise<{ res: Response; latencyMs: number }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
    })
    return { res, latencyMs: Math.max(1, Date.now() - started) }
  } finally {
    clearTimeout(timer)
  }
}

async function runFirebaseValidation(): Promise<{
  ok: boolean
  latencyMs: number | null
  summary: string
  checks: OnboardingValidationCheckItem[]
}> {
  const checks: OnboardingValidationCheckItem[] = []
  const projectId = normalizeEnvValue("FIREBASE_PROJECT_ID")
  const clientEmail = normalizeEnvValue("FIREBASE_CLIENT_EMAIL")
  const privateKey = normalizeEnvValue("FIREBASE_PRIVATE_KEY")
  const webApiKey = normalizeEnvValue("NEXT_PUBLIC_FIREBASE_API_KEY")
  const webAuthDomain = normalizeEnvValue("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN")
  const webProjectId = normalizeEnvValue("NEXT_PUBLIC_FIREBASE_PROJECT_ID")

  const envPresent = Boolean(projectId && clientEmail && privateKey)
  checks.push({
    id: "firebase_admin_env",
    label: "Variáveis da conta de serviço Firebase Admin",
    passed: envPresent,
    detail: envPresent
      ? `Projeto ${projectId} configurado com conta de serviço.`
      : "Defina FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY no servidor.",
  })

  const pemValid = Boolean(privateKey) && isValidPemPrivateKey(privateKey)
  checks.push({
    id: "firebase_pem_format",
    label: "Integridade da chave privada PEM",
    passed: pemValid,
    detail: pemValid
      ? "Cabeçalho e estrutura PEM validados no servidor."
      : "FIREBASE_PRIVATE_KEY ausente ou sem delimitadores BEGIN/END PRIVATE KEY.",
  })

  const webConfigPresent = Boolean(webApiKey && webAuthDomain && webProjectId)
  const projectAligned = !projectId || !webProjectId || projectId === webProjectId
  checks.push({
    id: "firebase_web_auth",
    label: "Configuração Web Firebase Auth",
    passed: webConfigPresent && projectAligned,
    detail: !webConfigPresent
      ? "Defina NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN e NEXT_PUBLIC_FIREBASE_PROJECT_ID."
      : !projectAligned
        ? `Divergência de projeto: servidor (${projectId}) difere do cliente (${webProjectId}).`
        : `Domínio ${webAuthDomain} alinhado ao projeto ${webProjectId}.`,
  })

  let totalLatency: number | null = null
  if (envPresent && pemValid) {
    const started = Date.now()
    try {
      const { auth, db } = getFirebaseAdmin()
      if (!auth || !db) {
        checks.push({
          id: "firebase_live_auth",
          label: "Conectividade ativa com Firebase Auth & Firestore",
          passed: false,
          detail:
            "O SDK Firebase Admin não inicializou. Verifique a formatação das quebras de linha (\\n) em FIREBASE_PRIVATE_KEY.",
        })
      } else {
        await auth.listUsers(1)
        await db.collection("system_settings").limit(1).get()
        totalLatency = Math.max(1, Date.now() - started)
        checks.push({
          id: "firebase_live_auth",
          label: "Conectividade ativa com Firebase Auth & Firestore",
          passed: true,
          latencyMs: totalLatency,
          detail: `Autenticação IAM e consulta ao Firestore respondendo em ${totalLatency}ms.`,
        })
      }
    } catch (err) {
      totalLatency = Math.max(1, Date.now() - started)
      const msg = err instanceof Error ? err.message : "Falha ao autenticar no Firebase Admin."
      checks.push({
        id: "firebase_live_auth",
        label: "Conectividade ativa com Firebase Auth & Firestore",
        passed: false,
        latencyMs: totalLatency,
        detail: `Erro de conexão com Firebase: ${msg.slice(0, 160)}`,
      })
    }
  } else {
    checks.push({
      id: "firebase_live_auth",
      label: "Conectividade ativa com Firebase Auth & Firestore",
      passed: false,
      detail: "Aguardando variáveis obrigatórias válidas para testar a conexão.",
    })
  }

  const ok = checks.every((c) => c.passed)
  return {
    ok,
    latencyMs: totalLatency,
    summary: ok
      ? `Firebase Auth e Firestore validados (${projectId}${totalLatency ? ` · ${totalLatency}ms` : ""})`
      : "Validação do Firebase Auth pendente — revise os itens sinalizados.",
    checks,
  }
}

async function runResendValidation(): Promise<{
  ok: boolean
  latencyMs: number | null
  summary: string
  checks: OnboardingValidationCheckItem[]
}> {
  const checks: OnboardingValidationCheckItem[] = []
  const apiKey = normalizeEnvValue("RESEND_API_KEY")
  const fromEmail = normalizeEnvValue("ALERT_EMAIL_FROM")

  const keyFormatOk = apiKey.startsWith("re_") && apiKey.length >= 16
  checks.push({
    id: "resend_key_format",
    label: "Presença e formato de RESEND_API_KEY",
    passed: keyFormatOk,
    detail: keyFormatOk
      ? "Chave server-side detectada com prefixo válido do Resend."
      : "Configure RESEND_API_KEY (formato re_...) nos segredos do servidor.",
  })

  const fromValid = isValidEmailAddress(fromEmail)
  checks.push({
    id: "resend_sender_format",
    label: "Endereço remetente ALERT_EMAIL_FROM",
    passed: fromValid,
    detail: fromValid
      ? `Remetente configurado: ${fromEmail}`
      : "Defina ALERT_EMAIL_FROM com um e-mail válido (ex.: alertas@seudominio.com).",
  })

  let latencyMs: number | null = null
  if (keyFormatOk) {
    try {
      const { res, latencyMs: elapsed } = await fetchWithTimeout(
        "https://api.resend.com/domains",
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
          },
        }
      )
      latencyMs = elapsed
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          data?: Array<{ name?: string; status?: string }>
        } | null
        const domains = Array.isArray(body?.data) ? body.data : []
        const verifiedCount = domains.filter((d) => d.status === "verified").length
        checks.push({
          id: "resend_live_api",
          label: "Autenticação ativa na API Resend",
          passed: true,
          latencyMs,
          detail: `Chave autenticada em ${latencyMs}ms (${verifiedCount}/${domains.length} domínio(s) verificado(s)).`,
        })
      } else {
        const errBody = (await res.json().catch(() => null)) as {
          name?: string
          message?: string
        } | null
        const errMsg = (errBody?.message || "").toLowerCase()
        // Resend's official restricted send-only keys return 401 with this exact restriction message on GET /domains
        if (res.status === 401 && errMsg.includes("restricted to only send emails")) {
          checks.push({
            id: "resend_live_api",
            label: "Autenticação ativa na API Resend",
            passed: true,
            latencyMs,
            detail: `Chave válida com escopo restrito de envio (send-only) confirmada em ${latencyMs}ms.`,
          })
        } else {
          checks.push({
            id: "resend_live_api",
            label: "Autenticação ativa na API Resend",
            passed: false,
            latencyMs,
            detail: `Resend recusou a chave (HTTP ${res.status}${errBody?.message ? `: ${errBody.message.slice(0, 120)}` : ""}).`,
          })
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro de rede ao contatar api.resend.com"
      checks.push({
        id: "resend_live_api",
        label: "Autenticação ativa na API Resend",
        passed: false,
        detail: `Falha ao conectar na API Resend: ${msg.slice(0, 140)}`,
      })
    }
  } else {
    checks.push({
      id: "resend_live_api",
      label: "Autenticação ativa na API Resend",
      passed: false,
      detail: "Aguardando RESEND_API_KEY válida para verificar conectividade.",
    })
  }

  const ok = checks.every((c) => c.passed)
  return {
    ok,
    latencyMs,
    summary: ok
      ? `Resend autenticado (${fromEmail}${latencyMs ? ` · ${latencyMs}ms` : ""})`
      : "Validação do Resend falhou — verifique a chave e o remetente.",
    checks,
  }
}

async function runPineconeValidation(): Promise<{
  ok: boolean
  latencyMs: number | null
  summary: string
  checks: OnboardingValidationCheckItem[]
}> {
  const checks: OnboardingValidationCheckItem[] = []
  const apiKey = normalizeEnvValue("PINECONE_API_KEY")
  const rawHost = normalizeEnvValue("PINECONE_INDEX_HOST")
  const parsedHost = parseSafePineconeHost(rawHost)

  const keyValid = apiKey.length >= 16
  checks.push({
    id: "pinecone_key_present",
    label: "Presença de PINECONE_API_KEY",
    passed: keyValid,
    detail: keyValid
      ? "Chave de API do Pinecone presente no ambiente do servidor."
      : "Defina PINECONE_API_KEY nos segredos do servidor.",
  })

  checks.push({
    id: "pinecone_host_valid",
    label: "Validação segura de PINECONE_INDEX_HOST",
    passed: parsedHost.valid,
    detail: parsedHost.valid
      ? `Endpoint oficial verificado: ${parsedHost.hostname}`
      : parsedHost.reason,
  })

  let latencyMs: number | null = null
  if (keyValid && parsedHost.valid) {
    try {
      const { res, latencyMs: elapsed } = await fetchWithTimeout(
        `${parsedHost.origin}/describe_index_stats`,
        {
          method: "POST",
          headers: {
            "Api-Key": apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({}),
        }
      )
      latencyMs = elapsed
      if (res.ok) {
        const stats = (await res.json().catch(() => null)) as {
          totalVectorCount?: number
          dimension?: number
          namespaces?: Record<string, { vectorCount?: number }>
        } | null
        const totalVectors = typeof stats?.totalVectorCount === "number" ? stats.totalVectorCount : 0
        const dimension = typeof stats?.dimension === "number" ? stats.dimension : null
        const nsCount = stats?.namespaces ? Object.keys(stats.namespaces).length : 0
        checks.push({
          id: "pinecone_live_stats",
          label: "Conectividade ativa com o índice Pinecone",
          passed: true,
          latencyMs,
          detail: `Índice acessível em ${latencyMs}ms · ${totalVectors.toLocaleString("pt-BR")} vetores${dimension ? ` (${dimension}D)` : ""} · ${nsCount} namespace(s).`,
        })
      } else {
        checks.push({
          id: "pinecone_live_stats",
          label: "Conectividade ativa com o índice Pinecone",
          passed: false,
          latencyMs,
          detail: `Pinecone retornou HTTP ${res.status}. Confirme se PINECONE_API_KEY tem permissão para o host ${parsedHost.hostname}.`,
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro de rede ao consultar Pinecone"
      checks.push({
        id: "pinecone_live_stats",
        label: "Conectividade ativa com o índice Pinecone",
        passed: false,
        detail: `Falha ao contatar Pinecone: ${msg.slice(0, 140)}`,
      })
    }
  } else {
    checks.push({
      id: "pinecone_live_stats",
      label: "Conectividade ativa com o índice Pinecone",
      passed: false,
      detail: "Aguardando PINECONE_API_KEY e PINECONE_INDEX_HOST válidos para testar o índice.",
    })
  }

  const ok = checks.every((c) => c.passed)
  return {
    ok,
    latencyMs,
    summary: ok
      ? `Pinecone conectado (${parsedHost.valid ? parsedHost.hostname : ""}${latencyMs ? ` · ${latencyMs}ms` : ""})`
      : "Validação do Pinecone falhou — revise a chave e o host do índice.",
    checks,
  }
}

async function runGeminiValidation(): Promise<{
  ok: boolean
  latencyMs: number | null
  summary: string
  checks: OnboardingValidationCheckItem[]
}> {
  const checks: OnboardingValidationCheckItem[] = []
  const apiKey = normalizeEnvValue("GEMINI_API_KEY")
  const sessionSecret = normalizeEnvValue("SESSION_SECRET")
  const isProd = process.env.NODE_ENV === "production"

  const keyValid = apiKey.length >= 20
  checks.push({
    id: "gemini_key_present",
    label: "Presença de GEMINI_API_KEY no servidor",
    passed: keyValid,
    detail: keyValid
      ? "Chave server-side do Google Gemini detectada."
      : "Defina GEMINI_API_KEY nos segredos do servidor.",
  })

  const sessionOk = !isProd || sessionSecret.length >= 16
  checks.push({
    id: "session_secret_check",
    label: "Segredo de assinatura de sessão (SESSION_SECRET)",
    passed: sessionOk,
    detail: sessionSecret.length >= 16
      ? "SESSION_SECRET configurada no servidor."
      : isProd
        ? "SESSION_SECRET é obrigatória em produção (mínimo 16 caracteres)."
        : "Modo de desenvolvimento ativo (recomenda-se definir SESSION_SECRET antes do deploy em produção).",
  })

  let latencyMs: number | null = null
  if (keyValid) {
    try {
      const { res, latencyMs: elapsed } = await fetchWithTimeout(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash",
        {
          method: "GET",
          headers: {
            "x-goog-api-key": apiKey,
            Accept: "application/json",
          },
        }
      )
      latencyMs = elapsed
      if (res.ok) {
        checks.push({
          id: "gemini_live_api",
          label: "Autenticação ativa na API Google Gemini",
          passed: true,
          latencyMs,
          detail: `Endpoint generativelanguage.googleapis.com autenticado em ${latencyMs}ms.`,
        })
      } else {
        checks.push({
          id: "gemini_live_api",
          label: "Autenticação ativa na API Google Gemini",
          passed: false,
          latencyMs,
          detail: `Google Gemini recusou a credencial (HTTP ${res.status}). Verifique se GEMINI_API_KEY está ativa.`,
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Falha de rede na API Gemini"
      checks.push({
        id: "gemini_live_api",
        label: "Autenticação ativa na API Google Gemini",
        passed: false,
        detail: `Erro ao consultar Gemini API: ${msg.slice(0, 140)}`,
      })
    }
  } else {
    checks.push({
      id: "gemini_live_api",
      label: "Autenticação ativa na API Google Gemini",
      passed: false,
      detail: "Aguardando GEMINI_API_KEY válida para verificar conectividade.",
    })
  }

  const ok = checks.every((c) => c.passed)
  return {
    ok,
    latencyMs,
    summary: ok
      ? `Google Gemini autenticado e ambiente pronto${latencyMs ? ` (${latencyMs}ms)` : ""}`
      : "Validação do Google Gemini pendente — revise a credencial.",
    checks,
  }
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const state = await getAdminOnboardingState()
  const steps = buildStepSnapshots(state)

  return NextResponse.json({
    completed: state.completed,
    completedAt: state.completedAt ?? null,
    completedBy: state.completedBy ?? null,
    updatedAt: state.updatedAt,
    steps,
  })
}

export async function POST(request: NextRequest) {
  const originErr = verifySameOriginMutation(request)
  if (originErr) return originErr

  const guard = await requireAdmin(request)
  if (!guard.ok) return guard.response

  const body = (await request.json().catch(() => null)) as {
    action?: unknown
    step?: unknown
  } | null

  const action = typeof body?.action === "string" ? body.action : ""

  if (action === "validate") {
    if (!isOnboardingStepId(body?.step)) {
      return NextResponse.json(
        { error: "Etapa de onboarding inválida." },
        { status: 400 }
      )
    }

    const step = body.step
    const result =
      step === "firebase"
        ? await runFirebaseValidation()
        : step === "resend"
          ? await runResendValidation()
          : step === "pinecone"
            ? await runPineconeValidation()
            : await runGeminiValidation()

    const nextState = await saveAdminOnboardingStepValidation({
      step,
      validated: result.ok,
      validatedBy: guard.admin.email,
      latencyMs: result.latencyMs,
      summary: result.summary,
    })

    await recordAdminAuditLog({
      action: "onboarding_validated",
      severity: result.ok ? "info" : "warning",
      actorUid: guard.admin.uid,
      actorEmail: guard.admin.email,
      actorRole: "admin",
      targetLabel: `Onboarding · ${step.toUpperCase()}`,
      summary: result.ok
        ? `Validação da etapa ${step.toUpperCase()} aprovada no Admin Onboarding Wizard.`
        : `Validação da etapa ${step.toUpperCase()} reprovada no Admin Onboarding Wizard.`,
      metadata: {
        step,
        validated: result.ok,
        ...(result.latencyMs !== null ? { latencyMs: result.latencyMs } : {}),
      },
    }).catch(() => {})

    return NextResponse.json({
      ok: result.ok,
      step,
      latencyMs: result.latencyMs,
      summary: result.summary,
      checks: result.checks,
      completed: nextState.completed,
      completedAt: nextState.completedAt ?? null,
      completedBy: nextState.completedBy ?? null,
      updatedAt: nextState.updatedAt,
      steps: buildStepSnapshots(nextState),
    })
  }

  if (action === "complete") {
    const current = await getAdminOnboardingState()
    const missingSteps = VALID_STEPS.filter((id) => !current.steps[id]?.validated)
    if (missingSteps.length > 0) {
      return NextResponse.json(
        {
          error: `Valide todas as etapas obrigatórias antes de concluir (${missingSteps.join(", ")}).`,
          missingSteps,
        },
        { status: 400 }
      )
    }

    const completedState = await completeAdminOnboarding(guard.admin.email)

    await recordAdminAuditLog({
      action: "onboarding_validated",
      severity: "info",
      actorUid: guard.admin.uid,
      actorEmail: guard.admin.email,
      actorRole: "admin",
      targetLabel: "Onboarding Completo",
      summary: "Admin Onboarding Wizard concluído com todas as credenciais validadas.",
      metadata: {
        completed: true,
        validatedSteps: VALID_STEPS.length,
      },
    }).catch(() => {})

    return NextResponse.json({
      ok: true,
      completed: completedState.completed,
      completedAt: completedState.completedAt ?? null,
      completedBy: completedState.completedBy ?? null,
      updatedAt: completedState.updatedAt,
      steps: buildStepSnapshots(completedState),
    })
  }

  if (action === "reset") {
    const resetState = await resetAdminOnboardingState()
    return NextResponse.json({
      ok: true,
      completed: resetState.completed,
      completedAt: null,
      completedBy: null,
      updatedAt: resetState.updatedAt,
      steps: buildStepSnapshots(resetState),
    })
  }

  return NextResponse.json(
    { error: "Ação inválida. Use 'validate', 'complete' ou 'reset'." },
    { status: 400 }
  )
}
