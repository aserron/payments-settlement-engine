import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../src/simulation/infrastructure/persistence/sqlite-database";
import { SqliteSimRepository } from "../../src/simulation/infrastructure/persistence/sqlite-sim.repository";

describe("SqliteSimRepository", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces WAL mode, busy_timeout, foreign_keys, and exact currency totals", () => {
    const dir = mkdtempSync(join(tmpdir(), "pse-sim-"));
    dirs.push(dir);
    const db = new SqliteDatabase(join(dir, "sim.db"));
    try {
      const journalMode = db.db.prepare("PRAGMA journal_mode;").get() as { journal_mode: string };
      const busyTimeout = db.db.prepare("PRAGMA busy_timeout;").get() as { timeout: number };
      const foreignKeys = db.db.prepare("PRAGMA foreign_keys;").get() as { foreign_keys: number };

      expect(journalMode.journal_mode.toLowerCase()).toBe("wal");
      expect(busyTimeout.timeout).toBe(5000);
      expect(foreignKeys.foreign_keys).toBe(1);

      const repo = new SqliteSimRepository(db);
      const runId = "01950a00-0000-7000-8000-000000000001";
      repo.createRun({
        run_id: runId,
        preset: "steady-state",
        status: "RUNNING",
        seed: 1001,
        started_at: "2027-01-01T12:00:00Z",
        ended_at: null,
        counters: {
          total_sent: 0,
          count_201: 0,
          count_200: 0,
          count_409: 0,
          count_422: 0,
          count_503: 0,
          count_other_error: 0,
        },
      });

      repo.recordAcceptedSalesBatch([
        {
          run_id: runId,
          sale_id: "s1",
          merchant_id: "mrc_1",
          transaction_id: "tx_1",
          presentment_currency: "USD",
          presentment_amount_minor: 1000,
          settlement_currency: "USD",
          settlement_gross_minor: 1000,
          fee_minor: 20,
          net_merchant_minor: 980,
          accepted_at: "2027-01-01T12:00:01Z",
        },
        {
          run_id: runId,
          sale_id: "s2",
          merchant_id: "mrc_2",
          transaction_id: "tx_2",
          presentment_currency: "EUR",
          presentment_amount_minor: 2000,
          settlement_currency: "USD",
          settlement_gross_minor: 2160,
          fee_minor: 50,
          net_merchant_minor: 2110,
          accepted_at: "2027-01-01T12:00:02Z",
        },
      ]);

      const totals = repo.getCurrencyTotalsForRun(runId);
      expect(totals).toEqual([
        { currency: "USD", count: 2n, gross_minor: 3160n },
      ]);

      const runId2 = "01950a00-0000-7000-8000-000000000002";
      repo.createRun({
        run_id: runId2,
        preset: "steady-state",
        status: "COMPLETED",
        seed: 1002,
        started_at: "2027-01-01T12:01:00Z",
        ended_at: "2027-01-01T12:01:01Z",
        counters: {
          total_sent: 1,
          count_201: 1,
          count_200: 0,
          count_409: 0,
          count_422: 0,
          count_503: 0,
          count_other_error: 0,
        },
      });
      repo.recordAcceptedSale({
        run_id: runId2,
        sale_id: "s3",
        merchant_id: "mrc_3",
        transaction_id: "tx_3",
        presentment_currency: "EUR",
        presentment_amount_minor: 500,
        settlement_currency: "EUR",
        settlement_gross_minor: 500,
        fee_minor: 5,
        net_merchant_minor: 495,
        accepted_at: "2027-01-01T12:01:01Z",
      });

      expect(repo.getAllCurrencyTotals()).toEqual([
        { currency: "EUR", count: 1n, gross_minor: 500n },
        { currency: "USD", count: 2n, gross_minor: 3160n },
      ]);
    } finally {
      db.close();
    }
  });
});
