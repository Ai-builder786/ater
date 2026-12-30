import express from 'express'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import db from '../db.js'
import { auth, roles, parse, cookieParser, originGuard, csrfMiddleware, audit, sha } from '../middleware.js'
import { hub } from '../sse.js'

const router = express.Router()
router.use(cookieParser, originGuard, auth, roles('admin'), csrfMiddleware)

// ----- Staff & role management -----
router.get('/users', (_req, res) => {
  const rows = db.prepare('SELECT id,name,email,role,is_active,failed_login_attempts,locked_until,assigned_ambulance_id,assigned_hospital_id,created_at AS createdAt FROM users ORDER BY id DESC').all()
  res.json({ users: rows })
})

router.post('/users', (req, res) => {
  const data = parse(z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().email().max(254),
    password: z.string().min(12).max(200),
    role: z.enum(['admin', 'dispatcher', 'driver', 'hospital']),
    assignedAmbulanceId: z.number().int().positive().optional().nullable(),
    assignedHospitalId: z.number().int().positive().optional().nullable()
  }), req.body, res)
  if (!data) return
  try {
    const r = db.prepare('INSERT INTO users(name,email,password_hash,role,assigned_ambulance_id,assigned_hospital_id) VALUES(?,?,?,?,?,?)')
      .run(data.name, data.email.toLowerCase(), bcrypt.hashSync(data.password, 12), data.role, data.assignedAmbulanceId ?? null, data.assignedHospitalId ?? null)
    audit(req.user.id, 'user_created', 'user', r.lastInsertRowid, { email: data.email, role: data.role })
    res.status(201).json({ id: r.lastInsertRowid })
  } catch { res.status(409).json({ error: 'Email already exists' }) }
})

router.patch('/users/:id', (req, res) => {
  const data = parse(z.object({
    name: z.string().trim().min(2).max(100).optional(),
    email: z.string().email().max(254).optional(),
    role: z.enum(['admin', 'dispatcher', 'driver', 'hospital']).optional(),
    isActive: z.boolean().optional(),
    assignedAmbulanceId: z.number().int().positive().optional().nullable(),
    assignedHospitalId: z.number().int().positive().optional().nullable()
  }), req.body, res)
  if (!data) return
  const id = Number(req.params.id)
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(id)
  if (!user) return res.status(404).json({ error: 'User not found' })
  const fields = []
  const vals = []
  for (const [k, v] of Object.entries({
    name: data.name, email: data.email, role: data.role,
    is_active: data.isActive ? 1 : 0,
    assigned_ambulance_id: data.assignedAmbulanceId,
    assigned_hospital_id: data.assignedHospitalId
  })) {
    if (v !== undefined) { fields.push(`${k}=?`); vals.push(v) }
  }
  if (!fields.length) return res.status(400).json({ error: 'No fields to update' })
  vals.push(id)
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id=?`).run(...vals)
  audit(req.user.id, 'user_updated', 'user', id, { changes: data })
  res.json({ ok: true })
})

router.post('/users/:id/password-reset', (req, res) => {
  const data = parse(z.object({
    password: z.string().min(12).max(200)
  }), req.body, res)
  if (!data) return
  const id = Number(req.params.id)
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(id)
  if (!user) return res.status(404).json({ error: 'User not found' })
  db.prepare('UPDATE users SET password_hash=?, failed_login_attempts=0, locked_until=NULL WHERE id=?').run(bcrypt.hashSync(data.password, 12), id)
  audit(req.user.id, 'password_reset', 'user', id)
  res.json({ ok: true })
})

router.post('/users/:id/revoke-sessions', (_req, res) => {
  const id = Number(req.params.id)
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(id)
  if (!user) return res.status(404).json({ error: 'User not found' })
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(id)
  audit(req.user.id, 'sessions_revoked', 'user', id)
  res.json({ ok: true })
})

// ----- Ambulance fleet CRUD -----
router.get('/ambulances', (_req, res) => {
  const rows = db.prepare('SELECT * FROM ambulances ORDER BY unit_code').all()
  res.json({ ambulances: rows })
})

router.post('/ambulances', (req, res) => {
  const data = parse(z.object({
    unitCode: z.string().trim().min(2).max(30),
    driverName: z.string().trim().min(2).max(100),
    driverPhone: z.string().trim().max(24).default(''),
    vehicleType: z.enum(['BLS', 'ALS', 'PTV']).optional(),
    status: z.enum(['OFFLINE', 'AVAILABLE', 'ASSIGNED', 'BUSY', 'MAINTENANCE']).default('AVAILABLE'),
    notes: z.string().max(300).default('')
  }), req.body, res)
  if (!data) return
  try {
    const r = db.prepare('INSERT INTO ambulances(unit_code,driver_name,driver_phone,vehicle_type,status,notes) VALUES(?,?,?,?,?,?)')
      .run(data.unitCode, data.driverName, data.driverPhone, data.vehicleType ?? null, data.status, data.notes)
    audit(req.user.id, 'ambulance_created', 'ambulance', r.lastInsertRowid, { unitCode: data.unitCode })
    res.status(201).json({ id: r.lastInsertRowid })
  } catch { res.status(409).json({ error: 'That unit code already exists' }) }
})

router.patch('/ambulances/:id', (req, res) => {
  const data = parse(z.object({
    unitCode: z.string().trim().min(2).max(30).optional(),
    driverName: z.string().trim().min(2).max(100).optional(),
    driverPhone: z.string().trim().max(24).optional(),
    vehicleType: z.enum(['BLS', 'ALS', 'PTV']).optional(),
    status: z.enum(['OFFLINE', 'AVAILABLE', 'ASSIGNED', 'BUSY', 'MAINTENANCE']).optional(),
    isActive: z.boolean().optional(),
    notes: z.string().max(300).optional()
  }), req.body, res)
  if (!data) return
  const id = Number(req.params.id)
  const amb = db.prepare('SELECT * FROM ambulances WHERE id=?').get(id)
  if (!amb) return res.status(404).json({ error: 'Ambulance not found' })
  const fields = []
  const vals = []
  for (const [k, v] of Object.entries({
    unit_code: data.unitCode, driver_name: data.driverName, driver_phone: data.driverPhone,
    vehicle_type: data.vehicleType, status: data.status, is_active: data.isActive ? 1 : 0, notes: data.notes
  })) {
    if (v !== undefined) { fields.push(`${k}=?`); vals.push(v) }
  }
  if (!fields.length) return res.status(400).json({ error: 'No fields to update' })
  vals.push(id)
  db.prepare(`UPDATE ambulances SET ${fields.join(', ')},updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(...vals)
  audit(req.user.id, 'ambulance_updated', 'ambulance', id, { changes: data })
  res.json({ ok: true })
})

