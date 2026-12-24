// Server-Sent Events hub. Clients connect via GET /api/stream and are tagged
// with their role (+ optional userId). The hub broadcasts role-scoped and
// user-scoped JSON events so every portal stays in sync within ~5 seconds.
// Falls back to 5-second polling on the client if the SSE connection drops.
import { EventEmitter } from 'node:events'

const HEARTBEAT_MS = 15000

class SSEHub extends EventEmitter {
  constructor() {
    super()
    // role -> Set<{ res, userId?, lastPing? }>
    this.roleClients = new Map()
    // userId -> Set<res>
    this.userClients = new Map()
    // all active responses (for cleanup / heartbeat)
    this.clients = new Set()
  }

  _ensureRole(role) {
    if (!this.roleClients.has(role)) this.roleClients.set(role, new Set())
    return this.roleClients.get(role)
  }

  // Register a new SSE client. Returns an unregister function.
  register(role, res, userId) {
    const entry = { res, userId, lastPing: Date.now() }
    this._ensureRole(role).add(entry)
    this.clients.add(res)
    if (userId) {
      if (!this.userClients.has(userId)) this.userClients.set(userId, new Set())
      this.userClients.get(userId).add(res)
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    res.write(`: connected\n\n`) // padding so some proxies flush
    const hb = setInterval(() => {
      try { res.write(`: ping\n\n`) } catch { clearInterval(hb) }
    }, HEARTBEAT_MS)
    res.on('close', () => this.unregister(res, hb))
    res.on('error', () => this.unregister(res, hb))
    return () => this.unregister(res, hb)
  }

  unregister(res, hb) {
    if (hb) clearInterval(hb)
    this.clients.delete(res)
    for (const set of this.roleClients.values()) set.delete(res)
    for (const set of this.userClients.values()) set.delete(res)
    try { res.end() } catch {}
  }

  _send(res, event, data) {
    const payload = JSON.stringify(data)
    try {
      res.write(`event: ${event}\ndata: ${payload}\n\n`)
    } catch {
      this.unregister(res)
    }
  }

  // Broadcast to every client of the given role(s).
  publish(roles, event, data) {
    const roleList = Array.isArray(roles) ? roles : [roles]
    for (const role of roleList) {
      const set = this.roleClients.get(role)
      if (!set) continue
      for (const res of set) this._send(res, event, data)
    }
    this.emit('publish', { roles: roleList, event, data })
  }

  // Send to all SSE connections of a specific user.
  publishToUser(userId, event, data) {
    const set = this.userClients.get(userId)
    if (!set) return
    for (const res of set) this._send(res, event, data)
    this.emit('publish', { users: [userId], event, data })
  }

  connectedCount() { return this.clients.size }
}

export const hub = new SSEHub()

// Express middleware: GET /api/stream. Auth required; client must already hold
// a session cookie. Tags the connection with the caller's role + userId.
export function sseMiddleware(auth) {
  return (req, res, next) => {
    if (!req.user) return next() // not authenticated; let auth middleware handle 401
    const unregister = hub.register(req.user.role, res, req.user.id)
    // keep unregister reachable in case the route wants to wrap cleanup
    res.on('finish', unregister)
    next()
  }
}
