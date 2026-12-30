# docs

Engineering documentation for ATERS, kept alongside the stacked PRs that
delivered the system:

- `README.md` — root project README (badges, portals, architecture, setup,
  env vars, API reference, testing, Render deployment, contributing).
- `FRICTION_LOG.md` — day-1-to-ship engineering friction log (FL-01 … FL-10).
- `architecture.drawio` — architecture diagram source.
- `architecture.png` — exported diagram (placeholder; not committed yet).
  Export from `architecture.drawio` and commit alongside the root README.

Docs relate to the stacked PRs merged into `main` in order:

1. `chore/stack-migrations-and-health` — stack, migrations, health, CSRF, lockout
2. `feat/5-role-api-and-cancellations` — role-scoped APIs, state machines, SSE
3. `feat/5-portal-ui-and-navigation` — five React Router portals
4. `feat/google-maps-live-tracking-and-render` — maps, GPS streaming, simulator
5. `docs/readme-friction-log-and-architecture` — this documentation (current)
