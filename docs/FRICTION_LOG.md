# Friction log — ATERS, day 1 to PR 4

A chronological record of the technical snags we hit while building and
integrating the system, and how we resolved them. Entries are in roughly the
order we encountered them; several were being worked on in parallel (schema
migrations on the backend while the frontend portal split was being designed,
for example).

---

## FL-01 — Unified dashboard coupling → five-role split

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-01 | Frontend architecture | The original single "Operations Center" dashboard crammed incident intake, fleet, hospitals, and audit into one view with ad-hoc role checks scattered through components. Adding a dedicated driver page meant conditionally hiding half the dashboard and duplicating layout logic. | One monolithic `App.tsx` owned both routing and UI; role checks were inline (`user.role === 'admin'`) instead of centralized. | Split into five routes (`/`, `/dispatch`, `/driver`, `/hospital`, `/admin`) with React Router, a `RoleGuard` wrapper, automatic post-login redirect by role, and a shared `Layout` shell preserving the v2.0 design system. | Done — portals are now independently reviewable; the tradeoff is more routes to keep in sync during UI redesigns.

---

## FL-02 — SQLite schema evolution & idempotent migrations

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-02 | Database | Every schema change required deleting `data/aters.sqlite` and re-seeding, which wiped local test data between branches and made it impossible to iterate on column additions safely. | Schema was created with `CREATE TABLE IF NOT EXISTS` inline in `db.js`; there was no concept of a migration version or an "alter this column if missing" operation. | Introduced a numbered, idempotent migration runner under `server/migrations/` (`001_init.sql`, `002_expand_schema.js`, `runner.js`) applied on startup via `db.js`. Column additions are guarded with `pragma_table_info` checks, and legacy columns are backfilled so existing installs keep their data. | Done — migrations run on every startup and are safe to repeat; new columns ship without wiping local databases.

---

## FL-03 — Native `better-sqlite3` & Node 26 LTS parity

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-03 | Tooling / runtime | `better-sqlite3` is a native addon. The repo targeted Node 20+ in docs while the `.nvmrc` was missing entirely, so developers on different Node versions hit prebuilt-binary mismatches and inconsistent `ENGINES` behavior locally versus Render. | No pinned runtime; docs said "20 LTS or newer" while the stack was being validated on newer Node. | Added `.nvmrc` (`26`) and `"engines": { "node": ">=26.0.0" }` in `package.json`; verified `better-sqlite3` compiles/loads cleanly. Render is pinned to the same Node line via the blueprint. | Done — runtime is pinned everywhere; residual risk is native-rebuild friction on machines without build tools, which is documented in setup.

---

## FL-04 — CSRF + cookie strictness & login lockout collisions

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-04 | Authentication | Adding `SameSite=Strict` session cookies plus a double-submit CSRF token broke test/dev requests: fetch calls without the `X-CSRF-Token` header got `403`, and the login page stopped working in local development until the token wiring stabilized. Later, adding PR 4's extra auth tests hit the hardcoded login limit of 10 attempts per window, so repeated test logins started returning `429` before any assertion ran. | CSRF middleware enforced the token header on all state-changing routes without an exemption path for tests; the login rate limit was a magic number (`10`) with no override. | CSRF: exempt public intake and login (kept rate-limited + origin-guarded), added a `/api/csrf-token` endpoint so authenticated clients can read the token, and wired the frontend `api()` helper to echo the cookie token. Rate limit: extracted `LOGIN_RATE_LIMIT_MAX` (default `10`, production unchanged) and set it to `100` in the `npm test` script to avoid cross-test window exhaustion. | Done — CSRF works in tests and production; tests no longer starve each other on the login window.

---

## FL-05 — Double-dispatch race condition

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-05 | Backend concurrency | Two dispatchers could assign the same ambulance to two different incidents in rapid succession. The availability check (`status === 'AVAILABLE'`) and the assignment write happened in separate statements, so both requests saw the unit as free. | Check-then-act was not atomic; nothing serialized concurrent assignment requests on the same unit. | Wrapped assignment in a single SQLite transaction (`BEGIN ... COMMIT`) that re-checks availability inside the transaction and marks the unit `ASSIGNED` before committing. The second dispatcher now gets `409` ("Ambulance is not available"). | Done — tested with a dedicated double-assign integration test; the tradeoff is slightly longer lock-held time on assignment, which is negligible at this scale.

---

