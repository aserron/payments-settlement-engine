import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { GroundTruthVerifierService } from "../../src/simulation/application/ground-truth-verifier.service";
import { MerchantSetupService } from "../../src/simulation/application/merchant-setup.service";
import { ProxyActionsService } from "../../src/simulation/application/proxy-actions.service";
import { SimulationRunnerService } from "../../src/simulation/application/simulation-runner.service";
import {
  PlannedSaleRequest,
  SeededMerchantSpec,
  SettlementSaleOutcome,
} from "../../src/simulation/domain/entities";
import {
  AuditApiPort,
  AuditMetricsSummary,
  FxApiPort,
  FxFaultConfig,
  MerchantApiPort,
  SettlementApiPort,
} from "../../src/simulation/domain/ports";
import { SqliteDatabase } from "../../src/simulation/infrastructure/persistence/sqlite-database";
import { SqliteSimRepository } from "../../src/simulation/infrastructure/persistence/sqlite-sim.repository";
import { YamlPresetLoader } from "../../src/simulation/infrastructure/presets/yaml-preset-loader";

class FakeMerchantApi implements MerchantApiPort {
  public seeded: SeededMerchantSpec[] = [];
  async bulkCreate(merchants: SeededMerchantSpec[]): Promise<number> {
    this.seeded = merchants;
    return merchants.length;
  }
}

class FakeSettlementApi implements SettlementApiPort {
  private readonly seen = new Map<string, number>();
  private readonly byCurrency = new Map<string, bigint>();
  public readonly grossByCurrency = new Map<string, bigint>();

  async createSale(request: PlannedSaleRequest): Promise<SettlementSaleOutcome> {
    const key = `${request.merchant_id}:${request.transaction_id}`;
    const prev = this.seen.get(key);
    if (prev !== undefined) {
      return { status: prev === request.presentment_amount_minor ? 200 : 409 };
    }
    this.seen.set(key, request.presentment_amount_minor);
    const gross = BigInt(request.presentment_amount_minor);
    this.byCurrency.set("USD", (this.byCurrency.get("USD") ?? 0n) + 1n);
    this.grossByCurrency.set("USD", (this.grossByCurrency.get("USD") ?? 0n) + gross);
    return {
      status: 201,
      sale: {
        sale_id: randomUUID(),
        merchant_id: request.merchant_id,
        transaction_id: request.transaction_id,
        presentment_amount_minor: request.presentment_amount_minor,
        presentment_currency: request.presentment_currency,
        settlement_currency: "USD",
        settlement_gross_minor: request.presentment_amount_minor,
        fee_minor: 10,
        net_merchant_minor: request.presentment_amount_minor - 10,
        created_at: "2027-01-01T12:00:00Z",
      },
    };
  }

  async runSettlement(): Promise<Record<string, unknown>> {
    return { batches_created: 1, skipped_payout_hold: 0, skipped_below_threshold: 0 };
  }

  async countSalesByCurrency(currency: string): Promise<bigint> {
    return this.byCurrency.get(currency) ?? 0n;
  }
}

class FakeFxApi implements FxApiPort {
  public flushed = 0;
  public lastFaults: FxFaultConfig | null = null;
  async flushCache(): Promise<void> {
    this.flushed++;
  }
  async configureFaults(config: FxFaultConfig): Promise<Record<string, unknown>> {
    this.lastFaults = config;
    return { ...config };
  }
}

class FakeAuditApi implements AuditApiPort {
  constructor(private readonly settlement: FakeSettlementApi) {}
  async runReconciliation(): Promise<{ passed: boolean }> {
    return { passed: true };
  }
  async getMetricsSummary(): Promise<AuditMetricsSummary> {
    const gross = Number(this.settlement.grossByCurrency.get("USD") ?? 0n);
    const totalSales = Number(await this.settlement.countSalesByCurrency("USD"));
    return {
      total_sales: totalSales,
      open_alerts: 0,
      last_reconciliation_passed: true,
      volumes_by_currency: totalSales > 0 ? [{ currency: "USD", gross_minor: gross, net_minor: gross }] : [],
    };
  }
}

