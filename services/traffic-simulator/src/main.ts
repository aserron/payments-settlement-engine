import { buildApp } from "./app";
import { MerchantSetupService } from "./simulation/application/merchant-setup.service";
import { SimulationRunnerService } from "./simulation/application/simulation-runner.service";
import {
  HttpMerchantApiClient,
  HttpSettlementApiClient,
} from "./simulation/infrastructure/clients/http-downstream.clients";
import { loadConfig } from "./simulation/infrastructure/config";
import { SqliteDatabase } from "./simulation/infrastructure/persistence/sqlite-database";
import { SqliteSimRepository } from "./simulation/infrastructure/persistence/sqlite-sim.repository";

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const sqlite = new SqliteDatabase(config.databasePath);
  const repository = new SqliteSimRepository(sqlite);
  const merchantApi = new HttpMerchantApiClient(config.merchantServiceUrl);
  const settlementApi = new HttpSettlementApiClient(config.settlementServiceUrl);
  const merchantSetup = new MerchantSetupService(merchantApi);
  const runner = new SimulationRunnerService(repository, merchantSetup, settlementApi);

  const app = buildApp({ merchantSetup, runner });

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
