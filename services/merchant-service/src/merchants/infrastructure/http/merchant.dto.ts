import { InvalidQueryError } from "../../domain/domain-errors";
import {
  CreateMerchantInput,
  UpdateMerchantRulesInput,
} from "../../domain/merchant.entity";
import {
  BulkCreateMerchantsInput,
  UpdateMerchantStatusInput,
} from "../../application/merchant.use-cases";

function assertObject(body: unknown, label: string): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new InvalidQueryError(`${label} must be a JSON object.`);
  }
  return body as Record<string, unknown>;
}

export function parseCreateMerchantDto(body: unknown): CreateMerchantInput {
  const obj = assertObject(body, "Request body");
  return {
    id: obj.id,
    name: obj.name,
    settlement_currency: obj.settlement_currency,
    fee_bps: obj.fee_bps,
    fixed_fee_minor: obj.fixed_fee_minor,
    min_payout_minor: obj.min_payout_minor,
    status: obj.status,
  };
}

export function parseBulkCreateMerchantsDto(body: unknown): BulkCreateMerchantsInput {
  const obj = assertObject(body, "Request body");
  if (!Array.isArray(obj.merchants)) {
    throw new InvalidQueryError("Field 'merchants' must be an array.");
  }
  return {
    merchants: obj.merchants.map((item, idx) => {
      const entry = assertObject(item, `merchants[${idx}]`);
      return {
        id: entry.id,
        name: entry.name,
        settlement_currency: entry.settlement_currency,
        fee_bps: entry.fee_bps,
        fixed_fee_minor: entry.fixed_fee_minor,
        min_payout_minor: entry.min_payout_minor,
        status: entry.status,
      };
    }),
  };
}

export function parseUpdateRulesDto(body: unknown): UpdateMerchantRulesInput {
  const obj = assertObject(body, "Request body");
  return {
    fee_bps: obj.fee_bps,
    fixed_fee_minor: obj.fixed_fee_minor,
    min_payout_minor: obj.min_payout_minor,
  };
}

export function parseUpdateStatusDto(body: unknown): UpdateMerchantStatusInput {
  const obj = assertObject(body, "Request body");
  return {
    status: obj.status,
    reason: obj.reason,
  };
}
