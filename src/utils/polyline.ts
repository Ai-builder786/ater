// Google encoded-polyline decoder (mirrors server/services/route.js so the
// frontend can draw the same cached route polyline).
export interface LatLng { lat: number; lng: number }

export function decodePolyline(encoded: string): LatLng[] {
  if (!encoded) return []
  const coords: LatLng[] = []
  let index = 0
  let lat = 0
  let lng = 0
  const len = encoded.length
  while (index < len) {
    let shift = 0
    let result = 0
    let byte: number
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
