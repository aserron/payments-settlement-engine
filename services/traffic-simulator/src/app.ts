import Fastify, { FastifyInstance } from "fastify";
import { GroundTruthVerifierService } from "./simulation/application/ground-truth-verifier.service";
import { MerchantSetupService } from "./simulation/application/merchant-setup.service";
import { ProxyActionsService } from "./simulation/application/proxy-actions.service";
import { SimulationRunnerService } from "./simulation/application/simulation-runner.service";
import { registerProblemDetailsHandlers } from "./simulation/infrastructure/http/problem-details";
import { registerRoutes } from "./simulation/infrastructure/http/routes";
import { YamlPresetLoader } from "./simulation/infrastructure/presets/yaml-preset-loader";

export interface AppDependencies {
  merchantSetup: MerchantSetupService;
  runner: SimulationRunnerService;
  presetLoader?: YamlPresetLoader;
  verifier?: GroundTruthVerifierService;
  actions?: ProxyActionsService;
}

export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: false });
  registerProblemDetailsHandlers(app);
  registerRoutes(app, deps);
  return app;
}
