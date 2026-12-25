import { useState, useEffect, useCallback } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { api } from '../api'
import GoogleMapLayer from '../components/GoogleMap'
import { decodePolyline, type LatLng } from '../utils/polyline'

// User / Public portal — landing page with health badge, intake form,
// reference-ID tracker, and public cancellation.
export default function PublicPortal() {
  const navigate = useNavigate()
  const [health, setHealth] = useState<{ ok?: boolean; db?: boolean } | null>(
    null
  )
  const [healthErr, setHealthErr] = useState(false)
  const [view, setView] = useState<'intake' | 'track' | 'cancel'>('intake')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Intake form state
  const [form, setForm] = useState({
    callerName: '',
    callerPhone: '',
    category: 'Medical emergency',
    severity: 'high' as 'critical' | 'high' | 'medium',
    description: '',
    address: '',
    latitude: '',
    longitude: ''
  })
  const [receipt, setReceipt] = useState<{
    reference: string
    cancelPin: string
    status: string
  } | null>(null)

  // Track state
  const [ref, setRef] = useState('')
  const [track, setTrack] = useState<any>(null)
  const [trackRoute, setTrackRoute] = useState<{ coords: LatLng[]; etaSeconds?: number; distanceMeters?: number } | null>(null)

  // Cancel state
  const [cancelRef, setCancelRef] = useState('')
  const [cancelPin, setCancelPin] = useState('')

  const fetchRoute = useCallback(async (reference: string) => {
    try {
      const r = await api(`/api/maps/route/${encodeURIComponent(reference)}`)
      setTrackRoute({
        coords: r.coords || [],
        etaSeconds: r.etaSeconds,
        distanceMeters: r.distanceMeters
      })
    } catch {
      // Route may not be cached yet
      setTrackRoute(null)
    }
  }, [])

  useEffect(() => {
    let timer: number
    const check = async () => {
      try {
        const h = await api<{ ok: boolean; db: boolean }>('/api/health')
        setHealth(h)
        setHealthErr(false)
      } catch {
        setHealthErr(true)
      }
    }
    check()
    timer = window.setInterval(check, 15000)
    return () => window.clearInterval(timer)
  }, [])

  const healthLabel = healthErr
    ? 'Service unreachable'
    : health?.ok && health?.db
    ? 'Operational'
    : health?.ok
    ? 'Degraded'
    : 'Checking…'

  async function handleIntake(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const body: any = {
        callerName: form.callerName,
        callerPhone: form.callerPhone,
        category: form.category,
        incidentType: form.category,
        severity: form.severity,
        description: form.description,
        address: form.address,
        latitude: form.latitude ? Number(form.latitude) : null,
        longitude: form.longitude ? Number(form.longitude) : null
      }
      const data = await api('/api/public/incidents', {
        method: 'POST',
        body: JSON.stringify(body)
      })
      setReceipt({
        reference: data.reference,
        cancelPin: data.cancelPin,
        status: data.status
      })
      setNotice(
        'Request recorded. Save your reference number and cancellation PIN.'
      )
      setForm({
        callerName: '',
        callerPhone: '',
        category: 'Medical emergency',
        severity: 'high',
        description: '',
        address: '',
        latitude: '',
        longitude: ''
      })
    } catch (err: any) {
      setError(err.message || 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleTrack(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setTrackRoute(null)
    try {
      const data = await api(`/api/public/incidents/${encodeURIComponent(ref)}`)
      setTrack(data)
      await fetchRoute(ref)
    } catch (err: any) {
      setTrack(null)
      setTrackRoute(null)
      setError(err.message || 'Reference not found')
    } finally {
      setBusy(false)
    }
  }

  async function handleCancel(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(
        `/api/public/incidents/${encodeURIComponent(cancelRef)}/cancel`,
        {
          method: 'POST',
          body: JSON.stringify({ pin: cancelPin, reason: 'Cancelled by caller' })
        }
      )
      setNotice('Request cancelled. Any assigned unit has been freed.')
      setCancelRef('')
      setCancelPin('')
    } catch (err: any) {
      setError(err.message || 'Cancellation failed')
    } finally {
      setBusy(false)
    }
  }

  const statuses: Record<string, string> = {
    NEW: 'New',
    DISPATCHED: 'Dispatched',
    EN_ROUTE: 'En Route',
    ON_SCENE: 'On Scene',
    TRANSPORTING: 'Transporting',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled'
  }

  return (
    <section className="public-portal">
      <div className="public-hero">
        <div className="public-hero-badge">
          {healthErr ? (
            <>
              <span className="health-dot health-down" /> System unreachable
            </>
          ) : health?.ok && health?.db ? (
            <>
              <span className="health-dot health-up" /> System operational
            </>
          ) : (
            <>
              <span className="health-dot health-up" /> Checking service…
            </>
          )}
        </div>
        <h1>Request emergency assistance</h1>
        <p>
          Submit incident details and receive a reference ID plus a one-time
          cancellation PIN. <b>This demonstration does not dispatch real
          ambulances.</b> For a real emergency, contact your local emergency
          number.
        </p>
      </div>

      {notice && (
        <div className="alert alert-success">
          <b>Success</b>
          <span>{notice}</span>
          <button onClick={() => setNotice('')}>&times;</button>
        </div>
      )}
      {error && (
        <div className="alert alert-error">
          <b>Action needs attention</b>
          <span>{error}</span>
          <button onClick={() => setError('')}>&times;</button>
        </div>
      )}

      <div className="public-tabs">
        <button
          className={`tab-btn ${view === 'intake' ? 'active' : ''}`}
          onClick={() => setView('intake')}
        >
          Submit request
        </button>
        <button
          className={`tab-btn ${view === 'track' ? 'active' : ''}`}
          onClick={() => setView('track')}
        >
          Track by reference ID
        </button>
        <button
          className={`tab-btn ${view === 'cancel' ? 'active' : ''}`}
          onClick={() => setView('cancel')}
        >
          Cancel request
        </button>
      </div>

      {view === 'intake' && (
        <div className="public-card wide">
          <form onSubmit={handleIntake} className="form-grid">
            <label>
              Caller name <span>*</span>
              <input
                value={form.callerName}
                onChange={(e) =>
                  setForm({ ...form, callerName: e.target.value })
                }
                required
                minLength={2}
                maxLength={100}
              />
            </label>
            <label>
              Contact phone <span>*</span>
              <input
                type="tel"
                value={form.callerPhone}
                onChange={(e) =>
                  setForm({ ...form, callerPhone: e.target.value })
                }
                required
                minLength={7}
                maxLength={24}
              />
            </label>
            <label>
              Incident category <span>*</span>
              <select
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value })
                }
                required
              >
                <option value="Medical emergency">Medical emergency</option>
                <option value="Road accident">Road accident</option>
                <option value="Cardiac emergency">Cardiac emergency</option>
                <option value="Breathing difficulty">Breathing difficulty</option>
                <option value="Injury">Injury</option>
                <option value="Other">Other</option>
              </select>
            </label>
            <label>
              Severity
              <select
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value as 'critical' | 'high' | 'medium' })}
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
              </select>
            </label>
            <label className="wide">
              Incident location / address <span>*</span>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                required
                minLength={5}
                maxLength={300}
                placeholder="Street, landmark, locality, city"
              />
            </label>
            <label className="wide">
              Additional details
              <textarea
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                maxLength={1000}
                rows={3}
                placeholder="Only share details necessary for the demo"
              />
            </label>
            <details className="optional-coordinates">
              <summary>Optional coordinates (if known)</summary>
              <div className="form-grid">
                <label>
                  Latitude
                  <input
                    type="number"
                    step="any"
                    min="-90"
                    max="90"
                    value={form.latitude}
                    onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                  />
                </label>
                <label>
                  Longitude
                  <input
                    type="number"
                    step="any"
                    min="-180"
                    max="180"
                    value={form.longitude}
                    onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                  />
                </label>
              </div>
            </details>
            <button
              className="btn btn-danger full wide"
              disabled={busy}
              type="submit"
            >
              {busy ? 'Recording request…' : 'Record demo request'}
            </button>
          </form>
          {receipt && (
            <div className="receipt-panel">
              <div className="receipt-icon">✓</div>
              <h3>Request recorded</h3>
              <p>Your reference number is:</p>
              <div className="reference-code">{receipt.reference}</div>
              <p>Your one-time cancellation PIN is:</p>
              <div className="reference-code pin-code">{receipt.cancelPin}</div>
              <p className="pin-note">
                Keep both values. You can use them to track status or cancel this
                request while it is still active.
              </p>
              <button
                className="btn btn-primary full"
                onClick={() => {
                  setReceipt(null)
                  setView('track')
                  setRef(receipt.reference)
                }}
              >
                Track this request
              </button>
            </div>
          )}
        </div>
      )}

      {view === 'track' && (
        <div className="public-card">
          <form onSubmit={handleTrack} className="inline-form">
            <input
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder="e.g. AT-261025-ABC123"
              required
            />
            <button className="btn btn-dark" disabled={busy}>
              Check
            </button>
          </form>
          {track && (
            <>
              <div className="lookup-result">
                <b>{track.reference}</b>
                <span className={`status status-${track.status.toLowerCase()}`}>
                  {statuses[track.status] || track.status}
                </span>
                <small>Updated {new Date(track.updatedAt).toLocaleString()}</small>
              </div>
              {track.status === 'DISPATCHED' || track.status === 'EN_ROUTE' ? (
                <article className="card map-card" style={{ marginTop: 14, minHeight: 260 }}>
                  <div className="card-row">
                    <b>Tracked route</b>
                    <p className="sub">
                      Shortest route (cached) ·
                      {trackRoute?.etaSeconds != null
                        ? `ETA ~${Math.round(trackRoute.etaSeconds / 60)} min`
                        : 'ETA —'}
                      {trackRoute?.distanceMeters != null
                        ? ` · ${(trackRoute.distanceMeters / 1000).toFixed(1)} km`
                        : ''}
                    </p>
                  </div>
                  <GoogleMapLayer
                    apiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY}
                    center={
                      trackRoute?.coords?.[0] ?? { lat: 22.5726, lng: 88.3639 }
                    }
                    zoom={13}
                    height="260px"
                    markers={[]}
                    routeCoords={trackRoute?.coords}
                  />
                </article>
              ) : null}
            </>
          )}
        </div>
      )}

      {view === 'cancel' && (
        <div className="public-card">
          <form onSubmit={handleCancel} className="form-grid">
            <label>
              Reference ID <span>*</span>
              <input
                value={cancelRef}
                onChange={(e) => setCancelRef(e.target.value)}
                required
                placeholder="AT-261025-ABC123"
              />
            </label>
            <label>
              Cancellation PIN <span>*</span>
              <input
                value={cancelPin}
                onChange={(e) => setCancelPin(e.target.value)}
                required
                maxLength={6}
                placeholder="######"
              />
            </label>
            <button className="btn btn-danger full wide" disabled={busy}>
              {busy ? 'Cancelling…' : 'Cancel request'}
            </button>
          </form>
        </div>
      )}
    </section>
  )
}
