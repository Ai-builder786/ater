import express from 'express'
import crypto from 'node:crypto'
import { z } from 'zod'
import db from '../db.js'
import { cookieParser, originGuard, audit, sha, parse } from '../middleware.js'
import { hub } from '../sse.js'
import { CANCELLABLE_STATUSES } from '../state.js'

const router = express.Router()
router.use(cookieParser, originGuard)

const incidentInput = z.object({
  callerName: z.string().trim().min(2).max(100),
  callerPhone: z.string().trim().min(7).max(24),
  category: z.enum(['Medical emergency', 'Road accident', 'Cardiac emergency', 'Breathing difficulty', 'Injury', 'Other']),
  incidentType: z.string().trim().max(100).optional(),
  severity: z.enum(['critical', 'high', 'medium']).default('high'),
  description: z.string().trim().max(1000).default(''),
  address: z.string().trim().min(5).max(300),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional()
})

function makeRef() {
  return 'AT-' + new Date().toISOString().slice(2, 10).replaceAll('-', '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase()
}
function makePin() {
  return String(Math.floor(100000 + Math.random() * 900000)) // 6-digit
}

// Public intake: creates a NEW incident + a one-time Cancellation PIN (returned plain).
router.post('/incidents', (req, res) => {
  const data = parse(incidentInput, req.body, res)
  if (!data) return
  const ref = makeRef()
  const pin = makePin()
  const cancelPinHash = sha(pin)
  const result = db.prepare(`INSERT INTO incidents(public_ref,caller_name,caller_phone,category,incident_type,severity,description,address,latitude,longitude,status,cancel_pin_hash,needs_reassign)
    VALUES(@public_ref,@caller_name,@caller_phone,@category,@incident_type,@severity,@description,@address,@latitude,@longitude,@status,@cancel_pin_hash,@needs_reassign)`).run({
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
    cancel_pin_hash: cancelPinHash,
    needs_reassign: 0
  })
  audit(null, 'incident_created', 'incident', result.lastInsertRowid, { publicRef: ref, source: 'public-form' })
  hub.publish(['dispatcher'], 'incident_created', { id: result.lastInsertRowid, public_ref: ref, severity: data.severity, status: 'NEW' })
  res.status(201).json({
    id: result.lastInsertRowid,
    reference: ref,
    cancelPin: pin, // shown once; never stored plaintext
    status: 'NEW',
    message: 'Request recorded. This demo does not dispatch real ambulances. In a real emergency, call your local emergency number.'
  })
})

router.get('/incidents/:reference', (req, res) => {
  const item = db.prepare(`SELECT public_ref AS reference,status,created_at AS createdAt,updated_at AS updatedAt,needs_reassign
    FROM incidents WHERE public_ref=?`).get(req.params.reference.toUpperCase())
  if (!item) return res.status(404).json({ error: 'Reference not found' })
  res.json(item)
})

// Public cancellation: Reference ID + Cancellation PIN while status is NEW/DISPATCHED/EN_ROUTE.
router.post('/incidents/:reference/cancel', (req, res) => {
  const data = parse(z.object({
    pin: z.string().min(6).max(6),
    reason: z.string().max(500).optional()
  }), req.body, res)
  if (!data) return
  const item = db.prepare('SELECT * FROM incidents WHERE public_ref=?').get(req.params.reference.toUpperCase())
  if (!item) return res.status(404).json({ error: 'Reference not found' })
  if (!CANCELLABLE_STATUSES.has(item.status)) {
    return res.status(409).json({ error: 'This request can no longer be cancelled' })
  }
  const pinHash = sha(data.pin)
  if (pinHash !== item.cancel_pin_hash) return res.status(401).json({ error: 'Invalid cancellation PIN' })
  const prevAmbulance = item.assigned_ambulance_id
  const tx = db.transaction(() => {
    db.prepare(`UPDATE incidents SET status='CANCELLED',cancellation_reason=?,updated_at=CURRENT_TIMESTAMP,closed_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(data.reason ?? 'Cancelled by caller', item.id)
    if (prevAmbulance) {
      db.prepare("UPDATE ambulances SET status='AVAILABLE',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('ASSIGNED','BUSY')").run(prevAmbulance)
    }
    audit(null, 'incident_cancelled', 'incident', item.id, { from: item.status, to: 'CANCELLED', reason: data.reason, publicRef: item.public_ref })
  })
  tx()
  hub.publish(['dispatcher'], 'incident_cancelled', { id: item.id, public_ref: item.public_ref, reason: data.reason })
  if (prevAmbulance) {
    const amb = db.prepare('SELECT * FROM ambulances WHERE id=?').get(prevAmbulance)
    hub.publish(['dispatcher'], 'ambulance_freed', { id: prevAmbulance, unit_code: amb ? amb.unit_code : null })
  }
  res.json({ ok: true, status: 'CANCELLED', message: 'Request cancelled and any assigned unit freed.' })
})

export default router