## FL-06 — Public cancellation security vs UX

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-06 | Public API | Requesters needed to cancel their own request without an account, but exposing a plaintext PIN in the response would leak it in logs/shoulder-surfing, and showing the PIN hash in the public lookup would leak verifiable material. | Public lookup returned limited fields only, but the intake flow had no cancellation mechanism at all, so there was no secure channel for a caller to self-serve. | Intake now returns a one-time Cancellation PIN once (never stored plaintext; `cancel_pin_hash` is SHA-256). Public cancellation accepts `public_ref` + `pin`, verifies the hash, allows cancellation only while `NEW`/`DISPATCHED`/`EN_ROUTE`, frees the assigned unit back to `AVAILABLE`, publishes cancellation alerts, and appends an audit event. | Done — PIN shown exactly once at intake; hash never exposed in lookup; cancellation beyond `EN_ROUTE` is rejected with `409`.

---

## FL-07 — SSE disconnects & 5-second polling fallback

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-07 | Real-time sync | Behind cloud proxies (Render), the `EventStream` connection would drop silently and consoles stopped refreshing. The original dashboard relied on a hard `setInterval` reload, which was neither event-driven nor resilient. | `EventSource` has no built-in reconnect-with-backoff semantics in all proxy environments, and there was no fallback path when the stream died. | Built an SSE hub (`server/sse.js`) with role-scoped channels, and a frontend `useSSE` hook that opens `GET /api/stream` and automatically starts a 5-second polling fallback on disconnect, resuming the stream when it recovers. All four staff consoles share the same hook. | Done — portals stay synchronized within 5–10 seconds even when SSE is buffered or dropped; tradeoff is polling traffic during outages, which is bounded and intentional.

---

## FL-08 — Google Routes API quota & indoor demo testing

**ID | Area | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-08 | Maps / routing | Computing a fresh route on every 5-second driver location ping would multiply Google Routes API calls by every viewer and blow quota. Separately, the driver page could not be demonstrated indoors because there was no GPS signal to move the ambulance marker. | Route calculation was coupled to the location-ingestion path with no caching or throttling, and the driver UI assumed live browser geolocation. | Routes are now computed only on dispatch assignment, significant off-route deviation (> `OFF_ROUTE_THRESHOLD_M`), or every `ROUTE_REFRESH_INTERVAL_S` (60s) — cached as `route_polyline` / `route_eta_seconds` / `route_distance_meters` on the incident and served to all viewers. The driver portal gained a Demo / Route Simulator toggle that steps the marker smoothly along the cached polyline every 5 seconds, with real Browser Geolocation as the alternative. | Done — throttle tested indirectly via integration coverage of the refresh endpoint; graceful fallback renders a banner when no API key is configured.

---

## FL-09 — Stacked PRs & merge-order discipline

**ID | Area | Process / workflow | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-09 | Process | PRs built on each other (migrations → API → UI → maps) but `main` was protected and PRs could not be merged out of order without breaking the build for the next branch. Reviewers also needed to see each PR in isolation, not as one giant diff. | No explicit merge order; feature branches were created ad hoc and rebased against each other informally, causing base-branch drift. | Established a strict stack: `chore/stack-migrations-and-health` → `feat/5-role-api-and-cancellations` → `feat/5-portal-ui-and-navigation` → `feat/google-maps-live-tracking-and-render`, each reviewed and merged one by one into `main` via merge-commit (no squash). This docs PR is the fifth in the stack. | Done — reviewable, atomic PRs; tradeoff is that a reviewer must read the stack in order to see the full picture, which this README and the friction log mitigate.

---

## FL-10 — Render persistence & render.yaml alignment

**ID | Area | Deployment | Symptom / Friction | Root Cause | Resolution | Status / Tradeoff**

FL-10 | Deployment | On Render's free tier the filesystem is ephemeral: SQLite writes (new incidents, session rows, audit events) vanished on every redeploy, and the two services (API + frontend) drifted on environment variables (the frontend couldn't reach the API, Maps keys were inconsistently set). | SQLite lived on the ephemeral build filesystem; env vars were set ad hoc in the dashboard instead of a committed blueprint. | Committed `render.yaml`: two web services (API + frontend), a persistent disk mounted at `ATERS_DATA_DIR`, health-check paths (`/api/health`, `/`), and the Google Maps env vars with `sync: false` so they're set manually in the dashboard. Documented the HTTP-referrer key restriction for Google Cloud Console and the single-service vs blueprint choice. | Done — data survives redeploys across the persistent disk; tradeoff is a single Render disk (1 GB) shared by one API service, which is fine for a pilot but not multi-region HA.