describe("traffic-simulator HTTP API", () => {
  it("supports presets, setup, run/stop, SSE stream, ground-truth verify, and proxy actions", async () => {
    const sqlite = new SqliteDatabase(":memory:");
    const repo = new SqliteSimRepository(sqlite);
    const merchantApi = new FakeMerchantApi();
    const settlementApi = new FakeSettlementApi();
    const fxApi = new FakeFxApi();
    const auditApi = new FakeAuditApi(settlementApi);
    const presetLoader = new YamlPresetLoader(resolve(__dirname, "../../../../presets"));
    const merchantSetup = new MerchantSetupService(merchantApi);
    const runner = new SimulationRunnerService(
      repo,
      merchantSetup,
      settlementApi,
      fxApi,
      presetLoader,
    );
    const verifier = new GroundTruthVerifierService(repo, auditApi, settlementApi);
    const actions = new ProxyActionsService(settlementApi, fxApi);
    const app = buildApp({ merchantSetup, runner, presetLoader, verifier, actions });

    try {
      const health = await app.inject({ method: "GET", url: "/health" });
      expect(health.statusCode).toBe(200);
      expect(health.json().service).toBe("traffic-simulator");

      const presets = await app.inject({ method: "GET", url: "/v1/sim/presets" });
      expect(presets.statusCode).toBe(200);
      const presetItems = presets.json().items as Array<{
        name: string;
        seed: number;
        tps: number;
        duration_seconds: number;
        merchant_count: number;
        duplicate_ratio_bps: number;
      }>;
      const presetNames = presetItems.map((p) => p.name);
      expect(presetNames).toEqual(
        expect.arrayContaining(["steady-state", "duplicate-storm", "fx-stampede", "fx-outage"]),
      );
      const steadyPreset = presetItems.find((p) => p.name === "steady-state");
      expect(steadyPreset?.seed).toBe(1001);
      expect(steadyPreset?.tps).toBe(40);

      const unknownPreset = await app.inject({
        method: "POST",
        url: "/v1/sim/runs",
        payload: { preset: "does-not-exist" },
      });
      expect(unknownPreset.statusCode).toBe(422);
      expect(unknownPreset.headers["content-type"]).toContain("application/problem+json");

      const badSetup = await app.inject({
        method: "POST",
        url: "/v1/sim/setup/merchants",
        payload: { seed: 123 },
      });
      expect(badSetup.statusCode).toBe(400);
      expect(badSetup.headers["content-type"]).toContain("application/problem+json");

      const setup = await app.inject({
        method: "POST",
        url: "/v1/sim/setup/merchants",
        payload: { seed: 123, count: 5 },
      });
      expect(setup.statusCode).toBe(201);
      expect(setup.json()).toEqual({ seed: 123, created_count: 5 });

      const start = await app.inject({
        method: "POST",
        url: "/v1/sim/runs",
        payload: {
          preset: "steady-state",
          seed: 123,
          tps: 20,
          duration_seconds: 1,
          duplicate_ratio_bps: 1000,
        },
      });
      expect(start.statusCode).toBe(201);
      const runId = start.json().run_id as string;

      // Verify while still running returns 409 Conflict.
      const earlyVerify = await app.inject({
        method: "POST",
        url: `/v1/sim/runs/${runId}/verify`,
      });
      expect(earlyVerify.statusCode).toBe(409);

      await runner.waitForRun(runId);

      const listRuns = await app.inject({ method: "GET", url: "/v1/sim/runs" });
      expect(listRuns.statusCode).toBe(200);
      expect(listRuns.json().items.length).toBe(1);

      const getRun = await app.inject({ method: "GET", url: `/v1/sim/runs/${runId}` });
      expect(getRun.statusCode).toBe(200);
      expect(getRun.json().status).toBe("COMPLETED");
      expect(getRun.json().counters.total_sent).toBe(20);

      // SSE stream emits telemetry and done events for completed run.
      const sse = await app.inject({
        method: "GET",
        url: `/v1/sim/runs/${runId}/stream`,
      });
      expect(sse.statusCode).toBe(200);
      expect(sse.headers["content-type"]).toContain("text/event-stream");
      expect(sse.body).toContain("event: telemetry");
      expect(sse.body).toContain("event: done");

      // Ground-truth verify passes with exact parity.
      const verify = await app.inject({
        method: "POST",
        url: `/v1/sim/runs/${runId}/verify`,
      });
      expect(verify.statusCode).toBe(200);
      expect(verify.json().matched).toBe(true);

      // Replaying the exact same seed produces 0 new 201s, yet cumulative ground-truth verify still passes.
      const replayStart = await app.inject({
        method: "POST",
        url: "/v1/sim/runs",
        payload: {
          preset: "steady-state",
          seed: 123,
          tps: 20,
          duration_seconds: 1,
          duplicate_ratio_bps: 1000,
        },
      });
      expect(replayStart.statusCode).toBe(201);
      const replayRunId = replayStart.json().run_id as string;
      await runner.waitForRun(replayRunId);
      const replayVerify = await app.inject({
        method: "POST",
        url: `/v1/sim/runs/${replayRunId}/verify`,
      });
      expect(replayVerify.statusCode).toBe(200);
      expect(replayVerify.json().matched).toBe(true);

      // Proxy actions.
      const settleAction = await app.inject({
        method: "POST",
        url: "/v1/sim/actions/settlement",
        payload: {},
      });
      expect(settleAction.statusCode).toBe(200);
      expect(settleAction.json().batches_created).toBe(1);

      const faultAction = await app.inject({
        method: "POST",
        url: "/v1/sim/actions/faults",
        payload: { outage_enabled: true, latency_ms: 50, primary_failover: false },
      });
      expect(faultAction.statusCode).toBe(200);
      expect(fxApi.lastFaults).toEqual({
        outage_enabled: true,
        latency_ms: 50,
        primary_failover: false,
      });

      const badFault = await app.inject({
        method: "POST",
        url: "/v1/sim/actions/faults",
        payload: { outage_enabled: true },
      });
      expect(badFault.statusCode).toBe(400);

      // Stopping a completed run returns 409; missing run returns 404.
      const stopDone = await app.inject({
        method: "POST",
        url: `/v1/sim/runs/${runId}/stop`,
      });
      expect(stopDone.statusCode).toBe(409);
      expect(stopDone.headers["content-type"]).toContain("application/problem+json");

      const stopMissing = await app.inject({
        method: "POST",
        url: `/v1/sim/runs/${randomUUID()}/stop`,
      });
      expect(stopMissing.statusCode).toBe(404);
      expect(stopMissing.headers["content-type"]).toContain("application/problem+json");

      const stopBad = await app.inject({
        method: "POST",
        url: "/v1/sim/runs/not-a-uuid/stop",
      });
      expect(stopBad.statusCode).toBe(400);
    } finally {
      await app.close();
      sqlite.close();
    }
  });
});
