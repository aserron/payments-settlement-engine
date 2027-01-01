export type SimRunStatus = "RUNNING" | "COMPLETED" | "STOPPED" | "FAILED";

export type PlannedRequestKind = "NEW" | "REPLAY" | "MUTATION" | "CROSS_MERCHANT";

export interface SimOutcomeCounters {
  total_sent: number;
  count_201: number;
  count_200: number;
  count_409: number;
  count_422: number;
  count_503: number;
  count_other_error: number;
}

export interface SimRun {
  run_id: string;
  preset: string | null;
  status: SimRunStatus;
  seed: number;
  started_at: string;
  ended_at: string | null;
  counters: SimOutcomeCounters;
}

export interface SimAcceptedSale {
  run_id: string;
  sale_id: string;
  merchant_id: string;
  transaction_id: string;
  presentment_currency: string;
  presentment_amount_minor: number;
  settlement_currency: string;
  settlement_gross_minor: number;
  fee_minor: number;
  net_merchant_minor: number;
  accepted_at: string;
}

export interface CurrencyExpectedTotal {
  currency: string;
  count: bigint;
  gross_minor: bigint;
}

export interface SeededMerchantSpec {
  id: string;
  name: string;
  settlement_currency: string;
  fee_bps: number;
  fixed_fee_minor: number;
  min_payout_minor: number;
  status: "ACTIVE" | "PAYOUT_HOLD";
}

export interface WeightedCurrency {
  currency: string;
  weight: number;
}

export interface WorkloadConfig {
  seed: number;
  totalRequests: number;
  tps: number;
  zipfExponent: number;
  duplicateRatioBps: number;
  mutationRatioBps: number;
  crossMerchantDupRatioBps: number;
  currencyWeights: readonly WeightedCurrency[];
  ticketMedianMinor: number;
  ticketSigma: number;
}

export interface PlannedSaleRequest {
  kind: PlannedRequestKind;
  merchant_id: string;
  transaction_id: string;
  presentment_amount_minor: number;
  presentment_currency: string;
}

export interface SettlementSalePayload {
  sale_id: string;
  merchant_id: string;
  transaction_id: string;
  presentment_amount_minor: number;
  presentment_currency: string;
  settlement_currency: string;
  settlement_gross_minor: number;
  fee_minor: number;
  net_merchant_minor: number;
  created_at: string;
}

export interface SettlementSaleOutcome {
  status: number;
  sale?: SettlementSalePayload;
}
