import { FastifyInstance } from "fastify";
import { MerchantSetupService } from "../../application/merchant-setup.service";
import {
  SimulationRunnerService,
  StartRunInput,
} from "../../application/simulation-runner.service";
import { DomainError } from "../../domain/domain-errors";
import { SimRun } from "../../domain/entities";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function serializeRun(run: SimRun): Record<string, unknown> {
  return {
    run_id: run.run_id,
    preset: run.preset,
    status: run.status,
    seed: run.seed,
    started_at: run.started_at,
    ended_at: run.ended_at,
    counters: run.counters,
  };
}

export interface RouteDependencies {
  merchantSetup: MerchantSetupService;
  runner: SimulationRunnerService;
}

export function registerRoutes(app: FastifyInstance, deps: RouteDependencies): void {
  app.get("/health", async () => ({
    status: "ok",
    service: "traffic-simulator",
    timestamp: new Date().toISOString(),
  }));

  app.post("/v1/sim/setup/merchants", async (request, reply) => {
    const body = (request.body ?? {}) as { seed?: number; count?: number };
    if (body.seed === undefined || body.count === undefined) {
      throw DomainError.badRequest(
        "MISSING_FIELDS",
        "Request body must include integer 'seed' and 'count'.",
      );
    }
    const result = await deps.merchantSetup.seedMerchants(body.seed, body.count);
    return reply.code(201).send({
      seed: result.seed,
      created_count: result.created_count,
    });
  });

  app.post("/v1/sim/runs", async (request, reply) => {
    const body = (request.body ?? {}) as StartRunInput;
    const run = await deps.runner.startRun(body);
    return reply.code(201).send(serializeRun(run));
  });

  app.post<{ Params: { run_id: string } }>(
    "/v1/sim/runs/:run_id/stop",
    async (request) => {
      const { run_id } = request.params;
      if (!UUID_REGEX.test(run_id)) {
        throw DomainError.badRequest(
          "INVALID_UUID",
          "Parameter 'run_id' must be a valid UUID.",
        );
      }
      return serializeRun(deps.runner.stopRun(run_id));
    },
  );
}
