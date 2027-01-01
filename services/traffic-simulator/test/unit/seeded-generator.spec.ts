import { describe, expect, it } from "vitest";
import {
  DEFAULT_CURRENCY_WEIGHTS,
  generateMerchantPool,
  generateWorkloadPlan,
} from "../../src/simulation/domain/workload-generator";

describe("seeded workload generator", () => {
  it("produces identical merchant pools for the same seed", () => {
    const a = generateMerchantPool(42, 20);
    const b = generateMerchantPool(42, 20);
    const c = generateMerchantPool(43, 20);

    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.filter((m) => m.status === "PAYOUT_HOLD").length).toBe(2);
  });

  it("produces identical request sequences with replays, mutations, and cross-merchant dups", () => {
    const pool = generateMerchantPool(777, 10).map((m) => m.id);
    const cfg = {
      seed: 777,
      totalRequests: 200,
      tps: 50,
      zipfExponent: 1.3,
      duplicateRatioBps: 2000,
      mutationRatioBps: 1500,
      crossMerchantDupRatioBps: 1000,
      currencyWeights: DEFAULT_CURRENCY_WEIGHTS,
      ticketMedianMinor: 5000,
      ticketSigma: 0.6,
    };

    const run1 = generateWorkloadPlan(cfg, pool);
    const run2 = generateWorkloadPlan(cfg, pool);
    const run3 = generateWorkloadPlan({ ...cfg, seed: 778 }, pool);

    expect(run1).toEqual(run2);
    expect(run1).not.toEqual(run3);
    expect(run1.every((r) => Number.isInteger(r.presentment_amount_minor) && r.presentment_amount_minor > 0)).toBe(true);

    expect(run1.some((r) => r.kind === "NEW")).toBe(true);
    expect(run1.some((r) => r.kind === "REPLAY")).toBe(true);
    expect(run1.some((r) => r.kind === "MUTATION")).toBe(true);
    expect(run1.some((r) => r.kind === "CROSS_MERCHANT")).toBe(true);

    // Zipf skew should concentrate NEW requests on top-ranked merchant over last-ranked merchant.
    const counts = new Map<string, number>();
    for (const req of run1) {
      if (req.kind === "NEW") {
        counts.set(req.merchant_id, (counts.get(req.merchant_id) ?? 0) + 1);
      }
    }
    expect(counts.get(pool[0]) ?? 0).toBeGreaterThan(counts.get(pool[pool.length - 1]) ?? 0);
  });
});
