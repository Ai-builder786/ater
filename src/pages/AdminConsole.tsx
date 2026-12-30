import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../api'
import { StatusPill } from '../components/StatusPill'

// Admin console — system health, staff/fleet/hospital CRUD, audit log.
export default function AdminConsole() {
  const { user, hasRole } = useAuth()
  const navigate = useNavigate()
  if (!hasRole('admin')) navigate('/')

  const [tab, setTab] = useState<'health' | 'users' | 'ambulances' | 'hospitals' | 'audit'>('health')

  // Health
  const [health, setHealth] = useState<any>(null)

  // Users
  const [users, setUsers] = useState<any[]>([])
  type UserForm = { name: string; email: string; password: string; role: string; assignedAmbulanceId: string; assignedHospitalId: string }
  type AmbForm = { unitCode: string; driverName: string; driverPhone: string; vehicleType: string; status: string; notes: string }
  type HospForm = { name: string; address: string; phone: string; capacityTotal: string; capacityAvailable: string; status: string }

  const [userForm, setUserForm] = useState<UserForm>({ name: '', email: '', password: '', role: 'dispatcher', assignedAmbulanceId: '', assignedHospitalId: '' })
  const [userBusy, setUserBusy] = useState(false)

  // Ambulances
  const [ambulances, setAmbulances] = useState<any[]>([])
  const [ambForm, setAmbForm] = useState<AmbForm>({ unitCode: '', driverName: '', driverPhone: '', vehicleType: 'BLS', status: 'AVAILABLE', notes: '' })
  const [ambBusy, setAmbBusy] = useState(false)

  // Hospitals
  const [hospitals, setHospitals] = useState<any[]>([])
  const [hospForm, setHospForm] = useState<HospForm>({ name: '', address: '', phone: '', capacityTotal: '', capacityAvailable: '', status: 'Available' })
  const [hospBusy, setHospBusy] = useState(false)

  // Audit
  const [auditLogs, setAuditLogs] = useState<any[]>([])
  const [auditPage, setAuditPage] = useState(1)
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditFilter, setAuditFilter] = useState({ action: '', actor: '', entityType: '', from: '', to: '' })
  const [exportFormat, setExportFormat] = useState<'json' | 'csv'>('json')

  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadHealth = useCallback(async () => {
    try {
      const h = await api('/api/admin/health')
      setHealth(h)
    } catch (err: any) {
      setHealth({ ok: false, error: err.message })
    }
  }, [])

  const loadUsers = useCallback(async () => {
    try {
      const d = await api('/api/admin/users')
      setUsers(d.users || [])
    } catch (err: any) {
      setError(err.message || 'Failed to load users')
    }
  }, [])

  const loadAmbulances = useCallback(async () => {
    try {
      const d = await api('/api/admin/ambulances')
      setAmbulances(d.ambulances || [])
    } catch (err: any) {
      setError(err.message || 'Failed to load ambulances')
    }
  }, [])

  const loadHospitals = useCallback(async () => {
    try {
      const d = await api('/api/admin/hospitals')
      setHospitals(d.hospitals || [])
    } catch (err: any) {
      setError(err.message || 'Failed to load hospitals')
    }
  }, [])

  const loadAudit = useCallback(async () => {
    const params = new URLSearchParams({ page: String(auditPage), pageSize: '50' })
    if (auditFilter.action) params.set('action', auditFilter.action)
    if (auditFilter.actor) params.set('actor', auditFilter.actor)
    if (auditFilter.entityType) params.set('entityType', auditFilter.entityType)
    if (auditFilter.from) params.set('from', auditFilter.from)
    if (auditFilter.to) params.set('to', auditFilter.to)
    try {
      const d = await api(`/api/admin/audit?${params}`)
      setAuditLogs(d.logs || [])
      setAuditTotal(d.total || 0)
    } catch (err: any) {
      setError(err.message || 'Failed to load audit log')
    }
  }, [auditPage, auditFilter])

  useEffect(() => {
    loadHealth()
    switch (tab) {
      case 'users': loadUsers(); break
      case 'ambulances': loadAmbulances(); break
      case 'hospitals': loadHospitals(); break
      case 'audit': loadAudit(); break
    }
  }, [tab, loadHealth, loadUsers, loadAmbulances, loadHospitals, loadAudit])

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault()
    setUserBusy(true)
    setError('')
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          ...userForm,
          assignedAmbulanceId: userForm.assignedAmbulanceId ? Number(userForm.assignedAmbulanceId) : undefined,
          assignedHospitalId: userForm.assignedHospitalId ? Number(userForm.assignedHospitalId) : undefined
        })
      })
      setNotice('User created')
      loadUsers()
      setUserForm({ name: '', email: '', password: '', role: 'dispatcher', assignedAmbulanceId: '', assignedHospitalId: '' })
    } catch (err: any) {
      setError(err.message || 'User creation failed')
    } finally {
      setUserBusy(false)
    }
  }

  async function handleCreateAmb(e: React.FormEvent) {
    e.preventDefault()
    setAmbBusy(true)
    setError('')
    try {
      await api('/api/admin/ambulances', {
        method: 'POST',
        body: JSON.stringify(ambForm)
      })
      setNotice('Ambulance registered')
      loadAmbulances()
      setAmbForm({ unitCode: '', driverName: '', driverPhone: '', vehicleType: 'BLS', status: 'AVAILABLE', notes: '' })
    } catch (err: any) {
      setError(err.message || 'Ambulance creation failed')
    } finally {
      setAmbBusy(false)
    }
  }

  async function handleCreateHosp(e: React.FormEvent) {
    e.preventDefault()
    setHospBusy(true)
    setError('')
    try {
      await api('/api/admin/hospitals', {
        method: 'POST',
        body: JSON.stringify({
          ...hospForm,
          capacityTotal: Number(hospForm.capacityTotal),
          capacityAvailable: Number(hospForm.capacityAvailable)
        })
      })
      setNotice('Hospital registered')
      loadHospitals()
      setHospForm({ name: '', address: '', phone: '', capacityTotal: '', capacityAvailable: '', status: 'Available' })
    } catch (err: any) {
      setError(err.message || 'Hospital creation failed')
    } finally {
      setHospBusy(false)
    }
  }

  function downloadAudit(format: 'json' | 'csv') {
    const qs = new URLSearchParams({ format })
    if (auditFilter.action) qs.set('action', auditFilter.action)
    if (auditFilter.actor) qs.set('actor', auditFilter.actor)
    if (auditFilter.entityType) qs.set('entityType', auditFilter.entityType)
    if (auditFilter.from) qs.set('from', auditFilter.from)
    if (auditFilter.to) qs.set('to', auditFilter.to)
    window.location.href = `/api/admin/audit/export?${qs}`
  }

  return (
    <section className="admin-console">
      <header className="admin-header">
        <h2>Admin console</h2>
        <p>System health, staff &amp; fleet management, audit log.</p>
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

      <div className="admin-tabs">
        <button className={`tab ${tab === 'health' ? 'active' : ''}`} onClick={() => setTab('health')}>
          System health
        </button>
        <button className={`tab ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>
          Staff &amp; roles
        </button>
        <button className={`tab ${tab === 'ambulances' ? 'active' : ''}`} onClick={() => setTab('ambulances')}>
          Ambulance fleet
        </button>
        <button className={`tab ${tab === 'hospitals' ? 'active' : ''}`} onClick={() => setTab('hospitals')}>
          Hospital network
        </button>
        <button className={`tab ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>
          Audit log
        </button>
      </div>

      {/* System health */}
      {tab === 'health' && (
        <section className="panel">
          <div className="panel-heading"><div><h3>System health</h3></div></div>
          <div className="stats">
            <div className="stat-card tone-{(health?.ok && health?.db) ? 'green' : 'red'}">
              <span className="stat-icon">●</span>
              <div>
                <small>Database</small>
                <strong>{health?.ok && health?.db ? 'Online' : 'Down'}</strong>
              </div>
            </div>
            <div className="stat-card tone-blue">
              <span className="stat-icon">●</span>
              <div>
                <small>SSE connections</small>
                <strong>{health?.sseConnections ?? 0}</strong>
              </div>
            </div>
            <div className="stat-card tone-{(health?.googleMapsConfigured) ? 'green' : 'gray'}">
              <span className="stat-icon">●</span>
              <div>
                <small>Google Maps API</small>
                <strong>{health?.googleMapsConfigured ? 'Configured' : 'Not configured'}</strong>
              </div>
            </div>
            <div className="stat-card tone-blue">
              <span className="stat-icon">●</span>
              <div>
                <small>Environment</small>
                <strong>{health?.nodeEnv ?? 'development'}</strong>
              </div>
            </div>
          </div>
          <p className="sub">
            Google Maps live tracking is integrated in PR 4. Set
            <code>GOOGLE_MAPS_API_KEY</code> in Render to enable.
          </p>
        </section>
      )}

      {/* Staff & roles */}
      {tab === 'users' && (
        <>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>Staff &amp; role management</h3>
                <p>Create, edit, disable accounts; bind drivers/hospitals.</p>
              </div>
            </div>
            <form onSubmit={handleCreateUser} className="form-grid">
              <label>
                Name <span>*</span>
                <input value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} required minLength={2} />
              </label>
              <label>
                Email <span>*</span>
                <input type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} required />
              </label>
              <label>
                Password <span>*</span>
                <input type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} required minLength={12} />
              </label>
              <label>
                Role <span>*</span>
                <select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value as any })} required>
                  <option value="admin">Admin</option>
                  <option value="dispatcher">Dispatcher</option>
                  <option value="driver">Driver</option>
                  <option value="hospital">Hospital</option>
                </select>
              </label>
              <label>
                Bound ambulance ID
                <input type="number" value={userForm.assignedAmbulanceId} onChange={(e) => setUserForm({ ...userForm, assignedAmbulanceId: e.target.value })} />
              </label>
              <label className="wide">
                Bound hospital ID
                <input type="number" value={userForm.assignedHospitalId} onChange={(e) => setUserForm({ ...userForm, assignedHospitalId: e.target.value })} />
              </label>
              <button className="btn btn-primary full wide" type="submit" disabled={userBusy}>
                {userBusy ? 'Creating…' : 'Create user'}
              </button>
            </form>
          </section>
          <section className="panel">
            <div className="panel-heading"><div><h3>Staff directory</h3></div></div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th><th>Email</th><th>Role</th><th>Active</th><th>Bound ambulance</th><th>Bound hospital</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.name}</td>
                      <td>{u.email}</td>
                      <td><span className={`status status-${u.role}`}>{u.role}</span></td>
                      <td>
                        <span className={`status ${u.is_active ? 'status-available' : 'status-offline'}`}>
                          {u.is_active ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td>{u.assigned_ambulance_id ?? '—'}</td>
                      <td>{u.assigned_hospital_id ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Ambulance fleet */}
      {tab === 'ambulances' && (
        <>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>Ambulance fleet CRUD</h3>
                <p>Add/edit units (BLS | ALS | PTV), assign driver.</p>
              </div>
            </div>
            <form onSubmit={handleCreateAmb} className="form-grid">
              <label>
                Unit code <span>*</span>
                <input value={ambForm.unitCode} onChange={(e) => setAmbForm({ ...ambForm, unitCode: e.target.value })} required minLength={2} />
              </label>
              <label>
                Driver name <span>*</span>
                <input value={ambForm.driverName} onChange={(e) => setAmbForm({ ...ambForm, driverName: e.target.value })} required minLength={2} />
              </label>
              <label>
                Driver phone
                <input type="tel" value={ambForm.driverPhone} onChange={(e) => setAmbForm({ ...ambForm, driverPhone: e.target.value })} />
              </label>
              <label>
                Vehicle type
                <select value={ambForm.vehicleType} onChange={(e) => setAmbForm({ ...ambForm, vehicleType: e.target.value as any })}>
                  <option value="BLS">BLS</option>
                  <option value="ALS">ALS</option>
                  <option value="PTV">PTV</option>
                </select>
              </label>
              <label>
                Status
                <select value={ambForm.status} onChange={(e) => setAmbForm({ ...ambForm, status: e.target.value as any })}>
                  <option value="AVAILABLE">Available</option>
                  <option value="OFFLINE">Offline</option>
                  <option value="MAINTENANCE">Maintenance</option>
                </select>
              </label>
              <label className="wide">
                Notes
                <input value={ambForm.notes} onChange={(e) => setAmbForm({ ...ambForm, notes: e.target.value })} />
              </label>
              <button className="btn btn-primary full wide" type="submit" disabled={ambBusy}>
                {ambBusy ? 'Registering…' : 'Register ambulance'}
              </button>
            </form>
          </section>
          <section className="panel">
            <div className="panel-heading"><div><h3>Fleet directory</h3></div></div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Unit</th><th>Driver</th><th>Type</th><th>Status</th><th>Phone</th><th>Active</th>
                  </tr>
                </thead>
                <tbody>
                  {ambulances.map((a) => (
                    <tr key={a.id}>
                      <td><b>{a.unit_code}</b></td>
                      <td>{a.driver_name}</td>
                      <td>{a.vehicle_type || '—'}</td>
                      <td><StatusPill status={a.status} /></td>
                      <td>{a.driver_phone || '—'}</td>
                      <td>
                        <span className={`status ${a.is_active ? 'status-available' : 'status-offline'}`}>
                          {a.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Hospital network */}
      {tab === 'hospitals' && (
        <>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>Hospital network CRUD</h3>
                <p>Add/edit facilities, beds, specialties.</p>
              </div>
            </div>
            <form onSubmit={handleCreateHosp} className="form-grid">
              <label>
                Name <span>*</span>
                <input value={hospForm.name} onChange={(e) => setHospForm({ ...hospForm, name: e.target.value })} required minLength={2} />
              </label>
              <label>
                Address <span>*</span>
                <input value={hospForm.address} onChange={(e) => setHospForm({ ...hospForm, address: e.target.value })} required minLength={5} />
              </label>
              <label>
                Phone
                <input type="tel" value={hospForm.phone} onChange={(e) => setHospForm({ ...hospForm, phone: e.target.value })} />
              </label>
              <label>
                Total capacity <span>*</span>
                <input type="number" value={hospForm.capacityTotal} onChange={(e) => setHospForm({ ...hospForm, capacityTotal: e.target.value })} required />
              </label>
              <label>
                Available capacity <span>*</span>
                <input type="number" value={hospForm.capacityAvailable} onChange={(e) => setHospForm({ ...hospForm, capacityAvailable: e.target.value })} required />
              </label>
              <label>
                Status
                <select value={hospForm.status} onChange={(e) => setHospForm({ ...hospForm, status: e.target.value as any })}>
                  <option value="Available">Available</option>
                  <option value="Limited">Limited</option>
                  <option value="Full / Diverting">Full / Diverting</option>
                  <option value="Offline">Offline</option>
                </select>
              </label>
              <button className="btn btn-primary full wide" type="submit" disabled={hospBusy}>
                {hospBusy ? 'Registering…' : 'Register hospital'}
              </button>
            </form>
          </section>
          <section className="panel">
            <div className="panel-heading"><div><h3>Hospital directory</h3></div></div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th><th>Address</th><th>Status</th><th>ER beds</th><th>Capacity</th>
                  </tr>
                </thead>
                <tbody>
                  {hospitals.map((h) => (
                    <tr key={h.id}>
                      <td><b>{h.name}</b></td>
                      <td>{h.address}</td>
                      <td><StatusPill status={h.status} /></td>
                      <td>{h.er_available ?? h.capacity_available} / {h.er_total ?? h.capacity_total}</td>
                      <td>{h.capacity_available} / {h.capacity_total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Audit log */}
      {tab === 'audit' && (
        <>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>Audit log explorer</h3>
                <p>Immutable, append-only log of all staff mutations.</p>
              </div>
              <div className="audit-controls">
                <div className="filter-group">
                  <input placeholder="Filter by action" value={auditFilter.action} onChange={(e) => setAuditFilter({ ...auditFilter, action: e.target.value })} />
                  <input placeholder="Filter by actor" value={auditFilter.actor} onChange={(e) => setAuditFilter({ ...auditFilter, actor: e.target.value })} />
                  <select value={auditFilter.entityType} onChange={(e) => setAuditFilter({ ...auditFilter, entityType: e.target.value })}>
                    <option value="">Entity type</option>
                    <option value="user">User</option>
                    <option value="incident">Incident</option>
                    <option value="ambulance">Ambulance</option>
                    <option value="hospital">Hospital</option>
                  </select>
                </div>
                <div className="export-group">
                  <select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as any)}>
                    <option value="json">Export JSON</option>
                    <option value="csv">Export CSV</option>
                  </select>
                  <button className="btn btn-primary" onClick={() => downloadAudit(exportFormat)}>Download</button>
                </div>
              </div>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th><th>Actor</th><th>Action</th><th>Record</th><th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td>{new Date(l.created_at).toLocaleString()}</td>
                      <td>{l.actor_name || 'Public / system'}</td>
                      <td><b>{l.action.replaceAll('_', ' ')}</b></td>
                      <td>{l.entity_type} #{l.entity_id}</td>
                      <td className="details-cell">{l.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>Page {auditPage} of {Math.ceil(auditTotal / 50)} ({auditTotal} total)</span>
              <div className="page-controls">
                <button onClick={() => setAuditPage((p) => Math.max(1, p - 1))} disabled={auditPage === 1}>←</button>
                <button onClick={() => setAuditPage((p) => p + 1)} disabled={auditPage * 50 >= auditTotal}>→</button>
              </div>
            </div>
          </section>
        </>
      )}
    </section>
  )
}

