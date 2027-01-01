package com.pse.settlement.sales.domain;

import java.time.Instant;
import java.util.UUID;

public record Sale(
        UUID id,
        String merchantId,
        String transactionId,
        String payloadHash,
        long presentmentAmountMinor,
        String presentmentCurrency,
        String settlementCurrency,
        long settlementGrossMinor,
        long feeMinor,
        long netMerchantMinor,
        String fxQuoteId,
        String lockedRate,
        SaleStatus status,
        UUID activeBatchId,
        Instant createdAt) {}
