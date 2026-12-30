// ATERS v2.0+ route-caching service (Google Routes API).
//
// Computes and caches the shortest-route polyline, ETA and distance on the
// incident record so every portal (/ , /dispatch, /driver, /hospital) serves
// the same route without multiplying Google API quota usage.
//
// Calls to the Routes API are throttled:
//   - on dispatch assignment (force refresh)
//   - on significant off-route deviation by the assigned ambulance
//   - periodically (every ROUTE_REFRESH_INTERVAL_S seconds)
// Never recomputed on every 5-second location ping per viewer.

const ROUTE_REFRESH_INTERVAL_S = Number(process.env.ROUTE_REFRESH_INTERVAL_S || 60)
const OFF_ROUTE_THRESHOLD_M = Number(process.env.OFF_ROUTE_THRESHOLD_M || 150)
const ROUTES_API_URL = process.env.GOOGLE_ROUTES_API_URL || 'https://routes.googleapis.com/directions/v2:computeRoutes'

// Google encoded-polyline decoder -> [{lat, lng}]
export function decodePolyline(encoded) {
  if (!encoded) return []
  const coords = []
  let index = 0
  let lat = 0
  let lng = 0
  const len = encoded.length
  while (index < len) {
    let shift = 0
    let result = 0
    let byte
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    const delta = (result & 1) ? ~(result >> 1) : (result >> 1)
    lat += delta

    shift = 0
    result = 0
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    const delta2 = (result & 1) ? ~(result >> 1) : (result >> 1)
    lng += delta2

    coords.push({ lat: lat * 1e-5, lng: lng * 1e-5 })
  }
  return coords
}

// Haversine distance (meters) between two points
function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

// Distance (meters) from a point to the nearest point on a polyline
function distanceToPolylineM(lat, lng, polylineCoords) {
  if (!polylineCoords || polylineCoords.length === 0) return Infinity
  let min = Infinity
  for (const c of polylineCoords) {
    const d = haversineM(lat, lng, c.lat, c.lng)
    if (d < min) min = d
  }
  return min
}

// Parse a Google duration string like "300s" into seconds
function parseDurationSeconds(duration) {
  if (!duration) return null
  const m = String(duration).match(/^(\d+)s$/)
  return m ? Number(m[1]) : null
}

export function createRouteService(db) {
  const apiKey = process.env.GOOGLE_ROUTES_API_KEY || process.env.GOOGLE_MAPS_API_KEY

  async function computeRoute(origin, destination) {
    if (!apiKey) return null
    try {
      const res = await fetch(ROUTES_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'
        },
        body: JSON.stringify({
          origin: {
            location: { latLng: { latitude: origin.lat, longitude: origin.lng } }
          },
          destination: {
            location: { latLng: { latitude: destination.lat, longitude: destination.lng } }
          },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          units: 'METRIC'
        })
      })
      if (!res.ok) return null
      const data = await res.json()
      const route = data.routes?.[0]
      if (!route) return null
      return {
        polyline: route.polyline?.encodedPolyline ?? null,
        etaSeconds: parseDurationSeconds(route.duration),
        distanceMeters: route.distanceMeters ?? null
      }
    } catch {
      return null
    }
  }

  // Return the cached route for an incident if it exists and is fresh enough,
  // otherwise null (caller decides whether to force a recompute).
  function getCachedRoute(incidentId) {
    const row = db
      .prepare(
        'SELECT route_polyline, route_eta_seconds, route_distance_meters, route_updated_at FROM incidents WHERE id=?'
      )
      .get(incidentId)
    if (!row || !row.route_polyline) return null
    const updatedAt = row.route_updated_at ? new Date(row.route_updated_at).getTime() : 0
    const stale = Date.now() - updatedAt > ROUTE_REFRESH_INTERVAL_S * 1000
    if (stale) return null
    return {
      polyline: row.route_polyline,
      coords: decodePolyline(row.route_polyline),
      etaSeconds: row.route_eta_seconds,
      distanceMeters: row.route_distance_meters,
      updatedAt: row.route_updated_at,
      stale: false
    }
  }

  // Compute (if needed) and cache the route on the incident record.
  // force=true bypasses the staleness check (used on dispatch assignment).
  async function computeAndCache(incidentId, origin, destination, { force = false } = {}) {
    if (!apiKey) return null
    if (!force) {
      const cached = getCachedRoute(incidentId)
      if (cached && !cached.stale) return cached
    }
    const route = await computeRoute(origin, destination)
    if (!route) return null
    try {
      db.prepare(
        `UPDATE incidents SET route_polyline=?, route_eta_seconds=?, route_distance_meters=?, route_updated_at=CURRENT_TIMESTAMP WHERE id=?`
      ).run(route.polyline, route.etaSeconds, route.distanceMeters, incidentId)
    } catch {
      // ignore DB errors; route still returned
    }
    return {
      ...route,
      coords: decodePolyline(route.polyline),
      updatedAt: new Date().toISOString(),
      stale: false
    }
  }

  // Off-route deviation check: if the assigned ambulance is far from the cached
  // polyline, the route is considered stale and should be recomputed.
  function isOffRoute(incidentId, lat, lng) {
    const cached = getCachedRoute(incidentId)
    if (!cached || !cached.coords || cached.coords.length === 0) return false
    return distanceToPolylineM(lat, lng, cached.coords) > OFF_ROUTE_THRESHOLD_M
  }

  return { computeRoute, getCachedRoute, computeAndCache, isOffRoute, apiKeyConfigured: Boolean(apiKey) }
}
