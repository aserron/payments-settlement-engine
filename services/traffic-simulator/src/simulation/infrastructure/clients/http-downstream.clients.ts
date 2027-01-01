import { DomainError } from "../../domain/domain-errors";
import {
  PlannedSaleRequest,
  SeededMerchantSpec,
  SettlementSaleOutcome,
  SettlementSalePayload,
} from "../../domain/entities";
import { MerchantApiPort, SettlementApiPort } from "../../domain/ports";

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
}
