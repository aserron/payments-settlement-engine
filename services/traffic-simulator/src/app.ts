import Fastify, { FastifyInstance } from "fastify";
import { MerchantSetupService } from "./simulation/application/merchant-setup.service";
import { SimulationRunnerService } from "./simulation/application/simulation-runner.service";
import { registerProblemDetailsHandlers } from "./simulation/infrastructure/http/problem-details";
import { registerRoutes } from "./simulation/infrastructure/http/routes";

export interface AppDependencies {
  merchantSetup: MerchantSetupService;
  runner: SimulationRunnerService;
}

export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: false });
  registerProblemDetailsHandlers(app);
  registerRoutes(app, deps);
  return app;
}
