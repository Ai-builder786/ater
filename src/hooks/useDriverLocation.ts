import { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../api'
import { type LatLng } from '../utils/polyline'

export interface DriverPosition {
  lat: number
  lng: number
  heading?: number
  speed?: number
  timestamp: string
  source: 'gps' | 'simulator'
}

type UseDriverLocationProps = {
  ambulanceId: number | null
  polylineCoords?: LatLng[] // active route coords for simulator
  onPositionUpdate?: (pos: DriverPosition) => void
  streamIntervalMs?: number
}

export function useDriverLocation({
  ambulanceId,
  polylineCoords = [],
  onPositionUpdate,
  streamIntervalMs = 5000
}: UseDriverLocationProps) {
  const [position, setPosition] = useState<DriverPosition | null>(null)
  const [isStreaming, setIsStreaming] = useState(false)
  const [simulating, setSimulating] = useState(false)
  const [streamError, setStreamError] = useState<string | null>(null)

  const watchIdRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const simIndexRef = useRef(0)
  const simProgressRef = useRef(0)
  const latestPosRef = useRef<DriverPosition | null>(null)

  const postPosition = useCallback(
    async (pos: DriverPosition) => {
      if (!ambulanceId) return
      latestPosRef.current = pos
      try {
        await api(`/api/driver/location`, {
          method: 'POST',
          body: JSON.stringify({
            latitude: pos.lat,
            longitude: pos.lng,
            heading: pos.heading ?? null,
            speed: pos.speed ?? null,
            timestamp: pos.timestamp
          })
        })
        onPositionUpdate?.(pos)
      } catch (err: any) {
        setStreamError(err.message || 'Location update failed')
      }
    },
    [ambulanceId, onPositionUpdate]
  )

  // Real GPS streaming via Browser Geolocation API
  const startGPS = useCallback(() => {
    if (!navigator.geolocation) {
      setStreamError('Geolocation not supported by this browser')
      return
    }
    setStreamError(null)
    const handlePos = (pos: GeolocationPosition) => {
      const p: DriverPosition = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        heading: pos.coords.heading ?? undefined,
        speed: pos.coords.speed ?? undefined,
        timestamp: new Date().toISOString(),
        source: 'gps'
      }
      setPosition(p)
      void postPosition(p)
    }
    const handleErr = (err: GeolocationPositionError) => {
      setStreamError(err.message || 'Geolocation error')
    }
    watchIdRef.current = navigator.geolocation.watchPosition(handlePos, handleErr, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 10000
    })
    // Also emit the latest known position on the stream interval so we send
    // every 5s even when the device doesn't fire a new fix.
    timerRef.current = window.setInterval(() => {
      if (latestPosRef.current) {
        void postPosition(latestPosRef.current)
      }
    }, streamIntervalMs)
    setIsStreaming(true)
    setSimulating(false)
  }, [ambulanceId, postPosition, streamIntervalMs])

  const stopStreaming = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    simIndexRef.current = 0
    simProgressRef.current = 0
    setIsStreaming(false)
    setSimulating(false)
  }, [])

  // Simulator: step along the active polyline every streamIntervalMs.
  const startSimulator = useCallback(() => {
    if (!polylineCoords || polylineCoords.length < 2) {
      setStreamError('No route polyline available for simulation')
      return
    }
    setStreamError(null)
    setSimulating(true)
    setIsStreaming(true)
    simIndexRef.current = 0
    simProgressRef.current = 0

    const step = () => {
      const coords = polylineCoords
      const i = simIndexRef.current
      const t = simProgressRef.current
      if (i >= coords.length - 1) {
        // Looped back to start for continuous demo
        simIndexRef.current = 0
        simProgressRef.current = 0
      }
      const c0 = coords[Math.min(i, coords.length - 1)]
      const c1 = coords[Math.min(i + 1, coords.length - 1)]
      const lat = c0.lat + (c1.lat - c0.lat) * t
      const lng = c0.lng + (c1.lng - c0.lng) * t
      // Heading = direction of travel
      const heading = Math.atan2(c1.lng - c0.lng, c1.lat - c0.lat) * (180 / Math.PI)
      const p: DriverPosition = {
        lat,
        lng,
        heading,
        speed: 40, // km/h simulated
        timestamp: new Date().toISOString(),
        source: 'simulator'
      }
      setPosition(p)
      void postPosition(p)

      simProgressRef.current += 0.1 // 10% of segment per tick
      if (simProgressRef.current >= 1) {
        simProgressRef.current = 0
        simIndexRef.current += 1
      }
    }

    step() // immediate first position
    timerRef.current = window.setInterval(step, streamIntervalMs)
  }, [ambulanceId, polylineCoords, postPosition, streamIntervalMs])

  // Cleanup on unmount
  useEffect(() => {
    return () => stopStreaming()
  }, [stopStreaming])

  return {
    position,
    isStreaming,
    simulating,
    streamError,
    startGPS,
    startSimulator,
    stopStreaming
  }
}
