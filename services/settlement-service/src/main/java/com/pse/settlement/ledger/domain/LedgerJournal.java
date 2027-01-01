package com.pse.settlement.ledger.domain;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public record LedgerJournal(
        UUID id,
        String journalType,
        String referenceId,
        Instant createdAt,
        List<LedgerEntry> entries) {

    public LedgerJournal {
        if (entries == null || entries.isEmpty()) {
            throw new IllegalArgumentException("LedgerJournal must contain at least two entries.");
        }
        entries = List.copyOf(entries);

        Map<String, Long> netByCurrency = new HashMap<>();
        for (LedgerEntry entry : entries) {
            if (!id.equals(entry.journalId())) {
                throw new IllegalArgumentException("LedgerEntry journalId must match parent LedgerJournal.");
            }
            long signed = entry.direction() == LedgerDirection.DEBIT
                    ? entry.amountMinor()
                    : -entry.amountMinor();
            netByCurrency.merge(entry.currency(), signed, Math::addExact);
        }
        for (Map.Entry<String, Long> balance : netByCurrency.entrySet()) {
            if (balance.getValue() != 0L) {
                throw new IllegalStateException(
                        "Unbalanced LedgerJournal for currency " + balance.getKey() + ": net=" + balance.getValue());
            }
        }
    }
}
