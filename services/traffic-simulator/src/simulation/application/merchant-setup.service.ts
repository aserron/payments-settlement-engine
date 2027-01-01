import { DomainError } from "../domain/domain-errors";
import { SeededMerchantSpec } from "../domain/entities";
import { MerchantApiPort } from "../domain/ports";
import { generateMerchantPool } from "../domain/workload-generator";

export class MerchantSetupService {
  private readonly poolsBySeed = new Map<number, SeededMerchantSpec[]>();

  constructor(private readonly merchantApi: MerchantApiPort) {}

  async seedMerchants(
    seed: number,
    count: number,
  ): Promise<{ seed: number; created_count: number; merchants: SeededMerchantSpec[] }> {
    if (!Number.isInteger(seed)) {
      throw DomainError.badRequest("INVALID_SEED", "seed must be an integer.");
    }
    if (!Number.isInteger(count) || count < 1 || count > 500) {
      throw DomainError.badRequest(
        "INVALID_COUNT",
        "count must be an integer between 1 and 500.",
      );
    }

    const merchants = generateMerchantPool(seed, count);
    const createdCount = await this.merchantApi.bulkCreate(merchants);
    this.poolsBySeed.set(seed, merchants);
    return { seed, created_count: createdCount, merchants };
  }

  async ensureMerchantIds(seed: number, count: number): Promise<string[]> {
    const existing = this.poolsBySeed.get(seed);
    if (existing && existing.length >= count) {
      return existing.slice(0, count).map((m) => m.id);
    }
    const seeded = await this.seedMerchants(seed, count);
    return seeded.merchants.map((m) => m.id);
  }
}
