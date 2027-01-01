import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MerchantAlreadyExistsError } from "../../src/merchants/domain/domain-errors";
import { Merchant } from "../../src/merchants/domain/merchant.entity";
import { SqliteDatabase } from "../../src/merchants/infrastructure/persistence/sqlite-database";
import { SqliteMerchantRepository } from "../../src/merchants/infrastructure/persistence/sqlite-merchant.repository";

function makeMerchant(overrides: Partial<Merchant> & { id: string }): Merchant {
  return {
    name: `Merchant ${overrides.id}`,
    settlement_currency: "USD",
    fee_bps: 250,
    fixed_fee_minor: 30,
    min_payout_minor: 5000,
    status: "ACTIVE",
    created_at: "2027-01-01T12:00:00.000Z",
    updated_at: "2027-01-01T12:00:00.000Z",
    ...overrides,
  };
}

describe("SqliteMerchantRepository (WAL integration)", () => {
  let tempDir: string;
  let sqlite: SqliteDatabase;
  let repo: SqliteMerchantRepository;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "pse-merchant-sqlite-"));
    sqlite = new SqliteDatabase(join(tempDir, "merchants.db"));
    repo = new SqliteMerchantRepository(sqlite);
  });

  afterEach(() => {
    sqlite.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("enforces WAL mode, busy_timeout=5000, and foreign_keys=ON", () => {
    expect(sqlite.getPragmas()).toEqual({
      journalMode: "wal",
      busyTimeout: 5000,
      foreignKeys: 1,
    });
    expect(sqlite.ping()).toBe(true);
  });

  it("enforces foreign key constraints on merchant_status_history", () => {
    expect(() =>
      sqlite.db
        .prepare(
          `INSERT INTO merchant_status_history
             (merchant_id, previous_status, new_status, reason, changed_at)
           VALUES ('mrc_nonexistent', NULL, 'ACTIVE', NULL, '2027-01-01T12:00:00.000Z')`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);
  });

  it("persists CRUD operations and status transition history atomically", () => {
    const m = makeMerchant({ id: "mrc_001" });
    repo.insert(m);
    expect(repo.findById("mrc_001")).toEqual(m);

    const updatedRules: Merchant = {
      ...m,
      fee_bps: 180,
      fixed_fee_minor: 15,
      min_payout_minor: 2000,
      updated_at: "2027-01-01T13:00:00.000Z",
    };
    repo.updateRules(updatedRules);
    expect(repo.findById("mrc_001")).toEqual(updatedRules);

    const held: Merchant = {
      ...updatedRules,
      status: "PAYOUT_HOLD",
      updated_at: "2027-01-01T14:00:00.000Z",
    };
    repo.updateStatus(held, "ACTIVE", "Risk review");
    expect(repo.findById("mrc_001")?.status).toBe("PAYOUT_HOLD");

    const history = sqlite.db
      .prepare(
        `SELECT previous_status, new_status, reason
         FROM merchant_status_history
         WHERE merchant_id = 'mrc_001'
         ORDER BY id ASC`,
      )
      .all() as Array<{
      previous_status: string | null;
      new_status: string;
      reason: string | null;
    }>;

    expect(history).toEqual([
      { previous_status: null, new_status: "ACTIVE", reason: null },
      { previous_status: "ACTIVE", new_status: "PAYOUT_HOLD", reason: "Risk review" },
    ]);
  });

  it("rolls back entire bulkInsert on mid-batch duplicate ID conflict", () => {
    repo.insert(makeMerchant({ id: "mrc_existing" }));

    expect(() =>
      repo.bulkInsert([
        makeMerchant({ id: "mrc_new_1" }),
        makeMerchant({ id: "mrc_existing" }),
      ]),
    ).toThrow(MerchantAlreadyExistsError);

    expect(repo.findById("mrc_new_1")).toBeNull();
    expect(repo.list({ limit: 10 })).toHaveLength(1);
  });

  it("paginates and filters merchants deterministically by id", () => {
    repo.bulkInsert([
      makeMerchant({ id: "mrc_01", status: "ACTIVE" }),
      makeMerchant({ id: "mrc_02", status: "SUSPENDED" }),
      makeMerchant({ id: "mrc_03", status: "ACTIVE" }),
      makeMerchant({ id: "mrc_04", status: "PAYOUT_HOLD" }),
    ]);

    expect(repo.list({ limit: 2 }).map((m) => m.id)).toEqual(["mrc_01", "mrc_02"]);
    expect(repo.list({ afterId: "mrc_02", limit: 2 }).map((m) => m.id)).toEqual([
      "mrc_03",
      "mrc_04",
    ]);
    expect(repo.list({ status: "ACTIVE", limit: 10 }).map((m) => m.id)).toEqual([
      "mrc_01",
      "mrc_03",
    ]);
  });
});
