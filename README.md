# ATERS — Ambulance Tracking and Emergency Response System

This project is an upgraded starting point based on the uploaded React/Vite ATERS project. It adds a persistent SQLite backend, server-side validation, authenticated staff sessions, role checks, audit events, dispatch workflows, ambulance and hospital records, a public incident intake/reference lookup, live GPS tracking, and Google Maps route caching.

## Important safety boundary

**This is a production-oriented prototype, not a certified emergency-dispatch system. Do not use it to dispatch real ambulances or handle real patient information until it has been security-reviewed, load-tested, integrated with verified fleet/location systems, and approved by the responsible emergency-service operator.** The public form explicitly warns that it does not dispatch an ambulance. For a real emergency, users should contact their local emergency number. Demo hospital/fleet records are placeholders.

## Architecture — five role portals

ATERS splits into five dedicated interfaces with strict backend role + record-level ownership enforcement:

| Portal | Route | Purpose |
|--------|-------|---------|
| User / Public | `/` | Emergency intake, reference-ID status tracker, public cancellation (ref ID + PIN), live health badge, demo disclaimer |
| Dispatcher Console | `/dispatch` | High-density ops console, KPIs, priority queue, phone-in entry, smart dispatch drawer, live map, cancellation/exception toasts |
| Driver Portal | `/driver` | Mobile-first PWA, shift toggle (locked mid-trip), assignment card, step progression, exception flow, live GPS streaming + indoor route simulator |
| Hospital Portal | `/hospital` | Facility-scoped ER readiness, editable bed counts, incoming ambulances board, handover acknowledgement |
| Admin Console | `/admin` | System health, staff/role/binding CRUD, fleet CRUD, hospital CRUD, searchable/paginated audit log + CSV/JSON export |

## Tech stack

- Runtime: Node.js 26 LTS (`.nvmrc`, `engines: ">=26.0.0"`)
- Frontend: React 19 + Vite 6 + React Router 7 + Tailwind/existing CSS
- Backend: Express + `better-sqlite3` with numbered, idempotent SQL migrations (`server/migrations/`)
- Real-time sync: Server-Sent Events (`GET /api/stream`, role-scoped) with automatic 5-second polling fallback
- Maps: Google Maps Routes API (backend-cached polyline/ETA/distance) + `@vis.gl/react-google-maps` frontend layer with smooth marker interpolation

## Requirements

- Node.js 26 LTS (see `.nvmrc`) or newer
- npm
- Build tools required by `better-sqlite3` if a prebuilt binary is unavailable
- A Google Maps API key with the **Routes API** enabled is required for live route computation and maps; without it the app renders a graceful fallback banner and still functions

## Environment variables

Copy `.env.example` to `.env` and set values for your deployment:

| Variable | Required? | Description |
|----------|-----------|-------------|
| `NODE_ENV` | Yes | `production` or `development` |
| `PORT` | No | Server port (default 3000) |
| `ATERS_DATA_DIR` | No | Persistent SQLite directory (default `./data`) |
| `GOOGLE_MAPS_API_KEY` | No\* | Google Maps API key (enables routes + maps; fallback banner if missing) |
| `GOOGLE_ROUTES_API_URL` | No | Routes API endpoint (default `https://routes.googleapis.com/directions/v2:computeRoutes`) |
| `VITE_GOOGLE_MAPS_API_KEY` | No\* | Same key, exposed to the Vite frontend for the map component |
| `ROUTE_REFRESH_INTERVAL_S` | No | Route cache staleness window in seconds (default 60) |
| `OFF_ROUTE_THRESHOLD_M` | No | Off-route deviation threshold in meters (default 150) |
| `LOGIN_RATE_LIMIT_MAX` | No | Max login attempts per window (default 10) |
| `SEED_DEMO` | No | Insert demo seed records only when explicitly set |

\* Required for live Google Maps tracking; optional otherwise (graceful fallback).

Never commit `.env` — it is gitignored along with `.env.local` and `data/*.sqlite*`.

## Install and run locally

```bash
npm install
cp .env.example .env   # edit .env if you want Google Maps enabled
npm run dev
```

Vite runs the front end (normally `http://localhost:5173`) and proxies `/api` requests to the backend at `http://localhost:3000`.

Without a `GOOGLE_MAPS_API_KEY` / `VITE_GOOGLE_MAPS_API_KEY`, map areas render a non-crashing "PENDING · API KEY" placeholder and the rest of the app works normally.

## Create the first administrator

In another terminal, run:

```bash
npm run create-admin
```

Enter a name, email, and a strong password of at least 12 characters. Do not use shared/default credentials. Then sign in via **Staff login** in the website.

The database is created in `./data/aters.sqlite` by default. To use another durable directory, set `ATERS_DATA_DIR`.

