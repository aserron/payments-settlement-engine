# Engineering & Coding Standards

All services in `payments-settlement-engine` are built as autonomous microservices following **DDD + Screaming Architecture + Hexagonal (Ports & Adapters)**, with strict **Database-per-Service** isolation.

## 1. Architecture & Bounded Contexts

- **Screaming + Hexagonal Layout**: Organize top-level code by business capability (e.g., `ledger/`, `settlement/`, `quoting/`, `reconciliation/`) rather than technical layer, separating:
  - `domain/`: Pure entities, value objects, domain services, domain events, and outbound port interfaces. Zero framework imports.
  - `application/`: Inbound use-case interfaces, orchestration services, and transaction/idempotency boundaries.
  - `infrastructure/`: Inbound adapters (REST controllers, gRPC servers, RabbitMQ consumers, schedulers) and outbound adapters (SQL repositories, HTTP/gRPC clients, outbox publishers).
- **`MODULE.md` per Bounded Context**: Every service and major module must contain a `MODULE.md` documenting:
  - Business responsibility and ubiquitous language terms owned.
  - Financial and operational invariants enforced.
  - Inbound/outbound contracts (REST, gRPC, RabbitMQ topics/queues).
  - Local run, lint, and test commands.
- **Interfaces & Contracts First**:
  - Define explicit interfaces for all ports and external boundaries (`proto/` for gRPC, OpenAPI/JSON schemas for REST, typed event schemas for RabbitMQ).
- **Advanced Patterns**:
  - Use **Inversion of Control (IoC) / Dependency Injection** so domain and application layers depend only on abstractions.
  - Use **Interceptors / Middleware** for cross-cutting concerns: OpenTelemetry trace propagation, structured JSON logging, request correlation, idempotency guards, deadlines, retries, and circuit breakers.

## 2. Testing & TDD (Source of Truth)

- **TDD-First**: Write failing tests that encode the business rule or invariant before implementing the production code.
- **Deterministic Tests**: Seeded RNGs, fixed clocks (`Clock` / time injection), mocked HTTP transports (`httpx.MockTransport`), and isolated test databases/containers—never flaky sleeps.
- **Test Pyramid**:
  - Fast unit tests for domain invariants (exact `int64` minor-unit math, banker's rounding, double-entry zero-sum checks, state machines).
  - Contract tests across REST, gRPC, and RabbitMQ schemas.
  - Integration & ground-truth reconciliation tests under concurrency.

## 3. Language-Specific Standards & Tooling

Set up linters, formatters, and type checkers early in each service and run them before every commit:

| Stack | Style & Linter | Type Safety & Docs | Test Runner |
|---|---|---|---|
| **Java** | Checkstyle / Spotless (Google Java Style) | Strong typing + Javadoc on public APIs & ports | JUnit 5 / Maven (`mvn test`) |
| **Go** | `gofmt` + `golangci-lint` + `go vet` | Explicit interfaces + Go doc comments | `go test -race ./...` |
| **Python 3.12+** | `ruff check` + `ruff format` | `mypy --strict` / `pyright` + type hints & docstrings | `pytest` |
| **Node.js / TypeScript / React** | `eslint` + `prettier` | `tsc --noEmit` (`strict: true`) + TSDoc/JSDoc | `vitest` / `playwright` |

## 4. Inline Documentation & Typing

- **Typed everywhere**: No untyped Python functions, no implicit `any` in TypeScript.
- **Inline docs**: Document *why* (invariants, edge cases, rounding rules, concurrency guarantees) and provide clear usage/contract docstrings (Javadoc, Python docstrings, JSDoc/TSDoc) on public interfaces, ports, and configuration.

## 5. Cross-Platform Deterministic Scripts

- Every recurring task (bootstrap, proto generation, lint, test, build, Docker up/down, simulation runs) must be scripted deterministically.
- Provide **cross-platform support for Windows (`pwsh` / `.ps1`) and Linux/macOS (`bash` / `.sh`)**—or unified cross-platform task runners—avoiding OS-specific assumptions in paths, line endings, or environment variables.
