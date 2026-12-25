import express from 'express'
import { z } from 'zod'
import db from '../db.js'
import { createRouteService } from '../services/route.js'
import { auth, roles, parse, cookieParser, originGuard, csrfMiddleware, audit } from '../middleware.js'

const router = express.Router()
const routeService = createRouteService(db)
router.use(cookieParser, originGuard)

// Resolve an identifier to an incident row. Accepts a numeric id or public_ref.
function resolveIncident(identifier) {
  const asId = Number(identifier)
  if (Number.isFinite(asId) && asId > 0) {
    return db.prepare('SELECT * FROM incidents WHERE id=?').get(asId)
  }
  return db.prepare('SELECT * FROM incidents WHERE public_ref=?').get(String(identifier).toUpperCase())
}

// GET /api/maps/route/:identifier — cached route for an incident.
// Publicly accessible (like public incident lookup) so the user portal and any
// portal can render the same cached route without multiplying API quota.
router.get('/route/:identifier', (req, res) => {
  const incident = resolveIncident(req.params.identifier)
  if (!incident) return res.status(404).json({ error: 'Incident not found' })
  const cached = routeService.getCachedRoute(incident.id)
  if (!cached) {
    return res.status(404).json({ error: 'No route cached for this incident' })
  }
  res.json({
    incidentId: incident.id,
    public_ref: incident.public_ref,
    polyline: cached.polyline,
    coords: cached.coords,
    etaSeconds: cached.etaSeconds,
    distanceMeters: cached.distanceMeters,
    updatedAt: cached.updatedAt,
    googleMapsConfigured: routeService.apiKeyConfigured
  })
})

// POST /api/maps/route/:identifier/refresh — force recompute & cache the route.
// Requires auth (dispatcher/driver/admin) and CSRF. Used on dispatch assignment
// and when significant off-route deviation is detected.
router.post(
  '/route/:identifier/refresh',
  auth,
  roles('admin', 'dispatcher', 'driver'),
  csrfMiddleware,
  (req, res, next) => {
    const data = parse(z.object({
      originLat: z.number().min(-90).max(90).optional(),
      originLng: z.number().min(-180).max(180).optional(),
      destLat: z.number().min(-90).max(90).optional(),
      destLng: z.number().min(-180).max(180).optional()
    }), req.body, res)
    if (!data) return
    req.validated = data
    next()
  },
  async (req, res) => {
    const incident = resolveIncident(req.params.identifier)
    if (!incident) return res.status(404).json({ error: 'Incident not found' })

    // Default origin = incident pickup, destination = assigned hospital (if any)
    const data = req.validated
    const origin = {
      lat: data.originLat ?? incident.latitude,
      lng: data.originLng ?? incident.longitude
    }
    const dest = {
      lat: data.destLat ?? incident.latitude,
      lng: data.destLng ?? incident.longitude
    }
    const assignedHospital = incident.assigned_hospital_id
      ? db.prepare('SELECT latitude, longitude FROM hospitals WHERE id=?').get(incident.assigned_hospital_id)
      : null
    if (assignedHospital?.latitude != null && assignedHospital.longitude != null) {
      dest.lat = assignedHospital.latitude
      dest.lng = assignedHospital.longitude
    }

    if (origin.lat == null || origin.lng == null || dest.lat == null || dest.lng == null) {
      return res.status(400).json({ error: 'Insufficient coordinates to compute route' })
    }

    const route = await routeService.computeAndCache(incident.id, origin, dest, { force: true })
    if (!route) {
      return res.status(502).json({ error: 'Route computation failed (Google Maps API unavailable or not configured)' })
    }
    audit(req.user.id, 'route_computed', 'incident', incident.id, {
      publicRef: incident.public_ref,
      etaSeconds: route.etaSeconds,
      distanceMeters: route.distanceMeters
    })
    res.json({
      incidentId: incident.id,
      public_ref: incident.public_ref,
      ...route
    })
  }
)

export default router
