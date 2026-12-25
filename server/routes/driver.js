import express from 'express'
import { z } from 'zod'
import db from '../db.js'
import { auth, roles, parse, cookieParser, originGuard, csrfMiddleware, audit } from '../middleware.js'
import { hub } from '../sse.js'
import { INCIDENT_STATUSES, INCIDENT_TRANSITIONS, AMBULANCE_TRANSITIONS } from '../state.js'
import { createRouteService } from '../services/route.js'

const routeService = createRouteService(db)

const router = express.Router()
router.use(cookieParser, originGuard, auth, roles('admin', 'dispatcher', 'driver'), csrfMiddleware)

// Resolve the ambulance assigned to the calling driver (drivers bound to users.assigned_ambulance_id)
function driverAmbulance(userId) {
  const user = db.prepare('SELECT assigned_ambulance_id FROM users WHERE id=?').get(userId)
  if (!user || !user.assigned_ambulance_id) return null
  return db.prepare('SELECT * FROM ambulances WHERE id=?').get(user.assigned_ambulance_id)
}

// Current shift state + assigned ambulance
router.get('/me', (req, res) => {
  const amb = driverAmbulance(req.user.id)
  res.json({ role: req.user.role, assignedAmbulance: amb ?? null })
})

// Offline <-> Available shift toggle (locked while on an active trip)
router.patch('/shift', (req, res) => {
  const data = parse(z.object({
    status: z.enum(['AVAILABLE', 'OFFLINE'])
  }), req.body, res)
  if (!data) return
  const amb = driverAmbulance(req.user.id)
  if (!amb) return res.status(403).json({ error: 'No ambulance assigned to this driver' })
  const activeTrip = ['ASSIGNED', 'BUSY'].includes(amb.status)
  if (activeTrip && data.status === 'OFFLINE') {
    return res.status(409).json({ error: 'Cannot go offline while on an active trip' })
  }
  if (!AMBULANCE_TRANSITIONS[amb.status]?.includes(data.status)) {
    return res.status(409).json({ error: `Cannot move ambulance from ${amb.status} to ${data.status}` })
  }
  db.prepare('UPDATE ambulances SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(data.status, amb.id)
  audit(req.user.id, 'ambulance_status_changed', 'ambulance', amb.id, { from: amb.status, to: data.status })
  hub.publish(['dispatcher'], 'ambulance_status_changed', { id: amb.id, unit_code: amb.unit_code, status: data.status })
  res.json({ ok: true, status: data.status })
})

// Active assignment card for the driver's ambulance
router.get('/assignment', (req, res) => {
  const amb = driverAmbulance(req.user.id)
  if (!amb) return res.status(403).json({ error: 'No ambulance assigned to this driver' })
  const incident = db.prepare(`SELECT i.*, h.name AS hospital_name FROM incidents i
    LEFT JOIN hospitals h ON h.id=i.assigned_hospital_id
    WHERE i.assigned_ambulance_id=? AND i.status NOT IN ('COMPLETED','CANCELLED')
    ORDER BY i.updated_at DESC LIMIT 1`).get(amb.id)
  res.json({ ambulance: amb, incident: incident ?? null })
})

// Live GPS streaming: { lat, lng, heading, speed, timestamp }
router.post('/location', (req, res) => {
  const data = parse(z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    heading: z.number().min(-180).max(180).optional(),
    speed: z.number().min(0).optional(),
    timestamp: z.string().optional()
  }), req.body, res)
  if (!data) return
  const amb = driverAmbulance(req.user.id)
  if (!amb) return res.status(403).json({ error: 'No ambulance assigned to this driver' })
  const now = data.timestamp ?? new Date().toISOString()
  db.prepare(`UPDATE ambulances SET latitude=?,longitude=?,heading=?,speed=?,last_location_at=?,last_seen_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .run(data.latitude, data.longitude, data.heading ?? null, data.speed ?? null, now, now, amb.id)
  audit(req.user.id, 'ambulance_location_updated', 'ambulance', amb.id, { latitude: data.latitude, longitude: data.longitude })
  const updated = db.prepare('SELECT * FROM ambulances WHERE id=?').get(amb.id)
  hub.publish(['dispatcher'], 'ambulance_location', {
    id: amb.id, unit_code: amb.unit_code, latitude: updated.latitude, longitude: updated.longitude,
    heading: updated.heading, speed: updated.speed, last_location_at: updated.last_location_at
  })
  // Throttled route refresh: recompute only if the cached route is stale
  // (off-route deviation or older than ROUTE_REFRESH_INTERVAL_S). Never on
  // every 5s ping — computeAndCache enforces the throttle internally.
  void (async () => {
    try {
      const incident = db.prepare(
        'SELECT * FROM incidents WHERE assigned_ambulance_id=? AND status IN (\'DISPATCHED\',\'EN_ROUTE\',\'ON_SCENE\',\'TRANSPORTING\') ORDER BY updated_at DESC LIMIT 1'
      ).get(amb.id)
      if (!incident) return
      const cached = routeService.getCachedRoute(incident.id)
      let force = false
      if (!cached) force = true
      else if (routeService.isOffRoute(incident.id, data.latitude, data.longitude)) force = true
      if (force || !cached) {
        const dest = { lat: incident.latitude, lng: incident.longitude }
        const assignedHospital = incident.assigned_hospital_id
          ? db.prepare('SELECT latitude, longitude FROM hospitals WHERE id=?').get(incident.assigned_hospital_id)
          : null
        if (assignedHospital?.latitude != null && assignedHospital.longitude != null) {
          dest.lat = assignedHospital.latitude
          dest.lng = assignedHospital.longitude
        }
        await routeService.computeAndCache(incident.id, { lat: data.latitude, lng: data.longitude }, dest, { force })
      }
    } catch {
      // Route refresh is non-blocking.
    }
  })()
  res.json({ ok: true, lastLocationAt: now })
})

// Single progression button enforcing strict state transitions:
// Acknowledge -> En Route -> Arrived on Scene -> Transporting -> Handover Complete
router.post('/progression', (req, res) => {
  const data = parse(z.object({
    incidentId: z.number().int().positive()
  }), req.body, res)
  if (!data) return
  const amb = driverAmbulance(req.user.id)
  if (!amb) return res.status(403).json({ error: 'No ambulance assigned to this driver' })
  const incident = db.prepare('SELECT * FROM incidents WHERE id=? AND assigned_ambulance_id=?').get(data.incidentId, amb.id)
  if (!incident) return res.status(404).json({ error: 'Incident not found or not assigned to your ambulance' })
  const nextMap = { DISPATCHED: 'EN_ROUTE', EN_ROUTE: 'ON_SCENE', ON_SCENE: 'TRANSPORTING', TRANSPORTING: 'COMPLETED' }
  const next = nextMap[incident.status]
  if (!next) return res.status(409).json({ error: `No progression available from ${incident.status}` })
  if (!INCIDENT_TRANSITIONS[incident.status]?.includes(next)) {
    return res.status(409).json({ error: `Cannot move incident from ${incident.status} to ${next}` })
  }
  const tx = db.transaction(() => {
    db.prepare(`UPDATE incidents SET status=?,updated_at=CURRENT_TIMESTAMP,closed_at=CASE WHEN ?='COMPLETED' THEN CURRENT_TIMESTAMP ELSE closed_at END WHERE id=?`)
      .run(next, next, incident.id)
    if (next === 'COMPLETED' || next === 'EN_ROUTE') {
      db.prepare("UPDATE ambulances SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(next === 'COMPLETED' ? 'AVAILABLE' : 'BUSY', amb.id)
    }
    db.prepare(`INSERT INTO incident_events(incident_id,actor_id,actor_role,from_status,to_status,note)
      VALUES(?,?,?,?,?,?)`).run(incident.id, req.user.id, req.user.role, incident.status, next, 'Driver progression')
    audit(req.user.id, 'incident_status_changed', 'incident', incident.id, { from: incident.status, to: next, source: 'driver' })
  })
  tx()
  hub.publish(['dispatcher'], 'incident_status_changed', { id: incident.id, public_ref: incident.public_ref, from: incident.status, to: next })
  if (incident.assigned_hospital_id) {
    hub.publishToUser(incident.assigned_hospital_id, 'incident_status_changed', { id: incident.id, public_ref: incident.public_ref, status: next })
  }
  res.json({ ok: true, from: incident.status, to: next, completed: next === 'COMPLETED' })
})

// Driver cancel / exception flow
router.post('/cancel', (req, res) => {
  const data = parse(z.object({
    incidentId: z.number().int().positive(),
    reason: z.enum(['Vehicle breakdown', 'Traffic block', 'Safety issue', 'Medical']),
    note: z.string().max(500).optional()
  }), req.body, res)
  if (!data) return
  const amb = driverAmbulance(req.user.id)
  if (!amb) return res.status(403).json({ error: 'No ambulance assigned to this driver' })
  const incident = db.prepare('SELECT * FROM incidents WHERE id=? AND assigned_ambulance_id=?').get(data.incidentId, amb.id)
  if (!incident) return res.status(404).json({ error: 'Incident not found or not assigned to your ambulance' })
  if (!['DISPATCHED', 'EN_ROUTE'].includes(incident.status)) {
    return res.status(409).json({ error: `Cannot exception from ${incident.status}` })
  }
  const ambStatus = data.reason === 'Vehicle breakdown' ? 'MAINTENANCE' : 'OFFLINE'
  const tx = db.transaction(() => {
    db.prepare(`UPDATE incidents SET status='NEW',needs_reassign=1,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(incident.id)
    db.prepare("UPDATE ambulances SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(ambStatus, amb.id)
    db.prepare(`INSERT INTO incident_events(incident_id,actor_id,actor_role,from_status,to_status,note)
      VALUES(?,?,?,?,?,?)`).run(incident.id, req.user.id, req.user.role, incident.status, 'NEW', `Driver exception: ${data.reason}. ${data.note ?? ''}`)
    audit(req.user.id, 'driver_exception', 'incident', incident.id, { reason: data.reason, note: data.note, from: incident.status, to: 'NEW', ambulanceId: amb.id })
  })
  tx()
  hub.publish(['dispatcher'], 'driver_exception', {
    id: incident.id, public_ref: incident.public_ref, reason: data.reason, note: data.note,
    ambulanceId: amb.id, unit_code: amb.unit_code, needs_reassign: 1
  })
  res.json({ ok: true, status: 'NEW', needs_reassign: 1, ambulanceStatus: ambStatus })
})

export default router
