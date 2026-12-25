import express from 'express'
import crypto from 'node:crypto'
import { z } from 'zod'
import db from '../db.js'
import { auth, roles, parse, cookieParser, originGuard, csrfMiddleware, audit } from '../middleware.js'
import { hub } from '../sse.js'
import { INCIDENT_STATUSES, INCIDENT_TRANSITIONS, REASSIGN_TRANSITIONS, AMBULANCE_STATUSES, AMBULANCE_TRANSITIONS } from '../state.js'
import { createRouteService } from '../services/route.js'

const routeService = createRouteService(db)
const router = express.Router()
router.use(cookieParser, originGuard, auth, roles('admin', 'dispatcher'), csrfMiddleware)

// Haversine distance (km) between two lat/lng points
function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371
  const toRad = d => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

// KPI cards
router.get('/kpis', (_req, res) => {
  const activeIncidents = db.prepare("SELECT COUNT(*) n FROM incidents WHERE status NOT IN ('COMPLETED','CANCELLED')").get().n
  const awaitingDispatch = db.prepare("SELECT COUNT(*) n FROM incidents WHERE status IN ('NEW','DISPATCHED')").get().n
  const availableAmbulances = db.prepare("SELECT COUNT(*) n FROM ambulances WHERE status='AVAILABLE' AND is_active=1").get().n
  const hospitalsAvailable = db.prepare("SELECT COUNT(*) n FROM hospitals WHERE status='Available'").get().n
  res.json({ activeIncidents, awaitingDispatch, availableAmbulances, hospitalsAvailable })
})

// Priority incident queue: needs_reassign -> severity -> wait time
router.get('/incidents', (_req, res) => {
  const rows = db.prepare(`SELECT i.*, a.unit_code AS ambulance_code, h.name AS hospital_name
    FROM incidents i
    LEFT JOIN ambulances a ON a.id=i.assigned_ambulance_id
    LEFT JOIN hospitals h ON h.id=i.assigned_hospital_id
    ORDER BY i.needs_reassign DESC,
      CASE i.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
      i.created_at ASC
    LIMIT 300`).all()
  res.json({ incidents: rows })
})

// Manual phone-in incident entry by dispatcher
router.post('/incidents', (req, res) => {
  const data = parse(z.object({
    callerName: z.string().trim().min(2).max(100),
    callerPhone: z.string().trim().min(7).max(24),
    category: z.enum(['Medical emergency', 'Road accident', 'Cardiac emergency', 'Breathing difficulty', 'Injury', 'Other']),
    incidentType: z.string().trim().max(100).optional(),
    severity: z.enum(['critical', 'high', 'medium']).default('high'),
    description: z.string().trim().max(1000).default(''),
    address: z.string().trim().min(5).max(300),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional()
  }), req.body, res)
  if (!data) return
  const ref = 'AT-' + new Date().toISOString().slice(2, 10).replaceAll('-', '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase()
  const result = db.prepare(`INSERT INTO incidents(public_ref,caller_name,caller_phone,category,incident_type,severity,description,address,latitude,longitude,status,needs_reassign)
    VALUES(@public_ref,@caller_name,@caller_phone,@category,@incident_type,@severity,@description,@address,@latitude,@longitude,@status,@needs_reassign)`).run({
    public_ref: ref,
    caller_name: data.callerName,
    caller_phone: data.callerPhone,
    category: data.category,
    incident_type: data.incidentType ?? data.category,
    severity: data.severity,
    description: data.description,
    address: data.address,
    latitude: data.latitude ?? null,
    longitude: data.longitude ?? null,
    status: 'NEW',
    needs_reassign: 0
  })
  audit(req.user.id, 'incident_created', 'incident', result.lastInsertRowid, { publicRef: ref, source: 'dispatcher-phone-in' })
  hub.publish(['dispatcher'], 'incident_created', { id: result.lastInsertRowid, public_ref: ref, severity: data.severity, status: 'NEW' })
  res.status(201).json({ id: result.lastInsertRowid, reference: ref, status: 'NEW' })
})

// Ambulances available for dispatch, ranked by Haversine distance from a given point
router.get('/ambulances', (req, res) => {
  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  const rows = db.prepare("SELECT * FROM ambulances WHERE status='AVAILABLE' AND is_active=1 ORDER BY unit_code").all()
  let ranked = rows
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    ranked = rows.map(a => ({ ...a, distance_km: a.latitude != null && a.longitude != null ? haversine(lat, lng, a.latitude, a.longitude) : Infinity }))
      .sort((a, b) => a.distance_km - b.distance_km)
  }
  res.json({ ambulances: ranked })
})

