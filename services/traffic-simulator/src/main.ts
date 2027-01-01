import { buildApp } from "./app";
import { GroundTruthVerifierService } from "./simulation/application/ground-truth-verifier.service";
import { MerchantSetupService } from "./simulation/application/merchant-setup.service";
import { ProxyActionsService } from "./simulation/application/proxy-actions.service";
import { SimulationRunnerService } from "./simulation/application/simulation-runner.service";
import {
  HttpAuditApiClient,
  HttpFxApiClient,
  HttpMerchantApiClient,
  HttpSettlementApiClient,
} from "./simulation/infrastructure/clients/http-downstream.clients";
import { loadConfig } from "./simulation/infrastructure/config";
import { SqliteDatabase } from "./simulation/infrastructure/persistence/sqlite-database";
import { SqliteSimRepository } from "./simulation/infrastructure/persistence/sqlite-sim.repository";
import { YamlPresetLoader } from "./simulation/infrastructure/presets/yaml-preset-loader";

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const sqlite = new SqliteDatabase(config.databasePath);
  const repository = new SqliteSimRepository(sqlite);
  const merchantApi = new HttpMerchantApiClient(config.merchantServiceUrl);
  const fxApi = new HttpFxApiClient(config.fxServiceUrl);
  const settlementApi = new HttpSettlementApiClient(config.settlementServiceUrl);
  const auditApi = new HttpAuditApiClient(config.auditServiceUrl);
  const presetLoader = new YamlPresetLoader(config.presetsDir);
  const merchantSetup = new MerchantSetupService(merchantApi);
  const runner = new SimulationRunnerService(
    repository,
    merchantSetup,
    settlementApi,
    fxApi,
    presetLoader,
  );
  const verifier = new GroundTruthVerifierService(repository, auditApi, settlementApi);
  const actions = new ProxyActionsService(settlementApi, fxApi);

  const app = buildApp({ merchantSetup, runner, presetLoader, verifier, actions });

  const shutdown = async (): Promise<void> => {
    await app.close();
    sqlite.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());

  await app.listen({ port: config.port, host: "0.0.0.0" });
  console.log(`traffic-simulator listening on :${config.port}`);
}

void bootstrap();
