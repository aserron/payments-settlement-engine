# Architecture Decision Records (ADRs)

This directory stores Architecture Decision Records for `payments-settlement-engine`.

## When to Create an ADR

Per the repository's **Issue Engagement Protocol** (see [CONTRIBUTING.md](../../CONTRIBUTING.md)), every issue starts with an **interrogation phase**. Create an ADR when the issue introduces or changes:

- Service boundaries, communication protocols, or persistence isolation.
- Financial invariants, rounding rules, or ledger accounting structures.
- Cross-cutting tooling, CI/CD, security, or repository workflow standards.

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-polyglot-microservices-and-data-isolation.md) | Polyglot Microservices Architecture and Database-per-Service Isolation | Accepted |
| [0002](0002-financial-immutability-and-double-entry-ledger.md) | Financial Immutability, Exact Minor-Unit Math, and Double-Entry Ledger | Accepted |
| [0003](0003-git-workflow-and-issue-engagement-protocol.md) | Git Flow, Signed Commits, and Issue Engagement Protocol | Accepted |
