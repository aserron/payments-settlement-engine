import { DomainError } from "../domain/domain-errors";
import { FxApiPort, FxFaultConfig, SettlementApiPort } from "../domain/ports";

export class ProxyActionsService {
  constructor(
    private readonly settlementApi: SettlementApiPort,
    private readonly fxApi: FxApiPort,
  ) {}

  async triggerSettlement(
    body?: { cutoff_at?: string; merchant_id?: string },
  ): Promise<Record<string, unknown>> {
    return this.settlementApi.runSettlement(body);
  }

  async configureFaults(body: Partial<FxFaultConfig>): Promise<Record<string, unknown>> {
    if (
      typeof body.outage_enabled !== "boolean" ||
      typeof body.latency_ms !== "number" ||
      !Number.isInteger(body.latency_ms) ||
      body.latency_ms < 0 ||
      typeof body.primary_failover !== "boolean"
    ) {
      throw DomainError.badRequest(
        "INVALID_FAULT_CONFIG",
        "Request body must include boolean 'outage_enabled', non-negative integer 'latency_ms', and boolean 'primary_failover'.",
      );
    }

    return this.fxApi.configureFaults({
      outage_enabled: body.outage_enabled,
      latency_ms: body.latency_ms,
      primary_failover: body.primary_failover,
    });
  }
}
