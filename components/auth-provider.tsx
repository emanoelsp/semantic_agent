"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import type { PublicUserProfile } from "@/lib/firebase/admin"

export interface AuthContextValue {
  user: PublicUserProfile | null
  isLoading: boolean
  isAuthenticated: boolean
  isAdmin: boolean
  canClaimAdmin: boolean
  refreshAuth: () => Promise<PublicUserProfile | null>
  login: (params: { email: string; password: string }) => Promise<PublicUserProfile>
  register: (params: {
    email: string
    password: string
    displayName: string
    company?: string
  }) => Promise<PublicUserProfile>
  logout: () => Promise<void>
  claimAdmin: () => Promise<PublicUserProfile>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUserProfile | null>(null)
  const [canClaimAdmin, setCanClaimAdmin] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  const refreshAuth = useCallback(async (): Promise<PublicUserProfile | null> => {
    try {
      const response = await fetch("/api/auth", {
        method: "GET",
        cache: "no-store",
      })
      if (!response.ok) {
        setUser(null)
        setCanClaimAdmin(false)
        return null
      }
      const data = (await response.json()) as {
        authenticated?: boolean
        user?: PublicUserProfile | null
        canClaimAdmin?: boolean
      }
      if (data.authenticated && data.user) {
        setUser(data.user)
        setCanClaimAdmin(Boolean(data.canClaimAdmin))
        return data.user
      }
      setUser(null)
      setCanClaimAdmin(false)
      return null
    } catch {
      setUser(null)
      setCanClaimAdmin(false)
      return null
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshAuth()
  }, [refreshAuth])

  const login = useCallback(
    async (params: { email: string; password: string }): Promise<PublicUserProfile> => {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "login",
          email: params.email.trim(),
          password: params.password,
        }),
      })
      const data = (await response.json()) as {
        authenticated?: boolean
        user?: PublicUserProfile
        canClaimAdmin?: boolean
        error?: string
      }
      if (!response.ok || !data.authenticated || !data.user) {
        throw new Error(data.error || "Não foi possível entrar na conta.")
      }
      setUser(data.user)
      setCanClaimAdmin(Boolean(data.canClaimAdmin))
      setIsLoading(false)
      return data.user
    },
    []
  )

  const register = useCallback(
    async (params: {
      email: string
      password: string
      displayName: string
      company?: string
    }): Promise<PublicUserProfile> => {
      const payload: Record<string, string> = {
        action: "register",
        email: params.email.trim(),
        password: params.password,
        displayName: params.displayName.trim(),
      }
      if (params.company?.trim()) {
        payload.company = params.company.trim()
      }
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = (await response.json()) as {
        authenticated?: boolean
        user?: PublicUserProfile
        canClaimAdmin?: boolean
        error?: string
      }
      if (!response.ok || !data.authenticated || !data.user) {
        throw new Error(data.error || "Não foi possível criar a conta.")
      }
      setUser(data.user)
      setCanClaimAdmin(Boolean(data.canClaimAdmin))
      setIsLoading(false)
      return data.user
    },
    []
  )

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      })
    } finally {
      setUser(null)
      setCanClaimAdmin(false)
    }
  }, [])

  const claimAdmin = useCallback(async (): Promise<PublicUserProfile> => {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "claim_admin" }),
    })
    const data = (await response.json()) as {
      ok?: boolean
      user?: PublicUserProfile
      error?: string
    }
    if (!response.ok || !data.ok || !data.user) {
      throw new Error(data.error || "Não foi possível ativar o perfil administrador.")
    }
    setUser(data.user)
    setCanClaimAdmin(false)
    return data.user
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user),
      isAdmin: user?.role === "admin",
      canClaimAdmin,
      refreshAuth,
      login,
      register,
      logout,
      claimAdmin,
    }),
    [user, isLoading, canClaimAdmin, refreshAuth, login, register, logout, claimAdmin]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error("useAuth deve ser utilizado dentro de AuthProvider.")
  }
  return ctx
}
