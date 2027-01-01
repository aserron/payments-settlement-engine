# Problem Statement: Distributed Payments Settlement Platform

## 1. Overview & Business Context

This project is a **real-world simulation of a cross-border payments settlement platform**, built as a polyglot microservices repository following industry standards and production engineering practices.

In real payment processing, merchants accept sales in local currencies around the world, while settlement and accounting happen in a base currency (`USD`). Accepting a payment is only the first step: the platform must verify that the merchant is active and authorized, guarantee that network retries or duplicate client submissions never double-charge or double-credit a ledger, convert foreign currencies reliably even when external FX providers degrade, settle transactions asynchronously, and continuously reconcile balances so financial state remains auditable.

This repository models that end-to-end lifecycle as **four autonomous microservices**—each owning its own bounded context, datastore, and failure domain—communicating over explicit REST, gRPC, and asynchronous event boundaries. For the authoritative business problem, ubiquitous language, and domain invariants, see [Business Problem & Domain Specification](business-problem-domain-specification.md). It replaces the original single-vendor take-home challenge framing with an independent, production-oriented specification. The original technical test specification remains archived in [docs/requirements/](requirements/) for historical reference only.

## 2. Business Goals

The primary goal is to simulate a realistic, fault-tolerant **payments settlement engine** in a complex polyglot architecture where every service applies industry best practices (DDD, Hexagonal Architecture, Database-per-Service, contract-first APIs, idempotency, resilience patterns, and end-to-end observability):

1. **Idempotent Payment Intake (`settlement`)**: Accept multi-currency merchant sales via REST and guarantee exactly-once financial effect under client retries, timeouts, and concurrent submissions.
2. **Authoritative Merchant Onboarding & Validation (`merchant`)**: Maintain an independent merchant registry that validates merchant existence and eligibility without sharing database state with payment processing.
3. **Resilient Multi-Currency FX Quoting (`fx-rates`)**: Convert sale amounts into the settlement currency (`USD`) using a dedicated gRPC quoting service that shields payment intake from third-party FX provider latency, rate limits, and outages.
4. **Asynchronous Settlement & Reliable Eventing (`settlement` + RabbitMQ)**: Transition `PENDING` sales to `PAID` or `REJECTED` asynchronously and publish durable domain events using the Transactional Outbox pattern, bounded retries, and Dead-Letter Queues (DLQs).
5. **Continuous Auditing, Traffic Simulation & Observability (`auditor`)**: Operate an independent auditor and traffic/fault simulator that drives realistic payment workloads, verifies idempotency and financial reconciliation against reported balances, and surfaces live service health and SLOs in a real-time dashboard.

## 3. Microservices & Bounded Contexts

Every microservice follows **DDD + Hexagonal (Ports & Adapters) + Screaming Architecture**, organized by business capability rather than framework layer, with strict **Database-per-Service** isolation.

### Service Responsibilities in Business Terms

- **Settlement Service (`settlement`) — Core Ledger & Payment Intake**:
  The financial system of record. It exposes the merchant-facing payment API (`POST /sale`, `GET /status/{id}`, `GET /balance`), validates merchants synchronously against `merchant`, obtains `USD` conversion quotes from `fx-rates` over gRPC, persists transactions atomically with idempotency on `(merchant_id, transaction_id)`, runs the asynchronous batch settlement workflow (`PENDING` -> `PAID` / `REJECTED`), and emits domain events (`sale.created`, `sale.settled`, `sale.rejected`) via a Transactional Outbox.
- **Merchant Service (`merchant`) — Merchant Registry**:
  The source of truth for merchant identity and status (`GET /check/{merchantId}` and registry management). Isolating it with its own datastore ensures merchant lifecycle changes never couple to or lock the high-throughput payments database.
- **FX Rates Service (`fx-rates`) — Currency Quoting & Provider Shield**:
  The dedicated foreign-exchange boundary. It hides third-party FX APIs (Frankfurter, Fixer) behind a strongly typed gRPC contract (`proto/fx/v1/fx.proto`), coalesces concurrent requests for the same currency pair, caches rates with bounded staleness, trips circuit breakers on provider failures, and exposes HTTP `/health` and `/metrics` endpoints for platform monitoring.
