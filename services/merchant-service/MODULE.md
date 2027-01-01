# merchant-service

Authoritative merchant registry microservice owning onboarding, bulk seeding, blended fee schedules, minimum payout thresholds, and operational status gates (`ACTIVE`, `SUSPENDED`, `PAYOUT_HOLD`).

## Bounded Context & Ubiquitous Language

- **Merchant**: Commercial counterparty onboarded with a settlement currency (ISO 4217 uppercase 3-letter code), blended fee schedule (`fee_bps` + `fixed_fee_minor`), minimum payout threshold (`min_payout_minor`), and operational status.
- **MerchantStatus**:
  - `ACTIVE`: Accepts sales and is eligible for batch settlement payouts.
  - `SUSPENDED`: Rejected immediately on sale ingestion by `settlement-service`.
  - `PAYOUT_HOLD`: Continues accepting sales into `MERCHANT_PAYABLE` but excluded from outbound batches.
- **Blended Fee Schedule**: `fee_bps` (integer `0..10000`, where `100 bps = 1%`) plus `fixed_fee_minor` (non-negative `int64` minor units).
- **Minimum Payout Threshold**: `min_payout_minor` (non-negative `int64` minor units); balances below roll over automatically.

## Invariants

- ISO 4217 currency validation against `Intl.supportedValuesOf('currency')` (strict uppercase 3-letter codes).
- Non-negative exact safe-integer amounts for `fixed_fee_minor` and `min_payout_minor`.
- `fee_bps` bounded to integers in `[0, 10000]`.
- Rule updates (`PATCH /v1/merchants/{id}/rules`) are prospective only and never retroactively modify historical records.
- Bulk onboarding (`POST /v1/merchants/bulk`) is strictly atomic: any intra-batch duplicate or existing ID conflict rolls back the entire batch (`409 Conflict`).
- Status transitions are appended to `merchant_status_history` atomically with `merchants.status` updates.
- All HTTP `4xx`/`5xx` error payloads follow RFC 9457 Problem Details (`application/problem+json`).

## Architecture (DDD + Hexagonal)

```text
src/
├── app.module.ts
├── main.ts
└── merchants/
    ├── domain/          # Pure entities, value objects, domain errors, and port interfaces
    ├── application/     # Use-case interfaces and orchestration service (zero framework imports)
    └── infrastructure/
        ├── http/        # NestJS controllers, DTO validators, RFC 9457 filter, logging interceptor
        └── persistence/ # SQLite WAL adapter (node:sqlite DatabaseSync)
```

## Persistence (SQLite WAL)

Uses Node.js 22 built-in `node:sqlite` (`DatabaseSync`) with zero native C++ addon builds. On startup the adapter enforces:

- `PRAGMA journal_mode = WAL;`
- `PRAGMA busy_timeout = 5000;`
- `PRAGMA foreign_keys = ON;`

Docker Compose mounts a dedicated named volume `merchant_sqlite_data:/data` with `DATABASE_PATH=/data/merchants.db`.

## Contracts

- OpenAPI 3.1 contract: [contracts/merchant.openapi.yaml](../../contracts/merchant.openapi.yaml)
- Common RFC 9457 schema: [contracts/common/problem-details.yaml](../../contracts/common/problem-details.yaml)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/v1/merchants` | Onboard a new merchant (`201`/`400`/`409`/`422`) |
| `POST` | `/v1/merchants/bulk` | Bulk-seed merchants atomically (`201`/`400`/`409`/`422`) |
| `GET` | `/v1/merchants` | Cursor-paginated list with optional `status` filter (`200`/`400`) |
| `GET` | `/v1/merchants/{id}` | Retrieve merchant profile (`200`/`404`) |
| `PATCH` | `/v1/merchants/{id}/rules` | Update fee schedule and payout threshold (`200`/`404`/`422`) |
| `PATCH` | `/v1/merchants/{id}/status` | Transition status (`ACTIVE`/`SUSPENDED`/`PAYOUT_HOLD`) (`200`/`404`/`422`) |
| `GET` | `/health` | Service liveness and SQLite connectivity probe (`200`/`503`) |

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8081` | HTTP listen port |
| `DATABASE_PATH` | `./data/merchants.db` | SQLite database file path (or `:memory:`) |

## Local Commands

```bash
pnpm --filter @pse/merchant-service lint
pnpm --filter @pse/merchant-service typecheck
pnpm --filter @pse/merchant-service test
pnpm --filter @pse/merchant-service build
pnpm --filter @pse/merchant-service start
```
