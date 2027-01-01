import { randomBytes } from "node:crypto";
import { DomainValidationError } from "./domain-errors";

export const MERCHANT_STATUSES = [
  "ACTIVE",
  "SUSPENDED",
  "PAYOUT_HOLD",
] as const;

export type MerchantStatus = (typeof MERCHANT_STATUSES)[number];

const MERCHANT_STATUS_SET: ReadonlySet<string> = new Set(MERCHANT_STATUSES);
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const SUPPORTED_ISO_4217: ReadonlySet<string> = new Set(
  Intl.supportedValuesOf("currency"),
);

export function validateCurrencyCode(value: unknown, field = "settlement_currency"): string {
  if (typeof value !== "string" || !CURRENCY_CODE_PATTERN.test(value)) {
    throw new DomainValidationError("Invalid ISO 4217 currency code.", [
      {
        field,
        message: "Must be an uppercase 3-letter ISO 4217 currency code.",
      },
    ]);
  }
  if (!SUPPORTED_ISO_4217.has(value)) {
    throw new DomainValidationError("Unsupported ISO 4217 currency code.", [
      {
        field,
        message: `Currency '${value}' is not a recognized ISO 4217 code.`,
      },
    ]);
  }
  return value;
}

export function validateFeeBps(value: unknown, field = "fee_bps"): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10000) {
    throw new DomainValidationError("Invalid fee basis points.", [
      {
        field,
        message: "Must be an integer between 0 and 10000 inclusive.",
      },
    ]);
  }
  return value;
}

export function validateNonNegativeMinor(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new DomainValidationError("Invalid minor-unit monetary amount.", [
      {
        field,
        message: "Must be a non-negative integer in ISO 4217 minor units.",
      },
    ]);
  }
  return value;
}

export function validateMerchantName(value: unknown, field = "name"): string {
  if (typeof value !== "string") {
    throw new DomainValidationError("Invalid merchant name.", [
      { field, message: "Must be a non-empty string up to 120 characters." },
    ]);
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 120) {
    throw new DomainValidationError("Invalid merchant name.", [
      { field, message: "Must be between 1 and 120 characters after trimming." },
    ]);
  }
  return trimmed;
}

export function validateMerchantId(value: unknown, field = "id"): string {
  if (typeof value !== "string") {
    throw new DomainValidationError("Invalid merchant identifier.", [
      { field, message: "Must be a non-empty string." },
    ]);
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 128) {
    throw new DomainValidationError("Invalid merchant identifier.", [
      { field, message: "Must be between 1 and 128 characters." },
    ]);
  }
  return trimmed;
}

export function validateMerchantStatus(value: unknown, field = "status"): MerchantStatus {
  if (typeof value !== "string" || !MERCHANT_STATUS_SET.has(value)) {
    throw new DomainValidationError("Invalid merchant status.", [
      {
        field,
        message: `Must be one of: ${MERCHANT_STATUSES.join(", ")}.`,
      },
    ]);
  }
  return value as MerchantStatus;
}

export function validateReason(value: unknown, field = "reason"): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string" || value.length > 256) {
    throw new DomainValidationError("Invalid transition reason.", [
      { field, message: "Must be a string up to 256 characters." },
    ]);
  }
  return value;
}

/**
 * Generates a time-ordered RFC 9562 UUIDv7 identifier prefixed with `mrc_`.
 */
export function generateMerchantId(nowMs: number = Date.now()): string {
  const bytes = randomBytes(16);
  const ts = BigInt(nowMs);
  bytes[0] = Number((ts >> 40n) & 0xffn);
  bytes[1] = Number((ts >> 32n) & 0xffn);
  bytes[2] = Number((ts >> 24n) & 0xffn);
  bytes[3] = Number((ts >> 16n) & 0xffn);
  bytes[4] = Number((ts >> 8n) & 0xffn);
  bytes[5] = Number(ts & 0xffn);
  // Set version 7 (0111xxxx) and RFC 4122/9562 variant (10xxxxxx).
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString("hex");
  return `mrc_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
