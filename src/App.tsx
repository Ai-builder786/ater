import { useState, useEffect } from 'react'
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation
} from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'

import PublicPortal from './pages/PublicPortal'
import DispatchConsole from './pages/DispatchConsole'
import DriverPortal from './pages/DriverPortal'
import HospitalPortal from './pages/HospitalPortal'
import AdminConsole from './pages/AdminConsole'

// Route guard: renders children only when authenticated + allowed roles;
// otherwise redirects to login (or home for public).
function RoleGuard({ roles, children }: { roles?: string[]; children: React.ReactNode }) {
  const { user, loading, isAuthenticated, hasRole } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    if (!loading && !isAuthenticated()) {
      navigate('/login', { state: { from: location }, replace: true })
    }
  }, [loading, isAuthenticated, navigate, location])

  if (loading || !user) return null
  if (roles && !hasRole(...roles)) {
    return <Navigate to="/" replace />
  }
  return <>{children}</>
}

// Login page (staff sign-in) with automatic post-login redirect by role.
function LoginPage() {
  const { login, loading, isAuthenticated } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const from = (location.state as { from?: { pathname: string } })?.from?.pathname || '/'

  useEffect(() => {
    if (isAuthenticated()) {
      // Redirect by role after login
      const roleMap: Record<string, string> = {
        admin: '/admin',
        dispatcher: '/dispatch',
        driver: '/driver',
        hospital: '/hospital'
      }
      navigate(roleMap[from] || from || '/', { replace: true })
    }
  }, [isAuthenticated, navigate, from])

  if (isAuthenticated()) return null

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await login(email, password)
      // useEffect handles the redirect
    } catch (err: any) {
      setError(err.message || 'Invalid email or password')
    } finally {
      setBusy(false)
    }
  }

  const roleMap: Record<string, string> = {
    admin: '/admin',
    dispatcher: '/dispatch',
    driver: '/driver',
    hospital: '/hospital'
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <h2>Staff sign in</h2>
        <p>Use an account created by your system administrator.</p>
        {error && <div className="alert alert-error"><span>{error}</span></div>}
        <form onSubmit={handleLogin} className="form-grid">
          <label>
            Email address
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
              placeholder="staff@organization.org"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="Your password"
            />
          </label>
          <button className="btn btn-primary full" type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in securely'}
          </button>
        </form>
        <p className="post-login-hint">
          After sign in you will be redirected to your role portal:&nbsp;
          {Object.entries(roleMap)
            .map(([r, p]) => `<strong>${r}</strong> → ${p}`)
            .join('  ·  ')}
        </p>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public landing / user portal */}
          <Route path="/" element={<PublicPortal />} />
          {/* Staff login */}
          <Route path="/login" element={<LoginPage />} />
          {/* Authenticated role portals */}
          <Route
            path="/dispatch"
            element={
              <RoleGuard roles={['admin', 'dispatcher']}>
                <DispatchConsole />
              </RoleGuard>
            }
          />
          <Route
            path="/driver"
            element={
              <RoleGuard roles={['admin', 'dispatcher', 'driver']}>
                <DriverPortal />
              </RoleGuard>
            }
          />
          <Route
            path="/hospital"
            element={
              <RoleGuard roles={['admin', 'dispatcher', 'hospital']}>
                <HospitalPortal />
              </RoleGuard>
            }
          />
          <Route
            path="/admin"
            element={
              <RoleGuard roles={['admin']}>
                <AdminConsole />
              </RoleGuard>
            }
          />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
