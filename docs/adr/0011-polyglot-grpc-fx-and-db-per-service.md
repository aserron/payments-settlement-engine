# ADR 0011: Polyglot Architecture, gRPC FX Service, DB-per-Service, Messaging, and OpenTelemetry

## Status

Proposed

## Context

The repository started as a single-language Java 8 implementation of a payment settlement challenge with an embedded FX adapter and a shared MySQL 5.7 environment. To evolve this into a long-horizon, independently owned distributed platform, we need:

- True bounded-context isolation between services (no shared databases).
- Intentional polyglot design using the right tool for each workload.
- A fault-tolerant, low-latency exchange-rate boundary decoupled from payment intake.
- Asynchronous event distribution with safe retries and dead-letter handling.
- End-to-end observability across synchronous and asynchronous hops.

## Decision

1. **Keep REST for Payments & Merchants, Use gRPC for FX Rates**
   - `settlement` (`8080`) and `merchant` (`8081`) keep REST/JSON APIs for external compatibility and simplicity.
   - `fx-rates` (`9090` gRPC / `9091` HTTP) exposes a gRPC interface defined in a shared contract (`proto/fx/v1/fx.proto`), providing strongly typed contracts, deadlines, and standard `grpc.health.v1.Health` probes, alongside lightweight HTTP `/health` and `/metrics` endpoints for microservice monitoring.

2. **Introduce Python for `fx-rates`**
   - Implement `fx-rates` in Python 3.12 (`grpcio`, `FastAPI`, `httpx`, `pytest`) using Screaming + Hexagonal + DDD layout (`quoting/`, `application/`, `infrastructure/`).
   - Serve gRPC (`9090`) for FX quoting and FastAPI (`9091`) for HTTP health, readiness, and monitoring metrics endpoints.
   - Provide single-flight request coalescing, multi-provider failover (Frankfurter -> Fixer -> bounded stale cache), circuit breaker, and exponential backoff with jitter.

3. **Database-per-Service with SQLite (WAL) for `merchant`**
   - `settlement` retains MySQL for ACID transactions, covering indexes, and the transactional outbox.
   - `merchant` owns an isolated SQLite database running in **WAL mode** with `busy_timeout`. This removes shared-DB coupling and proves the hexagonal repository port is swappable (e.g., to Postgres if multi-writer scaling is later required).

4. **RabbitMQ Topic Exchange + Durable Queues + DLQ**
   - Publish domain events (`sale.created`, `sale.settled`, `sale.rejected`, `fx.rate.stale`) to a **Topic Exchange** using the Transactional Outbox pattern.
   - Each consumer (including `auditor` and future webhook/reconciliation workers) consumes from its own durable **Queue** with bounded retry/backoff and a dedicated **Dead-Letter Queue (DLQ)**.

5. **OpenTelemetry + Structured JSON Logging**
   - Emit structured JSON logs across Java, Python, and Node.js with consistent correlation fields (`trace_id`, `span_id`, `correlation_id`, `merchant_id`, `transaction_id`).
   - Propagate OpenTelemetry trace context across HTTP (`traceparent`), gRPC metadata, and RabbitMQ headers.

6. **Standalone `auditor` Service in Node.js + React (evolved from `simulator-app`)**
   - Reframe `simulator-app` as a standalone Node.js (TypeScript) + React service on port `8090`: a Node.js backend acting as an independent RabbitMQ consumer, fault/load injector, exact-decimal balance reconciler, and SSE stream emitter, paired with a React real-time observability dashboard.

## Consequences

### Positive
- Clear service autonomy: independent storage, deployment, and failure domains.
- Strong distributed-systems portfolio signal (polyglot REST + gRPC + async messaging + DLQ + OTel).
- Every layer remains testable in isolation via hexagonal ports and adapters.

### Trade-offs & Mitigations
- **Stronger polyglot surface area (Java + Python + Node.js/React)**: Mitigated by strict protocol boundaries (REST, gRPC, RabbitMQ), shared OpenTelemetry/JSON logging conventions, and containerized builds in `docker-compose.yml` and CI.
- **SQLite single-writer constraint**: Acceptable for a read-heavy merchant registry; documented migration path to Postgres exists via the repository port.
- **Protobuf toolchain across Java & Python**: Mitigated by keeping one canonical `proto/fx/v1/fx.proto` and automating stub generation in CI/Makefile.
