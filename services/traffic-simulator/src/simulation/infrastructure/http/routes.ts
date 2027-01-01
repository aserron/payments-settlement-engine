import { FastifyInstance } from "fastify";
import { GroundTruthVerifierService } from "../../application/ground-truth-verifier.service";
import { MerchantSetupService } from "../../application/merchant-setup.service";
import { ProxyActionsService } from "../../application/proxy-actions.service";
import {
  SimulationRunnerService,
  StartRunInput,
} from "../../application/simulation-runner.service";
import { DomainError } from "../../domain/domain-errors";
import { SimRun } from "../../domain/entities";
import { FxFaultConfig } from "../../domain/ports";
import { YamlPresetLoader } from "../presets/yaml-preset-loader";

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

function assertValidUuid(value: string): void {
  if (!UUID_REGEX.test(value)) {
    throw DomainError.badRequest(
      "INVALID_UUID",
      "Parameter 'run_id' must be a valid UUID.",
    );
  }
}

export interface RouteDependencies {
  merchantSetup: MerchantSetupService;
  runner: SimulationRunnerService;
  presetLoader?: YamlPresetLoader;
  verifier?: GroundTruthVerifierService;
  actions?: ProxyActionsService;
}

export function registerRoutes(app: FastifyInstance, deps: RouteDependencies): void {
  app.get("/health", async () => ({
    status: "ok",
    service: "traffic-simulator",
    timestamp: new Date().toISOString(),
  }));

  app.get("/v1/sim/presets", async () => ({
    items: (deps.presetLoader?.list() ?? []).map((p) => ({
      name: p.name,
      description: p.description,
      seed: p.seed,
      merchant_count: p.merchant_count,
      tps: p.tps,
      duration_seconds: p.duration_seconds,
      duplicate_ratio_bps: p.duplicate_ratio_bps,
    })),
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

  app.get("/v1/sim/runs", async () => ({
    items: deps.runner.listRuns().map(serializeRun),
  }));

  app.get<{ Params: { run_id: string } }>("/v1/sim/runs/:run_id", async (request) => {
    assertValidUuid(request.params.run_id);
    return serializeRun(deps.runner.getRun(request.params.run_id));
  });

  app.post<{ Params: { run_id: string } }>(
    "/v1/sim/runs/:run_id/stop",
    async (request) => {
      assertValidUuid(request.params.run_id);
      return serializeRun(deps.runner.stopRun(request.params.run_id));
    },
  );

  app.get<{ Params: { run_id: string } }>(
    "/v1/sim/runs/:run_id/stream",
    async (request, reply) => {
      assertValidUuid(request.params.run_id);
      const { run_id } = request.params;
      // Validate run exists before opening SSE stream.
      deps.runner.getRun(run_id);

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });

      const writeSnapshot = (event: string): void => {
        const snapshot = deps.runner.getTelemetry(run_id);
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(snapshot)}\n\n`);
      };

      writeSnapshot("telemetry");

      let closed = false;
      request.raw.on("close", () => {
        closed = true;
      });

      while (!closed) {
        const current = deps.runner.getRun(run_id);
        if (current.status !== "RUNNING") {
          writeSnapshot("done");
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (!closed) {
          writeSnapshot("telemetry");
        }
      }

      reply.raw.end();
      return reply;
    },
  );

  app.post<{ Params: { run_id: string } }>(
    "/v1/sim/runs/:run_id/verify",
    async (request) => {
      assertValidUuid(request.params.run_id);
      if (!deps.verifier) {
        throw DomainError.badGateway(
          "VERIFIER_UNAVAILABLE",
          "Ground-truth verifier is not configured.",
        );
      }
      return deps.verifier.verifyRun(request.params.run_id);
    },
  );

  app.post("/v1/sim/actions/settlement", async (request) => {
    if (!deps.actions) {
      throw DomainError.badGateway(
        "ACTIONS_UNAVAILABLE",
        "Proxy actions are not configured.",
      );
    }
    const body = (request.body ?? {}) as { cutoff_at?: string; merchant_id?: string };
    return deps.actions.triggerSettlement(body);
  });

  app.post("/v1/sim/actions/faults", async (request) => {
    if (!deps.actions) {
      throw DomainError.badGateway(
        "ACTIONS_UNAVAILABLE",
        "Proxy actions are not configured.",
      );
    }
    const body = (request.body ?? {}) as Partial<FxFaultConfig>;
    return deps.actions.configureFaults(body);
  });
}
