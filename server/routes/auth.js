import express from 'express'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import db from '../db.js'
import { auth, cookieParser, originGuard, csrfMiddleware, setSession, clearSession, audit, sha, evaluateLogin, tokenCookie, csrfCookie, setCsrfCookie, parse } from '../middleware.js'

const router = express.Router()
router.use(cookieParser, originGuard, csrfMiddleware)

router.post('/login', (req, res) => {
  const data = parse(z.object({
    email: z.string().email().max(254),
    password: z.string().min(1).max(200)
  }), req.body, res)
  if (!data) return
  const email = data.email.toLowerCase()
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email)
  const result = evaluateLogin(user, data.password, user ? user.password_hash : null)
  if (!result.ok) {
    return res.status(result.status).json({ error: result.reason === 'locked'
      ? 'Account temporarily locked due to repeated failed sign-in attempts. Try again later.'
      : 'Invalid email or password' })
  }
  const token = crypto.randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token), result.user.id, expires)
  setSession(res, token)
  audit(result.user.id, 'login', 'user', result.user.id)
  res.json({ user: { id: result.user.id, name: result.user.name, email: result.user.email, role: result.user.role }, expiresAt: expires })
})

router.get('/me', auth, (req, res) => res.json({ user: req.user }))

router.get('/csrf-token', auth, (req, res) => {
  const existing = req.cookies?.[csrfCookie]
  const token = existing || crypto.randomBytes(24).toString('base64url')
  if (!existing) setCsrfCookie(res, token)
  res.json({ csrfToken: token })
})

router.post('/logout', auth, (req, res) => {
  const token = req.cookies?.[tokenCookie] || req.headers.authorization?.slice(7)
  db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(token))
  audit(req.user.id, 'logout', 'user', req.user.id)
  clearSession(res)
  res.json({ ok: true })
})

export default router