// ----- Hospital network CRUD -----
router.get('/hospitals', (_req, res) => {
  const rows = db.prepare('SELECT * FROM hospitals ORDER BY name').all()
  res.json({ hospitals: rows })
})

router.post('/hospitals', (req, res) => {
  const data = parse(z.object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().min(5).max(300),
    phone: z.string().trim().max(24).default(''),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    capacityTotal: z.number().int().min(0).max(100000),
    capacityAvailable: z.number().int().min(0).max(100000),
    erTotal: z.number().int().min(0).max(100000).optional(),
    erAvailable: z.number().int().min(0).max(100000).optional(),
    icuTotal: z.number().int().min(0).max(100000).optional(),
    icuAvailable: z.number().int().min(0).max(100000).optional(),
    status: z.enum(['Available', 'Limited', 'Full / Diverting', 'Offline']).default('Available')
  }), req.body, res)
  if (!data) return
  if (data.capacityAvailable > data.capacityTotal) return res.status(400).json({ error: 'Available capacity cannot exceed total capacity' })
  try {
    const r = db.prepare('INSERT INTO hospitals(name,address,phone,latitude,longitude,capacity_total,capacity_available,er_total,er_available,icu_total,icu_available,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(data.name, data.address, data.phone, data.latitude ?? null, data.longitude ?? null, data.capacityTotal, data.capacityAvailable, data.erTotal ?? data.capacityTotal, data.erAvailable ?? data.capacityAvailable, data.icuTotal ?? null, data.icuAvailable ?? null, data.status)
    audit(req.user.id, 'hospital_created', 'hospital', r.lastInsertRowid, { name: data.name })
    res.status(201).json({ id: r.lastInsertRowid })
  } catch { res.status(409).json({ error: 'Hospital name already exists' }) }
})

