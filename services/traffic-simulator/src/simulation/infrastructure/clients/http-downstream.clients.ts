import { DomainError } from "../../domain/domain-errors";
import {
  PlannedSaleRequest,
  SeededMerchantSpec,
  SettlementSaleOutcome,
  SettlementSalePayload,
} from "../../domain/entities";
import {
  AuditApiPort,
  AuditMetricsSummary,
  FxApiPort,
  FxFaultConfig,
  MerchantApiPort,
  SettlementApiPort,
} from "../../domain/ports";

export class HttpMerchantApiClient implements MerchantApiPort {
  constructor(private readonly baseUrl: string) {}

  async bulkCreate(merchants: SeededMerchantSpec[]): Promise<number> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/merchants/bulk`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ merchants }),
      });
    } catch {
      throw DomainError.badGateway(
        "MERCHANT_SERVICE_UNAVAILABLE",
        "merchant-service is unreachable during bulk merchant setup.",
      );
    }

    if (response.status === 409) {
      // Partial or full overlap with already-seeded merchants (for example after a
      // simulator restart or repeated Seed Merchants clicks): onboard any missing IDs.
      let createdCount = 0;
      for (const merchant of merchants) {
        let singleRes: Response;
        try {
          singleRes = await fetch(`${this.baseUrl}/v1/merchants`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(merchant),
          });
        } catch {
          throw DomainError.badGateway(
            "MERCHANT_SERVICE_UNAVAILABLE",
            "merchant-service is unreachable during merchant setup.",
          );
        }
        if (singleRes.status === 201) {
          createdCount++;
        } else if (singleRes.status !== 409) {
          throw DomainError.badGateway(
            "MERCHANT_SERVICE_ERROR",
            `merchant-service returned HTTP ${singleRes.status} during merchant setup.`,
          );
        }
      }
      return createdCount;
    }

    if (!response.ok) {
      throw DomainError.badGateway(
        "MERCHANT_SERVICE_ERROR",
        `merchant-service returned HTTP ${response.status} during bulk merchant setup.`,
      );
    }

    const data = (await response.json()) as { created_count?: number };
    return Number(data.created_count ?? merchants.length);
  }
}

export class HttpSettlementApiClient implements SettlementApiPort {
  constructor(private readonly baseUrl: string) {}

  async createSale(
    request: PlannedSaleRequest,
    signal?: AbortSignal,
  ): Promise<SettlementSaleOutcome> {
    const response = await fetch(`${this.baseUrl}/v1/sales`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        merchant_id: request.merchant_id,
        transaction_id: request.transaction_id,
        presentment_amount_minor: request.presentment_amount_minor,
        presentment_currency: request.presentment_currency,
      }),
      signal,
    });

    if (response.status === 201) {
      const sale = (await response.json()) as SettlementSalePayload;
      return { status: 201, sale };
    }
    return { status: response.status };
  }

  async runSettlement(body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/settlements/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
    } catch {
      throw DomainError.badGateway(
        "SETTLEMENT_SERVICE_UNAVAILABLE",
        "settlement-service is unreachable while triggering settlement.",
      );
    }

    if (!response.ok) {
      throw DomainError.badGateway(
        "SETTLEMENT_SERVICE_ERROR",
        `settlement-service returned HTTP ${response.status} during settlement run.`,
      );
    }
    return (await response.json()) as Record<string, unknown>;
  }

  async countSalesByCurrency(currency: string): Promise<bigint> {
    let count = 0n;
    let cursor: string | null = null;
    while (true) {
      const params = new URLSearchParams({ currency, limit: "200" });
      if (cursor) {
        params.set("cursor", cursor);
      }
      const response = await fetch(`${this.baseUrl}/v1/sales?${params.toString()}`);
      if (!response.ok) {
        throw DomainError.badGateway(
          "SETTLEMENT_SERVICE_ERROR",
          `settlement-service returned HTTP ${response.status} while listing sales.`,
        );
      }
      const page = (await response.json()) as {
        items?: unknown[];
        next_cursor?: string | null;
      };
      count += BigInt((page.items ?? []).length);
      if (!page.next_cursor) {
        break;
      }
      cursor = page.next_cursor;
    }
    return count;
  }
}

export class HttpFxApiClient implements FxApiPort {
  constructor(private readonly baseUrl: string) {}

  async flushCache(): Promise<void> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/fx/admin/cache`, {
        method: "DELETE",
      });
    } catch {
      throw DomainError.badGateway(
        "FX_SERVICE_UNAVAILABLE",
        "fx-service is unreachable while flushing cache.",
      );
    }
    if (!response.ok) {
      throw DomainError.badGateway(
        "FX_SERVICE_ERROR",
        `fx-service returned HTTP ${response.status} while flushing cache.`,
      );
    }
  }

  async configureFaults(config: FxFaultConfig): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/fx/admin/faults`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(config),
      });
    } catch {
      throw DomainError.badGateway(
        "FX_SERVICE_UNAVAILABLE",
        "fx-service is unreachable while configuring faults.",
      );
    }
    if (!response.ok) {
      throw DomainError.badGateway(
        "FX_SERVICE_ERROR",
        `fx-service returned HTTP ${response.status} while configuring faults.`,
      );
    }
    return (await response.json()) as Record<string, unknown>;
  }
}

export class HttpAuditApiClient implements AuditApiPort {
  constructor(private readonly baseUrl: string) {}

  async runReconciliation(): Promise<{ passed: boolean }> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/audit/reconcile`, {
        method: "POST",
      });
    } catch {
      throw DomainError.badGateway(
        "AUDIT_SERVICE_UNAVAILABLE",
        "audit-monitor-service is unreachable during reconciliation.",
      );
    }
    if (!response.ok) {
      throw DomainError.badGateway(
        "AUDIT_SERVICE_ERROR",
        `audit-monitor-service returned HTTP ${response.status} during reconciliation.`,
      );
    }
    const data = (await response.json()) as { passed?: boolean };
    return { passed: Boolean(data.passed) };
  }

  async getMetricsSummary(): Promise<AuditMetricsSummary> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/metrics/summary`);
    } catch {
      throw DomainError.badGateway(
        "AUDIT_SERVICE_UNAVAILABLE",
        "audit-monitor-service is unreachable while reading metrics summary.",
      );
    }
    if (!response.ok) {
      throw DomainError.badGateway(
        "AUDIT_SERVICE_ERROR",
        `audit-monitor-service returned HTTP ${response.status} while reading metrics summary.`,
      );
    }
    return (await response.json()) as AuditMetricsSummary;
  }
}
