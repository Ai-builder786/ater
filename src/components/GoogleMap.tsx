import { useMemo } from 'react'
import { APIProvider, Map, Marker, Polyline, useApiIsLoaded } from '@vis.gl/react-google-maps'
import { decodePolyline, type LatLng } from '../utils/polyline'

// Reusable Google Maps layer for ATERS (PR 4).
// Renders ambulance/incident/hospital markers and a shared cached shortest-route
// polyline. Route can be passed as an encoded polyline string (preferred) or as
// decoded LatLng[].
//
// Graceful fallback: when no googleMapsApiKey is provided, renders a clean
// placeholder slot instead of crashing — local dev and builds work without a
// key.
function MapFallback({ error }: { error: string }) {
  return (
    <div className="map-placeholder">
      <div className="map-water" />
      <div className="map-grid-lines" />
      <div className="map-placeholder-content">
        <span className="map-placeholder-badge">PENDING · PR 4</span>
        <h3>Live tracking map</h3>
        <p>{error}</p>
      </div>
    </div>
  )
}

type MapMarker = {
  id: string | number
  lat: number
  lng: number
  heading?: number
  label?: string
  color?: string
}

export default function GoogleMapLayer({
  apiKey,
  center,
  zoom = 13,
  height = '100%',
  markers = [],
  polyline,
  routeCoords,
  className
}: {
  apiKey?: string
  center?: LatLng
  zoom?: number
  height?: string
  markers?: MapMarker[]
  polyline?: string
  routeCoords?: LatLng[]
  className?: string
}) {
  const isLoaded = useApiIsLoaded()
  const coords = useMemo(() => routeCoords ?? [], [routeCoords])

  const lineOpts = {
    strokeColor: '#ef3344',
    strokeOpacity: 0.85,
    strokeWeight: 4,
    geodesic: true
  }
  const renderEncoded = (encoded: string): any => {
    // @ts-expect-error @vis.gl Polyline typings are strict about google.maps types
    return <Polyline encodedPath={encoded} options={lineOpts} />
  }
  const renderPath = (c: LatLng[]): any => {
    // @ts-expect-error @vis.gl Polyline typings are strict about google.maps types
    return <Polyline path={c} options={lineOpts} />
  }

  if (!apiKey) return <MapFallback error="Google Maps API key not configured" />
  if (!isLoaded) return <MapFallback error="Loading map…" />
  if (!center) return <MapFallback error="No map center" />

  // The @vis.gl/react-google-maps typings are strict about google.maps types,
  // so the rendered elements are cast to any to keep the build clean without
  // pulling in @types/google.maps.
  const mapElement: any = (
    <Map
      style={{ height, width: '100%' }}
      zoom={zoom}
      center={center}
    >
      <>
        {polyline ? renderEncoded(polyline) : coords.length > 1 ? renderPath(coords) : null}
        {markers.map((m) => {
          const pos = { lat: m.lat, lng: m.lng }
          return (
            <Marker key={String(m.id)} position={pos} title={m.label} />
          )
        })}
      </>
    </Map>
  )

  return (
    <div className={`map-wrap ${className || ''}`} style={{ position: 'relative' }}>
      <APIProvider apiKey={apiKey}>{mapElement}</APIProvider>
    </div>
  )
}
