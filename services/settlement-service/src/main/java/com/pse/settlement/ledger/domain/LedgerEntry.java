package com.pse.settlement.ledger.domain;

import java.time.Instant;
import java.util.UUID;

public record LedgerEntry(
        UUID id,
        UUID journalId,
        String account,
        String currency,
        LedgerDirection direction,
        long amountMinor,
        String referenceId,
        Instant createdAt) {

    public LedgerEntry {
        if (amountMinor <= 0) {
            throw new IllegalArgumentException("LedgerEntry amountMinor must be strictly positive.");
        }
    }
}
