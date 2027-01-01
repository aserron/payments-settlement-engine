import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  BulkCreateMerchantsResult,
  MerchantPage,
  MerchantUseCases,
} from "../../application/merchant.use-cases";
import { Merchant } from "../../domain/merchant.entity";
import { MERCHANT_USE_CASES } from "../../domain/merchant.repository.port";
import {
  parseBulkCreateMerchantsDto,
  parseCreateMerchantDto,
  parseUpdateRulesDto,
  parseUpdateStatusDto,
} from "./merchant.dto";

@Controller("v1/merchants")
export class MerchantController {
  constructor(
    @Inject(MERCHANT_USE_CASES)
    private readonly useCases: MerchantUseCases,
  ) {}

  @Post()
  @HttpCode(201)
  createMerchant(@Body() body: unknown): Merchant {
    return this.useCases.createMerchant(parseCreateMerchantDto(body));
  }

  @Post("bulk")
  @HttpCode(201)
  bulkCreateMerchants(@Body() body: unknown): BulkCreateMerchantsResult {
    return this.useCases.bulkCreateMerchants(parseBulkCreateMerchantsDto(body));
  }

  @Get()
  listMerchants(
    @Query("status") status?: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
  ): MerchantPage {
    return this.useCases.listMerchants({ status, limit, cursor });
  }

  @Get(":id")
  getMerchant(@Param("id") id: string): Merchant {
    return this.useCases.getMerchant(id);
  }

  @Patch(":id/rules")
  updateRules(@Param("id") id: string, @Body() body: unknown): Merchant {
    return this.useCases.updateRules(id, parseUpdateRulesDto(body));
  }

  @Patch(":id/status")
  updateStatus(@Param("id") id: string, @Body() body: unknown): Merchant {
    return this.useCases.updateStatus(id, parseUpdateStatusDto(body));
  }
}