- **Auditor & Simulator Service (`auditor`) — Independent Verification & Live Control Plane**:
  An external observer and chaos/load driver that has no access to internal databases. Its Node.js backend generates realistic multi-currency sale traffic and duplicate-retry storms, consumes settlement domain events from RabbitMQ, polls service health/metrics, independently reconciles expected vs. reported merchant balances using exact decimal arithmetic, and streams live telemetry via SSE to a React observability dashboard.

| Service | Language | Primary Protocol | Data Store | Responsibility |
|---|---|---|---|---|
| `settlement` | Java 8 (Spring 5, Jetty) | REST (`8080`) | MySQL | Sale intake, idempotency, balance queries, batch settlement, transactional outbox |
| `merchant` | Java (or Go) | REST (`8081`) | SQLite (WAL mode) | Decoupled merchant registry and validation |
| `fx-rates` | Python 3.12 (`grpcio`, `FastAPI`, `httpx`) | gRPC (`9090`) + HTTP (`9091`) | In-memory TTL + bounded stale cache | Fault-tolerant FX quoting, provider failover, circuit breaker, health/metrics probes |
| `auditor` | Node.js (TypeScript) + React | Web UI / REST (`8090`) + SSE/metrics | Independent in-memory time-series | Standalone consumer, traffic/fault generator, balance reconciliation, live monitoring |

## 4. Technical Constraints & Non-Functional Requirements

- **Database per Service**: No service may read from or write to another service's database.
- **Protocol Boundaries**:
  - External payment and merchant APIs remain **REST/JSON**.
  - Internal exchange-rate quoting uses **gRPC** defined by a shared contract (`proto/fx/v1/fx.proto`), while lightweight HTTP endpoints (`/health`, `/metrics`) support microservice monitoring and `auditor` polling.
  - Asynchronous domain events publish to a **RabbitMQ Topic Exchange** and are consumed from durable **Queues**.
- **Financial Precision**: Monetary values use exact decimal arithmetic (`BigDecimal` in Java, `Decimal` in Python, arbitrary-precision decimal in Node.js such as `decimal.js`), never IEEE-754 floating point.
- **Idempotency & At-Least-Once Delivery**:
  - `POST /sale` enforces uniqueness on `(merchant_id, transaction_id)`.
  - Message consumers handle duplicate deliveries idempotently.
  - Failed messages retry with bounded exponential backoff before routing to a **Dead-Letter Queue (DLQ)** with error metadata for inspection and replay.
- **Resilience**:
  - `fx-rates` implements single-flight coalescing, primary/secondary provider failover (e.g., Frankfurter -> Fixer -> bounded stale cache), circuit breaker, and strict gRPC deadlines.
  - Slow or degraded downstream services must not exhaust caller thread pools.
- **Observability & Logging**:
  - All services emit **structured JSON logs** containing `timestamp`, `level`, `service`, `trace_id`, `span_id`, `correlation_id`, `merchant_id`, and `transaction_id`.
  - **OpenTelemetry (OTel)** propagates trace context across REST (`traceparent`), gRPC metadata, and RabbitMQ message headers.
- **Local Reproducibility**: The full stack runs locally via Docker Compose and is continuously verified by automated unit and integration tests in CI.

## 5. Phased Roadmap

- **Phase 1 (Current Baseline)**: Hexagonal Java `settlement` + `merchant` services, UUIDv7 `BINARY(16)` storage, idempotent `POST /sale`, covering index for `GET /balance`, Frankfurter FX fallback, concurrency tests, and `simulator-app`.
- **Phase 2 (Polyglot & Decoupling)**: Move `merchant` to SQLite (WAL mode), define `proto/fx/v1/fx.proto`, and introduce the Python `fx-rates` gRPC service with failover and circuit breaker.
- **Phase 3 (Distributed Messaging & DLQ)**: Add RabbitMQ topic exchange, transactional outbox in `settlement`, durable consumer queues, retry/backoff, and DLQs.
- **Phase 4 (Observability & Auditor)**: Evolve `simulator-app` into the standalone Node.js + React `auditor` service with OpenTelemetry tracing, structured JSON logging, SSE live monitoring, and automated balance reconciliation.
- **Phase 5 (CI/CD & Hardening)**: GitHub Actions pipeline, Testcontainers integration tests, static analysis, API authentication, and documented benchmarks.
