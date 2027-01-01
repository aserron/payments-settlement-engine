set shell := ["bash", "-euo", "pipefail", "-c"]
set windows-shell := ["pwsh.exe", "-NoLogo", "-Command"]

compose_file := "infra/docker-compose.yml"

# List all available recipes
default:
    @just --list

# Validate OpenAPI 3.1 contracts and RFC 9457 error schemas
contracts-check:
    pnpm run contracts:lint

# Run unit tests across all initialized polyglot services
test-unit:
    pnpm --filter @pse/merchant-service test
    go -C services/fx-service test -race ./...
    mvn -f services/settlement-service/pom.xml -B test
    uv --directory services/audit-monitor-service run pytest
    pnpm --filter @pse/traffic-simulator test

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
