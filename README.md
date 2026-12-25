# ATERS — Ambulance Tracking and Emergency Response System

[![Node.js 26 LTS](https://img.shields.io/badge/node.js-%3E%3D26-339933?logo=node.js)](https://nodejs.org/)
[![React 19](https://img.shields.io/badge/react-19-61dafb?logo=react)](https://react.dev/)
[![Vite 6](https://img.shields.io/badge/vite-6-646cff?logo=vite)](https://vitejs.dev/)
[![Express 4](https://img.shields.io/badge/express-4-000000?logo=express)](https://expressjs.com/)
[![SQLite](https://img.shields.io/badge/sqlite-better--sqlite3-07405e?logo=sqlite)](https://www.sqlite.org/)
[![MIT License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
![Tests 17/17](https://img.shields.io/badge/tests-17%2F17-passing-green)
![Build: passing](https://img.shields.io/badge/build-passing-brightgreen)

**Live links (configure after first Render deploy):**

```text
Live App (Render):        <!-- TODO: add live Render URL -->
API health check:         <!-- TODO: add https://<service>.onrender.com/api/health -->
Architecture diagram:     docs/architecture.drawio  (source) / docs/architecture.svg  (placeholder export)
Engineering friction log: docs/FRICTION_LOG.md
```

## ⚠️ Safety boundary

**ATERS is a production-oriented prototype, not a certified emergency-dispatch system.**
Do not use it to dispatch real ambulances or to store real patient information (PHI) until it has been security-reviewed, load-tested, integrated with verified fleet/location systems, and approved by the responsible emergency-service operator. The public intake form explicitly warns that it does not dispatch an ambulance. For a real emergency, contact your local emergency number. All hospital and fleet records in the demo seed are placeholders.

## What ATERS is

ATERS (Ambulance Tracking and Emergency Response System) is a role-scoped emergency-coordination prototype. It replaces a single unified dashboard with five dedicated portals—public, dispatcher, driver, hospital, and admin—each enforced by backend role and record-level ownership, synchronized within 5–10 seconds over Server-Sent Events (SSE) with an automatic 5-second polling fallback.

## Five role-based portals

| Portal | Route | Scope | Capabilities |
|--------|-------|-------|--------------|
| User / Public | `/` | Public, no account | Emergency intake with validation; generates a reference ID (`AT-…`) and a one-time cancellation PIN; status lookup by reference ID; public cancellation (ref ID + PIN) while `NEW`/`DISPATCHED`/`EN_ROUTE`; live service-health badge; demo disclaimer banner |
| Dispatcher Console | `/dispatch` | `admin`, `dispatcher` | Live KPI cards; priority incident queue (`needs_reassign` → severity → wait time); manual phone-in incident entry; smart dispatch drawer with atomic SQLite assignment (prevents double-assign); instant toast banners on user cancellation / driver exception; hospital-capacity quick view; live operations map |
| Driver Portal | `/driver` | `admin`, `dispatcher`, `driver` | Bound strictly to `users.assigned_ambulance_id`; mobile-first 44–48px touch targets; `Offline` ↔ `Available` shift toggle (locked mid-trip); active-assignment card; single step-progression button (`Acknowledge → En Route → Arrived on Scene → Transporting → Handover Complete`); driver cancel/exception flow with reason; 5-second GPS streaming; indoor route simulator |
| Hospital Portal | `/hospital` | `admin`, `dispatcher`, `hospital` | Bound to `users.assigned_hospital_id`; ER readiness toggle (`Available`/`Limited`/`Full – Diverting`/`Offline`); live-editable bed counts validated against totals; incoming-ambulances board with ETA; patient-handover acknowledgement |
| Admin Console | `/admin` | `admin` | System-health overview (DB, SSE connections, Maps key); staff & role CRUD with ambulance/hospital binding; ambulance fleet CRUD (`BLS`/`ALS`/`PTV`); hospital network CRUD; searchable, filterable, paginated append-only audit log with CSV/JSON export |

## Architecture summary

![ATERS Architecture](docs/architecture.svg)

*Diagram source: `docs/architecture.drawio`. Placeholder SVG exported here; replace with the official draw.io PNG export before publishing.*

Core flows, enforced server-side:

- **Auth & CSRF** — `HttpOnly`, `SameSite=Strict`, `Secure`-in-production session cookies (`__Host-aters_session` in production). Double-submit CSRF: a SameSite cookie holds the token and state-changing requests must echo it in `X-CSRF-Token`. Public intake and login are exempt and protected by rate limiting + origin checks instead.
- **Role & record-level guards** — Every staff route validates the session role (`admin`/`dispatcher`/`driver`/`hospital`); drivers are bound to `users.assigned_ambulance_id`, hospital staff to `users.assigned_hospital_id`.
- **State machines** — Incident: `NEW → DISPATCHED → EN_ROUTE → ON_SCENE → TRANSPORTING → COMPLETED`, with exits to `CANCELLED` (`NEW`/`DISPATCHED`/`EN_ROUTE`, user PIN or dispatcher) and back to `NEW` with `needs_reassign = 1` (`DISPATCHED`/`EN_ROUTE`, driver exception or dispatcher reassignment). Ambulance: `OFFLINE ↔ AVAILABLE → ASSIGNED → BUSY → AVAILABLE` (or `MAINTENANCE`).
- **Atomic dispatch** — Ambulance assignment wraps availability checks and mutation in a single SQLite transaction so two dispatchers cannot bind one unit to two incidents.
- **Real-time sync** — `GET /api/stream` SSE with role-scoped channels; every console falls back to automatic 5-second polling if the stream disconnects, keeping all portals synchronized within 5–10 seconds.
- **Routing & tracking** — Backend-cached Google Routes API (polyline, ETA, distance stored on the incident), recomputed only on dispatch assignment, significant off-route deviation, or every 30–60 s—never per 5 s viewer ping. Driver location streams every 5 s; the driver portal interpolates the ambulance marker smoothly between updates and offers an indoor route simulator.

## Tech stack

| Layer | Choice | Version |
|-------|--------|---------|
| Runtime | Node.js | `>=26.0.0` (`.nvmrc`: `26`) |
| Frontend | React + Vite + React Router | `19` / `6` / `7` |
| Backend | Express + better-sqlite3 | `4` / `11` |
| Styling | Tailwind-derived CSS (existing `src/index.css`) | — |
| Validation | zod | `3` |
| Passwords | bcryptjs | `2` |
| Tests | Node `node:test` | built-in |

## Repository structure

```
ATERS/
├── README.md
├── .env.example            # copy to .env; never commit real secrets
├── .nvmrc                  # Node 26
├── package.json            # scripts: dev, build, start, create-admin, test
├── render.yaml             # Render blueprint (two web services, SQLite disk)
├── tsconfig.json
├── vite.config.ts
├── index.html
├── scripts/
│   └── create-admin.js     # interactive first-admin bootstrap
├── server/
│   ├── index.js            # app bootstrap + listener
│   ├── app.js              # Express app, middleware, route namespaces
│   ├── db.js               # SQLite connection + WAL + idempotent migration runner
│   ├── middleware.js       # auth, roles, CSRF (double-submit), rate limiting, audit
│   ├── state.js            # incident / ambulance state machines
│   ├── sse.js              # Server-Sent Events hub (role-scoped)
│   ├── services/
│   │   └── route.js        # Google Routes API client + route cache + off-route check
│   ├── routes/
│   │   ├── auth.js         # /api/auth (login, me, logout, csrf-token)
│   │   ├── public.js       # /api/public (intake, lookup, cancellation)
│   │   ├── dispatch.js     # /api/dispatch (KPIs, queue, assign, status)
│   │   ├── driver.js       # /api/driver (shift, location, progression, exception)
│   │   ├── hospital.js     # /api/hospital (readiness, beds, incoming, handover)
│   │   ├── admin.js        # /api/admin (users, fleet, hospitals, audit, config)
│   │   └── maps.js         # /api/maps (route lookup, refresh)
│   ├── migrations/
│   │   ├── runner.js       # numbered, idempotent migration runner
│   │   ├── 001_init.sql    # base schema
│   │   └── 002_expand_schema.js  # columns + incident_events table
│   └── tests/
│       └── integration.test.mjs   # 17 integration tests
└── src/
    ├── main.tsx
    ├── App.tsx             # React Router + route guards + role-based redirect
    ├── api.ts              # fetch helper with CSRF cookie + credentials
    ├── contexts/AuthContext.tsx
    ├── hooks/useSSE.ts     # SSE + 5s polling fallback
    ├── hooks/useDriverLocation.ts # GPS streaming + simulator
    ├── utils/polyline.ts   # encoded-polyline decoder (mirrors server)
    ├── components/         # StatusPill, Layout, GoogleMap, GoogleMapsPlaceholder
    ├── pages/              # PublicPortal, DispatchConsole, DriverPortal, HospitalPortal, AdminConsole
    └── index.css           # ATERS v2.0 design system (navy #071523, red #ef3344)
```

## Quick start — local development

Prerequisites: Node.js 26 LTS (see `.nvmrc`), npm. Native build tools are only needed if a `better-sqlite3` prebuilt binary is unavailable for your platform.

```bash
# 1. Clone and install
npm install

# 2. Configure environment
cp .env.example .env
# edit .env — see the Environment Variables reference below

# 3. Run (Vite on :5173, proxies /api to the Express backend on :3000)
npm run dev

# 4. Create the first administrator (another terminal)
npm run create-admin
# then sign in via Staff login on the website

# 5. (Optional) load demo seed records
SEED_DEMO=true  # demo seed records are placeholders; replace before any pilot use
```

The database is created in `./data/aters.sqlite` by default; set `ATERS_DATA_DIR` to use another durable directory.

## Environment variables reference

| Variable | Required | Default | Purpose | Scope |
|----------|----------|---------|---------|-------|
| `NODE_ENV` | Yes | — | `development` or `production`; toggles secure cookie flags | server |
| `NODE_VERSION` | Yes | `26.15.1` | Node.js runtime version (security-patched; see `.nvmrc`) | server |
| `PORT` | No | `3000` | HTTP listen port | server |
| `ATERS_DATA_DIR` | No | `./data` | Persistent SQLite directory | server |
| `ATERS_ADMIN_NAME` | No* | — | Bootstrap admin name (only when no users exist) | server |
| `ATERS_ADMIN_EMAIL` | No* | — | Bootstrap admin email | server |
| `ATERS_ADMIN_PASSWORD` | No* | — | Bootstrap admin password (min 12 chars) | server |
| `SESSION_COOKIE_NAME` | No | `aters_session` / `__Host-aters_session` | Session cookie name | server |
| `SESSION_MAX_AGE_MS` | No | `28800000` (8 h) | Session cookie lifetime | server |
| `LOGIN_RATE_LIMIT_MAX` | No | `10` | Login attempts per window | server |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | No | `900000` (15 min) | Rate-limit window | server |
| `LOGIN_LOCKOUT_THRESHOLD` | No | `5` | Failed attempts before temporary lockout | server |
| `LOGIN_LOCKOUT_FOR_MS` | No | `900000` (15 min) | Lockout duration | server |
| `CSRF_COOKIE_NAME` | No | `aters_csrf` / `__Host-aters_csrf` | CSRF double-submit cookie name | server |
| `SEED_DEMO` | No | unset | Insert placeholder demo seed records | server |
| `GOOGLE_MAPS_API_KEY` | No | unset | Google Maps / Routes API key (server) | server |
| `GOOGLE_ROUTES_API_URL` | No | `https://routes.googleapis.com/directions/v2:computeRoutes` | Routes API endpoint | server |
| `VITE_GOOGLE_MAPS_API_KEY` | No | unset | Same key, exposed to the Vite frontend for the map component | client |
| `ROUTE_REFRESH_INTERVAL_S` | No | `60` | Route-cache staleness window (seconds) | server |
| `OFF_ROUTE_THRESHOLD_M` | No | `150` | Off-route deviation threshold (meters) | server |

\* Required only for non-interactive/CI admin bootstrap; `npm run create-admin` prompts interactively otherwise.

Never commit `.env` or `.env.local` — both are gitignored, along with `data/*.sqlite*`.

## API reference overview

All staff routes require a session cookie; state-changing requests also need `X-CSRF-Token`.

| Namespace | Endpoints | Auth | Roles |
|-----------|-----------|------|-------|
| `/api/health` | `GET` | no | — |
| `/api/auth` | `POST /login`, `GET /me`, `POST /logout`, `GET /csrf-token` | mixed | — / any staff |
| `/api/public` | `POST /incidents`, `GET /incidents/:ref`, `POST /incidents/:ref/cancel` | no | — |
| `/api/dispatch` | `GET /kpis`, `GET/POST /incidents`, `POST /incidents/:id/assign`, `PATCH /incidents/:id/status`, `GET /incidents/:id/timeline`, `GET /ambulances`, `GET /hospitals` | yes | admin, dispatcher |
| `/api/driver` | `GET /me`, `GET /assignment`, `PATCH /shift`, `POST /location`, `POST /progression`, `POST /cancel` | yes | driver (admin/dispatcher may also access) |
| `/api/hospital` | `GET /me`, `PATCH /readiness`, `PATCH /capacity`, `GET /incoming`, `POST /handover` | yes | hospital (admin/dispatcher may also access) |
| `/api/admin` | user/fleet/hospital CRUD, `GET/POST /audit`, `GET /audit/export`, `GET /health`, `PATCH /config` | yes | admin |
| `/api/maps` | `GET /route/:identifier`, `POST /route/:identifier/refresh` | mixed | public lookup / staff refresh |
| `/api/stream` | `GET` (SSE) | yes | all staff, role-scoped channels |

## Testing & build verification

```bash
npm run build     # tsc type-check + Vite production build
npm test          # Node node:test integration suite: 17/17 pass
```

Tests cover auth scoping, incident state transitions, double-assign protection, public cancellation (ref ID + PIN), driver exception and progression, SSE connection, driver GPS location validation, and the maps route endpoint (404 for unknown, 401 without auth). The login rate limit is `LOGIN_RATE_LIMIT_MAX`-configurable (default 10); the test script raises it to 100 to avoid cross-test window exhaustion.

## Deployment (Render)

**Single service** — set in the Render Dashboard: `NODE_ENV=production`, `PORT=3000`, `ATERS_DATA_DIR` (mounted on a persistent disk), plus the env vars above. Build command: `npm ci && npm run build`; start command: `npm start`.

**`render.yaml` Blueprint** — committed to the repo; defines two web services (API + frontend), a persistent disk for `ATERS_DATA_DIR`, health-check paths, and the Google Maps env vars. Set the `*-API_KEY` values (`sync: false`) in the Render Dashboard after creating the blueprint.

**Google Cloud Console** — create an API key with the Routes API enabled, then restrict it by HTTP referrer to your Render domain so the key cannot be reused elsewhere. The frontend key (`VITE_GOOGLE_MAPS_API_KEY`) is baked in at Vite build time.

SQLite persistence note: `ATERS_DATA_DIR` must point to a Render persistent disk; ephemeral filesystem writes are lost on redeploy. SQLite is suitable for a small controlled pilot, not a high-availability multi-region service.

## Engineering notes & contributing

- Engineering friction log: `docs/FRICTION_LOG.md` — day-1-to-ship snags and how we resolved them.
- Stacked-branch PR workflow: PRs are merged into `main` one at a time in dependency order (`chore/stack…` → `feat/5-role-api…` → `feat/5-portal-ui…` → `feat/google-maps…` → this docs PR). Each branch is reviewed and merged separately; no direct pushes to `main`.
- Commit style: conventional commits (`feat(…):`, `chore(…):`, `fix(…):`).
- Merge policy: merge-commit (no squash) so each PR's authorship and context are preserved.
- License: this repository is intended for release under the MIT License — add `LICENSE` (MIT) before any public release. Placeholder check only; no license file is committed yet.
