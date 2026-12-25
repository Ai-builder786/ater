import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../api'
import { useSSE } from '../hooks/useSSE'
import { StatusPill } from '../components/StatusPill'
import GoogleMapLayer from '../components/GoogleMap'
import { decodePolyline, type LatLng } from '../utils/polyline'

// Dispatcher console — high-density operations view.
export default function DispatchConsole() {
  const { user, hasRole } = useAuth()
  const navigate = useNavigate()
  if (!hasRole('admin', 'dispatcher')) navigate('/')

  const [kpis, setKpis] = useState<{
    activeIncidents: number
    awaitingDispatch: number
    availableAmbulances: number
    hospitalsAvailable: number
  }>({ activeIncidents: 0, awaitingDispatch: 0, availableAmbulances: 0, hospitalsAvailable: 0 })
  const [incidents, setIncidents] = useState<any[]>([])
  const [ambulances, setAmbulances] = useState<any[]>([])
  const [hospitals, setHospitals] = useState<any[]>([])
  const [route, setRoute] = useState<{
    polyline: string
    coords: Array<{ lat: number; lng: number }>
    etaSeconds?: number
    distanceMeters?: number
  } | null>(null)
  const [routeFor, setRouteFor] = useState<string | null>(null)
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState<{ id: number; msg: string; type: 'info' | 'warn' }[]>([])
  const [assignOpen, setAssignOpen] = useState(false)
  const [assignFor, setAssignFor] = useState<any>(null)
  const [assignAmb, setAssignAmb] = useState('')
  const [assignHosp, setAssignHosp] = useState('')

  const toastId = useRef(0)

  // Load dashboard data
  const load = useCallback(async () => {
    try {
      const [k, inc, amb, hosp] = await Promise.all([
        api('/api/dispatch/kpis'),
        api('/api/dispatch/incidents'),
        api('/api/dispatch/ambulances'),
        api('/api/dispatch/hospitals')
      ])
      setKpis(k)
      setIncidents(inc.incidents || [])
      setAmbulances(amb.ambulances || [])
      setHospitals(hosp.hospitals || [])

      // Fetch cached route for the first incident with an assigned ambulance + hospital
      const assigned = (inc.incidents || []).find(
        (i: any) => i.assigned_ambulance_id && i.assigned_hospital_id
      )
      if (assigned && assigned.public_ref !== routeFor) {
        try {
          const r = await api(`/api/maps/route/${encodeURIComponent(assigned.public_ref)}`)
          setRoute({
            polyline: r.polyline,
            coords: r.coords,
            etaSeconds: r.etaSeconds,
            distanceMeters: r.distanceMeters
          })
          setRouteFor(assigned.public_ref)
        } catch {
          // Route may not be cached yet — that's fine, map still shows markers
        }
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load dispatch data')
    }
  }, [routeFor])

  useEffect(() => {
    load()
    const t = window.setInterval(load, 15000)
    return () => window.clearInterval(t)
  }, [load])

  // SSE + 5s polling fallback
  useSSE({
    enabled: Boolean(user),
    onEvent: (data: any) => {
      if (
        data.event === 'incident_created' ||
        data.event === 'incident_dispatched' ||
        data.event === 'incident_status_changed' ||
        data.event === 'incident_cancelled' ||
        data.event === 'driver_exception' ||
        data.event === 'ambulance_status_changed' ||
        data.event === 'ambulance_location' ||
        data.event === 'hospital_readiness_changed'
      ) {
        addToast(`${data.event.replace(/_/g, ' ')}`, 'info')
        load()
      }
    },
    poll: load
  })

  function addToast(msg: string, type: 'info' | 'warn' = 'info') {
    const id = ++toastId.current
    setToasts((t) => [...t, { id, msg, type }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 8000)
  }

  // Severity sort helper for the priority queue
  const sevOrder: Record<string, number> = { critical: 0, high: 1, medium: 2 }
  const sortedIncidents = [...incidents].sort((a, b) => {
    if (Number(b.needs_reassign) !== Number(a.needs_reassign))
      return Number(b.needs_reassign) - Number(a.needs_reassign)
    return (sevOrder[a.severity] ?? 9) - (sevOrder[b.severity] ?? 9)
  })

  async function handlePhoneIn(e: React.FormEvent) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form as HTMLFormElement)
    const body = {
      callerName: fd.get('callerName') as string,
      callerPhone: fd.get('callerPhone') as string,
      category: fd.get('category') as string,
      incidentType: fd.get('category') as string,
      severity: ((fd.get('severity') as string) || 'high'),
      description: fd.get('description') as string,
      address: fd.get('address') as string
    }
    setBusy(true)
    setError('')
    try {
      await api('/api/dispatch/incidents', { method: 'POST', body: JSON.stringify(body) })
      ;(e.target as HTMLFormElement).reset()
      addToast('Phone-in incident recorded', 'info')
    } catch (err: any) {
      setError(err.message || 'Failed to record incident')
    } finally {
      setBusy(false)
    }
  }

  async function handleAssign(e: React.FormEvent) {
    e.preventDefault()
    if (!assignFor) return
    setBusy(true)
    setError('')
    try {
      const body: any = { ambulanceId: Number(assignAmb) }
      if (assignHosp) body.hospitalId = Number(assignHosp)
      await api(`/api/dispatch/incidents/${assignFor.id}/assign`, {
        method: 'POST',
        body: JSON.stringify(body)
      })
      setAssignOpen(false)
      setAssignFor(null)
      addToast(`Ambulance ${assignAmb} assigned to ${assignFor.public_ref}`, 'info')
    } catch (err: any) {
      setError(err.message || 'Assignment failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleStatusChange(id: number, status: string, note?: string) {
    setBusy(true)
    setError('')
    try {
      await api(`/api/dispatch/incidents/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note })
      })
      addToast(`Incident moved to ${status}`, 'info')
    } catch (err: any) {
      setError(err.message || 'Status change failed')
    } finally {
      setBusy(false)
    }
  }

  // Computed map data
  const STALE_SECONDS = 120
  const now = Date.now()
  const routeCoords = useMemo(() => (route ? decodePolyline(route.polyline) : []), [route?.polyline])
  const ambulanceMarkers = useMemo(
    () =>
      ambulances
        .filter((a) => a.latitude != null && a.longitude != null)
        .map((a) => {
          const stale =
            a.last_location_at &&
            now - new Date(a.last_location_at).getTime() > STALE_SECONDS * 1000
          return {
            id: `amb-${a.id}`,
            lat: a.latitude,
            lng: a.longitude,
            heading: a.heading,
            label: a.unit_code,
            color: stale ? '#d82e40' : '#135ca7'
          }
        }),
    [ambulances, now]
  )
  const hospitalMarkers = useMemo(
    () =>
      hospitals
        .filter((h) => h.latitude != null && h.longitude != null)
        .map((h) => ({
          id: `hosp-${h.id}`,
          lat: h.latitude,
          lng: h.longitude,
          label: h.name,
          color: '#23875a'
        })),
    [hospitals]
  )
  const staleAmbulanceIds = new Set(
    ambulances
      .filter(
        (a) =>
          a.last_location_at &&
          now - new Date(a.last_location_at).getTime() > STALE_SECONDS * 1000
      )
      .map((a) => a.id)
  )

  // Default map center: first ambulance with coords, else default Kolkata
  const defaultCenter = useMemo(
    () =>
      ambulanceMarkers[0] ?? { lat: 22.5726, lng: 88.3639 },
    [ambulanceMarkers]
  )

  return (
    <section className="dispatch-console">
      <div className="page-heading">
        <div>
          <h2>Dispatcher console</h2>
          <p>Live operations picture, synced via SSE with 5-second polling fallback.</p>
        </div>
        <button className="btn btn-primary" onClick={load}>
          ↻ Refresh
        </button>
      </div>

      {error && (
        <div className="alert alert-error">
          <b>Action needs attention</b>
          <span>{error}</span>
          <button onClick={() => setError('')}>×</button>
        </div>
      )}

      {/* KPI cards */}
      <div className="stats">
        <div className="stat-card tone-red">
          <span className="stat-icon">●</span>
          <div>
            <small>Active incidents</small>
            <strong>{kpis.activeIncidents}</strong>
          </div>
        </div>
        <div className="stat-card tone-amber">
          <span className="stat-icon">●</span>
          <div>
            <small>Awaiting dispatch</small>
            <strong>{kpis.awaitingDispatch}</strong>
          </div>
        </div>
        <div className="stat-card tone-blue">
          <span className="stat-icon">●</span>
          <div>
            <small>Available ambulances</small>
            <strong>{kpis.availableAmbulances}</strong>
          </div>
        </div>
        <div className="stat-card tone-green">
          <span className="stat-icon">●</span>
          <div>
            <small>Hospitals available</small>
            <strong>{kpis.hospitalsAvailable}</strong>
          </div>
        </div>
      </div>

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="toast-banner">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.type}`}>
              <span>{t.msg}</span>
              <button
                onClick={() => setToasts((ts) => ts.filter((x) => x.id !== t.id))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="content-grid">
        {/* Priority queue */}
        <section className="panel wide">
          <div className="panel-heading">
            <div>
              <h3>Priority incident queue</h3>
              <p>Sorted by reassignment need → severity → wait time</p>
            </div>
            <button className="btn btn-primary full" onClick={() => {
              const el = document.getElementById('phone-in-form')
              if (el) (el as HTMLFormElement).requestSubmit()
            }}>
              + Phone-in incident
            </button>
          </div>
          <form id="phone-in-form" onSubmit={handlePhoneIn} className="phone-in-form">
            <div className="form-grid">
              <label>
                Caller name <span>*</span>
                <input name="callerName" required minLength={2} maxLength={100} />
              </label>
              <label>
                Contact phone <span>*</span>
                <input name="callerPhone" type="tel" required minLength={7} maxLength={24} />
              </label>
              <label>
                Category <span>*</span>
                <select name="category" required>
                  <option value="Medical emergency">Medical emergency</option>
                  <option value="Road accident">Road accident</option>
                  <option value="Cardiac emergency">Cardiac emergency</option>
                  <option value="Breathing difficulty">Breathing difficulty</option>
                  <option value="Injury">Injury</option>
                  <option value="Other">Other</option>
                </select>
              </label>
              <label>
                Severity <span>*</span>
                <select name="severity" required>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                </select>
              </label>
              <label className="wide">
                Address <span>*</span>
                <input name="address" required minLength={5} maxLength={300} />
              </label>
              <label className="wide">
                Details
                <textarea name="description" maxLength={1000} rows={3} />
              </label>
              <button className="btn btn-primary full wide" type="submit" disabled={busy}>
                {busy ? 'Recording…' : 'Record incident'}
              </button>
            </div>
          </form>
          {sortedIncidents.length === 0 && (
            <div className="empty-state">
              <span>✓</span>
              <b>No incidents</b>
              <span>New requests will appear here.</span>
            </div>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ref / Caller</th>
                  <th>Category</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Resources</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedIncidents.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <b>{i.public_ref}</b>
                      <small className="cell-sub">
                        {i.caller_name} · {i.caller_phone}
                      </small>
                    </td>
                    <td>{i.category}</td>
                    <td>
                      <span className={`priority priority-${i.severity}`}>
                        {i.severity}
                      </span>
                    </td>
                    <td>
                      <StatusPill status={i.status} />
                    </td>
                    <td>
                      {i.ambulance_code || 'Not assigned'}
                      <small className="cell-sub">
                        {i.hospital_name || '—'}
                      </small>
                    </td>
                    <td>
                      <div className="row-actions">
                        {!['COMPLETED', 'CANCELLED'].includes(i.status) && (
                          <button
                            className="action-btn"
                            onClick={() => {
                              setAssignFor(i)
                              setAssignAmb('')
                              setAssignHosp('')
                              setAssignOpen(true)
                            }}
                          >
                            Assign
                          </button>
                        )}
                        {!['COMPLETED', 'CANCELLED'].includes(i.status) && (
                          <button
                            className="action-btn subtle"
                            onClick={() =>
                              handleStatusChange(i.id, i.status === 'NEW' ? 'DISPATCHED' : i.status)
                          }
                        >
                          Update
                        </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Fleet + hospitals */}
        <section className="panel narrow">
          <div className="panel-heading">
            <div>
              <h3>Available units</h3>
              <p>Ranked for dispatch</p>
            </div>
          </div>
          <div className="fleet-list">
            {ambulances.filter((a) => a.status === 'AVAILABLE').length === 0 ? (
              <div className="empty-state">
                <span>—</span>
                <b>No units available</b>
              </div>
            ) : (
              ambulances.filter((a) => a.status === 'AVAILABLE').map((a) => (
                <div key={a.id} className="fleet-row">
                  <div className="fleet-info">
                    <b>{a.unit_code}</b>
                    <small>{a.driver_name}</small>
                  </div>
                  <span className="status status-available">Available</span>
                </div>
              ))
            )}
          </div>
          <div className="panel-heading" style={{ marginTop: 16 }}>
            <div>
              <h3>Hospital capacity</h3>
              <p>Receiving readiness</p>
            </div>
          </div>
          <div className="hospital-list">
            {hospitals.map((h) => (
              <div key={h.id} className="hospital-row">
                <div>
                  <b>{h.name}</b>
                  <small>{h.address}</small>
                </div>
                <div>
                  <StatusPill status={h.status} />
                  <br />
                  <small>
                    {h.er_available ?? h.capacity_available} /
                    {h.er_total ?? h.capacity_total} ER beds
                  </small>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Live operations map (Google Maps — PR 4) */}
      <section className="panel map-panel">
        <div className="panel-heading">
          <div>
            <h3>Live operations map</h3>
            <p>
              Active incidents, ambulance positions ({staleAmbulanceIds.size} stale{' '}
              <span style={{ color: '#d82e40', fontWeight: 800 }}>
                ⚠ no location update &gt; 120s
              </span>
              ), hospitals.
            </p>
          </div>
        </div>
        <GoogleMapLayer
          apiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY}
          center={mapCenter ?? defaultCenter}
          zoom={13}
          height="340px"
          markers={[
            ...ambulanceMarkers,
            ...hospitalMarkers,
            ...incidents
              .filter(
                (i) =>
                  i.latitude != null &&
                  i.longitude != null &&
                  !['COMPLETED', 'CANCELLED'].includes(i.status)
              )
              .map((i) => ({
                id: `inc-${i.id}`,
                lat: i.latitude,
                lng: i.longitude,
                label: i.public_ref,
                color: i.needs_reassign ? '#d82e40' : '#a87112'
              }))
          ]}
          routeCoords={routeCoords.length > 0 ? routeCoords : undefined}
        />
      </section>

      {/* Smart dispatch drawer */}
      {assignOpen && assignFor && (
        <div className="modal-backdrop" onClick={() => setAssignOpen(false)}>
          <section
            className="modal dispatch-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-heading">
              <div>
                <span className="eyebrow">SMART DISPATCH</span>
                <h2>Assign ambulance · {assignFor.public_ref}</h2>
              </div>
              <button className="close-btn" onClick={() => setAssignOpen(false)}>
                ×
              </button>
            </div>
            <p className="modal-subtitle">
              Choose an available unit. Assignment uses a server-side transaction
              to prevent double-assign.
            </p>
            <form onSubmit={handleAssign} className="form-grid">
              <label className="wide">
                Ambulance unit <span>*</span>
                <select
                  value={assignAmb}
                  onChange={(e) => setAssignAmb(e.target.value)}
                  required
                >
                  <option value="">Select available ambulance</option>
                  {ambulances
                    .filter((a) => a.status === 'AVAILABLE')
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.unit_code} · {a.driver_name} ({a.status})
                      </option>
                    ))}
                </select>
              </label>
              <label className="wide">
                Receiving hospital (optional)
                <select value={assignHosp} onChange={(e) => setAssignHosp(e.target.value)}>
                  <option value="">Select later / not specified</option>
                  {hospitals
                    .filter((h) => h.status === 'Available' || h.status === 'Limited')
                    .map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} · {h.er_available ?? h.capacity_available} available
                      </option>
                    ))}
                </select>
              </label>
              <button
                className="btn btn-primary full wide"
                disabled={busy || !assignAmb}
              >
                Confirm assignment
              </button>
            </form>
          </section>
        </div>
      )}
    </section>
  )
}
