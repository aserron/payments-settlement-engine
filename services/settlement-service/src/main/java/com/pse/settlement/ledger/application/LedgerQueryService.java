package com.pse.settlement.ledger.application;

import com.pse.settlement.ledger.domain.LedgerBalance;
import com.pse.settlement.ledger.domain.LedgerEntry;
import com.pse.settlement.ledger.domain.LedgerRepositoryPort;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.UuidCursorCodec;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

@Service
public class LedgerQueryService {

    private static final int DEFAULT_LIMIT = 100;
    private static final int MAX_LIMIT = 500;
    private static final Pattern CURRENCY_PATTERN = Pattern.compile("^[A-Z]{3}$");

    private final LedgerRepositoryPort ledgerRepository;

    public LedgerQueryService(LedgerRepositoryPort ledgerRepository) {
        this.ledgerRepository = ledgerRepository;
    }

    public record LedgerEntryPage(List<LedgerEntry> items, String nextCursor) {}

    public LedgerEntryPage listEntries(
            String journalIdParam,
            String account,
            String currencyParam,
            String cursor,
            Integer limitParam) {
        int limit = limitParam == null ? DEFAULT_LIMIT : limitParam;
        if (limit < 1 || limit > MAX_LIMIT) {
            throw DomainException.badRequest(
                    "INVALID_LIMIT", "Limit must be between 1 and " + MAX_LIMIT + ".");
        }

        UUID journalId = null;
        if (journalIdParam != null && !journalIdParam.isBlank()) {
            try {
                journalId = UUID.fromString(journalIdParam);
            } catch (IllegalArgumentException ex) {
                throw DomainException.badRequest(
                        "INVALID_UUID", "Parameter 'journal_id' must be a valid UUID.");
            }
        }

        String currency = validateCurrency(currencyParam);
        UUID afterId = UuidCursorCodec.decode(cursor);

        List<LedgerEntry> rows =
                ledgerRepository.listEntries(journalId, account, currency, afterId, limit + 1);
        boolean hasNext = rows.size() > limit;
        List<LedgerEntry> items = hasNext ? rows.subList(0, limit) : rows;
        String nextCursor = hasNext ? UuidCursorCodec.encode(items.getLast().id()) : null;

        return new LedgerEntryPage(items, nextCursor);
    }

    public List<LedgerBalance> listBalances(String account, String currencyParam) {
        String currency = validateCurrency(currencyParam);
        return ledgerRepository.listBalances(account, currency);
    }

    private static String validateCurrency(String currencyParam) {
        if (currencyParam == null || currencyParam.isBlank()) {
            return null;
        }
        if (!CURRENCY_PATTERN.matcher(currencyParam).matches()) {
            throw DomainException.badRequest(
                    "INVALID_CURRENCY", "Currency must be an uppercase 3-letter ISO 4217 code.");
        }
        return currencyParam;
    }
}
