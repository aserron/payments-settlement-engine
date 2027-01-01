package com.pse.settlement.sales.domain;

import java.time.Instant;

public record FxQuoteSnapshot(
        String quoteId,
        String baseCurrency,
        String quoteCurrency,
        String effectiveRate,
        Instant expiresAt) {}
