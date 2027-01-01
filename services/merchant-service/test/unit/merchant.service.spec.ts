import { beforeEach, describe, expect, it } from "vitest";
import { MerchantApplicationService } from "../../src/merchants/application/merchant.service";
import {
  DomainValidationError,
  InvalidQueryError,
  MerchantAlreadyExistsError,
  MerchantNotFoundError,
} from "../../src/merchants/domain/domain-errors";
import { Merchant } from "../../src/merchants/domain/merchant.entity";
import {
  ClockPort,
  IdGeneratorPort,
  ListMerchantsFilter,
  MerchantRepositoryPort,
} from "../../src/merchants/domain/merchant.repository.port";
import { MerchantStatus } from "../../src/merchants/domain/value-objects";

class InMemoryMerchantRepository implements MerchantRepositoryPort {
  private readonly store = new Map<string, Merchant>();
  public readonly statusHistory: Array<{
    merchantId: string;
    previousStatus: MerchantStatus | null;
    newStatus: MerchantStatus;
    reason?: string;
    changedAt: string;
  }> = [];

  insert(merchant: Merchant): Merchant {
    if (this.store.has(merchant.id)) {
      throw new MerchantAlreadyExistsError(merchant.id);
    }
    this.store.set(merchant.id, { ...merchant });
    this.statusHistory.push({
      merchantId: merchant.id,
      previousStatus: null,
      newStatus: merchant.status,
      changedAt: merchant.created_at,
    });
    return { ...merchant };
  }

  bulkInsert(merchants: Merchant[]): Merchant[] {
    for (const merchant of merchants) {
      if (this.store.has(merchant.id)) {
        throw new MerchantAlreadyExistsError(merchant.id);
      }
    }
    return merchants.map((merchant) => this.insert(merchant));
  }

  findById(id: string): Merchant | null {
    const found = this.store.get(id);
    return found ? { ...found } : null;
  }

  list(filter: ListMerchantsFilter): Merchant[] {
    return Array.from(this.store.values())
      .filter((m) => (filter.status ? m.status === filter.status : true))
      .filter((m) => (filter.afterId ? m.id > filter.afterId : true))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, filter.limit)
      .map((m) => ({ ...m }));
  }

  updateRules(merchant: Merchant): Merchant {
    this.store.set(merchant.id, { ...merchant });
    return { ...merchant };
  }

  updateStatus(
    merchant: Merchant,
    previousStatus: MerchantStatus,
    reason?: string,
  ): Merchant {
    this.store.set(merchant.id, { ...merchant });
    this.statusHistory.push({
      merchantId: merchant.id,
      previousStatus,
      newStatus: merchant.status,
      reason,
      changedAt: merchant.updated_at,
    });
    return { ...merchant };
  }

  updateRulesAtomic(id: string, transform: (current: Merchant) => Merchant): Merchant {
    const existing = this.findById(id);
    if (!existing) {
      throw new MerchantNotFoundError(id);
    }
    return this.updateRules(transform(existing));
  }

  updateStatusAtomic(
    id: string,
    transform: (current: Merchant) => { updated: Merchant; previousStatus: MerchantStatus; reason?: string },
  ): Merchant {
    const existing = this.findById(id);
    if (!existing) {
      throw new MerchantNotFoundError(id);
    }
    const { updated, previousStatus, reason } = transform(existing);
    return this.updateStatus(updated, previousStatus, reason);
  }

  ping(): boolean {
    return true;
  }
}

