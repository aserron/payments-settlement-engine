set shell := ["bash", "-euo", "pipefail", "-c"]
set windows-shell := ["pwsh.exe", "-NoLogo", "-Command"]

compose_file := "infra/docker-compose.yml"

# List all available recipes
default:
    @just --list

# Validate OpenAPI 3.1 contracts and RFC 9457 error schemas (wired in PSE-004)
contracts-check:
    @echo "Checking OpenAPI contracts in contracts/..."
    @echo "OpenAPI linter hook will be wired in PSE-004."

# Run unit tests across all initialized polyglot services
test-unit:
    @echo "Running unit tests across initialized polyglot services..."
    @echo "Service test suites will be wired as services are scaffolded (PSE-006..PSE-018)."

# Boot core headless stack (PostgreSQL, Redis, backend services)
up:
    docker compose -f {{compose_file}} up -d --wait

# Boot full stack including Caddy gateway and Web UIs
up-ui:
    docker compose -f {{compose_file}} --profile ui up -d --wait

# Tear down all Compose services and UI profile containers
down:
    docker compose -f {{compose_file}} --profile ui down

# Run headless end-to-end ground-truth verification preset (wired in PSE-016)
verify preset="steady-state":
    @echo "Running verification preset '{{preset}}'..."
    @echo "End-to-end ground-truth verification will be wired in PSE-016."
