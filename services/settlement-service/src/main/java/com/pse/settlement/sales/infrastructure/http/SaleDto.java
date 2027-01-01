package com.pse.settlement.sales.infrastructure.http;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.pse.settlement.sales.domain.Sale;
import com.pse.settlement.sales.domain.SaleStatus;
import java.util.List;
import java.util.UUID;

public final class SaleDto {

    private SaleDto() {}

    public record CreateSaleRequest(
            @JsonProperty("merchant_id") String merchantId,
            @JsonProperty("transaction_id") String transactionId,
            @JsonProperty("presentment_amount_minor") Long presentmentAmountMinor,
            @JsonProperty("presentment_currency") String presentmentCurrency) {}

    public record SaleResponse(
            @JsonProperty("sale_id") UUID saleId,
            @JsonProperty("merchant_id") String merchantId,
            @JsonProperty("transaction_id") String transactionId,
            @JsonProperty("payload_hash") String payloadHash,
            @JsonProperty("presentment_amount_minor") long presentmentAmountMinor,
            @JsonProperty("presentment_currency") String presentmentCurrency,
            @JsonProperty("settlement_currency") String settlementCurrency,
            @JsonProperty("settlement_gross_minor") long settlementGrossMinor,
            @JsonProperty("fee_minor") long feeMinor,
            @JsonProperty("net_merchant_minor") long netMerchantMinor,
            @JsonProperty("fx_quote_id") String fxQuoteId,
            @JsonProperty("locked_rate") String lockedRate,
            SaleStatus status,
            @JsonProperty("active_batch_id") UUID activeBatchId,
            @JsonProperty("created_at") String createdAt) {

        public static SaleResponse from(Sale sale) {
            return new SaleResponse(
                    sale.id(),
                    sale.merchantId(),
                    sale.transactionId(),
                    sale.payloadHash(),
                    sale.presentmentAmountMinor(),
                    sale.presentmentCurrency(),
                    sale.settlementCurrency(),
                    sale.settlementGrossMinor(),
                    sale.feeMinor(),
                    sale.netMerchantMinor(),
                    sale.fxQuoteId(),
                    sale.lockedRate(),
                    sale.status(),
                    sale.activeBatchId(),
                    sale.createdAt().toString());
        }
    }

    public record SalePageResponse(
            List<SaleResponse> items,
            @JsonProperty("next_cursor") String nextCursor) {}
}
