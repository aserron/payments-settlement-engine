import {
  CreateMerchantInput,
  Merchant,
  UpdateMerchantRulesInput,
} from "../domain/merchant.entity";
import { MerchantStatus } from "../domain/value-objects";

export interface BulkCreateMerchantsInput {
  readonly merchants: CreateMerchantInput[];
}

export interface BulkCreateMerchantsResult {
  readonly created_count: number;
  readonly merchants: Merchant[];
}

export interface ListMerchantsQuery {
  readonly status?: string;
  readonly limit?: number | string;
  readonly cursor?: string;
}

export interface MerchantPage {
  readonly items: Merchant[];
  readonly next_cursor: string | null;
}

export interface UpdateMerchantStatusInput {
  readonly status: unknown;
  readonly reason?: unknown;
}

export interface MerchantUseCases {
  createMerchant(input: CreateMerchantInput): Merchant;
  bulkCreateMerchants(input: BulkCreateMerchantsInput): BulkCreateMerchantsResult;
  getMerchant(id: string): Merchant;
  listMerchants(query: ListMerchantsQuery): MerchantPage;
  updateRules(id: string, input: UpdateMerchantRulesInput): Merchant;
  updateStatus(id: string, input: UpdateMerchantStatusInput): Merchant;
  isHealthy(): boolean;
}
