# audit-ui

React + TypeScript + Vite console for financial reconciliation, invariant status, sale lineage tracing, settlement batch retry, ledger balances, and stuck-state alerts.

## API Dependencies

- `audit-monitor-service` via `/api/audit/*` (proxied by Caddy in Compose UI profile or Vite dev server locally)
- `settlement-service` via `/api/settlement/*`

## Local Commands

```bash
pnpm --filter audit-ui run dev
pnpm --filter audit-ui run lint
pnpm --filter audit-ui run typecheck
pnpm --filter audit-ui run build
```
