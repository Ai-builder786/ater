# docs

Engineering documentation for **ATERS**, kept alongside the stacked PRs that delivered the system:

- **`../README.md`** — Root project README (badges, portals, architecture, local setup, env vars, API reference, testing, Render deployment, contributing).
- **`FRICTION_LOG.md`** — Day-1-to-ship engineering friction log (`FL-01` … `FL-10`).
- **`architecture.drawio`** — Editable architecture diagram source (draw.io XML).
- **`architecture.png`** — Exported architecture diagram embedded in the root README.

## Stacked PR History (`main`)

1. `chore/stack-migrations-and-health` — Node 26 baseline, numbered SQLite migrations, health check, CSRF, login lockout
2. `feat/5-role-api-and-cancellations` — Role-scoped APIs, state machines, atomic dispatch, PIN cancellations, SSE
3. `feat/5-portal-ui-and-navigation` — Five React Router portals with SSE and 5s polling fallback
4. `feat/google-maps-live-tracking-and-render` — Google Maps, cached Routes API, 5s GPS streaming, simulator, Render config
5. `docs/readme-friction-log-and-architecture` — Root README, friction log, architecture diagram, MIT license, docs index
