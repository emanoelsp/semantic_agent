// =============================================================================
// Firebase Admin SDK & Transactional Persistence Layer (Auth + Billing + HITL)
// =============================================================================
// Supports real Firebase Auth, Firestore & Storage when environment variables
// are configured, plus a zero-config persistent local store (backed by disk +
// memory) so account creation, password login, Pay-as-you-go payment unlock,
// and Node-RED tamper-evident licensing work immediately out of the box.
// =============================================================================

import { getApps, initializeApp, cert, type App } from "firebase-admin/app"
import { getFirestore, FieldValue, type Firestore } from "firebase-admin/firestore"
import { getAuth, type Auth } from "firebase-admin/auth"
import { getStorage as getAdminStorage, type Storage as AdminStorage } from "firebase-admin/storage"
import crypto from "crypto"
import fs from "fs"
import path from "path"
import os from "os"
import { publishSystemLog } from "@/lib/system-logs-bus"

// All Firestore collections owned by this product share one namespace prefix.
// This prevents collisions when the Firebase project is reused by other apps.
const FIRESTORE_COLLECTIONS = {
  users: "semantic_agent_users",
  usageEvents: "semantic_agent_usage_events",
  budgetAlerts: "semantic_agent_budget_alerts",
  paymentTransactions: "semantic_agent_payment_transactions",
  hitlReviews: "semantic_agent_hitl_reviews",
  aasPackages: "semantic_agent_aas_packages",
  auditLogs: "semantic_agent_audit_logs",
  systemSettings: "semantic_agent_system_settings",
} as const

export interface MonthlyBudgetSettings {
  limitCredits: number | null
  warningThresholdPercent: number
  emailAlertsEnabled: boolean
  alertEmail?: string
  notifyAt80: boolean
  notifyAt90: boolean
  updatedAt: string
}

export interface BudgetAlertRecord {
  id: string
  uid: string
  monthKey: string
  monthLabel: string
  thresholdPercent: 80 | 90 | 100
  consumedCredits: number
  limitCredits: number
  usagePercent: number
  recipientEmail: string
  emailStatus: "sent" | "not_configured" | "failed" | "skipped"
  emailProviderId?: string
  emailError?: string
  isTest?: boolean
  read: boolean
  createdAt: string
}

export interface UserProfile {
  uid: string
  email: string
  displayName: string
  organizationId?: string
  company?: string
  role?: "user" | "admin"
  status?: "active" | "suspended"
  passwordHash?: string // Used when Firebase Client Auth env vars are not yet set
  plan: "unpaid" | "pay_as_you_go" | "enterprise"
  hasPaidAccess: boolean // Strict requirement: Semantic Agent API only works after payment
  creditsBalance: number // 1 credit = 1 datasheet/variable mapping call
  edgeTelemetryQuota: number // Remaining Node-RED edge messages
  apiKey: string // Edge & API license token (sk_edge_ind40_...)
  monthlyBudget?: MonthlyBudgetSettings
  createdAt: string
  updatedAt: string
}

export interface SessionTokenPayload {
  uid: string
  email: string
  exp: number
}

export interface HitlReviewItem {
  id: string
  uid: string
  assetId: string
  sourceTag: string
  rawDescription?: string
  dataType?: string
  inputType: "brownfield" | "greenfield" | "datasheet"
  suggestedEclassId: string
  suggestedTarget: string
  suggestedUnit: string
  confidence: number
  uncertaintyReasons: string[]
  eclassCandidates: Array<{ eclassId: string; target: string; unit: string; definition?: string }>
  status: "pending" | "approved" | "rejected"
  reviewedBy?: string
  reviewedAt?: string
  finalEclassId?: string
  finalTarget?: string
  finalUnit?: string
  createdAt: string
}

export interface PaymentTransactionRecord {
  paymentId: string
  uid: string
  amountBRL: number
  creditsAdded: number
  edgeQuotaAdded: number
  method: "pix" | "credit_card"
  status: "pending" | "approved" | "rejected"
  externalReference: string
  qrCodeBase64?: string
  qrCodeCopyPaste?: string
  checkoutUrl?: string
  processedAt: string
  createdAt: string
}

export interface AssetPackageRecord {
  id: string
  uid: string
  assetId: string
  assetIdShort: string
  globalAssetId: string
  mappingsCount: number
  aasJson: object
  storageUrlAasx?: string
  storageUrlPdf?: string
  createdAt: string
}

export interface UsageEventRecord {
  id: string
  uid: string
  operation: "mapping" | "datasheet" | "aasx" | "telemetry"
  requestId: string
  creditsConsumed?: number
  inputType?: string
  source?: string
  status: "success" | "warning" | "error"
  hitl: boolean
  latencyMs: number
  serviceLatencies?: {
    geminiMs?: number
    pineconeMs?: number
    cohereMs?: number
  }
  serviceStatuses?: {
    gemini?: "ok" | "error"
    pinecone?: "ok" | "error"
    cohere?: "ok" | "error"
  }
  serviceErrors?: {
    gemini?: string
    pinecone?: string
    cohere?: string
  }
  usage?: Record<string, number>
  providerCostEstimate?: Record<string, unknown>
  createdAt: string
}

export type AdminAuditActionType =
  | "user_suspended"
  | "user_reactivated"
  | "admin_role_assigned"
  | "admin_role_revoked"
  | "api_key_rotated"
  | "plan_or_credits_updated"
  | "payment_approved"
  | "hitl_resolved"
  | "alert_settings_updated"
  | "credit_thresholds_updated"
  | "onboarding_validated"

export type OnboardingStepId = "firebase" | "resend" | "pinecone" | "gemini"

export interface OnboardingStepValidationRecord {
  validated: boolean
  validatedAt?: string
  validatedBy?: string
  latencyMs?: number | null
  summary?: string
}

export interface AdminOnboardingState {
  completed: boolean
  completedAt?: string
  completedBy?: string
  steps: Record<OnboardingStepId, OnboardingStepValidationRecord>
  updatedAt: string
}

export type SubscriptionPlanId = "unpaid" | "pay_as_you_go" | "enterprise"

export interface PlanCreditThresholdRule {
  plan: SubscriptionPlanId
  label: string
  dailyGlobalLimitCredits: number
  monthlyGlobalLimitCredits: number
  maxCreditsPerAccountMonth: number
  maxCreditsPerRequest: number
  warningPercent: number
  enforceHardCap: boolean
}

export interface AdminCreditThresholdsSettings {
  contractedInfraMonthlyCapacity: number
  enforcementEnabled: boolean
  plans: Record<SubscriptionPlanId, PlanCreditThresholdRule>
  updatedBy?: string
  updatedAt: string
}

export interface AdminAlertSettings {
  enabled: boolean
  dailyCreditsCriticalLimit: number
  monthlyCreditsCriticalLimit: number
  warningPercent: number
  maxAvgLatencyMs: number
  maxPendingHitlQueue: number
  maxErrorRatePercent: number
  notificationEmails: string[]
  notifyOnConsumptionOverload: boolean
  notifyOnLatencyDegradation: boolean
  notifyOnPipelineFailures: boolean
  updatedBy?: string
  updatedAt: string
}

export interface AdminAuditLogRecord {
  id: string
  action: AdminAuditActionType
  severity: "critical" | "warning" | "info"
  actorUid: string
  actorEmail: string
  actorRole: "admin" | "user" | "system"
  targetUid?: string
  targetEmail?: string
  targetLabel?: string
  summary: string
  metadata?: Record<string, string | number | boolean>
  ipAddress?: string
  createdAt: string
}

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  (process.env.NODE_ENV === "production" ? "" : "development-only-session-secret")

function getSessionSecret(): string {
  if (!SESSION_SECRET) {
    throw new Error("SESSION_SECRET é obrigatória em produção")
  }
  return SESSION_SECRET
}

const LOCAL_DB_FILE = path.join(os.tmpdir(), "industrial-semantic-agent-store.json")

interface LocalStoreData {
  users: Record<string, UserProfile>
  hitlQueue: Record<string, HitlReviewItem>
  payments: Record<string, PaymentTransactionRecord>
  assets: Record<string, AssetPackageRecord>
  usageEvents: UsageEventRecord[]
  budgetAlerts?: Record<string, BudgetAlertRecord>
  auditLogs?: AdminAuditLogRecord[]
  alertSettings?: AdminAlertSettings
  creditThresholds?: AdminCreditThresholdsSettings
  onboardingState?: AdminOnboardingState
}

function loadLocalStore(): LocalStoreData {
  try {
    if (fs.existsSync(LOCAL_DB_FILE)) {
      const raw = fs.readFileSync(LOCAL_DB_FILE, "utf-8")
      const parsed = JSON.parse(raw) as LocalStoreData
      if (parsed && parsed.users) {
        return {
          ...parsed,
          budgetAlerts: parsed.budgetAlerts ?? {},
          auditLogs: parsed.auditLogs ?? [],
        }
      }
    }
  } catch {
    // ignore
  }
  return {
    users: {},
    hitlQueue: {},
    payments: {},
    assets: {},
    usageEvents: [],
    budgetAlerts: {},
    auditLogs: [],
  }
}