router.patch('/hospitals/:id', (req, res) => {
  const data = parse(z.object({
    name: z.string().trim().min(2).max(120).optional(),
    address: z.string().trim().min(5).max(300).optional(),
    phone: z.string().trim().max(24).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    capacityTotal: z.number().int().min(0).max(100000).optional(),
    capacityAvailable: z.number().int().min(0).max(100000).optional(),
    erTotal: z.number().int().min(0).max(100000).optional(),
    erAvailable: z.number().int().min(0).max(100000).optional(),
    icuTotal: z.number().int().min(0).max(100000).optional(),
    icuAvailable: z.number().int().min(0).max(100000).optional(),
    status: z.enum(['Available', 'Limited', 'Full / Diverting', 'Offline']).optional(),
    isActive: z.boolean().optional()
  }), req.body, res)
  if (!data) return
  const id = Number(req.params.id)
  const hosp = db.prepare('SELECT * FROM hospitals WHERE id=?').get(id)
  if (!hosp) return res.status(404).json({ error: 'Hospital not found' })
  const fields = []
  const vals = []
  for (const [k, v] of Object.entries({
    name: data.name, address: data.address, phone: data.phone,
    latitude: data.latitude, longitude: data.longitude,
    capacity_total: data.capacityTotal, capacity_available: data.capacityAvailable,
    er_total: data.erTotal, er_available: data.erAvailable,
    icu_total: data.icuTotal, icu_available: data.icuAvailable,
    status: data.status, is_active: data.isActive ? 1 : 0
  })) {
    if (v !== undefined) { fields.push(`${k}=?`); vals.push(v) }
  }
  if (!fields.length) return res.status(400).json({ error: 'No fields to update' })
  vals.push(id)
  db.prepare(`UPDATE hospitals SET ${fields.join(', ')},updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(...vals)
  audit(req.user.id, 'hospital_updated', 'hospital', id, { changes: data })
  res.json({ ok: true })
})

// ----- Audit log explorer -----
router.get('/audit', (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1))
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 50)))
  const offset = (page - 1) * pageSize
  let sql = `SELECT l.*,u.name AS actor_name FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_user_id`
  const params = []
  const wheres = []
  if (req.query.action) { wheres.push('l.action LIKE ?'); params.push(`%${req.query.action}%`) }
  if (req.query.actor) { wheres.push('u.name LIKE ?'); params.push(`%${req.query.actor}%`) }
  if (req.query.entityType) { wheres.push('l.entity_type=?'); params.push(req.query.entityType) }
  if (req.query.from) { wheres.push('l.created_at>=?'); params.push(req.query.from) }
  if (req.query.to) { wheres.push('l.created_at<=?'); params.push(req.query.to) }
  if (wheres.length) sql += ' WHERE ' + wheres.join(' AND ')
  sql += ' ORDER BY l.id DESC LIMIT ? OFFSET ?'
  params.push(pageSize, offset)
  const rows = db.prepare(sql).all(...params)
  const total = db.prepare(`SELECT COUNT(*) n FROM audit_logs l ${wheres.length ? 'WHERE ' + wheres.join(' AND ') : ''}`).all(...params.slice(0, -2))[0].n
  res.json({ logs: rows, page, pageSize, total })
})

router.get('/audit/export', (_req, res) => {
  const format = _req.query.format || 'json'
  const rows = db.prepare('SELECT l.*,u.name AS actor_name FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_user_id ORDER BY l.id DESC LIMIT 10000').all()
  if (format === 'csv') {
    const lines = ['id,created_at,actor_name,action,entity_type,entity_id,details']
    for (const r of rows) lines.push([r.id, r.created_at, r.actor_name || '', r.action, r.entity_type, r.entity_id, `"${(r.details || '{}').replace(/"/g, '""')}"`].join(','))
    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', 'attachment; filename=aters_audit.csv')
    return res.send(lines.join('\n'))
  }
  res.json({ logs: rows })
})

// ----- System health + config -----
router.get('/health', (_req, res) => {
  let dbOk = false
  try { db.prepare('SELECT 1').get(); dbOk = true } catch { }
  res.json({
    ok: dbOk, db: dbOk, sseConnections: hub.connectedCount(),
    googleMapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY),
    nodeEnv: process.env.NODE_ENV
  })
})

router.patch('/config', (req, res) => {
  const data = parse(z.object({
    loginLockoutThreshold: z.number().int().min(1).optional(),
    loginLockoutForMs: z.number().int().min(1).optional(),
    stalenessThresholdSeconds: z.number().int().min(1).optional()
  }), req.body, res)
  if (!data) return
  // Runtime config is read from env at startup; this endpoint records the intent.
  res.json({ ok: true, note: 'Config values are sourced from environment variables; restart to apply.' })
})

export default router
