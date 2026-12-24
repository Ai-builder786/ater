import { addColumn, columnExists } from './runner.js'

export async function run(db) {
  // --- users: account state, lockout tracking, resource bindings -------------
  addColumn(db, 'users', 'is_active', 'INTEGER NOT NULL DEFAULT 1', {
    backfillFrom: 'active'
  })
  addColumn(db, 'users', 'failed_login_attempts', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(db, 'users', 'locked_until', 'TEXT')
  addColumn(db, 'users', 'assigned_ambulance_id', 'INTEGER REFERENCES ambulances(id)')
  addColumn(db, 'users', 'assigned_hospital_id', 'INTEGER REFERENCES hospitals(id)')

  // --- incidents: type, cancellation, reassignment, cached route -------------
  addColumn(db, 'incidents', 'incident_type', 'TEXT', {
    backfillFrom: 'category'
  })
  addColumn(db, 'incidents', 'cancel_pin_hash', 'TEXT')
  addColumn(db, 'incidents', 'cancellation_reason', 'TEXT')
  addColumn(db, 'incidents', 'needs_reassign', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(db, 'incidents', 'route_polyline', 'TEXT')
  addColumn(db, 'incidents', 'route_eta_seconds', 'INTEGER')
  addColumn(db, 'incidents', 'route_distance_meters', 'INTEGER')
  addColumn(db, 'incidents', 'route_updated_at', 'TEXT')

  // --- ambulances: vehicle type, telemetry, active flag ----------------------
  addColumn(db, 'ambulances', 'vehicle_type', 'TEXT')
  addColumn(db, 'ambulances', 'heading', 'REAL')
  addColumn(db, 'ambulances', 'speed', 'REAL')
  addColumn(db, 'ambulances', 'last_location_at', 'TEXT', {
    backfillFrom: 'last_seen_at'
  })
  addColumn(db, 'ambulances', 'is_active', 'INTEGER NOT NULL DEFAULT 1')

  // --- hospitals: ER/ICU capacity -------------------------------------------
  addColumn(db, 'hospitals', 'er_total', 'INTEGER', {
    backfillFrom: 'capacity_total'
  })
  addColumn(db, 'hospitals', 'er_available', 'INTEGER', {
    backfillFrom: 'capacity_available'
  })
  addColumn(db, 'hospitals', 'icu_total', 'INTEGER')
  addColumn(db, 'hospitals', 'icu_available', 'INTEGER')

  // --- incident event timeline (append-only) ---------------------------------
  db.exec(`
    CREATE TABLE IF NOT EXISTS incident_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      actor_id INTEGER REFERENCES users(id),
      actor_role TEXT,
      from_status TEXT,
      to_status TEXT,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `)
  db.exec('CREATE INDEX IF NOT EXISTS idx_incident_events_incident ON incident_events(incident_id, id)')
}