function saveLocalStore(data: LocalStoreData): void {
  try {
    fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify(data, null, 2), "utf-8")
  } catch {
    // ignore
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16)
  const derived = crypto.scryptSync(password, salt, 64)
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`
}

function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (storedHash.startsWith("scrypt$")) {
      const [, saltHex, digestHex] = storedHash.split("$")
      if (!saltHex || !digestHex) return false
      const expected = Buffer.from(digestHex, "hex")
      const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length)
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
    }

    // Backwards-compatible verification for development records created by the
    // previous implementation. New records always use scrypt with a salt.
    const legacy = crypto.pbkdf2Sync(password, getSessionSecret(), 10000, 32, "sha256").toString("hex")
    return legacy.length === storedHash.length && crypto.timingSafeEqual(Buffer.from(legacy), Buffer.from(storedHash))
  } catch {
    return false
  }
}

export function createSessionToken(uid: string, email: string): string {
  const payload: SessionTokenPayload = {
    uid,
    email,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  }
  const base64Payload = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(base64Payload)
    .digest("base64url")
  return `${base64Payload}.${sig}`
}

export function verifySessionToken(token?: string | null): SessionTokenPayload | null {
  if (!token) return null
  const parts = token.split(".")
  if (parts.length !== 2) return null
  const [base64Payload, sig] = parts as [string, string]
  let expectedSig: string
  try {
    expectedSig = crypto
      .createHmac("sha256", getSessionSecret())
      .update(base64Payload)
      .digest("base64url")
  } catch {
    return null
  }
  if (
    sig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
  ) return null
  try {
    const payload = JSON.parse(Buffer.from(base64Payload, "base64url").toString("utf-8")) as SessionTokenPayload
    if (Date.now() > payload.exp) return null
    return payload
  } catch {
    return null
  }
}

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(
    process.env.FIREBASE_PROJECT_ID &&
      process.env.FIREBASE_CLIENT_EMAIL &&
      process.env.FIREBASE_PRIVATE_KEY
  )
}

let adminApp: App | null = null

export function getFirebaseAdmin(): {
  app: App | null
  db: Firestore | null
  auth: Auth | null
  storage: AdminStorage | null
} {
  if (!isFirebaseAdminConfigured()) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Firebase Admin não configurado. FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY são obrigatórios em produção."
      )
    }
    return { app: null, db: null, auth: null, storage: null }
  }

  try {
    if (!adminApp) {
      const existing = getApps()
      if (existing.length > 0) {
        adminApp = existing[0]!
      } else {
        const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n")
        adminApp = initializeApp({
          credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey,
          }),
          storageBucket:
            process.env.FIREBASE_STORAGE_BUCKET ||
            process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
        })
      }
    }
    return {
      app: adminApp,
      db: getFirestore(adminApp),
      auth: getAuth(adminApp),
      storage: getAdminStorage(adminApp),
    }
  } catch (err) {
    console.error("[FirebaseAdmin] Initialization failed:", err)
    if (process.env.NODE_ENV === "production") {
      throw new Error("Falha ao inicializar Firebase Admin em produção")
    }
    return { app: null, db: null, auth: null, storage: null }
  }
}

export async function recordUsageEvent(
  event: Omit<UsageEventRecord, "id" | "createdAt">
): Promise<UsageEventRecord> {
  const record: UsageEventRecord = {
    ...event,
    id: `usage_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
    createdAt: new Date().toISOString(),
  }
  const { db } = getFirebaseAdmin()

  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.usageEvents).doc(record.id).set(record)
    return record
  }

  const store = loadLocalStore()
  store.usageEvents = [...(store.usageEvents ?? []), record].slice(-2000)
  saveLocalStore(store)
  return record
}

export async function listUsageEvents(uid: string): Promise<UsageEventRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.usageEvents)
      .where("uid", "==", uid)
      .limit(2000)
      .get()
    return snap.docs
      .map((doc) => doc.data() as UsageEventRecord)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  const store = loadLocalStore()
  return (store.usageEvents ?? [])
    .filter((event) => event.uid === uid)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

// =============================================================================
// User Registration, Authentication & Profile Management
// =============================================================================

const DEFAULT_ADMIN_EMAILS = ["emanoelsp@gmail.com"]

export function isConfiguredAdminEmail(email?: string | null): boolean {
  if (!email) return false
  const normalized = email.trim().toLowerCase()
  const envEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  const configured = envEmails.length > 0 ? envEmails : DEFAULT_ADMIN_EMAILS
  return configured.includes(normalized)
}

function normalizeUserRecord(u: UserProfile): UserProfile {
  const role: "user" | "admin" =
    u.role === "admin" || isConfiguredAdminEmail(u.email) ? "admin" : "user"
  const status: "active" | "suspended" = u.status === "suspended" ? "suspended" : "active"
  return {
    ...u,
    role,
    status,
  }
}

