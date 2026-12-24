import express from 'express'
import { z } from 'zod'
import db from '../db.js'
import { auth, roles, parse, cookieParser, originGuard, csrfMiddleware, audit } from '../middleware.js'
import { hub } from '../sse.js'

const router = express.Router()
router.use(cookieParser, originGuard, auth, roles('admin', 'dispatcher', 'hospital'), csrfMiddleware)

// Resolve the hospital assigned to the calling user
function userHospital(userId) {
  const user = db.prepare('SELECT assigned_hospital_id FROM users WHERE id=?').get(userId)
  if (!user || !user.assigned_hospital_id) return null
  return db.prepare('SELECT * FROM hospitals WHERE id=?').get(user.assigned_hospital_id)
}

// Assigned facility + readiness
router.get('/me', (req, res) => {
  const hosp = userHospital(req.user.id)
  if (!hosp) return res.status(403).json({ error: 'No hospital assigned to this account' })
  res.json({ hospital: hosp })
})

// Toggle ER readiness: Available / Limited / Full / Diverting / Offline
router.patch('/readiness', (req, res) => {
  const data = parse(z.object({
    status: z.enum(['Available', 'Limited', 'Full / Diverting', 'Offline'])
  }), req.body, res)
  if (!data) return
  const hosp = userHospital(req.user.id)
  if (!hosp) return res.status(403).json({ error: 'No hospital assigned to this account' })
  db.prepare('UPDATE hospitals SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(data.status, hosp.id)
  audit(req.user.id, 'hospital_readiness_changed', 'hospital', hosp.id, { from: hosp.status, to: data.status })
  hub.publish(['dispatcher'], 'hospital_readiness_changed', { id: hosp.id, name: hosp.name, status: data.status })
  res.json({ ok: true, status: data.status })
})

// Live-editable bed counts (validated against totals)
router.patch('/capacity', (req, res) => {
  const data = parse(z.object({
    erTotal: z.number().int().min(0).max(100000).optional(),
    erAvailable: z.number().int().min(0).max(100000).optional(),
    icuTotal: z.number().int().min(0).max(100000).optional(),
    icuAvailable: z.number().int().min(0).max(100000).optional(),
    generalTotal: z.number().int().min(0).max(100000).optional(),
    generalAvailable: z.number().int().min(0).max(100000).optional()
  }), req.body, res)
  if (!data) return
  const hosp = userHospital(req.user.id)
  if (!hosp) return res.status(403).json({ error: 'No hospital assigned to this account' })
  const updates = {}
  if (data.erTotal !== undefined) updates.er_total = data.erTotal
  if (data.erAvailable !== undefined) updates.er_available = data.erAvailable
  if (data.icuTotal !== undefined) updates.icu_total = data.icuTotal
  if (data.icuAvailable !== undefined) updates.icu_available = data.icuAvailable
  if (data.generalTotal !== undefined) updates.capacity_total = data.generalTotal
  if (data.generalAvailable !== undefined) updates.capacity_available = data.generalAvailable
  const next = { ...hosp, ...updates }
  if (next.er_available != null && next.er_total != null && next.er_available > next.er_total) {
    return res.status(400).json({ error: 'ER available cannot exceed ER total' })
  }
  if (next.icu_available != null && next.icu_total != null && next.icu_available > next.icu_total) {
    return res.status(400).json({ error: 'ICU available cannot exceed ICU total' })
  }
  if (next.capacity_available != null && next.capacity_total != null && next.capacity_available > next.capacity_total) {
    return res.status(400).json({ error: 'Available capacity cannot exceed total capacity' })
  }
  const cols = Object.keys(updates).map(k => `${k}=?`).join(', ')
  const vals = Object.values(updates)
  vals.push(new Date().toISOString(), hosp.id)
  db.prepare(`UPDATE hospitals SET ${cols},updated_at=? WHERE id=?`).run(...vals)
  audit(req.user.id, 'hospital_capacity_updated', 'hospital', hosp.id, updates)
  res.json({ ok: true })
})

// Incoming ambulances board: assigned en-route/transporting units to this hospital
router.get('/incoming', (req, res) => {
  const hosp = userHospital(req.user.id)
  if (!hosp) return res.status(403).json({ error: 'No hospital assigned to this account' })
  const rows = db.prepare(`SELECT i.*, a.unit_code, a.latitude, a.longitude, a.heading, a.speed, a.last_location_at
    FROM incidents i
    LEFT JOIN ambulances a ON a.id=i.assigned_ambulance_id
    WHERE i.assigned_hospital_id=? AND i.status IN ('EN_ROUTE','TRANSPORTING')
    ORDER BY i.updated_at ASC`).all(hosp.id)
  res.json({ incoming: rows })
})

// Acknowledge patient handover (driver completes transport -> COMPLETED)
router.post('/handover', (req, res) => {
  const data = parse(z.object({
    incidentId: z.number().int().positive()
  }), req.body, res)
  if (!data) return
  const hosp = userHospital(req.user.id)
  if (!hosp) return res.status(403).json({ error: 'No hospital assigned to this account' })
  const incident = db.prepare('SELECT * FROM incidents WHERE id=? AND assigned_hospital_id=? AND status=?').get(data.incidentId, hosp.id, 'TRANSPORTING')
  if (!incident) return res.status(404).json({ error: 'No transporting incident assigned to this hospital' })
  db.prepare(`UPDATE incidents SET status='COMPLETED',updated_at=CURRENT_TIMESTAMP,closed_at=CURRENT_TIMESTAMP WHERE id=?`).run(incident.id)
  if (incident.assigned_ambulance_id) {
    db.prepare("UPDATE ambulances SET status='AVAILABLE',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(incident.assigned_ambulance_id)
  }
  db.prepare(`INSERT INTO incident_events(incident_id,actor_id,actor_role,from_status,to_status,note)
    VALUES(?,?,?,?,?,?)`).run(incident.id, req.user.id, req.user.role, 'TRANSPORTING', 'COMPLETED', 'Hospital handover acknowledged')
  audit(req.user.id, 'patient_handover', 'incident', incident.id, { from: 'TRANSPORTING', to: 'COMPLETED', hospitalId: hosp.id })
  hub.publish(['dispatcher'], 'incident_status_changed', { id: incident.id, public_ref: incident.public_ref, from: 'TRANSPORTING', to: 'COMPLETED' })
  res.json({ ok: true, status: 'COMPLETED' })
})

export default router