## Production build and start

```bash
npm run build
NODE_ENV=production npm start
```

The Express server serves the built React app and API from the same origin at `http://localhost:3000`.

## Testing

```bash
npm test
```

Runs the server integration test suite (auth scoping, incident state transitions, double-assign protection, public cancellation, driver exception/progression, SSE stream, driver GPS location, maps route endpoint). Requires `LOGIN_RATE_LIMIT_MAX` headroom; the `npm test` script sets it to 100.

## Demo guide

1. **Public portal (`/`)**: Submit an emergency request. Save the **Reference ID** (e.g. `AT-261025-ABC123`) and the one-time **Cancellation PIN** shown once. Use "Track by reference ID" to view status; use "Cancel request" with the ref ID + PIN to cancel while the status is `NEW`, `DISPATCHED`, or `EN_ROUTE`.
2. **Dispatcher console (`/dispatch`)**: Sign in as a dispatcher. View KPIs, the priority queue (reassignment-needed incidents first), and phone-in new incidents. Use the **Smart Dispatch drawer** to assign an available ambulance + receiving hospital (server-side transaction prevents double-assign). Cancellation/exception toasts appear instantly.
3. **Driver portal (`/driver`)**: Sign in as a driver bound to an ambulance. Toggle shift `Available`/`Offline`, view your active assignment, and step through progression (`Acknowledge → En Route → Arrived on Scene → Transporting → Handover Complete`). Use the **Demo / Route Simulator** toggle to drive along the cached polyline indoors without real GPS.
4. **Hospital portal (`/hospital`)**: Sign in as hospital staff bound to your facility. Toggle ER readiness, edit bed counts, view incoming ambulances, and acknowledge handovers.
5. **Admin console (`/admin`)**: Sign in as admin. Manage staff, ambulances, and hospitals; explore the audit log with search/filter/pagination and export to CSV or JSON.

## Production deployment

1. Terminate TLS at a trusted reverse proxy or managed hosting provider.
2. Set `NODE_ENV=production` and store the SQLite directory on persistent encrypted storage with restricted OS permissions and tested backups.
3. Add monitoring, alerting, backup/restore drills, retention rules, incident response procedures, and an operational support plan.
4. Configure staff identity lifecycle, MFA/SSO, password reset, account disablement, and per-hospital scoping before exposing staff access publicly.
5. Integrate actual GPS hardware/mobile devices and validate freshness, authorization, spoofing defenses, location consent, and outage behavior. Current coordinates are streamed from the browser/demo simulator and are not real-time GPS.
6. Review privacy and legal requirements for contact details and sensitive incident descriptions; establish access logs, minimization, retention and deletion policy.
7. Conduct independent security review and operational safety testing, including concurrency, failover, accessibility, and dispatcher workflow drills.
8. Restrict the Google Maps API key via HTTP referrer restrictions in the Google Cloud Console (see `RENDER_HANDOFF.md` for Render-specific steps).

## Render deployment

See `RENDER_HANDOFF.md` for the exact Render Dashboard environment variables, Node version, build/start commands, persistent-disk notes for SQLite, and Google Cloud Console HTTP-referrer restriction steps.

## Included capabilities

- Public incident form with field validation, rate limiting, and a generated reference ID + one-time cancellation PIN
- Public status lookup by reference ID (limited fields only); PIN never exposed
- Staff login with hashed passwords, HttpOnly/SameSite cookies, eight-hour sessions, logout, login rate limiting, and temporary account lockout
- Role gates for admin, dispatcher, driver, and hospital with record-level ownership
- Five role portals: public, dispatch, driver, hospital, admin
- Persistent incident, ambulance, hospital, user, session, audit, and incident-event tables
- Server-side incident and ambulance state machines; Server-Sent Events with 5-second polling fallback
- Atomic transaction-based dispatch assignment (double-assign protection); driver exception/reassignment flow
- Driver GPS streaming every 5 seconds; indoor route simulator; smooth marker interpolation
- Backend-cached Google Routes API polyline/ETA/distance shared across all portals
- Audit events for key staff actions; append-only audit log (no UPDATE/DELETE endpoints)
- CSRF double-submit cookie; health endpoint reporting real SQLite connectivity

## Current limitations / known gaps

- No actual ambulance GPS device integration or SMS/call gateway; coordinates stream from the browser/demo simulator.
- No MFA, password reset, staff invite flow, or per-field permissions yet.
- Public reference lookup only returns status and timestamps; it is not proof of identity.
- SQLite is suitable for a small controlled pilot, not a high-availability multi-region emergency service. Use a managed relational database and tested failover for serious production use.
- Demo seed records use placeholder hospital and ambulance details and must be replaced.
