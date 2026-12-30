<div align="center">

# ATERS — Ambulance Tracking & Emergency Response System

**Role-scoped emergency coordination platform with real-time dispatch, atomic unit locking, live GPS tracking, and cached shortest-route ETA.**

[![Node.js 26.15.1 LTS](https://img.shields.io/badge/Node.js-26.15.1%20LTS-339933?style=flat&logo=node.js&logoColor=white)](https://nodejs.org/)
[![React 19](https://img.shields.io/badge/React-19-20232A?style=flat&logo=react&logoColor=61DAFB)](https://react.dev/)
[![Vite 6](https://img.shields.io/badge/Vite-6-646CFF?style=flat&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Express 4](https://img.shields.io/badge/Express-4-000000?style=flat&logo=express&logoColor=white)](https://expressjs.com/)
[![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?style=flat&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Tests](https://img.shields.io/badge/Tests-17%2F17%20Passing-2EA44F?style=flat)](#testing--verification)
[![Build](https://img.shields.io/badge/Build-Passing-2EA44F?style=flat)](#testing--verification)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat)](LICENSE)

</div>

---

## Live Links & Project Resources

| Resource | Link / Location | Status |
| :--- | :--- | :--- |
| **Live Web Application (Render)** | `[Add Live Render URL here](https://your-ater-app.onrender.com)` | _Pending deploy_ |
| **API Health Endpoint** | `[Add Health Check URL here](https://your-ater-app.onrender.com/api/health)` | _Pending deploy_ |
| **Architecture Diagram** | [`docs/architecture.png`](docs/architecture.png) · Editable source: [`docs/architecture.drawio`](docs/architecture.drawio) | Ready |
| **Engineering Friction Log** | [`docs/FRICTION_LOG.md`](docs/FRICTION_LOG.md) | Ready |
| **Repository** | [`github.com/Ai-builder786/ater`](https://github.com/Ai-builder786/ater) | Active |

> [!WARNING]
> **Safety Boundary — Prototype Only**
> ATERS is a production-oriented engineering prototype, **not** a certified emergency-dispatch system. Do not use it to dispatch real ambulances or store real patient information (PHI) until it undergoes independent security auditing, load testing, verified GPS/EMS hardware integration, and regulatory approval. The public intake form explicitly warns users that it does not dispatch real ambulances. All seeded hospitals and ambulances are placeholder records.

---

## Overview

ATERS coordinates emergency incident intake, ambulance dispatch, live vehicle tracking, hospital bed readiness, and immutable audit logging across **five dedicated role-scoped portals**.

Instead of exposing a single monolithic dashboard, every user role receives a dedicated UI layout, strict backend route namespace, and record-level ownership enforcement—synchronized in real time over **Server-Sent Events (SSE)** with an automatic **5-second polling fallback**.

### Core Engineering Highlights
* **5 Role-Scoped Portals:** Dedicated routes and access boundaries for Public Users, Dispatchers, Drivers, Hospital Staff, and Administrators.
* **Race-Condition-Free Dispatch:** Ambulance assignment runs inside an atomic SQLite transaction so two concurrent dispatchers cannot double-assign the same vehicle.
* **Server-Enforced State Machines:** Invalid status jumps are rejected at the API layer across both incidents and ambulances.
* **Coordinated 5-Second Live Tracking:** Driver GPS streams every 5 seconds with smooth client-side marker interpolation and an indoor **Route Simulator** for demos.
* **Quota-Safe Route Caching:** Google Routes API calls are throttled (dispatch, >150 m off-route deviation, or >60 s staleness) and cached in SQLite so all portals share one synchronized polyline and ETA.
* **Security Hygiene:** `HttpOnly` / `SameSite=Strict` session cookies, double-submit CSRF validation, login rate limiting + temporary account lockout (`423 Locked`), hashed one-time public Cancellation PINs, and strictly append-only audit logs.

---

## Role-Based Portals

| Portal | Route | Allowed Roles | Ownership Scope | Core Capabilities |
| :--- | :--- | :--- | :--- | :--- |
| **User / Public** | `/` | Public (no login) | Single incident via Reference ID | Live `/api/health` badge, validated emergency intake, one-time Cancellation PIN receipt, Reference ID status tracker with live ETA/map, public cancellation (`NEW` / `DISPATCHED` / `EN_ROUTE`), safety disclaimer |
| **Dispatcher Console** | `/dispatch` | `dispatcher`, `admin` | All active incidents, fleet, hospitals | Live KPIs, priority queue (`needs_reassign` first → severity → wait time), phone-in entry, atomic smart dispatch drawer, live operations map with stale GPS badges (`>120 s`), instant cancellation/exception toasts, hospital capacity quick view |
| **Driver Portal (PWA)** | `/driver` | `driver`, `dispatcher`, `admin` | Strictly bound to `users.assigned_ambulance_id` | Mobile-first 44–48 px touch targets, `Offline` ↔ `Available` shift toggle (locked mid-trip), active assignment card, single step-progression button, cancel/exception modal with reason, 5 s GPS streaming + indoor Route Simulator |
| **Hospital Portal** | `/hospital` | `hospital`, `dispatcher`, `admin` | Strictly bound to `users.assigned_hospital_id` | ER readiness toggle (`Available` / `Limited` / `Full – Diverting` / `Offline`), live ER/ICU/general bed editors validated against totals, incoming ambulances board with synced ETA, patient handover acknowledgement |
| **Admin Console** | `/admin` | `admin` | Global governance | System health overview (DB, SSE connections, Maps config), staff/role CRUD & unit/hospital bindings, ambulance fleet CRUD (`BLS` / `ALS` / `PTV`), hospital network CRUD, searchable/paginated audit log with CSV/JSON export |

---

## System Architecture

![ATERS System Architecture](docs/architecture.png)

*Editable diagram source: [`docs/architecture.drawio`](docs/architecture.drawio)*

### Server-Enforced State Machines
* **Incident Lifecycle:**
  `NEW` → `DISPATCHED` → `EN_ROUTE` → `ON_SCENE` → `TRANSPORTING` → `COMPLETED`
  * *Public / Dispatcher Cancellation:* `NEW | DISPATCHED | EN_ROUTE` → `CANCELLED` (frees ambulance to `AVAILABLE`, alerts all stakeholders, writes audit entry)
  * *Driver Exception / Reassignment:* `DISPATCHED | EN_ROUTE` → `NEW` with `needs_reassign = 1` (pins incident to top of Dispatcher queue)
* **Ambulance Lifecycle:**
  `OFFLINE` ↔ `AVAILABLE` → `ASSIGNED` → `BUSY` → `AVAILABLE` *(or `MAINTENANCE`)*

### Synchronized Tracking & Route Caching
1. **Position Pings (5 s):** The Driver portal streams `{ lat, lng, heading, speed, timestamp }` via `POST /api/driver/location`.
2. **Broadcast + Fallback:** Updates push immediately over `GET /api/stream` (role-scoped SSE); if a proxy or network interrupts the stream, clients seamlessly fall back to 5-second polling.
3. **Throttled Route Computation:** `server/services/route.js` calls the Google Routes API only on **dispatch assignment**, **off-route deviation (`> OFF_ROUTE_THRESHOLD_M`, default 150 m)**, or **staleness (`> ROUTE_REFRESH_INTERVAL_S`, default 60 s)**. The encoded polyline, ETA, and distance are cached in SQLite and served via `GET /api/maps/route/:identifier` to every viewer.
4. **Graceful Degradation:** Without `VITE_GOOGLE_MAPS_API_KEY` / `GOOGLE_MAPS_API_KEY`, map views render a clean status fallback card without breaking builds or workflows.

---

## Tech Stack

| Layer | Technology | Version |
| :--- | :--- | :--- |
| **Runtime** | Node.js LTS | `>=26.0.0` (`.nvmrc`: `26.15.1`) |
| **Frontend** | React + TypeScript + Vite + React Router | `React 19` · `Vite 6` · `React Router 7` |
| **Maps** | `@vis.gl/react-google-maps` + Google Routes API | Latest stable |
| **Backend** | Express.js | `Express 4` |
| **Database** | SQLite (`better-sqlite3`, WAL mode, numbered migrations) | `better-sqlite3 11` |
| **Validation & Security** | Zod, bcryptjs, Double-Submit CSRF, HttpOnly Sessions | `Zod 3` · `bcryptjs 2` |
| **Testing** | Node built-in test runner (`node:test`) | 17 integration tests |

---

## Repository Structure

```text
ATERS/
├── README.md
├── LICENSE                        # MIT License
├── .env.example                   # Environment variable template (never commit .env)
├── .nvmrc                         # Node 26.15.1 LTS
├── package.json                   # Scripts: dev, build, start, create-admin, test
├── render.yaml                    # Render deployment blueprint
├── tsconfig.json
├── vite.config.ts
├── index.html
├── docs/
│   ├── README.md                  # Documentation index
│   ├── FRICTION_LOG.md            # Chronological engineering log (FL-01 to FL-10)
│   ├── architecture.drawio        # Editable architecture diagram source
│   └── architecture.png           # Exported architecture diagram for README
├── scripts/
│   └── create-admin.js            # Interactive CLI to bootstrap the first admin
├── server/
│   ├── index.js                   # Server bootstrap & HTTP listener
│   ├── app.js                     # Express setup, middleware & route mounting
│   ├── db.js                      # SQLite connection, WAL mode & migration hook
│   ├── middleware.js              # Auth, role/ownership guards, CSRF, lockout, audit
│   ├── state.js                   # Incident & ambulance state machine validators
│   ├── sse.js                     # Role-scoped Server-Sent Events hub
│   ├── migrations/
│   │   ├── runner.js              # Idempotent numbered migration runner
│   │   ├── 001_init.sql           # Base tables
│   │   └── 002_expand_schema.js   # Role bindings, route cache & incident_events
│   ├── services/
│   │   └── route.js               # Google Routes API client, cache & off-route check
│   ├── routes/
│   │   ├── auth.js                # /api/auth
│   │   ├── public.js              # /api/public
│   │   ├── dispatch.js            # /api/dispatch
│   │   ├── driver.js              # /api/driver
│   │   ├── hospital.js            # /api/hospital
│   │   ├── admin.js               # /api/admin
│   │   └── maps.js                # /api/maps
│   └── tests/
│       └── integration.test.mjs   # End-to-end API & concurrency tests (17/17)
└── src/
    ├── main.tsx
    ├── App.tsx                    # React Router, route guards & role redirects
    ├── api.ts                     # Fetch wrapper with CSRF header & credentials
    ├── index.css                  # ATERS v2.0 UI design system
    ├── contexts/
    │   └── AuthContext.tsx
    ├── hooks/
    │   ├── useSSE.ts              # SSE client with automatic 5s polling fallback
    │   └── useDriverLocation.ts   # 5s Geolocation stream + indoor Route Simulator
    ├── utils/
    │   └── polyline.ts            # Encoded polyline decoder
    ├── components/                # Layout, StatusPill, GoogleMap, GoogleMapsPlaceholder
    └── pages/                     # PublicPortal, DispatchConsole, DriverPortal, HospitalPortal, AdminConsole
```

---

## Local Development Setup

### Prerequisites
* **Node.js `26.15.1` LTS** (or `>=26.0.0` — run `nvm use` to read `.nvmrc`)
* **npm**
* Native C++ build tools (`build-essential` on Ubuntu/WSL, Xcode CLI on macOS, or VS Build Tools on Windows) **only** if a prebuilt binary for `better-sqlite3` is unavailable for your platform
* *(Optional)* A **Google Maps API Key** with **Maps JavaScript API** and **Routes API** enabled (the app runs with a clean fallback UI if omitted)

### 1. Clone & Install
```bash
git clone [https://github.com/Ai-builder786/ater.git](https://github.com/Ai-builder786/ater.git) ATERS
cd ATERS
npm install
```

### 2. Configure Environment Variables
```bash
cp .env.example .env
```
Open `.env` and fill in `GOOGLE_MAPS_API_KEY` and `VITE_GOOGLE_MAPS_API_KEY` if you want live Google Maps locally. Leave them blank to test with the fallback UI.

### 3. Start the Development Servers
```bash
npm run dev
```
* **Frontend (Vite):** `http://localhost:5173` (proxies `/api` requests automatically)
* **Backend (Express):** `http://localhost:3000`
* **SQLite Database:** Created automatically with migrations at `./data/aters.sqlite` (override via `ATERS_DATA_DIR`).

To include placeholder demo hospitals and ambulances on startup:
```bash
SEED_DEMO=true npm run dev
```

### 4. Bootstrap the First Administrator
In a **second terminal**, create your initial admin account (requires a password of at least 12 characters):
```bash
npm run create-admin
```
Sign in via **Staff login** at `http://localhost:5173`, then use `/admin` to create test accounts for a **Dispatcher**, **Driver** (bound to an ambulance unit), and **Hospital** staff user (bound to a hospital).

### 5. Local Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```
Express serves both the compiled React bundle and `/api/*` from the same origin at `http://localhost:3000`.

---

## Environment Variables Reference

Never commit `.env`, `.env.local`, or `data/*.sqlite*` (all are gitignored).

| Variable | Required | Default | Scope | Description |
| :--- | :---: | :--- | :---: | :--- |
| `NODE_ENV` | Yes | `development` | Server | `development` or `production` (enables `Secure` cookies & static serving) |
| `NODE_VERSION` | Yes (Render) | `26.15.1` | Server | Runtime version pinned in `.nvmrc` |
| `PORT` | No | `3000` | Server | HTTP listen port |
| `ATERS_DATA_DIR` | No | `./data` | Server | Directory storing `aters.sqlite` (mount persistent disk here in prod) |
| `ATERS_ADMIN_NAME` | No\* | — | Server | Non-interactive admin bootstrap name (only when user table is empty) |
| `ATERS_ADMIN_EMAIL` | No\* | — | Server | Non-interactive admin bootstrap email |
| `ATERS_ADMIN_PASSWORD` | No\* | — | Server | Non-interactive admin bootstrap password (min 12 chars) |
| `SESSION_COOKIE_NAME` | No | `aters_session` | Server | Cookie name (`__Host-aters_session` in prod) |
| `SESSION_MAX_AGE_MS` | No | `28800000` (8 h) | Server | Session lifetime |
| `CSRF_COOKIE_NAME` | No | `aters_csrf` | Server | Double-submit CSRF cookie name (`__Host-aters_csrf` in prod) |
| `LOGIN_RATE_LIMIT_MAX` | No | `10` | Server | Max login attempts per rate-limit window (`100` in `npm test`) |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | No | `900000` (15 m) | Server | Login rate-limit window |
| `LOGIN_LOCKOUT_THRESHOLD` | No | `5` | Server | Consecutive failed logins before `423 Locked` |
| `LOGIN_LOCKOUT_FOR_MS` | No | `900000` (15 m) | Server | Account lockout duration |
| `SEED_DEMO` | No | unset | Server | Set `true` to insert placeholder demo hospitals and ambulances |
| `GOOGLE_MAPS_API_KEY` | No | unset | Server | Server-side key for Google Routes API (no referrer restriction) |
| `GOOGLE_ROUTES_API_URL` | No | Google Routes v2 URL | Server | Routes API endpoint override |
| `VITE_GOOGLE_MAPS_API_KEY` | No | unset | Client | Browser key for `@vis.gl/react-google-maps` (baked at Vite build time) |
| `ROUTE_REFRESH_INTERVAL_S` | No | `60` | Server | Minimum seconds between periodic route recomputations |
| `OFF_ROUTE_THRESHOLD_M` | No | `150` | Server | Off-route deviation distance (meters) triggering route refresh |

*\*Only needed for non-interactive/CI bootstrap; use `npm run create-admin` locally.*

---

## API Reference Overview

All staff endpoints require a valid session cookie; all state-changing staff requests (`POST`, `PATCH`, `PUT`, `DELETE`) also require the `X-CSRF-Token` header obtained from `GET /api/auth/csrf-token`.

| Namespace | Key Endpoints | Auth | Allowed Roles |
| :--- | :--- | :---: | :--- |
| `/api/health` | `GET /api/health` (verifies SQLite connectivity: `200`/`503`) | Public | — |
| `/api/auth` | `POST /login`, `GET /me`, `POST /logout`, `GET /csrf-token` | Mixed | Public login / Any staff |
| `/api/public` | `POST /incidents`, `GET /incidents/:ref`, `POST /incidents/:ref/cancel` | Public | — |
| `/api/dispatch` | `GET /kpis`, `GET/POST /incidents`, `POST /incidents/:id/assign`, `PATCH /incidents/:id/status`, `GET /incidents/:id/timeline`, `GET /ambulances`, `GET /hospitals` | Session + CSRF | `dispatcher`, `admin` |
| `/api/driver` | `GET /me`, `GET /assignment`, `PATCH /shift`, `POST /location`, `POST /progression`, `POST /cancel` | Session + CSRF | `driver` *(bound unit)*, `dispatcher`, `admin` |
| `/api/hospital` | `GET /me`, `PATCH /readiness`, `PATCH /capacity`, `GET /incoming`, `POST /handover` | Session + CSRF | `hospital` *(bound facility)*, `dispatcher`, `admin` |
| `/api/admin` | Staff/Fleet/Hospital CRUD, `GET /audit`, `GET /audit/export`, `GET /health`, `PATCH /config` | Session + CSRF | `admin` |
| `/api/maps` | `GET /route/:identifier` (cached), `POST /route/:identifier/refresh` | Mixed | Public read / Staff refresh |
| `/api/stream` | `GET /api/stream` (role-scoped SSE) | Session | All authenticated staff |

---

## Testing & Verification

Run the TypeScript check, Vite production bundle, and full integration suite:

```bash
npm run build     # tsc -b && vite build (0 TypeScript errors)
npm test          # 17/17 integration tests passing
```

**Covered by `server/tests/integration.test.mjs`:**
* Role & record-level auth scoping across all 5 namespaces
* Incident & ambulance state machine validation
* Atomic dispatch locking (double-assign concurrency protection)
* Public incident creation, lookup, and one-time Cancellation PIN verification
* Driver shift lock, step progression, exception/reassignment flow, and GPS coordinate validation
* SSE stream connection and maps route caching/auth checks

### 5-Minute End-to-End Demo Walkthrough
1. **Public (`/`):** Submit a test request and save both the **Reference ID** and one-time **Cancellation PIN**.
2. **Dispatcher (`/dispatch`):** Assign an `Available` ambulance and receiving hospital from the Smart Dispatch drawer.
3. **Driver (`/driver`):** Toggle **Route Simulator** on to stream simulated coordinates along the polyline every 5 seconds, then advance through `Acknowledge → En Route`.
4. **Hospital (`/hospital`):** Verify the incoming ambulance + live ETA appears and adjust ER/ICU bed availability.
5. **Cancellation & Audit:** Cancel the request on `/` with the Reference ID + PIN, confirm the ambulance immediately returns to `Available`, and verify every event inside `/admin` → **Audit log**.

---

## Deployment (Render + Google Cloud)

### Render Setup
* **Option A — Single Web Service (Recommended for small demos):** Point Render at `main`, set Build Command to `npm ci && npm run build` and Start Command to `npm start`, and configure the environment variables in Render → **Environment**.
* **Option B — Blueprint (`render.yaml`):** Apply the committed `render.yaml` if you want managed multi-service provisioning with health checks and a Persistent Disk.
* **SQLite Persistence:** Without a **Persistent Disk** mounted at `ATERS_DATA_DIR`, restarts and redeploys reset `aters.sqlite`. Attach a Persistent Disk for durable storage, or re-run `npm run create-admin` in Render Shell after fresh demo restarts.
* **Build-Time Frontend Keys:** `VITE_GOOGLE_MAPS_API_KEY` is bundled by Vite during `npm run build`—trigger a rebuild whenever you add or rotate it.

### Google Cloud Console Restrictions
1. Enable **Maps JavaScript API** and **Routes API**.
2. Restrict the browser key (`VITE_GOOGLE_MAPS_API_KEY`) by **HTTP referrer**:
   * `https://<your-render-service>.onrender.com/*`
   * `http://localhost:5173/*`
3. Keep the server-side key (`GOOGLE_MAPS_API_KEY`) restricted by **API only** (Routes API) without website referrer restrictions so backend requests from Render are not blocked.

---

## Known Limitations & Roadmap

* **Database Scaling:** SQLite (`better-sqlite3`) fits local dev and controlled single-node pilots; multi-region HA production requires migrating to PostgreSQL with connection pooling and failover.
* **Identity & Notifications:** MFA/SSO, email password resets, staff invite flows, and SMS/push gateways (Twilio/FCM) are out of scope for v2.0.
* **Telemetry:** Coordinates currently come from browser geolocation or the indoor simulator rather than authenticated fleet GPS hardware with anti-spoofing validation.

---

## Engineering Log, Contributing & License

* **Friction Log:** See [`docs/FRICTION_LOG.md`](docs/FRICTION_LOG.md) for chronological technical issues (`FL-01` through `FL-10`) encountered during development and how each was resolved.
* **Branch & PR Workflow:** All work lands via feature branches using conventional commits (`feat(…):`, `chore(…):`, `fix(…):`, `docs(…):`) and standard merge commits (no direct pushes to `main`).
* **License:** Released under the **MIT License** — see [`LICENSE`](LICENSE).
