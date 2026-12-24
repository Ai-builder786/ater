import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import { z } from 'zod'
import db from './db.js'

export const sha = s => crypto.createHash('sha256').update(s).digest('hex')

// Session cookie name (Host-only in production)
export const tokenCookie = process.env.NODE_ENV === 'production'
  ? '__Host-aters_session' : 'aters_session'
export const csrfCookie = process.env.NODE_ENV === 'production'
  ? '__Host-aters_csrf' : 'aters_csrf'

export function setSession(res, token) {
  res.cookie(tokenCookie, token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict', path: '/',
    maxAge: Number(process.env.SESSION_MAX_AGE_MS || 8 * 60 * 60 * 1000)
  })
}
export function clearSession(res) {
  res.clearCookie(tokenCookie, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' })
}
export function setCsrfCookie(res, token) {
  res.cookie(csrfCookie, token, {
    httpOnly: false, secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict', path: '/'
  })
}
export function csrfTokenFromReq(req) { return req.cookies?.[csrfCookie] }

// Parse Cookie header into req.cookies (minimal, dependency-free)
export function cookieParser(req, res, next) {
  const cookies = {}
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > -1) cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  req.cookies = cookies
  next()
}

// Same-origin check for non-GET state-changing requests (basic CSRF/CSRF-origin hybrid)
export function originGuard(req, res, next) {
  const cookie = req.headers.cookie || ''
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.path.startsWith('/api/') && cookie && req.headers.origin) {
    const expected = `${req.protocol}://${req.get('host')}`
    if (req.headers.origin !== expected) return res.status(403).json({ error: 'Request origin not allowed' })
  }
  next()
}

// Double-submit CSRF enforcement for state-changing routes.
// Public intake (/api/public/*) and login are exempt (rate-limited + origin-guarded instead).
const STATE_CHANGING = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])
const CSRF_EXEMPT_PREFIXES = ['/api/public/', '/api/auth/login', '/api/csrf-token', '/api/health']
export function csrfMiddleware(req, res, next) {
  if (!STATE_CHANGING.has(req.method)) return next()
  if (!req.path.startsWith('/api/')) return next()
  if (CSRF_EXEMPT_PREFIXES.some(p => req.path.startsWith(p))) return next()
  const cookieToken = csrfTokenFromReq(req)
  const headerToken = req.headers['x-csrf-token']
  if (!cookieToken || !headerToken || headerToken !== cookieToken) {
    return res.status(403).json({ error: 'CSRF token required' })
  }
  next()
}

// Obtain (or mint) a CSRF token. Authenticated only.
export function csrfTokenHandler(req, res) {
  const existing = csrfTokenFromReq(req)
  const token = existing || crypto.randomBytes(24).toString('base64url')
  if (!existing) setCsrfCookie(res, token)
  res.json({ csrfToken: token })
}

// Session authentication. Populates req.user.
export function auth(req, res, next) {
  const token = req.cookies?.[tokenCookie]
    || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null)
  if (!token) return res.status(401).json({ error: 'Sign in required' })
  const row = db.prepare(`SELECT u.id,u.name,u.email,u.role,u.is_active,s.expires_at
    FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).get(sha(token))
  if (!row || !row.is_active || new Date(row.expires_at) < new Date()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(token))
    clearSession(res)
    return res.status(401).json({ error: 'Session expired. Please sign in again.' })
  }
  req.user = { id: row.id, name: row.name, email: row.email, role: row.role }
  next()
}

export function roles(...allowed) {
  return (req, res, next) => allowed.includes(req.user.role)
    ? next() : res.status(403).json({ error: 'You do not have permission to perform this action' })
}

export function parse(schema, body, res) {
  const result = schema.safeParse(body)
  if (!result.success) {
    res.status(400).json({
      error: 'Please check the submitted fields',
      details: result.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }))
    })
    return null
  }
  return result.data
}
// Validation middleware factory: validates req.body against a zod schema.
export function validate(schema) {
  return (req, res, next) => {
    const data = parse(schema, req.body, res)
    if (!data) return
    req.validated = data
    next()
  }
}

// Append-only audit helper. audit_logs has no UPDATE/DELETE endpoints.
export function audit(userId, action, type, id, details = {}) {
  db.prepare('INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,details) VALUES(?,?,?,?,?)')
    .run(userId ?? null, action, type, String(id), JSON.stringify(details))
}

// Login lockout + rate-limit state helpers
export const LOGIN_LOCKOUT_THRESHOLD = Number(process.env.LOGIN_LOCKOUT_THRESHOLD || 5)
export const LOGIN_LOCKOUT_FOR_MS = Number(process.env.LOGIN_LOCKOUT_FOR_MS || 15 * 60 * 1000)

export function evaluateLogin(user, password, passwordHash) {
  // Returns { ok, user, status, reason }
  if (!user) return { ok: false, user: null, status: 401, reason: 'invalid' }
  if (!user.is_active) return { ok: false, user, status: 401, reason: 'inactive' }
  const lockedUntil = user.locked_until ? new Date(user.locked_until) : null
  if (lockedUntil && lockedUntil > new Date()) {
    return { ok: false, user, status: 423, reason: 'locked' }
  }
  const valid = Boolean(passwordHash && bcrypt.compareSync(password, passwordHash))
  if (!valid) {
    const attempts = Number(user.failed_login_attempts || 0) + 1
    let lockedUntil = null
    if (attempts >= LOGIN_LOCKOUT_THRESHOLD) lockedUntil = new Date(Date.now() + LOGIN_LOCKOUT_FOR_MS).toISOString()
    db.prepare('UPDATE users SET failed_login_attempts=?, locked_until=? WHERE id=?').run(attempts, lockedUntil, user.id)
    audit(null, 'login_failed', 'user', user.id, { email: user.email, attempts })
    return { ok: false, user, status: attempts >= LOGIN_LOCKOUT_THRESHOLD ? 423 : 401, reason: 'invalid' }
  }
  // Success: clear prior failure state
  db.prepare('UPDATE users SET failed_login_attempts=0, locked_until=NULL WHERE id=?').run(user.id)
  return { ok: true, user, status: 200, reason: null }
}
