import { resolve } from "node:path";

export interface SimulatorConfig {
  port: number;
  databasePath: string;
  presetsDir: string;
  merchantServiceUrl: string;
  fxServiceUrl: string;
  settlementServiceUrl: string;
  auditServiceUrl: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SimulatorConfig {
  return {
    port: Number(env.PORT ?? "8085"),
    databasePath: env.DATABASE_PATH ?? "./data/simulator.db",
    presetsDir: env.PRESETS_DIR ?? resolve(process.cwd(), "../../presets"),
    merchantServiceUrl: (env.MERCHANT_SERVICE_URL ?? "http://localhost:8081").replace(/\/+$/, ""),
    fxServiceUrl: (env.FX_SERVICE_URL ?? "http://localhost:8082").replace(/\/+$/, ""),
    settlementServiceUrl: (env.SETTLEMENT_SERVICE_URL ?? "http://localhost:8083").replace(/\/+$/, ""),
    auditServiceUrl: (env.AUDIT_SERVICE_URL ?? "http://localhost:8084").replace(/\/+$/, ""),
  };
}
