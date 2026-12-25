import express from 'express'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import db from './db.js'
import { hub } from './sse.js'
import { tokenCookie, cookieParser, originGuard, csrfMiddleware, auth as mwAuth, csrfTokenHandler, setSession, clearSession, audit, sha } from './middleware.js'
import authRoutes from './routes/auth.js'
import publicRoutes from './routes/public.js'
import dispatchRoutes from './routes/dispatch.js'
import driverRoutes from './routes/driver.js'
import hospitalRoutes from './routes/hospital.js'
import adminRoutes from './routes/admin.js'
import mapRoutes from './routes/maps.js'

const app = express()
app.set('trust proxy', 1)

// ---- Initial admin bootstrap from env (idempotent) ----
const adminName = process.env.ATERS_ADMIN_NAME?.trim()
const adminEmail = process.env.ATERS_ADMIN_EMAIL?.trim().toLowerCase()
const adminPassword = process.env.ATERS_ADMIN_PASSWORD
if (adminName && adminEmail && adminPassword) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count
  if (count === 0 && adminName.length >= 2
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)
    && adminPassword.length >= 12) {
    db.prepare('INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)')
      .run(adminName, adminEmail, bcrypt.hashSync(adminPassword, 12), 'admin')
    console.log('Initial admin account created.')
  }
}

const isProd = process.env.NODE_ENV === 'production'
app.disable('x-powered-by')
app.use(helmet({ contentSecurityPolicy: isProd ? undefined : false, crossOriginEmbedderPolicy: false }))
app.use(express.json({ limit: '30kb' }))
app.use(cookieParser)

// Rate limiting
app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: Number(process.env.LOGIN_RATE_LIMIT_MAX || 10), standardHeaders: 'draft-7', legacyHeaders: false }))
app.use('/api/public/incidents', rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false }))

// Origin guard + CSRF (applied per-route as well; kept here for coverage)
app.use(originGuard)

// Health (no auth, real SQLite check)
app.get('/api/health', (_req, res) => {
  let dbOk = false
  try { db.prepare('SELECT 1').get(); dbOk = true } catch { }
  return res.status(dbOk ? 200 : 503).json({ ok: dbOk, db: dbOk, service: 'ATERS', timestamp: new Date().toISOString(), googleMapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY) })
})

// CSRF token (authenticated)
app.get('/api/csrf-token', mwAuth, csrfTokenHandler)

// Route namespaces
app.use('/api/auth', authRoutes)
app.use('/api/public', publicRoutes)
app.use('/api/dispatch', dispatchRoutes)
app.use('/api/driver', driverRoutes)
app.use('/api/hospital', hospitalRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/maps', mapRoutes)

// Server-Sent Events stream (role-scoped)
app.get('/api/stream', mwAuth, (req, res) => {
  const unregister = hub.register(req.user.role, res, req.user.id)
  res.on('close', unregister)
  res.on('error', unregister)
})

// 404 for /api
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }))

// Production: serve built frontend
const here = path.dirname(fileURLToPath(import.meta.url))
const publicDir = path.resolve(here, '..', 'dist')
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(publicDir, { index: false, maxAge: '1d', immutable: false }))
  app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')))
}

// Error handler
app.use((err, _req, res, _next) => {
  console.error('Unhandled server error:', err?.message || err)
  res.status(500).json({ error: 'Unexpected server error' })
})

export default app