export async function registerUserAccount(params: {
  email: string
  password: string
  displayName: string
  company?: string
}): Promise<{ user: UserProfile; sessionToken: string }> {
  const normalizedEmail = params.email.trim().toLowerCase()
  const initialRole: "user" | "admin" = isConfiguredAdminEmail(normalizedEmail) ? "admin" : "user"
  const { db, auth } = getFirebaseAdmin()

  if (db) {
    const existingSnap = await db
      .collection(FIRESTORE_COLLECTIONS.users)
      .where("email", "==", normalizedEmail)
      .limit(1)
      .get()
    if (!existingSnap.empty) {
      throw new Error("E-mail já cadastrado. Faça login na sua conta.")
    }

    let uid = `usr_${crypto.randomBytes(10).toString("hex")}`
    if (auth) {
      try {
        const fbUser = await auth.createUser({
          email: normalizedEmail,
          password: params.password,
          displayName: params.displayName,
        })
        uid = fbUser.uid
      } catch {
        // Fallback to Firestore user record if Firebase Auth user creation fails
      }
    }

    const newProfile: UserProfile = {
      uid,
      email: normalizedEmail,
      displayName: params.displayName.trim(),
      company: params.company?.trim() || "Indústria 4.0",
      role: initialRole,
      status: "active",
      passwordHash: hashPassword(params.password),
      plan: "unpaid",
      hasPaidAccess: false,
      creditsBalance: 0,
      edgeTelemetryQuota: 0,
      apiKey: `sk_edge_ind40_${crypto.randomBytes(16).toString("hex")}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    await db.collection(FIRESTORE_COLLECTIONS.users).doc(uid).set(newProfile)
    const sessionToken = createSessionToken(uid, normalizedEmail)
    return { user: sanitizeUser(newProfile), sessionToken }
  }

  // Local persistent store
  const store = loadLocalStore()
  const existing = Object.values(store.users).find((u) => u.email === normalizedEmail)
  if (existing) {
    throw new Error("E-mail já cadastrado. Faça login na sua conta.")
  }

  const uid = `usr_${crypto.randomBytes(10).toString("hex")}`
  const newProfile: UserProfile = {
    uid,
    email: normalizedEmail,
    displayName: params.displayName.trim(),
    company: params.company?.trim() || "Indústria 4.0",
    role: initialRole,
    status: "active",
    passwordHash: hashPassword(params.password),
    plan: "unpaid",
    hasPaidAccess: false,
    creditsBalance: 0,
    edgeTelemetryQuota: 0,
    apiKey: `sk_edge_ind40_${crypto.randomBytes(16).toString("hex")}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  store.users[uid] = newProfile
  saveLocalStore(store)

  const sessionToken = createSessionToken(uid, normalizedEmail)
  return { user: sanitizeUser(newProfile), sessionToken }
}

export async function loginUserAccount(params: {
  email: string
  password?: string
  firebaseIdToken?: string
}): Promise<{ user: UserProfile; sessionToken: string }> {
  const { db, auth } = getFirebaseAdmin()

  if (params.firebaseIdToken && auth && db) {
    const decoded = await auth.verifyIdToken(params.firebaseIdToken)
    const email = (decoded.email || params.email).toLowerCase()
    const userDoc = await db.collection(FIRESTORE_COLLECTIONS.users).doc(decoded.uid).get()
    let profile: UserProfile
    if (!userDoc.exists) {
      profile = {
        uid: decoded.uid,
        email,
        displayName: decoded.name || email.split("@")[0]!,
        plan: "unpaid",
        hasPaidAccess: false,
        creditsBalance: 0,
        edgeTelemetryQuota: 0,
        apiKey: `sk_edge_ind40_${crypto.randomBytes(16).toString("hex")}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      await db.collection(FIRESTORE_COLLECTIONS.users).doc(decoded.uid).set(profile)
    } else {
      profile = userDoc.data() as UserProfile
    }
    if (profile.status === "suspended") {
      throw new Error("Esta conta está suspensa. Entre em contato com o administrador.")
    }
    const sessionToken = createSessionToken(profile.uid, profile.email)
    return { user: sanitizeUser(profile), sessionToken }
  }

  const normalizedEmail = params.email.trim().toLowerCase()
  const password = params.password || ""

  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.users)
      .where("email", "==", normalizedEmail)
      .limit(1)
      .get()
    if (snap.empty) {
      throw new Error("Credenciais inválidas ou conta não encontrada.")
    }
    const profile = snap.docs[0]!.data() as UserProfile
    if (profile.status === "suspended") {
      throw new Error("Esta conta está suspensa. Entre em contato com o administrador.")
    }
    if (profile.passwordHash && !verifyPassword(password, profile.passwordHash)) {
      throw new Error("Senha incorreta.")
    }
    const sessionToken = createSessionToken(profile.uid, profile.email)
    return { user: sanitizeUser(profile), sessionToken }
  }

  const store = loadLocalStore()
  const profile = Object.values(store.users).find((u) => u.email === normalizedEmail)
  if (!profile) {
    throw new Error("Conta não encontrada. Crie sua conta primeiro.")
  }
  if (profile.status === "suspended") {
    throw new Error("Esta conta está suspensa. Entre em contato com o administrador.")
  }
  if (profile.passwordHash && !verifyPassword(password, profile.passwordHash)) {
    throw new Error("Senha incorreta.")
  }

  const sessionToken = createSessionToken(profile.uid, profile.email)
  return { user: sanitizeUser(profile), sessionToken }
}

export function sanitizeUser(u: UserProfile): UserProfile {
  const normalized = normalizeUserRecord(u)
  const copy = { ...normalized }
  delete copy.passwordHash
  return copy
}

export type PublicUserProfile = Omit<UserProfile, "passwordHash" | "apiKey">

export function publicUser(u: UserProfile): PublicUserProfile {
  const normalized = normalizeUserRecord(u)
  const copy = { ...normalized } as Partial<UserProfile>
  delete copy.passwordHash
  delete copy.apiKey
  return copy as PublicUserProfile
}

export async function getUserProfileByUid(uid: string): Promise<UserProfile | null> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.users).doc(uid).get()
    if (!snap.exists) return null
    return sanitizeUser(snap.data() as UserProfile)
  }
  const store = loadLocalStore()
  const user = store.users[uid]
  return user ? sanitizeUser(user) : null
}

export async function getUserByApiKey(apiKey: string): Promise<UserProfile | null> {
  const cleanKey = apiKey.trim()
  if (!cleanKey) return null

  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.users).where("apiKey", "==", cleanKey).limit(1).get()
    if (snap.empty) return null
    return sanitizeUser(snap.docs[0]!.data() as UserProfile)
  }

  const store = loadLocalStore()
  const found = Object.values(store.users).find((u) => u.apiKey === cleanKey)
  return found ? sanitizeUser(found) : null
}

export async function rotateEdgeToken(uid: string): Promise<string> {
  const newToken = `sk_edge_ind40_${crypto.randomBytes(16).toString("hex")}`
  const { db } = getFirebaseAdmin()
  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.users).doc(uid).update({
      apiKey: newToken,
      updatedAt: new Date().toISOString(),
    })
    return newToken
  }
  const store = loadLocalStore()
  const user = store.users[uid]
  if (!user) throw new Error("Usuário não encontrado")
  user.apiKey = newToken
  user.updatedAt = new Date().toISOString()
  saveLocalStore(store)
  return newToken
}

export async function updateUserMonthlyBudget(
  uid: string,
  params: {
    limitCredits: number | null
    warningThresholdPercent?: number
    emailAlertsEnabled?: boolean
    alertEmail?: string | null
    notifyAt80?: boolean
    notifyAt90?: boolean
  }
): Promise<MonthlyBudgetSettings> {
  const now = new Date().toISOString()
  const existingUser = await getUserProfileByUid(uid)
  const prev = existingUser?.monthlyBudget

  const normalizedLimit =
    params.limitCredits === null
      ? null
      : Math.min(1_000_000, Math.max(1, Math.round(params.limitCredits)))
  const normalizedThreshold =
    typeof params.warningThresholdPercent === "number" &&
    Number.isFinite(params.warningThresholdPercent)
      ? Math.min(95, Math.max(50, Math.round(params.warningThresholdPercent)))
      : (prev?.warningThresholdPercent ?? 80)

  const resolvedEmail =
    params.alertEmail === null
      ? existingUser?.email
      : typeof params.alertEmail === "string" && params.alertEmail.trim()
        ? params.alertEmail.trim().toLowerCase()
        : (prev?.alertEmail ?? existingUser?.email)

  const nextBudget: MonthlyBudgetSettings = {
    limitCredits: normalizedLimit,
    warningThresholdPercent: normalizedThreshold,
    emailAlertsEnabled: params.emailAlertsEnabled ?? prev?.emailAlertsEnabled ?? true,
    ...(resolvedEmail ? { alertEmail: resolvedEmail } : {}),
    notifyAt80: params.notifyAt80 ?? prev?.notifyAt80 ?? true,
    notifyAt90: params.notifyAt90 ?? prev?.notifyAt90 ?? true,
    updatedAt: now,
  }

  const { db } = getFirebaseAdmin()
  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.users).doc(uid).update({
      monthlyBudget: nextBudget,
      updatedAt: now,
    })
    return nextBudget
  }

  const store = loadLocalStore()
  const user = store.users[uid]
  if (!user) throw new Error("Usuário não encontrado")
  user.monthlyBudget = nextBudget
  user.updatedAt = now
  saveLocalStore(store)
  return nextBudget
}

export async function listBudgetAlerts(uid: string): Promise<BudgetAlertRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.budgetAlerts)
      .where("uid", "==", uid)
      .limit(40)
      .get()
    return snap.docs
      .map((doc) => doc.data() as BudgetAlertRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  const store = loadLocalStore()
  return Object.values(store.budgetAlerts ?? {})
    .filter((item) => item.uid === uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 40)
}

export async function getBudgetAlertById(id: string): Promise<BudgetAlertRecord | null> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const doc = await db.collection(FIRESTORE_COLLECTIONS.budgetAlerts).doc(id).get()
    return doc.exists ? (doc.data() as BudgetAlertRecord) : null
  }

  const store = loadLocalStore()
  return store.budgetAlerts?.[id] ?? null
}

export async function saveBudgetAlert(record: BudgetAlertRecord): Promise<BudgetAlertRecord> {
  const { db } = getFirebaseAdmin()
  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.budgetAlerts).doc(record.id).set(record)
    return record
  }

  const store = loadLocalStore()
  store.budgetAlerts = {
    ...(store.budgetAlerts ?? {}),
    [record.id]: record,
  }
  saveLocalStore(store)
  return record
}

export async function markBudgetAlertsRead(uid: string, alertId?: string): Promise<void> {
  const { db } = getFirebaseAdmin()
  if (db) {
    if (alertId) {
      const ref = db.collection(FIRESTORE_COLLECTIONS.budgetAlerts).doc(alertId)
      const snap = await ref.get()
      if (!snap.exists) return
      const existing = snap.data() as BudgetAlertRecord
      if (existing.uid !== uid) return
      await ref.update({ read: true })
      return
    }

    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.budgetAlerts)
      .where("uid", "==", uid)
      .where("read", "==", false)
      .limit(50)
      .get()
    await Promise.all(snap.docs.map((doc) => doc.ref.update({ read: true })))
    return
  }

  const store = loadLocalStore()
  const alerts = store.budgetAlerts ?? {}
  let changed = false
  for (const key of Object.keys(alerts)) {
    const item = alerts[key]
    if (!item || item.uid !== uid) continue
    if (!alertId || item.id === alertId) {
      if (!item.read) {
        item.read = true
        changed = true
      }
    }
  }
  if (changed) {
    store.budgetAlerts = alerts
    saveLocalStore(store)
  }
}

/**
 * Resolves the authenticated user from either:
 * 1. `Authorization: Bearer sk_edge_ind40_...` (API / Node-RED Edge token)
 * 2. `x-api-key: sk_edge_ind40_...`
 * 3. `sa_session` HTTP cookie or `Authorization: Bearer <sessionToken>`
 */
export async function authenticateRequest(request: Request): Promise<{
  authenticated: boolean
  user: UserProfile | null
  error?: string
  statusCode?: number
}> {
  const authHeader = request.headers.get("authorization") || ""
  const apiKeyHeader = request.headers.get("x-api-key") || ""
  const cookieHeader = request.headers.get("cookie") || ""

  // 1. Check API Key
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : ""
  const candidateApiKey =
    apiKeyHeader || (bearerToken.startsWith("sk_edge_") ? bearerToken : "")

  if (candidateApiKey) {
    const user = await getUserByApiKey(candidateApiKey)
    if (!user) {
      return {
        authenticated: false,
        user: null,
        error: "Chave de API / Licença Edge inválida ou revogada.",
        statusCode: 401,
      }
    }
    if (user.status === "suspended") {
      return {
        authenticated: false,
        user: null,
        error: "Conta suspensa pelo administrador.",
        statusCode: 403,
      }
    }
    return { authenticated: true, user }
  }

  // 2. Check Session Token (Bearer or Cookie)
  let sessionToken = bearerToken && !bearerToken.startsWith("sk_edge_") ? bearerToken : ""
  if (!sessionToken && cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)sa_session=([^;]+)/)
    if (match && match[1]) {
      sessionToken = decodeURIComponent(match[1])
    }
  }

  if (sessionToken) {
    const payload = verifySessionToken(sessionToken)
    if (payload) {
      const user = await getUserProfileByUid(payload.uid)
      if (user) {
        if (user.status === "suspended") {
          return {
            authenticated: false,
            user: null,
            error: "Conta suspensa pelo administrador.",
            statusCode: 403,
          }
        }
        return { authenticated: true, user }
      }
    }
  }

  return {
    authenticated: false,
    user: null,
    error: "Autenticação obrigatória. Faça login ou envie sua chave de API (x-api-key).",
    statusCode: 401,
  }
}

// =============================================================================
// Strict Paid-Only Quota Consumption (Firestore Atomic Transaction)
// =============================================================================

function evaluateCreditThresholdPolicy(params: {
  profile: UserProfile
  creditsDelta: number
  thresholds: AdminCreditThresholdsSettings
  usageSnapshot: {
    byPlan: Record<SubscriptionPlanId, { daily: number; monthly: number }>
    byUidMonthly: Record<string, number>
    platformMonthlyUsed: number
  } | null
}): { allowed: true } | { allowed: false; reason: string; ruleKey: string } {
  const { profile, creditsDelta, thresholds, usageSnapshot } = params
  if (creditsDelta <= 0 || !thresholds.enforcementEnabled) {
    return { allowed: true }
  }

  const planRule = thresholds.plans[profile.plan]
  if (!planRule?.enforceHardCap) {
    return { allowed: true }
  }

  if (creditsDelta > planRule.maxCreditsPerRequest) {
    return {
      allowed: false,
      ruleKey: "max_credits_per_request",
      reason: `Requisição excede o teto por operação do plano ${planRule.label} (${creditsDelta} > ${planRule.maxCreditsPerRequest} créditos).`,
    }
  }

  const planUsage = usageSnapshot?.byPlan[profile.plan]
  const accountMonthlyUsed = usageSnapshot?.byUidMonthly[profile.uid] ?? 0
  if (
    planRule.maxCreditsPerAccountMonth > 0 &&
    accountMonthlyUsed + creditsDelta > planRule.maxCreditsPerAccountMonth
  ) {
    return {
      allowed: false,
      ruleKey: "max_credits_per_account_month",
      reason: `Teto mensal por conta do plano ${planRule.label} atingido (${accountMonthlyUsed}/${planRule.maxCreditsPerAccountMonth} créditos).`,
    }
  }

  if (
    planUsage &&
    planRule.dailyGlobalLimitCredits > 0 &&
    planUsage.daily + creditsDelta > planRule.dailyGlobalLimitCredits
  ) {
    return {
      allowed: false,
      ruleKey: "daily_global_limit",
      reason: `Limite global diário do plano ${planRule.label} atingido (${planUsage.daily}/${planRule.dailyGlobalLimitCredits} créditos) para proteção de capacidade da infraestrutura.`,
    }
  }

  if (
    planUsage &&
    planRule.monthlyGlobalLimitCredits > 0 &&
    planUsage.monthly + creditsDelta > planRule.monthlyGlobalLimitCredits
  ) {
    return {
      allowed: false,
      ruleKey: "monthly_global_limit",
      reason: `Limite global mensal do plano ${planRule.label} atingido (${planUsage.monthly}/${planRule.monthlyGlobalLimitCredits} créditos) para proteção de capacidade da infraestrutura.`,
    }
  }

  if (
    usageSnapshot &&
    thresholds.contractedInfraMonthlyCapacity > 0 &&
    usageSnapshot.platformMonthlyUsed + creditsDelta >
      thresholds.contractedInfraMonthlyCapacity
  ) {
    return {
      allowed: false,
      ruleKey: "contracted_infra_monthly_capacity",
      reason: `Capacidade mensal contratada da infraestrutura atingida (${usageSnapshot.platformMonthlyUsed}/${thresholds.contractedInfraMonthlyCapacity} créditos). Operação bloqueada para proteção do cluster.`,
    }
  }

  return { allowed: true }
}

function logCapacityGuardBlock(
  profile: UserProfile,
  creditsDelta: number,
  ruleKey: string,
  reason: string
): void {
  publishSystemLog({
    id: `cap-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    timestamp: new Date().toISOString(),
    severity: "warn",
    source: "alert",
    stage: "capacity-guard",
    title: `Bloqueio de capacidade (${profile.plan})`,
    detail: reason,
    actorEmail: profile.email,
    meta: {
      plan: profile.plan,
      ruleKey,
      creditsDelta,
    },
  })
}

export async function consumeQuotaTransactional(params: {
  uid?: string
  edgeToken?: string
  creditsToConsume?: number
  edgeMessagesToConsume?: number
}): Promise<{
  allowed: boolean
  profile: UserProfile | null
  reason?: string
  code?:
    | "AUTH_REQUIRED"
    | "PAYMENT_REQUIRED"
    | "QUOTA_DEPLETED"
    | "CAPACITY_THRESHOLD_EXCEEDED"
}> {
  const creditsDelta = params.creditsToConsume ?? 0
  const edgeDelta = params.edgeMessagesToConsume ?? 0
  const { db } = getFirebaseAdmin()

  let globalThresholdSnapshot: AdminCreditThresholdsSettings | null = null
  let planUsageSnapshot: {
    byPlan: Record<SubscriptionPlanId, { daily: number; monthly: number }>
    byUidMonthly: Record<string, number>
    platformMonthlyUsed: number
  } | null = null
  if (creditsDelta > 0) {
    globalThresholdSnapshot = await getAdminCreditThresholds().catch(() => null)
    if (globalThresholdSnapshot?.enforcementEnabled) {
      planUsageSnapshot = await computePlanCreditConsumptionTotals().catch(() => null)
    }
  }

  if (db) {
    return db.runTransaction(async (tx) => {
      let userRef
      if (params.uid) {
        userRef = db.collection(FIRESTORE_COLLECTIONS.users).doc(params.uid)
      } else if (params.edgeToken) {
        const q = await tx.get(
          db.collection(FIRESTORE_COLLECTIONS.users).where("apiKey", "==", params.edgeToken).limit(1)
        )
        if (q.empty) {
          return {
            allowed: false,
            profile: null,
            reason: "Token de licença Edge inválido ou revogado.",
            code: "AUTH_REQUIRED" as const,
          }
        }
        userRef = q.docs[0]!.ref
      } else {
        return {
          allowed: false,
          profile: null,
          reason: "Autenticação necessária.",
          code: "AUTH_REQUIRED" as const,
        }
      }

      const doc = await tx.get(userRef)
      if (!doc.exists) {
        return {
          allowed: false,
          profile: null,
          reason: "Conta não encontrada.",
          code: "AUTH_REQUIRED" as const,
        }
      }

      const profile = doc.data() as UserProfile

      if (!profile.hasPaidAccess || profile.plan === "unpaid") {
        return {
          allowed: false,
          profile: sanitizeUser(profile),
          reason:
            "Acesso bloqueado: O uso da API do Agente Semântico e do nó Node-RED requer ativação de licença via pagamento (Mercado Pago PIX ou Cartão).",
          code: "PAYMENT_REQUIRED" as const,
        }
      }

      if (creditsDelta > 0 && profile.creditsBalance < creditsDelta) {
        return {
          allowed: false,
          profile: sanitizeUser(profile),
          reason: `Saldo de créditos esgotado (${profile.creditsBalance} créditos disponíveis, ${creditsDelta} necessários). Recarregue via Mercado Pago.`,
          code: "QUOTA_DEPLETED" as const,
        }
      }

      if (edgeDelta > 0 && profile.edgeTelemetryQuota < edgeDelta) {
        return {
          allowed: false,
          profile: sanitizeUser(profile),
          reason: `Quota de telemetria Node-RED esgotada (${profile.edgeTelemetryQuota} mensagens restantes). Recarregue via Mercado Pago.`,
          code: "QUOTA_DEPLETED" as const,
        }
      }

      if (creditsDelta > 0 && globalThresholdSnapshot) {
        const policyCheck = evaluateCreditThresholdPolicy({
          profile,
          creditsDelta,
          thresholds: globalThresholdSnapshot,
          usageSnapshot: planUsageSnapshot,
        })
        if (!policyCheck.allowed) {
          logCapacityGuardBlock(profile, creditsDelta, policyCheck.ruleKey, policyCheck.reason)
          return {
            allowed: false,
            profile: sanitizeUser(profile),
            reason: policyCheck.reason,
            code: "CAPACITY_THRESHOLD_EXCEEDED" as const,
          }
        }
      }

      const updated: UserProfile = {
        ...profile,
        creditsBalance: profile.creditsBalance - creditsDelta,
        edgeTelemetryQuota: profile.edgeTelemetryQuota - edgeDelta,
        updatedAt: new Date().toISOString(),
      }

      tx.update(userRef, {
        creditsBalance: FieldValue.increment(-creditsDelta),
        edgeTelemetryQuota: FieldValue.increment(-edgeDelta),
        updatedAt: updated.updatedAt,
      })

      return { allowed: true, profile: sanitizeUser(updated) }
    })
  }

  // Local persistent store atomic check
  const store = loadLocalStore()
  let profile: UserProfile | undefined

  if (params.uid) {
    profile = store.users[params.uid]
  } else if (params.edgeToken) {
    profile = Object.values(store.users).find((u) => u.apiKey === params.edgeToken)
  }

  if (!profile) {
    return {
      allowed: false,
      profile: null,
      reason: "Conta ou token de licença não encontrado.",
      code: "AUTH_REQUIRED",
    }
  }

  if (!profile.hasPaidAccess || profile.plan === "unpaid") {
    return {
      allowed: false,
      profile: sanitizeUser(profile),
      reason:
        "Acesso bloqueado: O uso da API do Agente Semântico e do nó Node-RED requer ativação de licença via pagamento (Mercado Pago PIX ou Cartão).",
      code: "PAYMENT_REQUIRED",
    }
  }

  if (creditsDelta > 0 && profile.creditsBalance < creditsDelta) {
    return {
      allowed: false,
      profile: sanitizeUser(profile),
      reason: `Saldo de créditos esgotado (${profile.creditsBalance} créditos disponíveis, ${creditsDelta} necessários). Recarregue via Mercado Pago.`,
      code: "QUOTA_DEPLETED",
    }
  }

  if (edgeDelta > 0 && profile.edgeTelemetryQuota < edgeDelta) {
    return {
      allowed: false,
      profile: sanitizeUser(profile),
      reason: `Quota de telemetria Node-RED esgotada (${profile.edgeTelemetryQuota} mensagens restantes). Recarregue via Mercado Pago.`,
      code: "QUOTA_DEPLETED",
    }
  }

  if (creditsDelta > 0 && globalThresholdSnapshot) {
    const policyCheck = evaluateCreditThresholdPolicy({
      profile,
      creditsDelta,
      thresholds: globalThresholdSnapshot,
      usageSnapshot: planUsageSnapshot,
    })
    if (!policyCheck.allowed) {
      logCapacityGuardBlock(profile, creditsDelta, policyCheck.ruleKey, policyCheck.reason)
      return {
        allowed: false,
        profile: sanitizeUser(profile),
        reason: policyCheck.reason,
        code: "CAPACITY_THRESHOLD_EXCEEDED",
      }
    }
  }

  profile.creditsBalance -= creditsDelta
  profile.edgeTelemetryQuota -= edgeDelta
  profile.updatedAt = new Date().toISOString()
  store.users[profile.uid] = profile
  saveLocalStore(store)

  return { allowed: true, profile: sanitizeUser(profile) }
}

/** Refunds a reservation when downstream processing fails after charging. */
export async function refundQuotaTransactional(params: {
  uid: string
  creditsToRefund?: number
  edgeMessagesToRefund?: number
}): Promise<void> {
  const credits = Math.max(0, params.creditsToRefund ?? 0)
  const edgeMessages = Math.max(0, params.edgeMessagesToRefund ?? 0)
  if (credits === 0 && edgeMessages === 0) return

  const { db } = getFirebaseAdmin()
  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.users).doc(params.uid).update({
      creditsBalance: FieldValue.increment(credits),
      edgeTelemetryQuota: FieldValue.increment(edgeMessages),
      updatedAt: new Date().toISOString(),
    })
    return
  }

  const store = loadLocalStore()
  const profile = store.users[params.uid]
  if (!profile) return
  profile.creditsBalance += credits
  profile.edgeTelemetryQuota += edgeMessages
  profile.updatedAt = new Date().toISOString()
  store.users[params.uid] = profile
  saveLocalStore(store)
}

/**
 * Idempotent, race-condition-proof credit allocation via Firestore Transaction.
 */
export async function allocateCreditsIdempotent(
  record: PaymentTransactionRecord
): Promise<{ alreadyProcessed: boolean; profile: UserProfile }> {
  const { db } = getFirebaseAdmin()

  if (db) {
    return db.runTransaction(async (tx) => {
      const paymentRef = db.collection(FIRESTORE_COLLECTIONS.paymentTransactions).doc(record.paymentId)
      const userRef = db.collection(FIRESTORE_COLLECTIONS.users).doc(record.uid)

      const [paymentSnap, userSnap] = await Promise.all([
        tx.get(paymentRef),
        tx.get(userRef),
      ])

      if (!userSnap.exists) {
        throw new Error("Usuário associado ao pagamento não encontrado.")
      }

      let profile = userSnap.data() as UserProfile

      if (paymentSnap.exists) {
        const existingPayment = paymentSnap.data() as PaymentTransactionRecord
        if (existingPayment.status === "approved") {
          return { alreadyProcessed: true, profile: sanitizeUser(profile) }
        }
      }

      if (record.status === "approved") {
        profile = {
          ...profile,
          plan: "pay_as_you_go",
          hasPaidAccess: true,
          creditsBalance: profile.creditsBalance + record.creditsAdded,
          edgeTelemetryQuota: profile.edgeTelemetryQuota + record.edgeQuotaAdded,
          updatedAt: new Date().toISOString(),
        }
        tx.update(userRef, {
          plan: "pay_as_you_go",
          hasPaidAccess: true,
          creditsBalance: FieldValue.increment(record.creditsAdded),
          edgeTelemetryQuota: FieldValue.increment(record.edgeQuotaAdded),
          updatedAt: profile.updatedAt,
        })
      }

      tx.set(paymentRef, record, { merge: true })
      return { alreadyProcessed: false, profile: sanitizeUser(profile) }
    })
  }

  const store = loadLocalStore()
  const existing = store.payments[record.paymentId]
  const profile = store.users[record.uid]
  if (!profile) {
    throw new Error("Usuário associado ao pagamento não encontrado.")
  }

  if (existing && existing.status === "approved") {
    return { alreadyProcessed: true, profile: sanitizeUser(profile) }
  }

  if (record.status === "approved") {
    profile.plan = "pay_as_you_go"
    profile.hasPaidAccess = true
    profile.creditsBalance += record.creditsAdded
    profile.edgeTelemetryQuota += record.edgeQuotaAdded
    profile.updatedAt = new Date().toISOString()
    store.users[profile.uid] = profile
  }

  store.payments[record.paymentId] = record
  saveLocalStore(store)
  return { alreadyProcessed: false, profile: sanitizeUser(profile) }
}

export async function listPaymentTransactions(uid: string): Promise<PaymentTransactionRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.paymentTransactions)
      .where("uid", "==", uid)
      .limit(25)
      .get()
    return snap.docs
      .map((d) => d.data() as PaymentTransactionRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.payments)
    .filter((p) => p.uid === uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

// =============================================================================
// HITL Review Queue Operations
// =============================================================================

export async function enqueueHitlReview(
  item: Omit<HitlReviewItem, "id" | "createdAt" | "status">
): Promise<HitlReviewItem> {
  const id = `hitl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`
  const record: HitlReviewItem = {
    ...item,
    id,
    status: "pending",
    createdAt: new Date().toISOString(),
  }

  const { db } = getFirebaseAdmin()
  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.hitlReviews).doc(id).set(record)
    return record
  }

  const store = loadLocalStore()
  store.hitlQueue[id] = record
  saveLocalStore(store)
  return record
}

