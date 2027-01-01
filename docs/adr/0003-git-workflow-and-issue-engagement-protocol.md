# ADR-0003: Git Flow, Signed Commits, and Issue Engagement Protocol

- **Status:** Accepted
- **Date:** 2027-01-01
- **Context Sources:** [CONTRIBUTING.md](../../CONTRIBUTING.md), [.github/pull_request_template.md](../../.github/pull_request_template.md), [GitHub Project #21](https://github.com/users/aserron/projects/21)

## Context

Because `payments-settlement-engine` is designed for long-horizon engineering evaluation and auditable fintech delivery, the development process itself must preserve a clear record of *why* decisions were made, *how* each issue was decomposed, and *what* verified each change.

## Decision

1. **GitHub Project & Dependency-Tracked Backlog:**
   - All implementation work is tracked as issues `PSE-001` through `PSE-019` in [GitHub Project #21 (`@aserron's Payments Settlement Engine`)](https://github.com/users/aserron/projects/21).
   - Execution order is enforced via native GitHub `blocked_by` / `blocking` issue dependencies across Phases 0–7 (documented in [docs/implementation-plan.md](../implementation-plan.md)).
2. **Issue Engagement Protocol (Assign/Link → Interrogation → ADR → TDD):**
   - Before writing code for any issue, verify its `blocked_by` dependencies are complete.
   - **Default Assignment, Metadata & Branch Linking:** Assign the issue to `@aserron` by default, populate GitHub Project #21 metadata (`Status`, `Priority`, `Size`, `Estimate`, `Iteration`, labels), and link the issue with its working branch (`gh issue develop` / GitHub Development link).
   - **Interrogation Phase:** Clarify scope boundaries, edge cases, invariants, contracts, and acceptance criteria for the issue.
   - **ADR Gate:** If the issue introduces or alters architectural boundaries, schemas, protocols, or financial invariants, author an ADR in `docs/adr/NNNN-<slug>.md` before implementation.
3. **Git Flow & Signed Sub-Goal Progression:**
   - `main` is the protected integration branch; work happens on short-lived, intent-driven branches (`feat/`, `fix/`, `hotfix/`, `docs/`, `refactor/`, `test/`, `chore/`).
   - **Branch Retention:** Branches are preserved after merge so the full commit progression remains inspectable.
   - **Signed Conventional Commits:** All commits and tags must be GPG/SSH signed (`commit.gpgsign = true`, `tag.gpgsign = true`), committed after each achieved sub-goal (e.g., failing test → domain model → adapter → verification).
4. **Pull Requests & Deterministic Verification:**
   - Every PR uses [.github/pull_request_template.md](../../.github/pull_request_template.md), is assigned to `@aserron`, applies relevant milestone/invariant labels, and is not auto-merged unless explicitly instructed.
   - Recurring tasks and scripts must support both Windows (`pwsh`) and Linux/macOS (`bash`) deterministically.

## Consequences

- Every implemented feature has traceable lineage: Project #21 Issue → Interrogation & ADR (when applicable) → Signed TDD Sub-Goal Commits → PR assigned to `@aserron`.
- Previously completed specification and workflow steps are captured in `ADR-0001`, `ADR-0002`, and `ADR-0003`.
