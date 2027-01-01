package com.pse.settlement.sales.domain;

public record MerchantProfile(
        String id,
        String settlementCurrency,
        int feeBps,
        long fixedFeeMinor,
        long minPayoutMinor,
        String status) {

    public boolean isSuspended() {
        return "SUSPENDED".equals(status);
    }

    public boolean isPayoutHold() {
        return "PAYOUT_HOLD".equals(status);
    }
}
