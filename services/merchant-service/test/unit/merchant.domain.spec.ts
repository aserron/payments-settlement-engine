import { describe, expect, it } from "vitest";
import {
  DomainValidationError,
} from "../../src/merchants/domain/domain-errors";
import {
  applyRuleUpdate,
  applyStatusTransition,
  createMerchantEntity,
} from "../../src/merchants/domain/merchant.entity";
import {
  generateMerchantId,
  validateCurrencyCode,
  validateFeeBps,
  validateMerchantId,
  validateMerchantName,
  validateMerchantStatus,
  validateNonNegativeMinor,
  validateReason,
} from "../../src/merchants/domain/value-objects";

describe("merchant domain value objects", () => {
  it("accepts valid ISO 4217 uppercase 3-letter currency codes", () => {
    for (const code of ["USD", "EUR", "BRL", "UYU", "MXN", "ARS", "GBP"]) {
      expect(validateCurrencyCode(code)).toBe(code);
    }
  });

  it("rejects invalid, lowercase, or unknown currency codes", () => {
    for (const invalid of ["usd", "US", "USDD", "ZZZ", "123", "", "  USD"]) {
      expect(() => validateCurrencyCode(invalid)).toThrow(DomainValidationError);
    }
  });

  it("accepts fee_bps integers in [0, 10000] and rejects out-of-range or non-integers", () => {
    expect(validateFeeBps(0)).toBe(0);
    expect(validateFeeBps(250)).toBe(250);
    expect(validateFeeBps(10000)).toBe(10000);

    for (const invalid of [-1, 10001, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => validateFeeBps(invalid)).toThrow(DomainValidationError);
    }
  });

  it("accepts non-negative safe integer minor-unit amounts and rejects negatives or floats", () => {
    expect(validateNonNegativeMinor(0, "fixed_fee_minor")).toBe(0);
    expect(validateNonNegativeMinor(1500, "min_payout_minor")).toBe(1500);

    for (const invalid of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => validateNonNegativeMinor(invalid, "fixed_fee_minor")).toThrow(
        DomainValidationError,
      );
    }
  });

  it("trims valid merchant names and rejects empty or overly long names", () => {
    expect(validateMerchantName("  Acme Digital Goods  ")).toBe("Acme Digital Goods");
    expect(() => validateMerchantName("")).toThrow(DomainValidationError);
    expect(() => validateMerchantName("   ")).toThrow(DomainValidationError);
    expect(() => validateMerchantName("a".repeat(121))).toThrow(DomainValidationError);
  });

  it("validates merchant status enum and optional transition reason", () => {
    expect(validateMerchantStatus("ACTIVE")).toBe("ACTIVE");
    expect(validateMerchantStatus("SUSPENDED")).toBe("SUSPENDED");
    expect(validateMerchantStatus("PAYOUT_HOLD")).toBe("PAYOUT_HOLD");
    expect(() => validateMerchantStatus("CLOSED")).toThrow(DomainValidationError);

    expect(validateReason(undefined)).toBeUndefined();
    expect(validateReason("Compliance review")).toBe("Compliance review");
    expect(() => validateReason("x".repeat(257))).toThrow(DomainValidationError);
  });

  it("generates time-ordered UUIDv7 merchant IDs prefixed with mrc_", () => {
    const id1 = generateMerchantId(1700000000000);
    const id2 = generateMerchantId(1700000001000);
    expect(id1).toMatch(
      /^mrc_[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(id2 > id1).toBe(true);
    expect(validateMerchantId("mrc_custom_001")).toBe("mrc_custom_001");
    expect(() => validateMerchantId("   ")).toThrow(DomainValidationError);
  });
});

describe("merchant entity lifecycle", () => {
  const baseTime = new Date("2027-01-01T12:00:00.000Z");

  it("defaults status to ACTIVE when omitted and preserves explicit deterministic id", () => {
    const merchant = createMerchantEntity(
      {
        id: "mrc_seeded_001",
        name: "Latam Commerce",
        settlement_currency: "UYU",
        fee_bps: 300,
        fixed_fee_minor: 500,
        min_payout_minor: 10000,
      },
      baseTime,
      () => "mrc_generated",
    );

    expect(merchant).toEqual({
      id: "mrc_seeded_001",
      name: "Latam Commerce",
      settlement_currency: "UYU",
      fee_bps: 300,
      fixed_fee_minor: 500,
      min_payout_minor: 10000,
      status: "ACTIVE",
      created_at: "2027-01-01T12:00:00.000Z",
      updated_at: "2027-01-01T12:00:00.000Z",
    });
  });

  it("updates rules prospectively without altering id, status, or created_at", () => {
    const created = createMerchantEntity(
      {
        name: "Acme",
        settlement_currency: "USD",
        fee_bps: 250,
        fixed_fee_minor: 30,
        min_payout_minor: 5000,
      },
      baseTime,
      () => "mrc_001",
    );

    const later = new Date("2027-01-02T09:30:00.000Z");
    const updated = applyRuleUpdate(
      created,
      { fee_bps: 190, fixed_fee_minor: 50, min_payout_minor: 10000 },
      later,
    );

    expect(updated.id).toBe("mrc_001");
    expect(updated.status).toBe("ACTIVE");
    expect(updated.created_at).toBe(created.created_at);
    expect(updated.updated_at).toBe("2027-01-02T09:30:00.000Z");
    expect(updated.fee_bps).toBe(190);
    expect(updated.fixed_fee_minor).toBe(50);
    expect(updated.min_payout_minor).toBe(10000);
  });

  it("allows transitions across ACTIVE, PAYOUT_HOLD, and SUSPENDED", () => {
    const created = createMerchantEntity(
      {
        name: "Acme",
        settlement_currency: "USD",
        fee_bps: 250,
        fixed_fee_minor: 30,
        min_payout_minor: 5000,
      },
      baseTime,
      () => "mrc_001",
    );

    const held = applyStatusTransition(
      created,
      "PAYOUT_HOLD",
      new Date("2027-01-01T13:00:00.000Z"),
    );
    const suspended = applyStatusTransition(
      held,
      "SUSPENDED",
      new Date("2027-01-01T14:00:00.000Z"),
    );
    const activeAgain = applyStatusTransition(
      suspended,
      "ACTIVE",
      new Date("2027-01-01T15:00:00.000Z"),
    );

    expect(held.status).toBe("PAYOUT_HOLD");
    expect(suspended.status).toBe("SUSPENDED");
    expect(activeAgain.status).toBe("ACTIVE");
    expect(activeAgain.created_at).toBe(created.created_at);
    expect(activeAgain.updated_at).toBe("2027-01-01T15:00:00.000Z");
  });
});
