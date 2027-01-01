package com.pse.settlement.ledger.domain;

import java.util.List;
import java.util.UUID;

public interface LedgerRepositoryPort {
    void insertJournalWithEntries(LedgerJournal journal);

    List<LedgerEntry> listEntries(UUID journalId, String account, String currency, UUID afterId, int limit);

    List<LedgerBalance> listBalances(String account, String currency);
}
