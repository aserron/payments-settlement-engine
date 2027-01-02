.DEFAULT_GOAL := help

COMPOSE_FILE ?= infra/docker-compose.yml
GATEWAY_HOST_PORT ?= 18080
MERCHANT_HOST_PORT ?= 18081
PG_BROWSER_HOST_PORT ?= 5050
PRESET ?= steady-state
SERVICE ?=

COMPOSE_PWSH = pwsh -NoLogo -NoProfile -Command "$$env:DOCKER_BUILDKIT='1'; $$env:COMPOSE_BAKE='true'; $$env:GATEWAY_HOST_PORT='$(GATEWAY_HOST_PORT)'; $$env:MERCHANT_HOST_PORT='$(MERCHANT_HOST_PORT)'; $$env:PG_BROWSER_HOST_PORT='$(PG_BROWSER_HOST_PORT)';

.PHONY: help build build-apps lint-ui ci-local up up-core down restart rebuild clear rebuild-dbs info ps logs test contracts verify

help: ## Show available project commands
	@pwsh -NoLogo -NoProfile -Command "Write-Host 'Payments Settlement Engine - Project Commands' -ForegroundColor Cyan; Select-String -Path Makefile -Pattern '^[a-zA-Z0-9_-]+:.*?## ' | ForEach-Object { $$p = $$_.Line -split ':\s*##\s*', 2; Write-Host ('  make {0,-14} {1}' -f $$p[0], $$p[1]) }"

build: ## Build all Docker images in parallel with BuildKit caching
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui build --parallel; exit $$LASTEXITCODE"

build-apps: ## Typecheck and build frontend UI bundles locally
	pnpm --filter audit-ui run build && pnpm --filter simulator-ui run build

lint-ui: ## Lint frontend UI sources with ESLint
	pnpm --filter audit-ui run lint && pnpm --filter simulator-ui run lint

ci-local: ## Run full CI Gate 1 (contracts, ESLint, tsc, Vite, Go vet, Ruff, Mypy)
	pnpm run contracts:lint && pnpm --filter @pse/merchant-service run lint && pnpm --filter @pse/merchant-service run typecheck && pnpm --filter @pse/traffic-simulator run lint && pnpm --filter @pse/traffic-simulator run typecheck && pnpm --filter audit-ui run lint && pnpm --filter audit-ui run build && pnpm --filter simulator-ui run lint && pnpm --filter simulator-ui run build && go -C services/fx-service vet ./... && uv --directory services/audit-monitor-service run ruff check src tests && uv --directory services/audit-monitor-service run ruff format --check src tests && uv --directory services/audit-monitor-service run mypy src

rebuild: ## Rebuild and restart a single service fast (usage: make rebuild SERVICE=fx-service)
	@pwsh -NoLogo -NoProfile -Command "if (-not '$(SERVICE)') { Write-Error 'Set SERVICE=<name>, e.g. make rebuild SERVICE=fx-service'; exit 1 }; $$env:DOCKER_BUILDKIT='1'; $$env:GATEWAY_HOST_PORT='$(GATEWAY_HOST_PORT)'; $$env:MERCHANT_HOST_PORT='$(MERCHANT_HOST_PORT)'; $$env:PG_BROWSER_HOST_PORT='$(PG_BROWSER_HOST_PORT)'; docker compose -f $(COMPOSE_FILE) --profile ui up -d --build --no-deps --wait $(SERVICE); exit $$LASTEXITCODE"

up: ## Start full stack (Postgres, Redis, services, Caddy gateway, UIs, Adminer)
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui up -d --wait; if ($$LASTEXITCODE -ne 0) { exit $$LASTEXITCODE }; Write-Host ''; Write-Host 'Stack ready:' -ForegroundColor Green; Write-Host '  Audit Console:      http://localhost:$(GATEWAY_HOST_PORT)/audit/'; Write-Host '  Simulator Console:  http://localhost:$(GATEWAY_HOST_PORT)/sim/'; Write-Host '  PostgreSQL Browser: http://localhost:$(PG_BROWSER_HOST_PORT)/'; Write-Host '  FX Service Stats:   http://localhost:8082/v1/fx/stats'"