export async function listHitlReviews(
  uid: string,
  statusFilter?: "pending" | "approved" | "rejected"
): Promise<HitlReviewItem[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    let query = db.collection(FIRESTORE_COLLECTIONS.hitlReviews).where("uid", "==", uid)
    if (statusFilter) {
      query = query.where("status", "==", statusFilter)
    }
    const snap = await query.limit(50).get()
    return snap.docs
      .map((d) => d.data() as HitlReviewItem)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  const store = loadLocalStore()
  return Object.values(store.hitlQueue)
    .filter((item) => item.uid === uid && (!statusFilter || item.status === statusFilter))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function resolveHitlReview(params: {
  id: string
  uid: string
  decision: "approved" | "rejected"
  finalEclassId?: string
  finalTarget?: string
  finalUnit?: string
  reviewedBy?: string
}): Promise<HitlReviewItem | null> {
  const { db } = getFirebaseAdmin()
  const now = new Date().toISOString()

  if (db) {
    const ref = db.collection(FIRESTORE_COLLECTIONS.hitlReviews).doc(params.id)
    const snap = await ref.get()
    if (!snap.exists) return null
    const existing = snap.data() as HitlReviewItem
    if (existing.uid !== params.uid) return null
    const updated: HitlReviewItem = {
      ...existing,
      status: params.decision,
      finalEclassId: params.finalEclassId ?? existing.suggestedEclassId,
      finalTarget: params.finalTarget ?? existing.suggestedTarget,
      finalUnit: params.finalUnit ?? existing.suggestedUnit,
      reviewedBy: params.reviewedBy ?? "Engenheiro Especialista (HITL)",
      reviewedAt: now,
    }
    await ref.update(updated as unknown as Record<string, unknown>)
    return updated
  }

  const store = loadLocalStore()
  const existing = store.hitlQueue[params.id]
  if (!existing || existing.uid !== params.uid) return null
  const updated: HitlReviewItem = {
    ...existing,
    status: params.decision,
    finalEclassId: params.finalEclassId ?? existing.suggestedEclassId,
    finalTarget: params.finalTarget ?? existing.suggestedTarget,
    finalUnit: params.finalUnit ?? existing.suggestedUnit,
    reviewedBy: params.reviewedBy ?? "Engenheiro Especialista (HITL)",
    reviewedAt: now,
  }
  store.hitlQueue[params.id] = updated
  saveLocalStore(store)
  return updated
}

export async function saveAssetPackage(
  record: Omit<AssetPackageRecord, "id" | "createdAt">,
  aasxBuffer?: Buffer
): Promise<AssetPackageRecord> {
  const id = `aas_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`
  const createdAt = new Date().toISOString()
  let storageUrlAasx: string | undefined

  const { db, storage } = getFirebaseAdmin()

  if (storage && aasxBuffer) {
    try {
      const bucket = storage.bucket()
      const filePath = `aasx/${record.uid}/${record.assetId}_${id}.aasx`
      const file = bucket.file(filePath)
      await file.save(aasxBuffer, {
        contentType: "application/asset-administration-shell-package+xml",
        metadata: {
          assetId: record.assetId,
          globalAssetId: record.globalAssetId,
        },
      })
      storageUrlAasx = `gs://${bucket.name}/${filePath}`
    } catch (err) {
      console.warn("[FirebaseStorage] Failed to upload AASX binary:", err)
    }
  }

  const fullRecord: AssetPackageRecord = {
    ...record,
    id,
    ...(storageUrlAasx ? { storageUrlAasx } : {}),
    createdAt,
  }

  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.aasPackages).doc(id).set(fullRecord)
    return fullRecord
  }

  const store = loadLocalStore()
  store.assets[id] = fullRecord
  saveLocalStore(store)
  return fullRecord
}

