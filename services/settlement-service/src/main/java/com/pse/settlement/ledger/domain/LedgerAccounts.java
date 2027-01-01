package com.pse.settlement.ledger.domain;

public final class LedgerAccounts {

    public static final String CLEARING_RECEIVABLE = "CLEARING_RECEIVABLE";
    public static final String PLATFORM_FEE_REVENUE = "PLATFORM_FEE_REVENUE";
    public static final String ROUNDING_VARIANCE = "ROUNDING_VARIANCE";
    public static final String SETTLEMENT_OUTFLOW = "SETTLEMENT_OUTFLOW";
    public static final String MERCHANT_PAYABLE_PREFIX = "MERCHANT_PAYABLE:";

    private LedgerAccounts() {}

    public static String merchantPayable(String merchantId) {
        return MERCHANT_PAYABLE_PREFIX + merchantId;
    }

    public static boolean isDebitNormal(String account) {
        return CLEARING_RECEIVABLE.equals(account);
    }
}
