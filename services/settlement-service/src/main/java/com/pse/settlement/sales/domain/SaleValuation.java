package com.pse.settlement.sales.domain;

public record SaleValuation(
        long settlementGrossMinor,
        long feeMinor,
        long netMerchantMinor,
        long roundingVarianceCreditMinor,
        String fxQuoteId,
        String lockedRate) {}