export async function listAssetPackages(uid: string): Promise<AssetPackageRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.aasPackages)
      .where("uid", "==", uid)
      .limit(50)
      .get()
    return snap.docs
      .map((doc) => doc.data() as AssetPackageRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.assets)
    .filter((asset) => asset.uid === uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

// =============================================================================
// Admin Back Office Persistence & Management Operations
// =============================================================================

export async function listAllUsers(): Promise<PublicUserProfile[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.users).limit(500).get()
    return snap.docs
      .map((doc) => publicUser(doc.data() as UserProfile))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.users)
    .map((user) => publicUser(user))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function hasAnyAdminUser(): Promise<boolean> {
  const users = await listAllUsers()
  return users.some((user) => user.role === "admin")
}

export async function claimInitialAdmin(uid: string): Promise<PublicUserProfile> {
  const alreadyHasAdmin = await hasAnyAdminUser()
  if (alreadyHasAdmin) {
    throw new Error("Já existe um administrador configurado nesta instância.")
  }
  const updated = await updateUserByAdmin(uid, { role: "admin" })
  if (!updated) {
    throw new Error("Usuário não encontrado.")
  }
  return updated
}

export async function updateUserByAdmin(
  uid: string,
  patch: {
    role?: "user" | "admin"
    status?: "active" | "suspended"
    plan?: "unpaid" | "pay_as_you_go" | "enterprise"
    hasPaidAccess?: boolean
    creditsDelta?: number
    edgeQuotaDelta?: number
  }
): Promise<PublicUserProfile | null> {
  const now = new Date().toISOString()
  const { db } = getFirebaseAdmin()

  if (db) {
    return db.runTransaction(async (tx) => {
      const ref = db.collection(FIRESTORE_COLLECTIONS.users).doc(uid)
      const snap = await tx.get(ref)
      if (!snap.exists) return null
      const current = normalizeUserRecord(snap.data() as UserProfile)

      const nextCredits = Math.max(0, current.creditsBalance + (patch.creditsDelta ?? 0))
      const nextEdge = Math.max(0, current.edgeTelemetryQuota + (patch.edgeQuotaDelta ?? 0))
      const nextPlan = patch.plan ?? current.plan
      const nextPaidAccess =
        typeof patch.hasPaidAccess === "boolean"
          ? patch.hasPaidAccess
          : nextPlan !== "unpaid"
            ? true
            : current.hasPaidAccess

      const updated: UserProfile = {
        ...current,
        role: patch.role ?? current.role,
        status: patch.status ?? current.status,
        plan: nextPlan,
        hasPaidAccess: nextPaidAccess,
        creditsBalance: nextCredits,
        edgeTelemetryQuota: nextEdge,
        updatedAt: now,
      }

      tx.update(ref, {
        role: updated.role,
        status: updated.status,
        plan: updated.plan,
        hasPaidAccess: updated.hasPaidAccess,
        creditsBalance: updated.creditsBalance,
        edgeTelemetryQuota: updated.edgeTelemetryQuota,
        updatedAt: now,
      })

      return publicUser(updated)
    })
  }

  const store = loadLocalStore()
  const existing = store.users[uid]
  if (!existing) return null

  const current = normalizeUserRecord(existing)
  const nextPlan = patch.plan ?? current.plan
  const nextPaidAccess =
    typeof patch.hasPaidAccess === "boolean"
      ? patch.hasPaidAccess
      : nextPlan !== "unpaid"
        ? true
        : current.hasPaidAccess

  const updated: UserProfile = {
    ...current,
    role: patch.role ?? current.role,
    status: patch.status ?? current.status,
    plan: nextPlan,
    hasPaidAccess: nextPaidAccess,
    creditsBalance: Math.max(0, current.creditsBalance + (patch.creditsDelta ?? 0)),
    edgeTelemetryQuota: Math.max(0, current.edgeTelemetryQuota + (patch.edgeQuotaDelta ?? 0)),
    updatedAt: now,
  }

  store.users[uid] = updated
  saveLocalStore(store)
  return publicUser(updated)
}

