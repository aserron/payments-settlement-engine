import {
  DomainValidationError,
  InvalidQueryError,
  MerchantAlreadyExistsError,
  MerchantNotFoundError,
} from "../domain/domain-errors";
import {
  CreateMerchantInput,
  Merchant,
  UpdateMerchantRulesInput,
  applyRuleUpdate,
  applyStatusTransition,
  createMerchantEntity,
} from "../domain/merchant.entity";
import {
  ClockPort,
  IdGeneratorPort,
  MerchantRepositoryPort,
} from "../domain/merchant.repository.port";
import {
  MERCHANT_STATUSES,
  MerchantStatus,
  validateMerchantStatus,
  validateReason,
} from "../domain/value-objects";
import {
  BulkCreateMerchantsInput,
  BulkCreateMerchantsResult,
  ListMerchantsQuery,
  MerchantPage,
  MerchantUseCases,
  UpdateMerchantStatusInput,
} from "./merchant.use-cases";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_BULK_ITEMS = 500;
const STATUS_SET: ReadonlySet<string> = new Set(MERCHANT_STATUSES);

function encodeCursor(id: string): string {
  return Buffer.from(JSON.stringify({ id }), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): string {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("id" in parsed) ||
      typeof (parsed as { id: unknown }).id !== "string" ||
      (parsed as { id: string }).id.length === 0
    ) {
      throw new Error("invalid cursor shape");
    }
    return (parsed as { id: string }).id;
  } catch {
    throw new InvalidQueryError("Invalid pagination cursor.", [
      { field: "cursor", message: "Cursor is malformed or corrupted." },
    ]);
  }
}

export class MerchantApplicationService implements MerchantUseCases {
  constructor(
    private readonly repository: MerchantRepositoryPort,
    private readonly clock: ClockPort,
    private readonly idGenerator: IdGeneratorPort,
  ) {}

  createMerchant(input: CreateMerchantInput): Merchant {
    const merchant = createMerchantEntity(input, this.clock.now(), () =>
      this.idGenerator.nextMerchantId(),
    );
    return this.repository.insert(merchant);
  }

  bulkCreateMerchants(input: BulkCreateMerchantsInput): BulkCreateMerchantsResult {
    if (!Array.isArray(input.merchants) || input.merchants.length < 1) {
      throw new DomainValidationError("Bulk merchants array cannot be empty.", [
        { field: "merchants", message: "Must contain between 1 and 500 items." },
      ]);
    }
    if (input.merchants.length > MAX_BULK_ITEMS) {
      throw new DomainValidationError("Bulk merchants array exceeds limit.", [
        { field: "merchants", message: "Must contain between 1 and 500 items." },
      ]);
    }

    const now = this.clock.now();
    const seenIds = new Set<string>();
    const entities: Merchant[] = [];

    for (const item of input.merchants) {
      const entity = createMerchantEntity(item, now, () =>
        this.idGenerator.nextMerchantId(),
      );
      if (seenIds.has(entity.id)) {
        throw new MerchantAlreadyExistsError(entity.id);
      }
      seenIds.add(entity.id);
      entities.push(entity);
    }

    const created = this.repository.bulkInsert(entities);
    return {
      created_count: created.length,
      merchants: created,
    };
  }

  getMerchant(id: string): Merchant {
    const merchant = this.repository.findById(id);
    if (!merchant) {
      throw new MerchantNotFoundError(id);
    }
    return merchant;
  }

  listMerchants(query: ListMerchantsQuery): MerchantPage {
    let status: MerchantStatus | undefined;
    if (query.status !== undefined && query.status !== "") {
      if (!STATUS_SET.has(query.status)) {
        throw new InvalidQueryError("Invalid status filter.", [
          {
            field: "status",
            message: `Must be one of: ${MERCHANT_STATUSES.join(", ")}.`,
          },
        ]);
      }
      status = query.status as MerchantStatus;
    }

    let limit = DEFAULT_LIMIT;
    if (query.limit !== undefined && query.limit !== "") {
      const parsed =
        typeof query.limit === "number" ? query.limit : Number(query.limit);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
        throw new InvalidQueryError("Invalid limit parameter.", [
          {
            field: "limit",
            message: `Must be an integer between 1 and ${MAX_LIMIT}.`,
          },
        ]);
      }
      limit = parsed;
    }

    const afterId =
      query.cursor !== undefined && query.cursor !== ""
        ? decodeCursor(query.cursor)
        : undefined;

    const rows = this.repository.list({
      status,
      afterId,
      limit: limit + 1,
    });

    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const next_cursor = hasNext
      ? encodeCursor(items[items.length - 1].id)
      : null;

    return { items, next_cursor };
  }

  updateRules(id: string, input: UpdateMerchantRulesInput): Merchant {
    const existing = this.getMerchant(id);
    const updated = applyRuleUpdate(existing, input, this.clock.now());
    return this.repository.updateRules(updated);
  }

  updateStatus(id: string, input: UpdateMerchantStatusInput): Merchant {
    const existing = this.getMerchant(id);
    const nextStatus = validateMerchantStatus(input.status);
    const reason = validateReason(input.reason);
    const updated = applyStatusTransition(existing, nextStatus, this.clock.now());
    return this.repository.updateStatus(updated, existing.status, reason);
  }

  isHealthy(): boolean {
    return this.repository.ping();
  }
}
