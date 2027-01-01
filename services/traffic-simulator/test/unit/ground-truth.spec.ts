import { describe, expect, it } from "vitest";
import { computeGroundTruthReport } from "../../src/simulation/domain/ground-truth";

describe("computeGroundTruthReport", () => {
  it("passes when counts, minor-unit totals, and audit reconciliation all match", () => {
    const report = computeGroundTruthReport(
      "run-1",
      [
        { currency: "USD", count: 3n, gross_minor: 3500n },
        { currency: "EUR", count: 2n, gross_minor: 2100n },
      ],
      [
        { currency: "USD", count: 3n, gross_minor: 3500n },
        { currency: "EUR", count: 2n, gross_minor: 2100n },
      ],
      true,
    );

    expect(report.matched).toBe(true);
    expect(report.diffs).toHaveLength(2);
    expect(report.diffs.every((d) => d.matched)).toBe(true);
  });

  it("fails on count mismatch, minor-unit drift, or failed audit reconciliation", () => {
    const drift = computeGroundTruthReport(
      "run-2",
      [{ currency: "USD", count: 3n, gross_minor: 3500n }],
      [{ currency: "USD", count: 3n, gross_minor: 3499n }],
      true,
    );
    expect(drift.matched).toBe(false);
    expect(drift.diffs[0].matched).toBe(false);

    const auditFail = computeGroundTruthReport(
      "run-3",
      [{ currency: "USD", count: 1n, gross_minor: 1000n }],
      [{ currency: "USD", count: 1n, gross_minor: 1000n }],
      false,
    );
    expect(auditFail.matched).toBe(false);
    expect(auditFail.diffs[0].matched).toBe(true);
  });
});
