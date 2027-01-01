import { CurrencyExpectedTotal } from "./entities";

export interface CurrencyActualTotal {
  currency: string;
  count: bigint;
  gross_minor: bigint;
}

export interface CurrencyParityDiff {
  currency: string;
  expected_count: number;
  actual_count: number;
  expected_gross_minor: number;
  actual_gross_minor: number;
  matched: boolean;
}

export interface GroundTruthReport {
  run_id: string;
  matched: boolean;
  diffs: CurrencyParityDiff[];
}

/**
 * Compare expected SQLite 201 Created totals against audit-monitor-service totals
 * using exact BigInt minor-unit arithmetic.
 */
export function computeGroundTruthReport(
  runId: string,
  expected: readonly CurrencyExpectedTotal[],
  actual: readonly CurrencyActualTotal[],
  auditReconciliationPassed: boolean,
): GroundTruthReport {
  const expectedMap = new Map<string, CurrencyExpectedTotal>();
  for (const row of expected) {
    expectedMap.set(row.currency, row);
  }

  const actualMap = new Map<string, CurrencyActualTotal>();
  for (const row of actual) {
    actualMap.set(row.currency, row);
  }

  const allCurrencies = Array.from(
    new Set([...expectedMap.keys(), ...actualMap.keys()]),
  ).sort();

  const diffs: CurrencyParityDiff[] = allCurrencies.map((currency) => {
    const exp = expectedMap.get(currency);
    const act = actualMap.get(currency);
    const expectedCount = exp?.count ?? 0n;
    const actualCount = act?.count ?? 0n;
    const expectedGross = exp?.gross_minor ?? 0n;
    const actualGross = act?.gross_minor ?? 0n;

    return {
      currency,
      expected_count: Number(expectedCount),
      actual_count: Number(actualCount),
      expected_gross_minor: Number(expectedGross),
      actual_gross_minor: Number(actualGross),
      matched: expectedCount === actualCount && expectedGross === actualGross,
    };
  });

  return {
    run_id: runId,
    matched: auditReconciliationPassed && diffs.every((d) => d.matched),
    diffs,
  };
}