// Hospitals with available beds
router.get('/hospitals', (_req, res) => {
  const rows = db.prepare("SELECT * FROM hospitals WHERE (er_available > 0 OR capacity_available > 0) AND status IN ('Available','Limited') ORDER BY name").all()
  res.json({ hospitals: rows })
})

// Incident event timeline
router.get('/incidents/:id/timeline', (req, res) => {
  const rows = db.prepare(`SELECT e.*, u.name AS actor_name FROM incident_events e
    LEFT JOIN users u ON u.id=e.actor_id WHERE e.incident_id=? ORDER BY e.id ASC`).all(Number(req.params.id))
  res.json({ events: rows })
})

// Atomic dispatch assignment: transaction prevents double-assign of the same unit.
router.post('/incidents/:id/assign', (req, res) => {
  const data = parse(z.object({
    ambulanceId: z.number().int().positive(),
    hospitalId: z.number().int().positive().optional()
  }), req.body, res)
  if (!data) return
  const incident = db.prepare('SELECT * FROM incidents WHERE id=?').get(Number(req.params.id))
  if (!incident) return res.status(404).json({ error: 'Incident not found' })
  if (['COMPLETED', 'CANCELLED'].includes(incident.status)) return res.status(409).json({ error: 'Closed incidents cannot be assigned' })
  if (!INCIDENT_TRANSITIONS[incident.status]?.includes('DISPATCHED')) {
    return res.status(409).json({ error: `Cannot dispatch incident in state ${incident.status}` })
  }
  const amb = db.prepare('SELECT * FROM ambulances WHERE id=?').get(data.ambulanceId)
  if (!amb) return res.status(404).json({ error: 'Ambulance not found' })
  if (!amb.is_active) return res.status(409).json({ error: 'Ambulance is not active' })
  if (amb.status !== 'AVAILABLE') return res.status(409).json({ error: 'Ambulance is not available' })
  const hosp = data.hospitalId ? db.prepare('SELECT * FROM hospitals WHERE id=?').get(data.hospitalId) : null
  if (data.hospitalId && !hosp) return res.status(404).json({ error: 'Hospital not found' })

  const tx = db.transaction(() => {
    if (incident.assigned_ambulance_id && incident.assigned_ambulance_id !== amb.id) {
      db.prepare("UPDATE ambulances SET status='AVAILABLE',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(incident.assigned_ambulance_id)
    }
    db.prepare("UPDATE ambulances SET status='ASSIGNED',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(amb.id)
    db.prepare(`UPDATE incidents SET assigned_ambulance_id=?,assigned_hospital_id=?,status='DISPATCHED',needs_reassign=0,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(amb.id, hosp?.id ?? incident.assigned_hospital_id, incident.id)
    db.prepare(`INSERT INTO incident_events(incident_id,actor_id,actor_role,from_status,to_status,note)
      VALUES(?,?,?,?,?,?)`).run(incident.id, req.user.id, req.user.role, incident.status, 'DISPATCHED', 'Ambulance assigned by dispatcher')
    audit(req.user.id, 'ambulance_assigned', 'incident', incident.id, { ambulanceId: amb.id, unitCode: amb.unit_code, hospitalId: hosp?.id ?? null })
  })
  tx()
  const fullInc = db.prepare('SELECT * FROM incidents WHERE id=?').get(incident.id)
  hub.publish(['dispatcher'], 'incident_dispatched', { id: fullInc.id, public_ref: fullInc.public_ref, ambulanceId: amb.id, unit_code: amb.unit_code, hospitalId: hosp?.id ?? null })
  if (fullInc.assigned_hospital_id) {
    hub.publishToUser(fullInc.assigned_hospital_id, 'incident_assigned', { id: fullInc.id, public_ref: fullInc.public_ref, severity: fullInc.severity })
  }
  // Compute & cache the shortest route (pickup -> assigned hospital) in the
  // background so all portals serve the same route without extra API calls.
  void (async () => {
    try {
      const origin = { lat: fullInc.latitude, lng: fullInc.longitude }
      const dest = { lat: fullInc.latitude, lng: fullInc.longitude }
      const assignedHospital = fullInc.assigned_hospital_id
        ? db.prepare('SELECT latitude, longitude FROM hospitals WHERE id=?').get(fullInc.assigned_hospital_id)
        : null
      if (assignedHospital?.latitude != null && assignedHospital.longitude != null) {
        dest.lat = assignedHospital.latitude
        dest.lng = assignedHospital.longitude
      }
      if (origin.lat != null && origin.lng != null) {
        await routeService.computeAndCache(fullInc.id, origin, dest, { force: true })
      }
    } catch {
      // Route computation is non-blocking; assignment succeeds regardless.
    }
  })()
  res.json({ ok: true })
})

// Dispatcher-initiated status change (with transition validation)
router.patch('/incidents/:id/status', (req, res) => {
  const data = parse(z.object({
    status: z.enum(INCIDENT_STATUSES),
    note: z.string().max(500).optional()
  }), req.body, res)
  if (!data) return
  const item = db.prepare('SELECT * FROM incidents WHERE id=?').get(Number(req.params.id))
  if (!item) return res.status(404).json({ error: 'Incident not found' })
  if (!INCIDENT_TRANSITIONS[item.status]?.includes(data.status)) {
    return res.status(409).json({ error: `Cannot move incident from ${item.status} to ${data.status}` })
  }
  const needsReassign = (data.status === 'NEW' && REASSIGN_TRANSITIONS.has(item.status)) ? 1 : 0
  const tx = db.transaction(() => {
    db.prepare(`UPDATE incidents SET status=?,needs_reassign=?,updated_at=CURRENT_TIMESTAMP,
      closed_at=CASE WHEN ?='COMPLETED' THEN CURRENT_TIMESTAMP ELSE closed_at END WHERE id=?`)
      .run(data.status, needsReassign, data.status, item.id)
    if (item.assigned_ambulance_id) {
      if (data.status === 'DISPATCHED' || data.status === 'EN_ROUTE') {
        db.prepare("UPDATE ambulances SET status='BUSY',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(item.assigned_ambulance_id)
      }
      if (['COMPLETED', 'CANCELLED', 'NEW'].includes(data.status)) {
        db.prepare("UPDATE ambulances SET status='AVAILABLE',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('ASSIGNED','BUSY')").run(item.assigned_ambulance_id)
      }
    }
    db.prepare(`INSERT INTO incident_events(incident_id,actor_id,actor_role,from_status,to_status,note)
      VALUES(?,?,?,?,?,?)`).run(item.id, req.user.id, req.user.role, item.status, data.status, data.note ?? '')
    audit(req.user.id, 'incident_status_changed', 'incident', item.id, { from: item.status, to: data.status, note: data.note ?? '' })
  })
  tx()
  hub.publish(['dispatcher'], 'incident_status_changed', { id: item.id, public_ref: item.public_ref, from: item.status, to: data.status })
  res.json({ ok: true, status: data.status })
})

export default router
