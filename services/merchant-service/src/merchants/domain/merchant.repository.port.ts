import { Merchant } from "./merchant.entity";
import { MerchantStatus } from "./value-objects";

export interface ListMerchantsFilter {
  readonly status?: MerchantStatus;
  readonly afterId?: string;
  readonly limit: number;
}

export interface MerchantRepositoryPort {
  insert(merchant: Merchant): Merchant;
  bulkInsert(merchants: Merchant[]): Merchant[];
  findById(id: string): Merchant | null;
  list(filter: ListMerchantsFilter): Merchant[];
  updateRules(merchant: Merchant, expectedVersion?: number): Merchant;
  updateStatus(
    merchant: Merchant,
    previousStatus: MerchantStatus,
    reason?: string,
    expectedVersion?: number,
  ): Merchant;
  updateRulesAtomic(id: string, transform: (current: Merchant) => Merchant): Merchant;
  updateStatusAtomic(
    id: string,
    transform: (current: Merchant) => { updated: Merchant; previousStatus: MerchantStatus; reason?: string },
  ): Merchant;
  ping(): boolean;
}

export interface ClockPort {
  now(): Date;
}

export interface IdGeneratorPort {
  nextMerchantId(): string;
}

export const MERCHANT_REPOSITORY = Symbol("MERCHANT_REPOSITORY");
export const CLOCK_PORT = Symbol("CLOCK_PORT");
export const ID_GENERATOR_PORT = Symbol("ID_GENERATOR_PORT");
export const MERCHANT_USE_CASES = Symbol("MERCHANT_USE_CASES");
