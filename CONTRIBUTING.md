# Contributing & Git Workflow

This repository follows a structured **Git Flow** workflow designed to maintain a clean, auditable engineering history where every branch, commit, and Pull Request documents intent and progression.

## 1. Branching Strategy

`main` is the protected integration branch. All work is performed on short-lived, intent-driven branches created from `main`:

| Prefix | Intent | Example |
|---|---|---|
| `feat/` | New capability, service, or domain rule | `feat/fx-rates-grpc-server` |
| `fix/` | Bug fix for non-critical or pre-release behavior | `fix/idempotency-conflict-status` |
| `hotfix/` | Urgent fix for broken `main` or critical invariant | `hotfix/ledger-rounding-variance` |
| `docs/` | Specifications, `MODULE.md`, workflow, or documentation | `docs/workflow-and-engineering-standards` |
| `refactor/` | Structural improvement with no behavior change | `refactor/settlement-hexagonal-ports` |
| `test/` | Additional test coverage, chaos, or invariant suites | `test/zipf-concurrency-reconciliation` |
| `chore/` | Tooling, linters, CI/CD, Docker, or dependency updates | `chore/ci-polyglot-lint-pipeline` |

**Branch Retention Rule:** Branches are **kept after merge** (do not delete remote or local feature branches on merge) so the full progression remains available for evaluation.

## 2. Commit Discipline (Sub-Goal Progression & Signed Commits)

- **Signed Commits & Tags (Required)**: All commits and tags must be cryptographically signed using **GPG or SSH** (`commit.gpgsign = true`, `tag.gpgsign = true`).
- **Commit after every achieved sub-goal** within an issue so the git log tells the story of how the problem was solved (e.g., failing test → domain model → adapter → linter/verification).
- Use **Conventional Commits**: `<type>(<scope>): <concise imperative summary>`
  - Examples:
    - `test(settlement): add failing idempotency conflict spec for POST /sale`
    - `feat(settlement): enforce 409 Conflict on mismatched replay payload`
    - `chore(fx-rates): configure ruff, mypy strict mode, and pytest`
- Never bundle unrelated changes into a single commit.

## 3. Pull Requests & Merging

1. Push the branch and open a Pull Request against `main` using [.github/pull_request_template.md](.github/pull_request_template.md).
2. **Every PR must be assigned to `@aserron`** (`--assignee aserron`).
3. Include clear documentation in the PR body:
   - Problem / issue context and bounded contexts touched.
   - Sub-goal progression (what each commit accomplishes).
   - Automated verification run (linters, type checks, unit/integration tests).
4. **Apply labels** when notable goals, milestones, or cross-cutting invariants are achieved (e.g., `milestone`, `domain-invariant`, `polyglot-contract`, `observability`, `tdd`).
5. **Do not auto-merge** unless explicitly instructed; when instructed to merge, merge cleanly while **preserving the branch** for evaluation.
