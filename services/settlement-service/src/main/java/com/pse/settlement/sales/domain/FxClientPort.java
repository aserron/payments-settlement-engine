package com.pse.settlement.sales.domain;

public interface FxClientPort {
    FxQuoteSnapshot getQuote(String fromCurrency, String toCurrency);
}
