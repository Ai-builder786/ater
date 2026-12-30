import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runMigrations } from './migrations/runner.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const dataDir = path.resolve(process.env.ATERS_DATA_DIR || path.join(here, '..', 'data'))
fs.mkdirSync(dataDir, { recursive: true })
const db = new Database(path.join(dataDir, 'aters.sqlite'))
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

// Apply numbered, idempotent migrations on startup. This is the single source
// of truth for the schema; do not add CREATE TABLE statements here.
runMigrations(db)

// Demo seed records — placeholder fleet/facility details only. Inserted once
// when the tables are empty; never overwritten on subsequent startups.
const ambulanceCount = db.prepare('SELECT COUNT(*) n FROM ambulances').get().n
if (!ambulanceCount) {
  const ambulance = db.prepare(
    'INSERT INTO ambulances(unit_code,driver_name,driver_phone,status,latitude,longitude,last_seen_at,last_location_at,notes) VALUES(?,?,?,?,?,?,?,?,?)'
  )
  ambulance.run(
    'AMB-101','Driver A','', 'available',22.5726,88.3639,
    new Date().toISOString(), new Date().toISOString(),
    'Demo seed unit — replace with verified fleet details'
  )
  ambulance.run(
    'AMB-102','Driver B','', 'available',22.5650,88.3700,
    new Date().toISOString(), new Date().toISOString(),
    'Demo seed unit — replace with verified fleet details'
  )
  ambulance.run(
    'AMB-103','Driver C','', 'offline',22.5850,88.3500,
    new Date().toISOString(), new Date().toISOString(),
    'Demo seed unit — replace with verified fleet details'
  )
}
const hospitalCount = db.prepare('SELECT COUNT(*) n FROM hospitals').get().n
if (!hospitalCount) {
  const hospital = db.prepare(
    'INSERT INTO hospitals(name,address,phone,capacity_total,capacity_available,er_total,er_available,status,latitude,longitude) VALUES(?,?,?,?,?,?,?,?,?,?)'
  )
  hospital.run('Demo General Hospital','Replace with verified address','',40,18,40,18,'available',22.5726,88.3639)
  hospital.run('Demo City Medical Centre','Replace with verified address','',25,7,25,7,'available',22.5650,88.3700)
}

export default db
