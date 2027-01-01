import {
  PlannedSaleRequest,
  SeededMerchantSpec,
  WeightedCurrency,
  WorkloadConfig,
} from "./entities";
import { SeededPrng } from "./prng";

export const DEFAULT_CURRENCY_WEIGHTS: readonly WeightedCurrency[] = [
  { currency: "USD", weight: 40 },
  { currency: "EUR", weight: 25 },
  { currency: "BRL", weight: 15 },
  { currency: "UYU", weight: 10 },
  { currency: "GBP", weight: 10 },
];

/**
 * Deterministically generate a merchant pool from `(seed, count)`.
 * Calling with identical arguments always produces byte-for-byte identical output.
 */
export function generateMerchantPool(
  seed: number,
  count: number,
): SeededMerchantSpec[] {
  const prng = new SeededPrng(seed ^ 0x5f3759df);
  const pool: SeededMerchantSpec[] = [];

  for (let i = 1; i <= count; i++) {
    const idx = String(i).padStart(4, "0");
    const settlementCurrency = prng.sampleWeighted(DEFAULT_CURRENCY_WEIGHTS).currency;
    const feeBps = prng.nextInt(50, 300);
    const fixedFeeMinor = prng.nextInt(0, 25);
    const minPayoutMinor = prng.nextInt(0, 2000);
    // Reserve ~10% PAYOUT_HOLD merchants when seeding a pool of 5+.
    const status: "ACTIVE" | "PAYOUT_HOLD" =
      count >= 5 && i % 10 === 0 ? "PAYOUT_HOLD" : "ACTIVE";

    pool.push({
      id: `mrc_sim_${seed}_${idx}`,
      name: `Sim Merchant ${idx} (seed ${seed})`,
      settlement_currency: settlementCurrency,
      fee_bps: feeBps,
      fixed_fee_minor: fixedFeeMinor,
      min_payout_minor: minPayoutMinor,
      status,
    });
  }

  return pool;
}

/**
 * Deterministically generate a sale request sequence including optional exact replays,
 * conflicting payload mutations, and cross-merchant transaction_id collisions.
 */
export function generateWorkloadPlan(
  config: WorkloadConfig,
  merchantIds: readonly string[],
): PlannedSaleRequest[] {
  if (merchantIds.length === 0 || config.totalRequests <= 0) {
    return [];
  }

  const prng = new SeededPrng(config.seed);
  const currencies =
    config.currencyWeights.length > 0
      ? config.currencyWeights
      : DEFAULT_CURRENCY_WEIGHTS;

  const plan: PlannedSaleRequest[] = [];
  const emitted: PlannedSaleRequest[] = [];

  for (let seq = 1; seq <= config.totalRequests; seq++) {
    const roll = prng.nextInt(0, 9999);
    const canReferencePrior = emitted.length > 0;

    if (canReferencePrior && roll < config.duplicateRatioBps) {
      const prior = emitted[prng.nextInt(0, emitted.length - 1)];
      plan.push({
        kind: "REPLAY",
        merchant_id: prior.merchant_id,
        transaction_id: prior.transaction_id,
        presentment_amount_minor: prior.presentment_amount_minor,
        presentment_currency: prior.presentment_currency,
      });
      continue;
    }

    const mutationCutoff = config.duplicateRatioBps + config.mutationRatioBps;
    if (canReferencePrior && roll < mutationCutoff) {
      const prior = emitted[prng.nextInt(0, emitted.length - 1)];
      plan.push({
        kind: "MUTATION",
        merchant_id: prior.merchant_id,
        transaction_id: prior.transaction_id,
        presentment_amount_minor: prior.presentment_amount_minor + 100,
        presentment_currency: prior.presentment_currency,
      });
      continue;
    }

    const crossCutoff = mutationCutoff + config.crossMerchantDupRatioBps;
    if (canReferencePrior && merchantIds.length > 1 && roll < crossCutoff) {
      const prior = emitted[prng.nextInt(0, emitted.length - 1)];
      const otherCandidates = merchantIds.filter((id) => id !== prior.merchant_id);
      const otherMerchant =
        otherCandidates[prng.nextInt(0, otherCandidates.length - 1)];
      const req: PlannedSaleRequest = {
        kind: "CROSS_MERCHANT",
        merchant_id: otherMerchant,
        transaction_id: prior.transaction_id,
        presentment_amount_minor: prior.presentment_amount_minor,
        presentment_currency: prior.presentment_currency,
      };
      plan.push(req);
      emitted.push(req);
      continue;
    }

    const merchantIndex = prng.sampleZipfIndex(
      merchantIds.length,
      config.zipfExponent,
    );
    const currency = prng.sampleWeighted(currencies).currency;
    const amountMinor = prng.sampleLogNormalMinor(
      config.ticketMedianMinor,
      config.ticketSigma,
    );
    const txId = `tx_s${config.seed}_${String(seq).padStart(6, "0")}`;

    const req: PlannedSaleRequest = {
      kind: "NEW",
      merchant_id: merchantIds[merchantIndex],
      transaction_id: txId,
      presentment_amount_minor: amountMinor,
      presentment_currency: currency,
    };
    plan.push(req);
    emitted.push(req);
  }

  return plan;
}