describe("MerchantApplicationService", () => {
  let repo: InMemoryMerchantRepository;
  let currentTime: Date;
  let seq: number;
  let service: MerchantApplicationService;

  beforeEach(() => {
    repo = new InMemoryMerchantRepository();
    currentTime = new Date("2027-01-01T12:00:00.000Z");
    seq = 0;

    const clock: ClockPort = { now: () => currentTime };
    const idGen: IdGeneratorPort = {
      nextMerchantId: () => `mrc_gen_${String(++seq).padStart(4, "0")}`,
    };
    service = new MerchantApplicationService(repo, clock, idGen);
  });

  it("creates a merchant and rejects duplicate IDs with MerchantAlreadyExistsError", () => {
    const created = service.createMerchant({
      id: "mrc_alpha",
      name: "Alpha Store",
      settlement_currency: "USD",
      fee_bps: 250,
      fixed_fee_minor: 30,
      min_payout_minor: 5000,
    });

    expect(created.id).toBe("mrc_alpha");
    expect(created.status).toBe("ACTIVE");
    expect(service.getMerchant("mrc_alpha")).toEqual(created);

    expect(() =>
      service.createMerchant({
        id: "mrc_alpha",
        name: "Alpha Clone",
        settlement_currency: "USD",
        fee_bps: 250,
        fixed_fee_minor: 30,
        min_payout_minor: 5000,
      }),
    ).toThrow(MerchantAlreadyExistsError);
  });

  it("throws MerchantNotFoundError for unknown merchant IDs", () => {
    expect(() => service.getMerchant("mrc_missing")).toThrow(MerchantNotFoundError);
  });

  it("bulk-creates merchants atomically and rejects empty or duplicate batches", () => {
    expect(() => service.bulkCreateMerchants({ merchants: [] })).toThrow(
      DomainValidationError,
    );

    expect(() =>
      service.bulkCreateMerchants({
        merchants: [
          {
            id: "mrc_dup",
            name: "First",
            settlement_currency: "USD",
            fee_bps: 100,
            fixed_fee_minor: 0,
            min_payout_minor: 0,
          },
          {
            id: "mrc_dup",
            name: "Second",
            settlement_currency: "EUR",
            fee_bps: 100,
            fixed_fee_minor: 0,
            min_payout_minor: 0,
          },
        ],
      }),
    ).toThrow(MerchantAlreadyExistsError);

    expect(service.listMerchants({}).items).toHaveLength(0);

    const res = service.bulkCreateMerchants({
      merchants: [
        {
          id: "mrc_b1",
          name: "Beta 1",
          settlement_currency: "BRL",
          fee_bps: 200,
          fixed_fee_minor: 50,
          min_payout_minor: 1000,
        },
        {
          id: "mrc_b2",
          name: "Beta 2",
          settlement_currency: "UYU",
          fee_bps: 250,
          fixed_fee_minor: 100,
          min_payout_minor: 2000,
          status: "PAYOUT_HOLD",
        },
      ],
    });

    expect(res.created_count).toBe(2);
    expect(res.merchants.map((m) => m.id)).toEqual(["mrc_b1", "mrc_b2"]);
  });

  it("paginates merchants by cursor and filters by status", () => {
    for (let i = 1; i <= 3; i++) {
      service.createMerchant({
        id: `mrc_p${i}`,
        name: `Merchant ${i}`,
        settlement_currency: "USD",
        fee_bps: 100,
        fixed_fee_minor: 0,
        min_payout_minor: 0,
        status: i === 2 ? "PAYOUT_HOLD" : "ACTIVE",
      });
    }

    const page1 = service.listMerchants({ limit: 2 });
    expect(page1.items.map((m) => m.id)).toEqual(["mrc_p1", "mrc_p2"]);
    expect(page1.next_cursor).toBeTruthy();

    const page2 = service.listMerchants({ limit: 2, cursor: page1.next_cursor ?? undefined });
    expect(page2.items.map((m) => m.id)).toEqual(["mrc_p3"]);
    expect(page2.next_cursor).toBeNull();

    const held = service.listMerchants({ status: "PAYOUT_HOLD" });
    expect(held.items.map((m) => m.id)).toEqual(["mrc_p2"]);

    expect(() => service.listMerchants({ limit: 0 })).toThrow(InvalidQueryError);
    expect(() => service.listMerchants({ limit: 201 })).toThrow(InvalidQueryError);
    expect(() => service.listMerchants({ cursor: "not-valid-cursor" })).toThrow(
      InvalidQueryError,
    );
  });

  it("updates merchant rules and records status transition history", () => {
    service.createMerchant({
      id: "mrc_ops",
      name: "Ops Store",
      settlement_currency: "USD",
      fee_bps: 200,
      fixed_fee_minor: 25,
      min_payout_minor: 1000,
    });

    currentTime = new Date("2027-01-01T13:00:00.000Z");
    const updatedRules = service.updateRules("mrc_ops", {
      fee_bps: 150,
      fixed_fee_minor: 10,
      min_payout_minor: 2500,
    });
    expect(updatedRules.fee_bps).toBe(150);
    expect(updatedRules.updated_at).toBe("2027-01-01T13:00:00.000Z");
    expect(updatedRules.created_at).toBe("2027-01-01T12:00:00.000Z");

    currentTime = new Date("2027-01-01T14:00:00.000Z");
    const updatedStatus = service.updateStatus("mrc_ops", {
      status: "PAYOUT_HOLD",
      reason: "Manual risk review",
    });
    expect(updatedStatus.status).toBe("PAYOUT_HOLD");
    expect(repo.statusHistory).toHaveLength(2);
    expect(repo.statusHistory[1]).toEqual({
      merchantId: "mrc_ops",
      previousStatus: "ACTIVE",
      newStatus: "PAYOUT_HOLD",
      reason: "Manual risk review",
      changedAt: "2027-01-01T14:00:00.000Z",
    });
  });
});
