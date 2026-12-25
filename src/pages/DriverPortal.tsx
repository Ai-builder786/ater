import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../api'
import { useSSE } from '../hooks/useSSE'
import { useDriverLocation } from '../hooks/useDriverLocation'
import { StatusPill } from '../components/StatusPill'
import { decodePolyline, type LatLng } from '../utils/polyline'
import GoogleMapLayer from '../components/GoogleMap'

// Driver portal — mobile-first PWA layout with large touch targets.
export default function DriverPortal() {
  const { user, hasRole } = useAuth()
  const navigate = useNavigate()
  if (!hasRole('admin', 'dispatcher', 'driver')) navigate('/')

  const [me, setMe] = useState<{ role?: string; assignedAmbulance?: any } | null>(null)
  const [assignment, setAssignment] = useState<{ ambulance?: any; incident?: any } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [shift, setShift] = useState<'AVAILABLE' | 'OFFLINE'>('AVAILABLE')
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number } | null>(null)
  const [exceptionOpen, setExceptionOpen] = useState(false)
  const [excReason, setExcReason] = useState('')
  const [excNote, setExcNote] = useState('')

  const load = useCallback(async () => {
    try {
      const [m, a] = await Promise.all([api('/api/driver/me'), api('/api/driver/assignment')])
      setMe(m)
      setAssignment(a)
      setShift((m.assignedAmbulance?.status === 'AVAILABLE' ? 'AVAILABLE' : 'OFFLINE') as any)
      if (m.assignedAmbulance?.latitude != null && m.assignedAmbulance.longitude != null) {
        setMapCenter({ lat: m.assignedAmbulance.latitude, lng: m.assignedAmbulance.longitude })
      } else if (a.incident?.latitude != null && a.incident.longitude != null) {
        setMapCenter({ lat: a.incident.latitude, lng: a.incident.longitude })
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load driver data')
    }
  }, [])

  useEffect(() => {
    load()
    const t = window.setInterval(load, 10000)
    return () => window.clearInterval(t)
  }, [load])

  // SSE + 5s polling fallback
  useSSE({
    enabled: Boolean(user),
    onEvent: (data: any) => {
      if (
        data.event === 'incident_status_changed' ||
        data.event === 'driver_exception' ||
        data.event === 'ambulance_status_changed' ||
        data.event === 'ambulance_location'
      ) {
        load()
      }
    },
    poll: load
  })

  const amb = me?.assignedAmbulance
  const inc = assignment?.incident

  // Route coords for the map (from incident's cached route_polyline)
  const [routeCoords, setRouteCoords] = useState<LatLng[]>([])
  useEffect(() => {
    setRouteCoords(inc?.route_polyline ? decodePolyline(inc.route_polyline) : [])
  }, [inc?.route_polyline])

  // Driver GPS streaming + simulator
  const {
    position,
    isStreaming,
    simulating,
    streamError,
    startGPS,
    startSimulator,
    stopStreaming
  } = useDriverLocation({
    ambulanceId: amb?.id ?? null,
    polylineCoords: routeCoords.length > 0 ? routeCoords : undefined,
    onPositionUpdate: (pos) => {
      if (pos.lat != null && pos.lng != null) setMapCenter({ lat: pos.lat, lng: pos.lng })
    }
  })

  // Track own ambulance position on the map (streamed position or server position)
  const ownMarker = position
    ? [{ id: 'own', lat: position.lat, lng: position.lng, heading: position.heading, label: amb?.unit_code, color: '#135ca7' }]
    : amb?.latitude != null && amb?.longitude != null
    ? [{ id: 'own', lat: amb.latitude, lng: amb.longitude, label: amb?.unit_code, color: '#135ca7' }]
    : []

  async function handleShift() {
    setBusy(true)
    setError('')
    try {
      await api('/api/driver/shift', {
        method: 'PATCH',
        body: JSON.stringify({ status: shift })
      })
      setNotice(`Shift set to ${shift}`)
      load()
    } catch (err: any) {
      setError(err.message || 'Shift change failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleProgression() {
    if (!assignment?.incident) return
    setBusy(true)
    setError('')
    try {
      await api('/api/driver/progression', {
        method: 'POST',
        body: JSON.stringify({ incidentId: assignment.incident.id })
      })
      setNotice('Progression updated')
      load()
    } catch (err: any) {
      setError(err.message || 'Progression failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleException(e: React.FormEvent) {
    e.preventDefault()
    if (!assignment?.incident) return
    setBusy(true)
    setError('')
    try {
      await api('/api/driver/cancel', {
        method: 'POST',
        body: JSON.stringify({
          incidentId: assignment.incident.id,
          reason: excReason as any,
          note: excNote
        })
      })
      setExceptionOpen(false)
      setExcReason('')
      setExcNote('')
      setNotice('Exception reported. Incident returned to queue.')
      load()
    } catch (err: any) {
      setError(err.message || 'Exception failed')
    } finally {
      setBusy(false)
    }
  }

  const nextLabel: Record<string, string> = {
    DISPATCHED: 'Acknowledge (En Route)',
    EN_ROUTE: 'Arrived on Scene',
    ON_SCENE: 'Transporting',
    TRANSPORTING: 'Handover Complete'
  }

  // Start simulator by default when the driver has an assigned ambulance
  useEffect(() => {
    if (amb?.id && amb.status === 'AVAILABLE' && !isStreaming && !simulating) {
      void startSimulator()
    }
  }, [amb, isStreaming, simulating, startSimulator])

  return (
    <section className="driver-portal">
      <header className="driver-topbar">
        <button className="btn btn-ghost" onClick={() => navigate('/')}>
          ← ATERS
        </button>
        <span className="driver-title">Driver portal</span>
        <StatusPill status={amb?.status || 'OFFLINE'} tone={amb?.status === 'AVAILABLE' ? 'green' : 'gray'} />
      </header>

      {error && (
        <div className="alert alert-error">
          <b>Action needs attention</b>
          <span>{error}</span>
          <button onClick={() => setError('')}>×</button>
        </div>
      )}
      {notice && (
        <div className="alert alert-success">
          <b>Success</b>
          <span>{notice}</span>
          <button onClick={() => setNotice('')}>×</button>
        </div>
      )}
      {streamError && (
        <div className="alert alert-error">
          <b>Stream error</b>
          <span>{streamError}</span>
        </div>
      )}

      {/* Live map */}
      <article className="card map-card">
        <div className="card-row">
          <div>
            <b>Live unit position</b>
            <p className="sub">
              {simulating ? 'Demo simulator (indoor)' : 'Live GPS stream (5s)'}
              {ownMarker.length === 0 ? ' — no position yet' : ''}
            </p>
          </div>
          <div className="stream-controls">
            <button
              className={`btn ${simulating ? 'btn-danger' : 'btn-primary'}`}
              onClick={() => {
                if (simulating) stopStreaming()
                else void startSimulator()
              }}
              disabled={!amb?.id}
            >
              {simulating ? 'Stop simulator' : 'Start simulator'}
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => {
                if (simulating) stopStreaming()
                void startGPS()
              }}
              disabled={!amb?.id || simulating}
            >
              Real GPS
            </button>
          </div>
        </div>
        <GoogleMapLayer
          apiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY}
          center={mapCenter ?? { lat: 22.5726, lng: 88.3639 }}
          zoom={14}
          height="300px"
          markers={ownMarker}
          routeCoords={routeCoords.length > 0 ? routeCoords : undefined}
        />
        {ownMarker.length === 0 && !simulating && !isStreaming && (
          <p className="sub">Start the simulator or real GPS to stream position.</p>
        )}
      </article>

      {/* Shift card */}
      <article className="card shift-card">
        <div className="card-row">
          <div>
            <b>Shift status</b>
            <p className="sub">Bound to unit {amb?.unit_code || '—'}</p>
          </div>
          <div className="shift-toggle">
            <button
              className={`shift-btn ${shift === 'AVAILABLE' ? 'active' : ''}`}
              onClick={() => setShift('AVAILABLE')}
              disabled={['ASSIGNED', 'BUSY'].includes(amb?.status || '')}
            >
              Available
            </button>
            <button
              className={`shift-btn ${shift === 'OFFLINE' ? 'active' : ''}`}
              onClick={() => setShift('OFFLINE')}
              disabled={['ASSIGNED', 'BUSY'].includes(amb?.status || '')}
            >
              Offline
            </button>
          </div>
        </div>
        <button
          className="btn btn-primary full"
          onClick={handleShift}
          disabled={busy || ['ASSIGNED', 'BUSY'].includes(amb?.status || '')}
        >
          {busy ? 'Updating…' : `Set shift to ${shift}`}
        </button>
        <p className="shift-note">Toggle is locked while on an active trip.</p>
      </article>

      {/* Active assignment card */}
      <article className="card assignment-card">
        <div className="card-row">
          <div>
            <b>Active assignment</b>
            <p className="sub">{inc?.public_ref || 'No active incident'}</p>
          </div>
        </div>
        {inc ? (
          <>
            <div className="assignment-details">
              <div className="detail-row">
                <span>Severity</span>
                <span className={`priority priority-${inc.severity}`}>{inc.severity}</span>
              </div>
              <div className="detail-row">
                <span>Address</span>
                <span>{inc.address}</span>
              </div>
              <div className="detail-row">
                <span>Receiving hospital</span>
                <span>{inc.hospital_name || 'Not assigned'}</span>
              </div>
              <div className="detail-row">
                <span>Status</span>
                <StatusPill status={inc.status} />
              </div>
            </div>
            <div className="driver-actions">
              {inc.status !== 'COMPLETED' && inc.status !== 'CANCELLED' && (
                <button
                  className="btn btn-danger full wide"
                  onClick={handleProgression}
                  disabled={busy}
                >
                  {busy ? 'Updating…' : nextLabel[inc.status] || 'Update status'}
                </button>
              )}
              {(['DISPATCHED', 'EN_ROUTE'] as readonly string[]).includes(inc.status) && (
                <button
                  className="btn btn-ghost full wide"
                  onClick={() => setExceptionOpen(true)}
                >
                  Driver cancel / exception
                </button>
              )}
            </div>
          </>
        )
        : (
          <div className="empty-state">
            <span>🚑</span>
            <b>No active assignment</b>
            <p>You will be assigned to an incident by dispatch.</p>
          </div>
        )}
      </article>

      {/* Exception modal */}
      {exceptionOpen && inc && (
        <div className="modal-backdrop" onClick={() => setExceptionOpen(false)}>
          <section className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <span className="eyebrow">DRIVER EXCEPTION</span>
                <h2>Report issue · {inc.public_ref}</h2>
              </div>
              <button className="close-btn" onClick={() => setExceptionOpen(false)}>×</button>
            </div>
            <form onSubmit={handleException} className="form-grid">
              <label>
                Reason <span>*</span>
                <select value={excReason} onChange={(e) => setExcReason(e.target.value)} required>
                  <option value="">Select reason</option>
                  <option value="Vehicle breakdown">Vehicle breakdown</option>
                  <option value="Traffic block">Traffic block</option>
                  <option value="Safety issue">Safety issue</option>
                  <option value="Medical">Medical</option>
                </select>
              </label>
              <label className="wide">
                Note
                <textarea value={excNote} onChange={(e) => setExcNote(e.target.value)} rows={3} />
              </label>
              <button className="btn btn-danger full wide" disabled={busy || !excReason}>
                {busy ? 'Reporting…' : 'Report exception'}
              </button>
            </form>
          </section>
        </div>
      )}
    </section>
  )
}