up-core: ## Start headless backend stack only (without UI profile)
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) up -d --wait; exit $$LASTEXITCODE"

down: ## Stop all containers while preserving persistent DB volumes
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui down; exit $$LASTEXITCODE"

restart: ## Restart all running containers cleanly
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui up -d --force-recreate --wait; exit $$LASTEXITCODE"

clear: ## Stop containers, wipe all DB/Redis/SQLite volumes, and remove orphans
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui down -v --remove-orphans; exit $$LASTEXITCODE"

rebuild-dbs: ## Wipe DB volumes and bring up freshly initialized PostgreSQL and SQLite stores
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui down -v --remove-orphans; if ($$LASTEXITCODE -ne 0) { exit $$LASTEXITCODE }; docker compose -f $(COMPOSE_FILE) --profile ui up -d --wait; if ($$LASTEXITCODE -ne 0) { exit $$LASTEXITCODE }; Write-Host 'Databases rebuilt cleanly and all services are healthy.' -ForegroundColor Green"

info: ## Display endpoints, container health, and FX provider status
	@$(COMPOSE_PWSH) Write-Host '=== Service Endpoints ===' -ForegroundColor Cyan; Write-Host '  Audit Console (Gateway):   http://localhost:$(GATEWAY_HOST_PORT)/audit/'; Write-Host '  Simulator Console (GW):    http://localhost:$(GATEWAY_HOST_PORT)/sim/'; Write-Host '  Audit UI (Direct):         http://localhost:5173/audit/'; Write-Host '  Simulator UI (Direct):     http://localhost:5174/sim/'; Write-Host '  PostgreSQL Browser:        http://localhost:$(PG_BROWSER_HOST_PORT)/'; Write-Host '  PostgreSQL Host Port:      localhost:5432 (db: payments_settlement)'; Write-Host '  Merchant API:              http://localhost:$(MERCHANT_HOST_PORT)'; Write-Host '  FX Service API:            http://localhost:8082'; Write-Host '  Settlement API:            http://localhost:8083'; Write-Host '  Audit Monitor API:         http://localhost:8084'; Write-Host '  Traffic Simulator API:     http://localhost:8085'; Write-Host ''; Write-Host '=== Container Status ===' -ForegroundColor Cyan; docker compose -f $(COMPOSE_FILE) --profile ui ps; Write-Host ''; Write-Host '=== Live FX Provider Info ===' -ForegroundColor Cyan; try { curl.exe -fsS http://localhost:8082/v1/fx/stats; Write-Host '' } catch { Write-Host 'fx-service not reachable on localhost:8082' -ForegroundColor Yellow }"

ps: ## List Docker Compose container statuses
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui ps; exit $$LASTEXITCODE"

logs: ## Tail logs across all services (override with SERVICE=fx-service)
	@$(COMPOSE_PWSH) docker compose -f $(COMPOSE_FILE) --profile ui logs -f --tail=100 $(SERVICE)"

contracts: ## Lint OpenAPI 3.1 contracts and RFC 9457 schemas
	pnpm run contracts:lint

test: ## Run unit tests and frontend builds across all workspace services
	pnpm --filter @pse/merchant-service test && go -C services/fx-service test -race ./... && mvn -f services/settlement-service/pom.xml -B test && uv --directory services/audit-monitor-service run pytest && pnpm --filter @pse/traffic-simulator test && pnpm --filter audit-ui run build && pnpm --filter simulator-ui run build

verify: ## Run headless E2E ground-truth preset verification (override with PRESET=...)
	@$(COMPOSE_PWSH) node scripts/verify-preset.mjs $(PRESET); exit $$LASTEXITCODE"
