-- Base schema (idempotent). Mirrors the original ATERS v2.0 tables so existing
-- databases are unchanged on first migration run, and fresh databases get the
-- full starting schema. Seed data is applied separately in server/db.js.

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','dispatcher','driver','hospital')),
  active INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  caller_name TEXT NOT NULL,
  caller_phone TEXT NOT NULL,
  category TEXT NOT NULL,
  incident_type TEXT,
  severity TEXT NOT NULL DEFAULT 'high',
  description TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  status TEXT NOT NULL DEFAULT 'submitted',
  assigned_ambulance_id INTEGER,
  assigned_hospital_id INTEGER,
  cancel_pin_hash TEXT,
  cancellation_reason TEXT,
  needs_reassign INTEGER NOT NULL DEFAULT 0,
  route_polyline TEXT,
  route_eta_seconds INTEGER,
  route_distance_meters INTEGER,
  route_updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TEXT,
  FOREIGN KEY(assigned_ambulance_id) REFERENCES ambulances(id),
  FOREIGN KEY(assigned_hospital_id) REFERENCES hospitals(id)
);

CREATE TABLE IF NOT EXISTS ambulances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit_code TEXT NOT NULL UNIQUE,
  driver_name TEXT NOT NULL,
  driver_phone TEXT NOT NULL DEFAULT '',
  vehicle_type TEXT,
  status TEXT NOT NULL DEFAULT 'available',
  is_active INTEGER NOT NULL DEFAULT 1,
  latitude REAL,
  longitude REAL,
  heading REAL,
  speed REAL,
  last_seen_at TEXT,
  last_location_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS hospitals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  capacity_total INTEGER NOT NULL DEFAULT 0,
  capacity_available INTEGER NOT NULL DEFAULT 0,
  er_total INTEGER,
  er_available INTEGER,
  icu_total INTEGER,
  icu_available INTEGER,
  status TEXT NOT NULL DEFAULT 'available',
  latitude REAL,
  longitude REAL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_incidents_status_created ON incidents(status, created_at);
CREATE INDEX IF NOT EXISTS idx_incidents_public_ref ON incidents(public_ref);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
