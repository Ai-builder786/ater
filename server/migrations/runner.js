import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// Return true when a column already exists on a table. SQLite does not support
// "ALTER TABLE ... ADD COLUMN IF NOT EXISTS", so we guard every column add with
// pragma_table_info to keep migrations idempotent across repeat startups.
export function columnExists(db, table, column) {
  const row = db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column)
  return Boolean(row)
}

// Add a column only when it is missing, then optionally backfill it from an
// existing legacy column so current installs keep their data.
export function addColumn(db, table, column, definition, { backfillFrom } = {}) {
  if (columnExists(db, table, column)) return
  db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run()
  if (backfillFrom && columnExists(db, table, backfillFrom)) {
    db.prepare(`UPDATE ${table} SET ${column} = ${backfillFrom} WHERE ${column} IS NULL`).run()
  }
}

// Ensure the migrations bookkeeping table exists, then run every unapplied
// migration in numeric order. SQL migrations run wholesale via db.exec (they
// must be idempotent, e.g. CREATE TABLE IF NOT EXISTS). JS migrations export
// an async run(db) function and can use addColumn/columnExists above.
export async function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `)

  const applied = new Set(
    db.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name)
  )

  const files = fs
    .readdirSync(here)
    .filter((f) => /^\d+_[^/]+\.(sql|js)$/.test(f))
    .sort()

  for (const file of files) {
    if (applied.has(file)) continue
    const filePath = path.join(here, file)
    if (file.endsWith('.sql')) {
      db.exec(fs.readFileSync(filePath, 'utf8'))
    } else {
      const mod = await import(filePath)
      if (typeof mod.run === 'function') await mod.run(db)
    }
    db.prepare('INSERT INTO schema_migrations(name) VALUES(?)').run(file)
  }
}
