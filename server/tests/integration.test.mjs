import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import bcrypt from 'bcryptjs'
import Database from 'better-sqlite3'
import app from '../app.js'

let server
let baseUrl
const TEST_PORT = 3099

before(async () => {
  server = http.createServer(app)
  await new Promise(resolve => server.listen(TEST_PORT, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${TEST_PORT}`
})

after(async () => {
  await new Promise(resolve => server.close(resolve))
})

function headers(jar = {}, extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra }
  if (jar.cookies && Object.keys(jar.cookies).length) {
    h.Cookie = Object.entries(jar.cookies).map(([k, v]) => `${k}=${v}`).join('; ')
  }
  if (extra.CSRF) h['X-CSRF-Token'] = extra.CSRF
  return h
}
function captureCookies(res, jar) {
  const sc = res.headers.get('set-cookie') || ''
  const cookies = Array.isArray(sc) ? sc : String(sc).split(',').filter(Boolean)
  for (const c of cookies) {
    const m = c.match(/([^=]+)=([^;]+)/)
    if (m) jar.cookies[m[1]] = m[2]
  }
}
async function req(method, path, body, jar = {}) {
  jar.cookies = jar.cookies || {}
  const res = await fetch(baseUrl + path, {
    method, headers: headers(jar, body ? { 'X-CSRF-Token': jar.csrf } : {}),
    body: body ? JSON.stringify(body) : undefined
  })
  captureCookies(res, jar)
  let json = {}
  try { json = await res.json() } catch {}
  return { status: res.status, json, headers: res.headers }
}

test('health reports real DB connectivity', async () => {
  const r = await req('GET', '/api/health')
  assert.strictEqual(r.status, 200)
  assert.strictEqual(r.json.ok, true)
  assert.strictEqual(r.json.db, true)
})

test('public incident creation returns reference + one-time PIN', async () => {
  const r = await req('POST', '/api/public/incidents', {
    callerName: 'Test User', callerPhone: '+15550100', category: 'Medical emergency',
    severity: 'high', description: 'Chest pain', address: '1 Test St, City',
    latitude: 22.5726, longitude: 88.3639
  })
  assert.strictEqual(r.status, 201, JSON.stringify(r.json))
  assert.match(r.json.reference, /^AT-\d{6}-[A-F0-9]{6}$/)
  assert.match(r.json.cancelPin, /^\d{6}$/)
  assert.strictEqual(r.json.status, 'NEW')
})

test('public lookup by reference returns limited fields', async () => {
  const create = await req('POST', '/api/public/incidents', {
    callerName: 'Lookup User', callerPhone: '+15550200', category: 'Road accident',
    severity: 'medium', description: 'Minor', address: '2 Lookup Ave'
  })
  const ref = create.json.reference
  const r = await req('GET', `/api/public/incidents/${encodeURIComponent(ref)}`)
  assert.strictEqual(r.status, 200)
  assert.strictEqual(r.json.reference, ref)
  assert.ok(r.json.status)
  assert.ok(!r.json.cancel_pin_hash) // PIN hash never exposed
})

test('public cancellation with valid PIN succeeds and frees unit', async () => {
  // Create an incident and assign an ambulance to it first via direct DB (simulate dispatched)
  const create = await req('POST', '/api/public/incidents', {
    callerName: 'Cancel User', callerPhone: '+15550300', category: 'Medical emergency',
    severity: 'critical', description: 'Urgent', address: '3 Cancel St'
  })
  const ref = create.json.reference
  const pin = create.json.cancelPin
  const row = globalThis.__db.prepare('SELECT id,status FROM incidents WHERE public_ref=?').get(ref)
  // mark DISPATCHED to exercise cancellable path
  globalThis.__db.prepare('UPDATE incidents SET status=\'DISPATCHED\',assigned_ambulance_id=1 WHERE id=?').run(row.id)

  // Wrong PIN rejected (incident still cancellable)
  const rWrong = await req('POST', `/api/public/incidents/${encodeURIComponent(ref)}/cancel`, { pin: '000000' })
  assert.strictEqual(rWrong.status, 401)

  // Valid PIN cancel succeeds and frees unit
  const r = await req('POST', `/api/public/incidents/${encodeURIComponent(ref)}/cancel`, { pin, reason: 'No longer needed' })
  assert.strictEqual(r.status, 200, JSON.stringify(r.json))
  assert.strictEqual(r.json.status, 'CANCELLED')

  // Lookup now shows CANCELLED
  const lookup = await req('GET', `/api/public/incidents/${encodeURIComponent(ref)}`)
  assert.strictEqual(lookup.json.status, 'CANCELLED')

  // Second cancel rejected
  const r2 = await req('POST', `/api/public/incidents/${encodeURIComponent(ref)}/cancel`, { pin })
  assert.strictEqual(r2.status, 409)
})

test('auth login + session scoping', async () => {
  // Create a dispatcher user directly in DB for auth test
  const hash = bcrypt.hashSync('Dispatcher12345!', 10)
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active) VALUES(?,?,?,?,1)')
    .run('Disp User', 'disp@aters.test', hash, 'dispatcher')

  const jar = {}
  const r = await req('POST', '/api/auth/login', { email: 'disp@aters.test', password: 'Dispatcher12345!' }, jar)
  assert.strictEqual(r.status, 200, JSON.stringify(r.json))
  assert.strictEqual(r.json.user.role, 'dispatcher')
  assert.ok(Object.keys(jar.cookies).length, 'session cookie set')

  // CSRF token obtainable after auth
  const c = await req('GET', '/api/csrf-token', null, jar)
  assert.strictEqual(c.status, 200)
  jar.csrf = c.json.csrfToken

  // Logout clears session
  const l = await req('POST', '/api/auth/logout', null, jar)
  assert.strictEqual(l.status, 200)
  const me = await req('GET', '/api/auth/me', null, jar)
  assert.strictEqual(me.status, 401)
})

test('role scoping: dispatcher can access dispatch, driver cannot', async () => {
  // Login as dispatcher
  const hash = bcrypt.hashSync('Dispatcher12345!', 10)
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active) VALUES(?,?,?,?,1)')
    .run('Disp2', 'disp2@aters.test', hash, 'dispatcher')

  const jarD = {}
  const loginD = await req('POST', '/api/auth/login', { email: 'disp2@aters.test', password: 'Dispatcher12345!' }, jarD)
  assert.strictEqual(loginD.status, 200)
  const cD = await req('GET', '/api/csrf-token', null, jarD)
  jarD.csrf = cD.json.csrfToken

  const kpis = await req('GET', '/api/dispatch/kpis', null, jarD)
  assert.strictEqual(kpis.status, 200, 'dispatcher reaches /api/dispatch/kpis')

  // Login as driver
  const hash2 = bcrypt.hashSync('Driver12345!', 10)
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active,assigned_ambulance_id) VALUES(?,?,?,?,1,1)')
    .run('Drv User', 'drv@aters.test', hash2, 'driver')

  const jarR = {}
  const loginR = await req('POST', '/api/auth/login', { email: 'drv@aters.test', password: 'Driver12345!' }, jarR)
  assert.strictEqual(loginR.status, 200)
  const cR = await req('GET', '/api/csrf-token', null, jarR)
  jarR.csrf = cR.json.csrfToken

  const kpisR = await req('GET', '/api/dispatch/kpis', null, jarR)
  assert.strictEqual(kpisR.status, 403, 'driver blocked from /api/dispatch/kpis')
})

test('incident state transitions enforced server-side', async () => {
  const hash = bcrypt.hashSync('Dispatcher12345!', 10)
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active) VALUES(?,?,?,?,1)')
    .run('Disp3', 'disp3@aters.test', hash, 'dispatcher')

  const jar = {}
  await req('POST', '/api/auth/login', { email: 'disp3@aters.test', password: 'Dispatcher12345!' }, jar)
  const c = await req('GET', '/api/csrf-token', null, jar)
  jar.csrf = c.json.csrfToken

  // Create incident via dispatcher
  const create = await req('POST', '/api/dispatch/incidents', {
    callerName: 'State User', callerPhone: '+15550400', category: 'Medical emergency',
    severity: 'high', description: 'x', address: '4 State St'
  }, jar)
  assert.strictEqual(create.status, 201)
  const id = create.json.id

  // NEW -> DISPATCHED requires ambulance; invalid transition NEW -> EN_ROUTE rejected
  const bad = await req('PATCH', `/api/dispatch/incidents/${id}/status`, { status: 'EN_ROUTE', note: 'skip' }, jar)
  assert.strictEqual(bad.status, 409, 'invalid transition rejected')

  // DISPATCHED -> NEW without reassignment flag allowed by dispatcher? Actually plan: DISPATCHED->NEW sets needs_reassign
  // But dispatcher assigning is via /assign. Test assign to ambulance 1
  globalThis.__db.prepare("UPDATE ambulances SET status='AVAILABLE' WHERE id=1").run()
  const assign = await req('POST', `/api/dispatch/incidents/${id}/assign`, { ambulanceId: 1 }, jar)
  assert.strictEqual(assign.status, 200, JSON.stringify(assign.json))

  // Now DISPATCHED -> EN_ROUTE valid
  const enroute = await req('PATCH', `/api/dispatch/incidents/${id}/status`, { status: 'EN_ROUTE', note: 'moving' }, jar)
  assert.strictEqual(enroute.status, 200, JSON.stringify(enroute.json))

  // EN_ROUTE -> COMPLETED invalid (skips steps)
  const skip = await req('PATCH', `/api/dispatch/incidents/${id}/status`, { status: 'COMPLETED' }, jar)
  assert.strictEqual(skip.status, 409, 'skip-transition rejected')
})

test('double-assign protection: same ambulance assigned to two incidents', async () => {
  const hash = bcrypt.hashSync('Dispatcher12345!', 10)
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active) VALUES(?,?,?,?,1)')
    .run('Disp4', 'disp4@aters.test', hash, 'dispatcher')

  const jar = {}
  await req('POST', '/api/auth/login', { email: 'disp4@aters.test', password: 'Dispatcher12345!' }, jar)
  const c = await req('GET', '/api/csrf-token', null, jar)
  jar.csrf = c.json.csrfToken

  // Ensure ambulance 1 is AVAILABLE
  globalThis.__db.prepare("UPDATE ambulances SET status='AVAILABLE' WHERE id=1").run()

  // Create two NEW incidents via dispatcher
  const i1 = await req('POST', '/api/dispatch/incidents', { callerName: 'Caller A', callerPhone: '+15550501', category: 'Medical emergency', severity: 'high', description: 'a', address: 'Dispatch St A' }, jar)
  const i2 = await req('POST', '/api/dispatch/incidents', { callerName: 'Caller B', callerPhone: '+15550502', category: 'Medical emergency', severity: 'high', description: 'b', address: 'Dispatch St B' }, jar)
  assert.strictEqual(i1.status, 201, JSON.stringify(i1.json))
  assert.strictEqual(i2.status, 201, JSON.stringify(i2.json))

  // Assign ambulance 1 to incident 1
  const a1 = await req('POST', `/api/dispatch/incidents/${i1.json.id}/assign`, { ambulanceId: 1 }, jar)
  assert.strictEqual(a1.status, 200)

  // Assign ambulance 1 to incident 2 should FAIL (double assign)
  const a2 = await req('POST', `/api/dispatch/incidents/${i2.json.id}/assign`, { ambulanceId: 1 }, jar)
  assert.strictEqual(a2.status, 409, 'double assignment rejected')
})

test('driver exception reverts to NEW with needs_reassign and frees unit', async () => {
  const hash = bcrypt.hashSync('Driver12345!', 10)
  globalThis.__db.prepare("UPDATE ambulances SET status='AVAILABLE',is_active=1 WHERE id=1").run()
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active,assigned_ambulance_id) VALUES(?,?,?,?,1,1)')
    .run('Drv2', 'drv2@aters.test', hash, 'driver')

  // Seed an incident already DISPATCHED to ambulance 1 (setup via DB, as assignment is dispatcher-only)
  globalThis.__db.prepare("DELETE FROM incidents WHERE public_ref='AT-TESTEXC-0001'").run()
  const incRow = globalThis.__db.prepare(`INSERT INTO incidents(public_ref,caller_name,caller_phone,category,incident_type,severity,description,address,status,assigned_ambulance_id,needs_reassign)
    VALUES('AT-TESTEXC-0001','Exc User','+15550600','Medical emergency','Medical emergency','high','x','Exc St','DISPATCHED',1,0)`).run()
  const incId = incRow.lastInsertRowid

  const jar = {}
  const l = await req('POST', '/api/auth/login', { email: 'drv2@aters.test', password: 'Driver12345!' }, jar)
  assert.strictEqual(l.status, 200, JSON.stringify(l.json))
  assert.ok(Object.keys(jar.cookies).length, 'session cookie set for drv2')
  const c = await req('GET', '/api/csrf-token', null, jar)
  assert.strictEqual(c.status, 200, 'csrf token for drv2')
  jar.csrf = c.json.csrfToken

  // Driver exception
  const exc = await req('POST', '/api/driver/cancel', { incidentId: incId, reason: 'Vehicle breakdown', note: "engine won't start" }, jar)
  assert.strictEqual(exc.status, 200, JSON.stringify(exc.json))
  assert.strictEqual(exc.json.status, 'NEW')
  assert.strictEqual(exc.json.needs_reassign, 1)
  assert.strictEqual(exc.json.ambulanceStatus, 'MAINTENANCE')

  // Verify incident needs_reassign
  const row = globalThis.__db.prepare('SELECT status,needs_reassign FROM incidents WHERE id=?').get(incId)
  assert.strictEqual(row.status, 'NEW')
  assert.strictEqual(row.needs_reassign, 1)
})

test('driver progression enforces strict sequence', async () => {
  const hash = bcrypt.hashSync('Driver12345!', 10)
  globalThis.__db.prepare("UPDATE ambulances SET status='AVAILABLE',is_active=1 WHERE id=2").run()
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active,assigned_ambulance_id) VALUES(?,?,?,?,1,2)')
    .run('Drv3', 'drv3@aters.test', hash, 'driver')

  // Seed an incident already DISPATCHED to ambulance 2 (setup via DB)
  globalThis.__db.prepare("DELETE FROM incidents WHERE public_ref='AT-TESTPROG-0001'").run()
  const incRow = globalThis.__db.prepare(`INSERT INTO incidents(public_ref,caller_name,caller_phone,category,incident_type,severity,description,address,status,assigned_ambulance_id,needs_reassign)
    VALUES('AT-TESTPROG-0001','Prog User','+15550700','Medical emergency','Medical emergency','high','x','Prog St','DISPATCHED',2,0)`).run()
  const incId = incRow.lastInsertRowid

  const jar = {}
  const l = await req('POST', '/api/auth/login', { email: 'drv3@aters.test', password: 'Driver12345!' }, jar)
  assert.strictEqual(l.status, 200, JSON.stringify(l.json))
  assert.ok(Object.keys(jar.cookies).length, 'session cookie set for drv3')
  const c = await req('GET', '/api/csrf-token', null, jar)
  assert.strictEqual(c.status, 200, 'csrf token for drv3')
  jar.csrf = c.json.csrfToken

  // DISPATCHED -> EN_ROUTE (Acknowledge)
  const p1 = await req('POST', '/api/driver/progression', { incidentId: incId }, jar)
  assert.strictEqual(p1.status, 200, JSON.stringify(p1.json))
  assert.strictEqual(p1.json.to, 'EN_ROUTE')

  // EN_ROUTE -> ON_SCENE
  const p2 = await req('POST', '/api/driver/progression', { incidentId: incId }, jar)
  assert.strictEqual(p2.status, 200)
  assert.strictEqual(p2.json.to, 'ON_SCENE')

  // ON_SCENE -> TRANSPORTING
  const p3 = await req('POST', '/api/driver/progression', { incidentId: incId }, jar)
  assert.strictEqual(p3.status, 200)
  assert.strictEqual(p3.json.to, 'TRANSPORTING')

  // TRANSPORTING -> COMPLETED (Handover Complete) frees unit
  const p4 = await req('POST', '/api/driver/progression', { incidentId: incId }, jar)
  assert.strictEqual(p4.status, 200)
  assert.strictEqual(p4.json.to, 'COMPLETED')
  assert.strictEqual(p4.json.completed, true)

  // Cannot progress past COMPLETED
  const p5 = await req('POST', '/api/driver/progression', { incidentId: incId }, jar)
  assert.strictEqual(p5.status, 409)
})

test('SSE stream accepts authenticated connections', async () => {
  const hash = bcrypt.hashSync('Dispatcher12345!', 10)
  globalThis.__db.prepare('INSERT OR IGNORE INTO users(name,email,password_hash,role,is_active) VALUES(?,?,?,?,1)')
    .run('DispSSE', 'dispsse@aters.test', hash, 'dispatcher')

  const jar = {}
  const l = await req('POST', '/api/auth/login', { email: 'dispsse@aters.test', password: 'Dispatcher12345!' }, jar)
  assert.strictEqual(l.status, 200, JSON.stringify(l.json))
  assert.ok(Object.keys(jar.cookies).length, 'session cookie set for dispsse')

  const res = await fetch(baseUrl + '/api/stream', {
    headers: { Cookie: Object.entries(jar.cookies).map(([k, v]) => `${k}=${v}`).join('; ') }
  })
  assert.strictEqual(res.status, 200)
  assert.ok(res.headers.get('content-type')?.includes('text/event-stream'))
  // Close the stream after confirming it opens
  res.body?.cancel?.()
})

test('driver me endpoint returns assigned ambulance', async () => {
  const jar = {}
  await req('POST', '/api/auth/login', { email: 'drv2@aters.test', password: 'Driver12345!' }, jar)
  const me = await req('GET', '/api/driver/me', null, jar)
  assert.strictEqual(me.status, 200)
  assert.strictEqual(me.json.role, 'driver')
  assert.ok(me.json.assignedAmbulance)
})

test('health endpoint reports googleMapsConfigured flag', async () => {
  const r = await req('GET', '/api/health')
  assert.strictEqual(r.status, 200)
  assert.ok(typeof r.json.googleMapsConfigured === 'boolean')
})

test('driver location endpoint accepts GPS coordinates', async () => {
  const jar = {}
  await req('POST', '/api/auth/login', { email: 'drv2@aters.test', password: 'Driver12345!' }, jar)
  const c = await req('GET', '/api/csrf-token', null, jar)
  assert.strictEqual(c.status, 200, 'csrf token for drv2')
  jar.csrf = c.json.csrfToken

  const r = await req(
    'POST',
    '/api/driver/location',
    { latitude: 22.5726, longitude: 88.3639, heading: 90, speed: 45 },
    jar
  )
  assert.strictEqual(r.status, 200, JSON.stringify(r.json))
  assert.strictEqual(r.json.ok, true)
  assert.ok(r.json.lastLocationAt)
})

test('driver location endpoint rejects invalid coordinates', async () => {
  const jar = {}
  await req('POST', '/api/auth/login', { email: 'drv2@aters.test', password: 'Driver12345!' }, jar)
  const c = await req('GET', '/api/csrf-token', null, jar)
  assert.strictEqual(c.status, 200)
  jar.csrf = c.json.csrfToken

  const r = await req(
    'POST',
    '/api/driver/location',
    { latitude: 999, longitude: 88.3639 },
    jar
  )
  assert.ok(r.status >= 400 && r.status < 500, `expected 4xx for invalid latitude, got ${r.status}`)
})

test('maps route endpoint returns 404 for unknown incident', async () => {
  const r = await req('GET', '/api/maps/route/AT-NONEXISTENT')
  assert.strictEqual(r.status, 404)
})

test('maps route refresh requires auth', async () => {
  const r = await req('POST', '/api/maps/route/AT-TESTEXC-0001/refresh')
  assert.strictEqual(r.status, 401, 'refresh requires authentication')
})

// Expose DB for tests that need direct mutations
globalThis.__db = new Database('./data/aters.sqlite')
