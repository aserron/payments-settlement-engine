import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { MerchantSetupService } from "../../src/simulation/application/merchant-setup.service";
import { SimulationRunnerService } from "../../src/simulation/application/simulation-runner.service";
import {
  PlannedSaleRequest,
  SeededMerchantSpec,
  SettlementSaleOutcome,
} from "../../src/simulation/domain/entities";
import { MerchantApiPort, SettlementApiPort } from "../../src/simulation/domain/ports";
import { SqliteDatabase } from "../../src/simulation/infrastructure/persistence/sqlite-database";
import { SqliteSimRepository } from "../../src/simulation/infrastructure/persistence/sqlite-sim.repository";

class FakeMerchantApi implements MerchantApiPort {
  public seeded: SeededMerchantSpec[] = [];
  async bulkCreate(merchants: SeededMerchantSpec[]): Promise<number> {
    this.seeded = merchants;
    return merchants.length;
  }
}

class FakeSettlementApi implements SettlementApiPort {
  private readonly seen = new Map<string, number>();

  async createSale(request: PlannedSaleRequest): Promise<SettlementSaleOutcome> {
    const key = `${request.merchant_id}:${request.transaction_id}`;
    const prev = this.seen.get(key);
    if (prev !== undefined) {
      return { status: prev === request.presentment_amount_minor ? 200 : 409 };
    }
    this.seen.set(key, request.presentment_amount_minor);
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
}

describe("traffic-simulator HTTP API", () => {
  it("supports health, merchant setup, run lifecycle, and stop with RFC 9457 errors", async () => {
    const sqlite = new SqliteDatabase(":memory:");
    const repo = new SqliteSimRepository(sqlite);
    const merchantApi = new FakeMerchantApi();
    const settlementApi = new FakeSettlementApi();
    const merchantSetup = new MerchantSetupService(merchantApi);
    const runner = new SimulationRunnerService(repo, merchantSetup, settlementApi);
    const app = buildApp({ merchantSetup, runner });

    try {
      const health = await app.inject({ method: "GET", url: "/health" });
      expect(health.statusCode).toBe(200);
      expect(health.json().service).toBe("traffic-simulator");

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
        payload: { seed: 123, tps: 20, duration_seconds: 1, duplicate_ratio_bps: 1000 },
      });
      expect(start.statusCode).toBe(201);
      const runId = start.json().run_id as string;

      await runner.waitForRun(runId);

      const completed = repo.getRun(runId);
      expect(completed?.status).toBe("COMPLETED");
      expect(completed?.counters.total_sent).toBe(20);
      expect(completed?.counters.count_201).toBeGreaterThan(0);

      const totals = repo.getCurrencyTotalsForRun(runId);
      expect(totals.reduce((sum, t) => sum + Number(t.count), 0)).toBe(
        completed?.counters.count_201,
      );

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
