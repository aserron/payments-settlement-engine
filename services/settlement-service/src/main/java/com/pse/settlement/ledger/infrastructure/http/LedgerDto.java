package com.pse.settlement.ledger.infrastructure.http;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.pse.settlement.ledger.domain.LedgerBalance;
import com.pse.settlement.ledger.domain.LedgerDirection;
import com.pse.settlement.ledger.domain.LedgerEntry;
import java.util.List;
import java.util.UUID;

public final class LedgerDto {

    private LedgerDto() {}

    public record LedgerEntryResponse(
            @JsonProperty("entry_id") UUID entryId,
            @JsonProperty("journal_id") UUID journalId,
            String account,
            String currency,
            LedgerDirection direction,
            @JsonProperty("amount_minor") long amountMinor,
            @JsonProperty("reference_id") String referenceId,
            @JsonProperty("created_at") String createdAt) {

        public static LedgerEntryResponse from(LedgerEntry entry) {
            return new LedgerEntryResponse(
                    entry.id(),
                    entry.journalId(),
                    entry.account(),
                    entry.currency(),
                    entry.direction(),
                    entry.amountMinor(),
                    entry.referenceId(),
                    entry.createdAt().toString());
        }
    }

    public record LedgerEntryPageResponse(
            List<LedgerEntryResponse> items,
            @JsonProperty("next_cursor") String nextCursor) {}

    public record LedgerBalanceResponse(
            String account,
            String currency,
            @JsonProperty("balance_minor") long balanceMinor) {

        public static LedgerBalanceResponse from(LedgerBalance balance) {
            return new LedgerBalanceResponse(
                    balance.account(), balance.currency(), balance.balanceMinor());
        }
    }

    public record LedgerBalanceListResponse(List<LedgerBalanceResponse> items) {}
}