export async function listAllHitlReviews(
  statusFilter?: "pending" | "approved" | "rejected"
): Promise<HitlReviewItem[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const base = db.collection(FIRESTORE_COLLECTIONS.hitlReviews)
    const snap = statusFilter
      ? await base.where("status", "==", statusFilter).limit(200).get()
      : await base.limit(200).get()
    return snap.docs
      .map((doc) => doc.data() as HitlReviewItem)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.hitlQueue)
    .filter((item) => !statusFilter || item.status === statusFilter)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function resolveHitlReviewByAdmin(params: {
  id: string
  decision: "approved" | "rejected"
  finalEclassId?: string
  finalTarget?: string
  finalUnit?: string
  reviewedBy: string
}): Promise<HitlReviewItem | null> {
  const { db } = getFirebaseAdmin()
  const now = new Date().toISOString()

  if (db) {
    const ref = db.collection(FIRESTORE_COLLECTIONS.hitlReviews).doc(params.id)
    const snap = await ref.get()
    if (!snap.exists) return null
    const existing = snap.data() as HitlReviewItem
    const updated: HitlReviewItem = {
      ...existing,
      status: params.decision,
      finalEclassId: params.finalEclassId ?? existing.suggestedEclassId,
      finalTarget: params.finalTarget ?? existing.suggestedTarget,
      finalUnit: params.finalUnit ?? existing.suggestedUnit,
      reviewedBy: params.reviewedBy,
      reviewedAt: now,
    }
    await ref.update(updated as unknown as Record<string, unknown>)
    return updated
  }

  const store = loadLocalStore()
  const existing = store.hitlQueue[params.id]
  if (!existing) return null
  const updated: HitlReviewItem = {
    ...existing,
    status: params.decision,
    finalEclassId: params.finalEclassId ?? existing.suggestedEclassId,
    finalTarget: params.finalTarget ?? existing.suggestedTarget,
    finalUnit: params.finalUnit ?? existing.suggestedUnit,
    reviewedBy: params.reviewedBy,
    reviewedAt: now,
  }
  store.hitlQueue[params.id] = updated
  saveLocalStore(store)
  return updated
}

export async function listAllPaymentTransactions(): Promise<PaymentTransactionRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.paymentTransactions).limit(200).get()
    return snap.docs
      .map((doc) => doc.data() as PaymentTransactionRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.payments).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function approvePaymentByAdmin(
  paymentId: string
): Promise<{ alreadyProcessed: boolean; payment: PaymentTransactionRecord; profile: PublicUserProfile } | null> {
  const { db } = getFirebaseAdmin()
  let existing: PaymentTransactionRecord | undefined

  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.paymentTransactions).doc(paymentId).get()
    if (!snap.exists) return null
    existing = snap.data() as PaymentTransactionRecord
  } else {
    const store = loadLocalStore()
    existing = store.payments[paymentId]
    if (!existing) return null
  }

  const approvedRecord: PaymentTransactionRecord = {
    ...existing,
    status: "approved",
    processedAt: new Date().toISOString(),
  }
  const allocation = await allocateCreditsIdempotent(approvedRecord)
  return {
    alreadyProcessed: allocation.alreadyProcessed,
    payment: approvedRecord,
    profile: publicUser(allocation.profile),
  }
}

export async function listAllUsageEvents(limitCount = 300): Promise<UsageEventRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    try {
      const snap = await db
        .collection(FIRESTORE_COLLECTIONS.usageEvents)
        .orderBy("createdAt", "desc")
        .limit(limitCount)
        .get()
      return snap.docs.map((doc) => doc.data() as UsageEventRecord)
    } catch {
      const snap = await db.collection(FIRESTORE_COLLECTIONS.usageEvents).limit(limitCount).get()
      return snap.docs
        .map((doc) => doc.data() as UsageEventRecord)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    }
  }
  const store = loadLocalStore()
  return [...(store.usageEvents ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limitCount)
}

