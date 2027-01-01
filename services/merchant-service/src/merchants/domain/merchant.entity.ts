import {
  DomainValidationError,
  ValidationIssue,
} from "./domain-errors";
import {
  MerchantStatus,
  validateCurrencyCode,
  validateFeeBps,
  validateMerchantId,
  validateMerchantName,
  validateMerchantStatus,
  validateNonNegativeMinor,
} from "./value-objects";

export interface Merchant {
  readonly id: string;
  readonly name: string;
  readonly settlement_currency: string;
  readonly fee_bps: number;
  readonly fixed_fee_minor: number;
  readonly min_payout_minor: number;
  readonly status: MerchantStatus;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CreateMerchantInput {
  readonly id?: unknown;
  readonly name: unknown;
  readonly settlement_currency: unknown;
  readonly fee_bps: unknown;
  readonly fixed_fee_minor: unknown;
  readonly min_payout_minor: unknown;
  readonly status?: unknown;
}

export interface UpdateMerchantRulesInput {
  readonly fee_bps: unknown;
  readonly fixed_fee_minor: unknown;
  readonly min_payout_minor: unknown;
}

function collectValidation<T>(
  issues: ValidationIssue[],
  fn: () => T,
): T | undefined {
  try {
    return fn();
  } catch (err) {
    if (err instanceof DomainValidationError && err.errors) {
      issues.push(...err.errors);
      return undefined;
    }
    throw err;
  }
}

export function createMerchantEntity(
  input: CreateMerchantInput,
  now: Date,
  nextId: () => string,
): Merchant {
  const issues: ValidationIssue[] = [];

  const id =
    input.id !== undefined && input.id !== null
      ? collectValidation(issues, () => validateMerchantId(input.id))
      : nextId();
  const name = collectValidation(issues, () => validateMerchantName(input.name));
  const settlement_currency = collectValidation(issues, () =>
    validateCurrencyCode(input.settlement_currency),
  );
  const fee_bps = collectValidation(issues, () => validateFeeBps(input.fee_bps));
  const fixed_fee_minor = collectValidation(issues, () =>
    validateNonNegativeMinor(input.fixed_fee_minor, "fixed_fee_minor"),
  );
  const min_payout_minor = collectValidation(issues, () =>
    validateNonNegativeMinor(input.min_payout_minor, "min_payout_minor"),
  );
  const status =
    input.status !== undefined && input.status !== null
      ? collectValidation(issues, () => validateMerchantStatus(input.status))
      : "ACTIVE";

  if (issues.length > 0) {
    throw new DomainValidationError("Merchant payload failed validation.", issues);
  }

  const timestamp = now.toISOString();
  return {
    id: id!,
    name: name!,
    settlement_currency: settlement_currency!,
    fee_bps: fee_bps!,
    fixed_fee_minor: fixed_fee_minor!,
    min_payout_minor: min_payout_minor!,
    status: status!,
    created_at: timestamp,
    updated_at: timestamp,
  };
}

export function applyRuleUpdate(
  merchant: Merchant,
  input: UpdateMerchantRulesInput,
  now: Date,
): Merchant {
  const issues: ValidationIssue[] = [];

  const fee_bps = collectValidation(issues, () => validateFeeBps(input.fee_bps));
  const fixed_fee_minor = collectValidation(issues, () =>
    validateNonNegativeMinor(input.fixed_fee_minor, "fixed_fee_minor"),
  );
  const min_payout_minor = collectValidation(issues, () =>
    validateNonNegativeMinor(input.min_payout_minor, "min_payout_minor"),
  );

  if (issues.length > 0) {
    throw new DomainValidationError("Merchant rules payload failed validation.", issues);
  }

  return {
    ...merchant,
    fee_bps: fee_bps!,
    fixed_fee_minor: fixed_fee_minor!,
    min_payout_minor: min_payout_minor!,
    updated_at: now.toISOString(),
  };
}

export function applyStatusTransition(
  merchant: Merchant,
  nextStatus: MerchantStatus,
  now: Date,
): Merchant {
  return {
    ...merchant,
    status: nextStatus,
    updated_at: now.toISOString(),
  };
}
