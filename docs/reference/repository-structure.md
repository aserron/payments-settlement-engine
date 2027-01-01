# Monorepo Folder Structure

`payments-settlement-engine` uses a polyglot monorepo layout organized by bounded context, shared contracts, frontend applications, and infrastructure. Each service owns its own build configuration, tests, and data store (see [ADR-0001](../adr/0001-polyglot-microservices-and-data-isolation.md)).

## Top-Level Layout

```text
payments-settlement-engine/
├── .github/                  # PR template and GitHub Actions CI workflows
├── apps/                     # Frontend web applications (pnpm workspace)
│   ├── audit-ui/             #   React + TypeScript + Vite audit & reconciliation UI (PSE-017)
│   └── simulator-ui/         #   React + TypeScript + Vite traffic simulator UI (PSE-018)
├── contracts/                # Shared API and error schemas (OpenAPI 3.1 + RFC 9457)
│   └── common/               #   Common schemas (problem-details.yaml) (PSE-004)
├── docs/                     # Architecture, domain specs, ADRs, guides, and references
│   ├── adr/                  #   Architecture Decision Records
│   ├── guides/               #   How-to guides
│   └── reference/            #   Technical reference docs
├── infra/                    # Local & CI infrastructure definitions
│   ├── docker-compose.yml    #   PostgreSQL 17, Redis 7, services, and UI profile (PSE-005)
│   ├── gateway/              #   Caddy reverse proxy configuration (PSE-005, PSE-019)
│   └── postgres/
│       └── init/             #   Database role & schema bootstrap SQL (01-roles.sql)
├── packages/                 # Shared internal packages (pnpm workspace)
│   └── shared-types/         #   Generated/shared TypeScript types from OpenAPI contracts
├── presets/                  # Deterministic traffic & chaos scenario presets (PSE-016)
├── services/                 # Autonomous polyglot backend microservices
│   ├── audit-monitor-service/#   Python 3.13 + FastAPI + uv invariant engine (PSE-013, PSE-014)
│   ├── fx-service/           #   Go + Chi + singleflight + Redis quoting service (PSE-007)
│   ├── merchant-service/     #   NestJS + SQLite WAL merchant registry (PSE-006)
│   ├── settlement-service/   #   Java 25 + PostgreSQL 17 ledger & batch engine (PSE-008..012)
│   └── traffic-simulator/    #   TypeScript + SQLite seeded traffic generator (PSE-015, PSE-016)
├── .editorconfig             # Polyglot indentation and line-ending rules
├── .gitattributes            # Cross-platform LF/CRLF normalization
├── .gitignore                # Java, Go, Node/pnpm, Python/uv, SQLite WAL, and IDE ignores
├── CONTRIBUTING.md           # Git Flow, signed commits, and issue engagement protocol
├── justfile                  # Root task runner (contracts-check, test-unit, up, verify) (PSE-002)
├── mise.toml                 # Pinned polyglot toolchains (Java, Go, Node, pnpm, Python, uv, just)
└── pnpm-workspace.yaml       # JS/TS workspace globs for services/*, apps/*, and packages/*
```

## Service Internal Layout

Per [docs/engineering-standards.md](../engineering-standards.md), each backend service follows **DDD + Screaming Architecture + Hexagonal (Ports & Adapters)** and includes a `MODULE.md` documenting its ubiquitous language, invariants, contracts, and local commands:

```text
services/<service-name>/
├── MODULE.md                 # Bounded context contract, invariants, and run/test commands
├── Dockerfile                # Multi-stage container build
├── domain/                   # Pure entities, value objects, domain events, outbound ports
├── application/              # Use-case interfaces, orchestration, idempotency boundaries
└── infrastructure/           # Inbound adapters (REST/gRPC/CLI) & outbound adapters (DB/HTTP/Redis)
```

## Workspace & Orchestration Boundaries

| Layer | Tool | Scope |
|---|---|---|
| **Task orchestration** | `just` (`justfile`) | Polyglot build, contract lint, unit/integration tests, Compose lifecycle, verification |
| **Toolchain pinning** | `mise` (`mise.toml`) | Exact versions of Java 25, Go, Node 22, `pnpm`, Python 3.13, `uv`, and `just` |
| **JS/TS dependencies** | `pnpm` (`pnpm-workspace.yaml`) | `services/merchant-service`, `services/traffic-simulator`, `apps/*`, `packages/*` |
| **Runtime orchestration** | Docker Compose (`infra/docker-compose.yml`) | PostgreSQL 17, Redis 7, microservices, Caddy gateway, and UI profile |
