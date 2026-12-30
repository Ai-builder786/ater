// GoogleMapsPlaceholder — wraps GoogleMapLayer with a graceful fallback.
//
// Reads GOOGLE_MAPS_API_KEY from Vite env. When the key is configured and the
// Maps script loads, renders GoogleMapLayer. Otherwise shows a non-crashing
// fallback banner so the app works in local/test/preview environments without
// a Maps key.

import { useState } from 'react'
import GoogleMapLayer from './GoogleMap'

export interface GoogleMapsPlaceholderProps {
  ambulances?: Array<{
    id: number
    unit_code: string
    latitude: number
    longitude: number
    status: string
    heading?: number
    speed?: number
  }>
  hospitals?: Array<{
    id: number
    name: string
    latitude: number
    longitude: number
    status: string
  }>
  patientLocation?: { lat: number; lng: number }
  destination?: { lat: number; lng: number }
  route?: {
    polyline: string
    coords: Array<{ lat: number; lng: number }>
    etaSeconds?: number
    distanceMeters?: number
  }
  title?: string
  subtitle?: string
  className?: string
  height?: string | number
}

const API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY

// Marker colors by ambulance status
const STATUS_COLOR: Record<string, string> = {
  AVAILABLE: '#22c55e',
  ASSIGNED: '#3b82f6',
  BUSY: '#ef4444',
  OFFLINE: '#6b7280',
  MAINTENANCE: '#ef4444'
}

export function GoogleMapsPlaceholder({
  ambulances = [],
  hospitals = [],
  patientLocation,
  destination,
  route,
  title = 'Live tracking map',
  subtitle = 'Google Maps integration',
  className,
  height = '320px'
}: GoogleMapsPlaceholderProps) {
  // Graceful fallback when no API key
  if (!API_KEY) {
    return (
      <div
        className={`map-placeholder ${className || ''}`}
        style={{ height: typeof height === 'number' ? `${height}px` : height }}
      >
        <div className="map-water" />
        <div className="map-grid-lines" />
        <div className="map-placeholder-content">
          <span className="map-placeholder-badge">PENDING · API KEY</span>
          <h3>{title}</h3>
          <p>
            Set <code>VITE_GOOGLE_MAPS_API_KEY</code> to enable live Google Maps
            tracking.
          </p>
        </div>
      </div>
    )
  }

  const markers = [
    ...ambulances.map((a) => ({
      id: `amb-${a.id}`,
      lat: a.latitude,
      lng: a.longitude,
      heading: a.heading,
      label: a.unit_code,
      color: STATUS_COLOR[a.status] ?? '#6b7280'
    })),
    ...hospitals.map((h) => ({
      id: `hosp-${h.id}`,
      lat: h.latitude,
      lng: h.longitude,
      label: h.name,
      color: '#10b981'
    })),
    ...(patientLocation
      ? [{ id: 'patient', lat: patientLocation.lat, lng: patientLocation.lng, label: 'Patient', color: '#f59e0b' }]
      : [])
  ]

  return (
    <GoogleMapLayer
      apiKey={API_KEY}
      center={patientLocation ?? destination ?? { lat: 22.5726, lng: 88.3639 }}
      zoom={14}
      height={typeof height === 'number' ? `${height}px` : height}
      markers={markers}
      polyline={route?.polyline}
      routeCoords={route?.coords}
      className={className}
    />
  )
}