export async function listAllBudgetAlerts(limitCount = 150): Promise<BudgetAlertRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.budgetAlerts).limit(limitCount).get()
    return snap.docs
      .map((doc) => doc.data() as BudgetAlertRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.budgetAlerts ?? {})
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limitCount)
}

export async function listAllAssetPackages(limitCount = 100): Promise<AssetPackageRecord[]> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.aasPackages).limit(limitCount).get()
    return snap.docs
      .map((doc) => doc.data() as AssetPackageRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  const store = loadLocalStore()
  return Object.values(store.assets)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limitCount)
}

// =============================================================================
// Admin Audit Log Persistence & Paginated Queries
// =============================================================================

export async function recordAdminAuditLog(
  entry: Omit<AdminAuditLogRecord, "id" | "createdAt">
): Promise<AdminAuditLogRecord> {
  const record: AdminAuditLogRecord = {
    ...entry,
    id: `audit_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
    createdAt: new Date().toISOString(),
  }

  const { db } = getFirebaseAdmin()
  if (db) {
    await db.collection(FIRESTORE_COLLECTIONS.auditLogs).doc(record.id).set(record)
    return record
  }

  const store = loadLocalStore()
  store.auditLogs = [record, ...(store.auditLogs ?? [])].slice(0, 1000)
  saveLocalStore(store)
  return record
}

export async function listAdminAuditLogs(options?: {
  page?: number
  pageSize?: number
  action?: AdminAuditActionType | "all"
  severity?: "critical" | "warning" | "info" | "all"
  search?: string
}): Promise<{
  items: AdminAuditLogRecord[]
  total: number
  totalAll: number
  page: number
  pageSize: number
  totalPages: number
  countsByAction: Record<AdminAuditActionType, number>
}> {
  const safePageSize = Math.min(50, Math.max(1, Math.floor(options?.pageSize ?? 8)))
  const requestedPage = Math.max(1, Math.floor(options?.page ?? 1))

  const { db } = getFirebaseAdmin()
  let allRecords: AdminAuditLogRecord[] = []

  if (db) {
    const snap = await db.collection(FIRESTORE_COLLECTIONS.auditLogs).limit(1000).get()
    allRecords = snap.docs
      .map((doc) => doc.data() as AdminAuditLogRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  } else {
    const store = loadLocalStore()
    allRecords = [...(store.auditLogs ?? [])].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    )
  }

  const countsByAction: Record<AdminAuditActionType, number> = {
    user_suspended: 0,
    user_reactivated: 0,
    admin_role_assigned: 0,
    admin_role_revoked: 0,
    api_key_rotated: 0,
    plan_or_credits_updated: 0,
    payment_approved: 0,
    hitl_resolved: 0,
    alert_settings_updated: 0,
    credit_thresholds_updated: 0,
    onboarding_validated: 0,
  }

  for (const item of allRecords) {
    if (item.action in countsByAction) {
      countsByAction[item.action] += 1
    }
  }

  const actionFilter = options?.action && options.action !== "all" ? options.action : null
  const severityFilter = options?.severity && options.severity !== "all" ? options.severity : null
  const searchQuery = (options?.search ?? "").trim().toLowerCase()

  const filtered = allRecords.filter((item) => {
    if (actionFilter && item.action !== actionFilter) return false
    if (severityFilter && item.severity !== severityFilter) return false
    if (searchQuery) {
      const haystack = [
        item.id,
        item.action,
        item.actorEmail,
        item.targetEmail ?? "",
        item.targetLabel ?? "",
        item.summary,
      ]
        .join(" ")
        .toLowerCase()
      if (!haystack.includes(searchQuery)) return false
    }
    return true
  })

  const total = filtered.length
  const totalPages = Math.max(1, Math.ceil(total / safePageSize))
  const page = Math.min(requestedPage, totalPages)
  const startIndex = (page - 1) * safePageSize
  const items = filtered.slice(startIndex, startIndex + safePageSize)

  return {
    items,
    total,
    totalAll: allRecords.length,
    page,
    pageSize: safePageSize,
    totalPages,
    countsByAction,
  }
}

// =============================================================================
// Platform-Wide Admin Alert Settings (Consumption & Infrastructure Overload)
// =============================================================================

const ALERT_SETTINGS_DOC_ID = "admin_alert_settings"

function buildDefaultAdminAlertSettings(): AdminAlertSettings {
  const envEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  const initialEmails = envEmails.length > 0 ? envEmails : [...DEFAULT_ADMIN_EMAILS]

  return {
    enabled: true,
    dailyCreditsCriticalLimit: 5000,
    monthlyCreditsCriticalLimit: 50000,
    warningPercent: 80,
    maxAvgLatencyMs: 5000,
    maxPendingHitlQueue: 5,
    maxErrorRatePercent: 10,
    notificationEmails: initialEmails,
    notifyOnConsumptionOverload: true,
    notifyOnLatencyDegradation: true,
    notifyOnPipelineFailures: true,
    updatedAt: new Date().toISOString(),
  }
}

export async function getAdminAlertSettings(): Promise<AdminAlertSettings> {
  const defaults = buildDefaultAdminAlertSettings()
  const { db } = getFirebaseAdmin()

  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.systemSettings)
      .doc(ALERT_SETTINGS_DOC_ID)
      .get()
    if (!snap.exists) return defaults
    return {
      ...defaults,
      ...(snap.data() as Partial<AdminAlertSettings>),
    }
  }

  const store = loadLocalStore()
  if (!store.alertSettings) return defaults
  return {
    ...defaults,
    ...store.alertSettings,
  }
}

export async function saveAdminAlertSettings(
  input: Omit<AdminAlertSettings, "updatedAt" | "updatedBy">,
  updatedByEmail: string
): Promise<AdminAlertSettings> {
  const dedupedEmails = Array.from(
    new Set(
      input.notificationEmails
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  ).slice(0, 10)

  const record: AdminAlertSettings = {
    enabled: Boolean(input.enabled),
    dailyCreditsCriticalLimit: Math.min(10_000_000, Math.max(10, Math.round(input.dailyCreditsCriticalLimit))),
    monthlyCreditsCriticalLimit: Math.min(100_000_000, Math.max(50, Math.round(input.monthlyCreditsCriticalLimit))),
    warningPercent: Math.min(95, Math.max(50, Math.round(input.warningPercent))),
    maxAvgLatencyMs: Math.min(60_000, Math.max(500, Math.round(input.maxAvgLatencyMs))),
    maxPendingHitlQueue: Math.min(1000, Math.max(1, Math.round(input.maxPendingHitlQueue))),
    maxErrorRatePercent: Math.min(100, Math.max(1, Math.round(input.maxErrorRatePercent))),
    notificationEmails: dedupedEmails,
    notifyOnConsumptionOverload: Boolean(input.notifyOnConsumptionOverload),
    notifyOnLatencyDegradation: Boolean(input.notifyOnLatencyDegradation),
    notifyOnPipelineFailures: Boolean(input.notifyOnPipelineFailures),
    updatedBy: updatedByEmail,
    updatedAt: new Date().toISOString(),
  }

  const { db } = getFirebaseAdmin()
  if (db) {
    await db
      .collection(FIRESTORE_COLLECTIONS.systemSettings)
      .doc(ALERT_SETTINGS_DOC_ID)
      .set(record)
    return record
  }

  const store = loadLocalStore()
  store.alertSettings = record
  saveLocalStore(store)
  return record
}

// =============================================================================
// Global Plan Credit Thresholds (Infrastructure Capacity Protection)
// =============================================================================

const CREDIT_THRESHOLDS_DOC_ID = "admin_credit_thresholds"

const PLAN_LABELS: Record<SubscriptionPlanId, string> = {
  unpaid: "Trial / Não Pago",
  pay_as_you_go: "Pay-as-you-go",
  enterprise: "Enterprise",
}

export function buildDefaultAdminCreditThresholds(): AdminCreditThresholdsSettings {
  return {
    contractedInfraMonthlyCapacity: 200_000,
    enforcementEnabled: true,
    plans: {
      unpaid: {
        plan: "unpaid",
        label: PLAN_LABELS.unpaid,
        dailyGlobalLimitCredits: 200,
        monthlyGlobalLimitCredits: 1_000,
        maxCreditsPerAccountMonth: 100,
        maxCreditsPerRequest: 50,
        warningPercent: 80,
        enforceHardCap: true,
      },
      pay_as_you_go: {
        plan: "pay_as_you_go",
        label: PLAN_LABELS.pay_as_you_go,
        dailyGlobalLimitCredits: 5_000,
        monthlyGlobalLimitCredits: 50_000,
        maxCreditsPerAccountMonth: 10_000,
        maxCreditsPerRequest: 1_000,
        warningPercent: 80,
        enforceHardCap: true,
      },
      enterprise: {
        plan: "enterprise",
        label: PLAN_LABELS.enterprise,
        dailyGlobalLimitCredits: 25_000,
        monthlyGlobalLimitCredits: 140_000,
        maxCreditsPerAccountMonth: 50_000,
        maxCreditsPerRequest: 5_000,
        warningPercent: 85,
        enforceHardCap: false,
      },
    },
    updatedAt: new Date().toISOString(),
  }
}

function mergeCreditThresholdDefaults(
  raw?: Partial<AdminCreditThresholdsSettings> | null
): AdminCreditThresholdsSettings {
  const defaults = buildDefaultAdminCreditThresholds()
  if (!raw) return defaults

  const planKeys: SubscriptionPlanId[] = ["unpaid", "pay_as_you_go", "enterprise"]
  const mergedPlans = { ...defaults.plans }
  for (const key of planKeys) {
    const incoming = raw.plans?.[key]
    if (incoming) {
      mergedPlans[key] = {
        ...defaults.plans[key],
        ...incoming,
        plan: key,
        label: PLAN_LABELS[key],
      }
    }
  }

  return {
    ...defaults,
    ...raw,
    plans: mergedPlans,
  }
}

export async function getAdminCreditThresholds(): Promise<AdminCreditThresholdsSettings> {
  const { db } = getFirebaseAdmin()

  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.systemSettings)
      .doc(CREDIT_THRESHOLDS_DOC_ID)
      .get()
    if (!snap.exists) return buildDefaultAdminCreditThresholds()
    return mergeCreditThresholdDefaults(snap.data() as Partial<AdminCreditThresholdsSettings>)
  }

  const store = loadLocalStore()
  return mergeCreditThresholdDefaults(store.creditThresholds)
}

export async function saveAdminCreditThresholds(
  input: {
    contractedInfraMonthlyCapacity: number
    enforcementEnabled: boolean
    plans: Record<
      SubscriptionPlanId,
      Omit<PlanCreditThresholdRule, "plan" | "label">
    >
  },
  updatedByEmail: string
): Promise<AdminCreditThresholdsSettings> {
  const clampInt = (val: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.round(val)))

  const buildRule = (plan: SubscriptionPlanId): PlanCreditThresholdRule => {
    const r = input.plans[plan]
    const daily = clampInt(r.dailyGlobalLimitCredits, 0, 100_000_000)
    const monthly = Math.max(daily, clampInt(r.monthlyGlobalLimitCredits, 0, 1_000_000_000))
    return {
      plan,
      label: PLAN_LABELS[plan],
      dailyGlobalLimitCredits: daily,
      monthlyGlobalLimitCredits: monthly,
      maxCreditsPerAccountMonth: clampInt(r.maxCreditsPerAccountMonth, 0, 100_000_000),
      maxCreditsPerRequest: clampInt(r.maxCreditsPerRequest, 1, 1_000_000),
      warningPercent: clampInt(r.warningPercent, 50, 95),
      enforceHardCap: Boolean(r.enforceHardCap),
    }
  }

  const record: AdminCreditThresholdsSettings = {
    contractedInfraMonthlyCapacity: clampInt(
      input.contractedInfraMonthlyCapacity,
      100,
      1_000_000_000
    ),
    enforcementEnabled: Boolean(input.enforcementEnabled),
    plans: {
      unpaid: buildRule("unpaid"),
      pay_as_you_go: buildRule("pay_as_you_go"),
      enterprise: buildRule("enterprise"),
    },
    updatedBy: updatedByEmail,
    updatedAt: new Date().toISOString(),
  }

  const { db } = getFirebaseAdmin()
  if (db) {
    await db
      .collection(FIRESTORE_COLLECTIONS.systemSettings)
      .doc(CREDIT_THRESHOLDS_DOC_ID)
      .set(record)
    return record
  }

  const store = loadLocalStore()
  store.creditThresholds = record
  saveLocalStore(store)
  return record
}

export async function computePlanCreditConsumptionTotals(): Promise<{
  byPlan: Record<SubscriptionPlanId, { daily: number; monthly: number }>
  byUidMonthly: Record<string, number>
  platformMonthlyUsed: number
}> {
  const [users, usageEvents] = await Promise.all([
    listAllUsers(),
    listAllUsageEvents(1000),
  ])

  const planByUid = new Map<string, SubscriptionPlanId>()
  for (const u of users) {
    planByUid.set(u.uid, u.plan)
  }

  const now = new Date()
  const last24hCutoff = now.getTime() - 24 * 60 * 60 * 1000
  const currentMonthPrefix = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`

  const byPlan: Record<SubscriptionPlanId, { daily: number; monthly: number }> = {
    unpaid: { daily: 0, monthly: 0 },
    pay_as_you_go: { daily: 0, monthly: 0 },
    enterprise: { daily: 0, monthly: 0 },
  }
  const byUidMonthly: Record<string, number> = {}
  let platformMonthlyUsed = 0

  for (const evt of usageEvents) {
    const plan = planByUid.get(evt.uid) ?? "pay_as_you_go"
    const credits = evt.creditsConsumed ?? 0
    if (evt.createdAt.startsWith(currentMonthPrefix)) {
      byPlan[plan].monthly += credits
      byUidMonthly[evt.uid] = (byUidMonthly[evt.uid] ?? 0) + credits
      platformMonthlyUsed += credits
    }
    const ts = Date.parse(evt.createdAt)
    if (Number.isFinite(ts) && ts >= last24hCutoff) {
      byPlan[plan].daily += credits
    }
  }

  return { byPlan, byUidMonthly, platformMonthlyUsed }
}

// =============================================================================
// Admin Onboarding Wizard State Persistence
// =============================================================================

const ONBOARDING_STATE_DOC_ID = "admin_onboarding_state"

function buildDefaultAdminOnboardingState(): AdminOnboardingState {
  return {
    completed: false,
    steps: {
      firebase: { validated: false },
      resend: { validated: false },
      pinecone: { validated: false },
      gemini: { validated: false },
    },
    updatedAt: new Date().toISOString(),
  }
}

function mergeOnboardingState(raw?: Partial<AdminOnboardingState> | null): AdminOnboardingState {
  const defaults = buildDefaultAdminOnboardingState()
  if (!raw) return defaults
  const stepKeys: OnboardingStepId[] = ["firebase", "resend", "pinecone", "gemini"]
  const mergedSteps = { ...defaults.steps }
  for (const key of stepKeys) {
    const incoming = raw.steps?.[key]
    if (incoming) {
      mergedSteps[key] = {
        validated: Boolean(incoming.validated),
        validatedAt: incoming.validatedAt,
        validatedBy: incoming.validatedBy,
        latencyMs: incoming.latencyMs ?? null,
        summary: incoming.summary,
      }
    }
  }
  return {
    completed: Boolean(raw.completed),
    completedAt: raw.completedAt,
    completedBy: raw.completedBy,
    steps: mergedSteps,
    updatedAt: raw.updatedAt || defaults.updatedAt,
  }
}

export async function getAdminOnboardingState(): Promise<AdminOnboardingState> {
  const { db } = getFirebaseAdmin()
  if (db) {
    const snap = await db
      .collection(FIRESTORE_COLLECTIONS.systemSettings)
      .doc(ONBOARDING_STATE_DOC_ID)
      .get()
    if (!snap.exists) return buildDefaultAdminOnboardingState()
    return mergeOnboardingState(snap.data() as Partial<AdminOnboardingState>)
  }

  const store = loadLocalStore()
  return mergeOnboardingState(store.onboardingState)
}

async function persistAdminOnboardingState(state: AdminOnboardingState): Promise<AdminOnboardingState> {
  const { db } = getFirebaseAdmin()
  if (db) {
    await db
      .collection(FIRESTORE_COLLECTIONS.systemSettings)
      .doc(ONBOARDING_STATE_DOC_ID)
      .set(state)
    return state
  }

  const store = loadLocalStore()
  store.onboardingState = state
  saveLocalStore(store)
  return state
}

export async function saveAdminOnboardingStepValidation(params: {
  step: OnboardingStepId
  validated: boolean
  validatedBy: string
  latencyMs?: number | null
  summary?: string
}): Promise<AdminOnboardingState> {
  const current = await getAdminOnboardingState()
  const nowIso = new Date().toISOString()
  const next: AdminOnboardingState = {
    ...current,
    completed: params.validated ? current.completed : false,
    steps: {
      ...current.steps,
      [params.step]: {
        validated: params.validated,
        validatedAt: nowIso,
        validatedBy: params.validatedBy,
        latencyMs: params.latencyMs ?? null,
        summary: params.summary,
      },
    },
    updatedAt: nowIso,
  }
  return persistAdminOnboardingState(next)
}

export async function completeAdminOnboarding(completedBy: string): Promise<AdminOnboardingState> {
  const current = await getAdminOnboardingState()
  const nowIso = new Date().toISOString()
  const next: AdminOnboardingState = {
    ...current,
    completed: true,
    completedAt: nowIso,
    completedBy,
    updatedAt: nowIso,
  }
  return persistAdminOnboardingState(next)
}

export async function resetAdminOnboardingState(): Promise<AdminOnboardingState> {
  const fresh = buildDefaultAdminOnboardingState()
  return persistAdminOnboardingState(fresh)
}



