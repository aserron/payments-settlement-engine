# simulator-ui

React + TypeScript + Vite console for launching seeded adversarial traffic presets, streaming live SSE run telemetry, triggering settlement netting and FX faults, and verifying exact minor-unit ground-truth parity.

## API Dependencies

- `traffic-simulator` via `/api/sim/*` (SSE flush enabled via Caddy `flush_interval -1`)

## Local Commands

```bash
pnpm --filter simulator-ui run dev
pnpm --filter simulator-ui run lint
pnpm --filter simulator-ui run typecheck
pnpm --filter simulator-ui run build
```
