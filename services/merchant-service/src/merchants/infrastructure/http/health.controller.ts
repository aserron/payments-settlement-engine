import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import { MerchantUseCases } from "../../application/merchant.use-cases";
import { MERCHANT_USE_CASES } from "../../domain/merchant.repository.port";

export interface HealthPayload {
  status: "ok";
  service: string;
  timestamp: string;
}

@Controller("health")
export class HealthController {
  constructor(
    @Inject(MERCHANT_USE_CASES)
    private readonly useCases: MerchantUseCases,
  ) {}

  @Get()
  getHealth(): HealthPayload {
    if (!this.useCases.isHealthy()) {
      throw new ServiceUnavailableException("SQLite datastore is unavailable.");
    }
    return {
      status: "ok",
      service: "merchant-service",
      timestamp: new Date().toISOString(),
    };
  }
}
