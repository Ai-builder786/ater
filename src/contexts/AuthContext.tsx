import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { api } from '../api'

export type User = {
  id: number
  name: string
  email: string
  role: 'admin' | 'dispatcher' | 'driver' | 'hospital'
}

type AuthContextType = {
  user: User | null
  loading: boolean
  login: (email: string, password: string) => Promise<User>
  logout: () => Promise<void>
  isAuthenticated: () => boolean
  hasRole: (...roles: string[]) => boolean
}

const AuthContext = createContext<AuthContextType | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  const loadUser = useCallback(async () => {
    try {
      const data = await api<{ user: User }>('/api/auth/me')
      setUser(data.user)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadUser()
  }, [loadUser])

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api<{ user: User; expiresAt: string }>(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email, password }) }
      )
      setUser(data.user)
      return data.user
    },
    []
  )

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch {
      // ignore logout errors; clear local state regardless
    }
    setUser(null)
  }, [])

  const isAuthenticated = useCallback(() => Boolean(user), [user])
  const hasRole = useCallback(
    (...roles: string[]) => Boolean(user && roles.includes(user.role)),
    [user]
  )

  const value = { user, loading, login, logout, isAuthenticated, hasRole }

  return (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
