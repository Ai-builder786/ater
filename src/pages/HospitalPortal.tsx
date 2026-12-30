import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../api'
import { useSSE } from '../hooks/useSSE'
import { StatusPill } from '../components/StatusPill'
import GoogleMapLayer from '../components/GoogleMap'

// Hospital portal — scoped to the logged-in user's assigned facility.
export default function HospitalPortal() {
  const { user, hasRole } = useAuth()
  const navigate = useNavigate()
  if (!hasRole('admin', 'dispatcher', 'hospital')) navigate('/')

  const [me, setMe] = useState<{ hospital?: any } | null>(null)
  const [incoming, setIncoming] = useState<any[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [readiness, setReadiness] = useState('Available')
  const [beds, setBeds] = useState({
    erTotal: '',
    erAvailable: '',
    icuTotal: '',
    icuAvailable: '',
    generalTotal: '',
    generalAvailable: ''
  })

  const load = useCallback(async () => {
    try {
      const [m, inc] = await Promise.all([api('/api/hospital/me'), api('/api/hospital/incoming')])
      setMe(m)
      setIncoming(inc.incoming || [])
      if (m.hospital) {
        setReadiness(m.hospital.status)
        setBeds({
          erTotal: String(m.hospital.er_total ?? m.hospital.capacity_total ?? ''),
          erAvailable: String(m.hospital.er_available ?? m.hospital.capacity_available ?? ''),
          icuTotal: String(m.hospital.icu_total ?? ''),
          icuAvailable: String(m.hospital.icu_available ?? ''),
          generalTotal: String(m.hospital.capacity_total ?? ''),
          generalAvailable: String(m.hospital.capacity_available ?? '')
        })
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load hospital data')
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
        data.event === 'hospital_readiness_changed' ||
        data.event === 'ambulance_location'
      ) {
        load()
      }
    },
    poll: load
  })

  async function handleReadiness(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/hospital/readiness', {
        method: 'PATCH',
        body: JSON.stringify({ status: readiness })
      })
      setNotice(`ER readiness set to ${readiness}`)
      load()
    } catch (err: any) {
      setError(err.message || 'Readiness update failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleCapacity(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/hospital/capacity', {
        method: 'PATCH',
        body: JSON.stringify({
          erTotal: beds.erTotal ? Number(beds.erTotal) : undefined,
          erAvailable: beds.erAvailable ? Number(beds.erAvailable) : undefined,
          icuTotal: beds.icuTotal ? Number(beds.icuTotal) : undefined,
          icuAvailable: beds.icuAvailable ? Number(beds.icuAvailable) : undefined,
          generalTotal: beds.generalTotal ? Number(beds.generalTotal) : undefined,
          generalAvailable: beds.generalAvailable ? Number(beds.generalAvailable) : undefined
        })
      })
      setNotice('Bed counts updated')
      load()
    } catch (err: any) {
      setError(err.message || 'Capacity update failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleHandover(id: number) {
    setBusy(true)
    setError('')
    try {
      await api('/api/hospital/handover', {
        method: 'POST',
        body: JSON.stringify({ incidentId: id })
      })
      setNotice('Patient handover acknowledged')
      load()
    } catch (err: any) {
      setError(err.message || 'Handover failed')
    } finally {
      setBusy(false)
    }
  }

  const hosp = me?.hospital

  return (
    <section className="hospital-portal">
      <header className="driver-topbar">
        <button className="btn btn-ghost" onClick={() => navigate('/')}>
          ← ATERS
        </button>
        <span className="driver-title">Hospital portal</span>
        {hosp && <span className="facility-chip">{hosp.name}</span>}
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

      {!hosp && (
        <div className="empty-state">
          <span>🏥</span>
          <b>No facility assigned</b>
          <p>This account is not bound to a hospital. Contact your administrator.</p>
        </div>
      )}

      {hosp && (
        <>
          {/* Readiness toggle */}
          <article className="card readiness-card">
            <div className="card-row">
              <div>
                <b>ER readiness status</b>
                <p className="sub">{hosp.name}</p>
              </div>
              <select
                value={readiness}
                onChange={(e) => setReadiness(e.target.value as any)}
                disabled={busy}
              >
                <option value="Available">Available</option>
                <option value="Limited">Limited</option>
                <option value="Full / Diverting">Full / Diverting</option>
                <option value="Offline">Offline</option>
              </select>
            </div>
            <button
              className="btn btn-primary full"
              onClick={handleReadiness}
              disabled={busy}
            >
              {busy ? 'Updating…' : 'Save readiness'}
            </button>
          </article>

          {/* Bed counts */}
          <article className="card capacity-card">
            <div className="card-row">
              <div>
                <b>Bed counts</b>
                <p className="sub">Validated against totals</p>
              </div>
            </div>
            <form onSubmit={handleCapacity} className="form-grid">
              <label>
                ER total
                <input
                  type="number"
                  value={beds.erTotal}
                  onChange={(e) => setBeds({ ...beds, erTotal: e.target.value })}
                  required
                />
              </label>
              <label>
                ER available
                <input
                  type="number"
                  value={beds.erAvailable}
                  onChange={(e) => setBeds({ ...beds, erAvailable: e.target.value })}
                  required
                />
              </label>
              <label>
                ICU total
                <input
                  type="number"
                  value={beds.icuTotal}
                  onChange={(e) => setBeds({ ...beds, icuTotal: e.target.value })}
                />
              </label>
              <label>
                ICU available
                <input
                  type="number"
                  value={beds.icuAvailable}
                  onChange={(e) => setBeds({ ...beds, icuAvailable: e.target.value })}
                />
              </label>
              <label className="wide">
                General total
                <input
                  type="number"
                  value={beds.generalTotal}
                  onChange={(e) => setBeds({ ...beds, generalTotal: e.target.value })}
                />
              </label>
              <label className="wide">
                General available
                <input
                  type="number"
                  value={beds.generalAvailable}
                  onChange={(e) => setBeds({ ...beds, generalAvailable: e.target.value })}
                />
              </label>
              <button className="btn btn-primary full wide" type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save capacity'}
              </button>
            </form>
          </article>

          {/* Incoming ambulances board */}
          <section className="panel incoming-board">
            <div className="panel-heading">
              <div>
                <h3>Incoming ambulances</h3>
                <p>Units en route / transporting to {hosp.name}</p>
              </div>
            </div>
            {incoming.length === 0 ? (
              <div className="empty-state">
                <span>🚑</span>
                <b>No incoming ambulances</b>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Ref</th>
                      <th>Unit</th>
                      <th>Severity</th>
                      <th>Status</th>
                      <th>ETA position</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {incoming.map((i) => (
                      <tr key={i.id}>
                        <td>
                          <b>{i.public_ref}</b>
                        </td>
                        <td>{i.unit_code || '—'}</td>
                        <td>
                          <span className={`priority priority-${i.severity}`}>{i.severity}</span>
                        </td>
                        <td>
                          <StatusPill status={i.status} />
                        </td>
                        <td>
                          {i.latitude != null && i.longitude != null
                            ? `${i.latitude.toFixed(3)}, ${i.longitude.toFixed(3)}`
                            : '—'}
                        </td>
                        <td>
                          {i.status === 'TRANSPORTING' && (
                            <button
                              className="action-btn"
                              onClick={() => handleHandover(i.id)}
                            >
                              Acknowledge handover
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Live map — incoming ambulances */}
          <section className="panel map-panel">
            <div className="panel-heading">
              <div>
                <h3>Incoming unit map</h3>
                <p>Live positions of ambulances en route to your facility.</p>
              </div>
            </div>
            <GoogleMapLayer
              apiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY}
              center={
                hosp?.latitude != null && hosp?.longitude != null
                  ? { lat: hosp.latitude, lng: hosp.longitude }
                  : { lat: 22.5726, lng: 88.3639 }
              }
              zoom={13}
              height="320px"
              markers={[
                ...(incoming
                  .filter((i: any) => i.latitude != null && i.longitude != null)
                  .map((i: any) => ({
                    id: `inc-${i.id}`,
                    lat: i.latitude,
                    lng: i.longitude,
                    label: i.public_ref || 'Unknown',
                    color: '#135ca7'
                  }))),
                ...(hosp?.latitude != null && hosp?.longitude != null
                  ? [{
                      id: `hosp-${hosp.id}`,
                      lat: hosp.latitude,
                      lng: hosp.longitude,
                      label: hosp.name,
                      color: '#23875a'
                    }]
                  : [])
              ]}
            />
          </section>
        </>
      )}
    </section>
  )
}
