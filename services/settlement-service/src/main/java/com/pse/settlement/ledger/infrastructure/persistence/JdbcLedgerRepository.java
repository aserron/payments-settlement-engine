package com.pse.settlement.ledger.infrastructure.persistence;

import com.pse.settlement.ledger.domain.LedgerAccounts;
import com.pse.settlement.ledger.domain.LedgerBalance;
import com.pse.settlement.ledger.domain.LedgerDirection;
import com.pse.settlement.ledger.domain.LedgerEntry;
import com.pse.settlement.ledger.domain.LedgerJournal;
import com.pse.settlement.ledger.domain.LedgerRepositoryPort;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcLedgerRepository implements LedgerRepositoryPort {

    private final JdbcTemplate jdbcTemplate;

    public JdbcLedgerRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public void insertJournalWithEntries(LedgerJournal journal) {
        jdbcTemplate.update(
                """
                INSERT INTO settlement.ledger_journals (id, journal_type, reference_id, created_at)
                VALUES (?, ?, ?, ?)
                """,
                journal.id(),
                journal.journalType(),
                journal.referenceId(),
                Timestamp.from(journal.createdAt()));

        for (LedgerEntry entry : journal.entries()) {
            jdbcTemplate.update(
                    """
                    INSERT INTO settlement.ledger_entries
                      (id, journal_id, account, currency, direction, amount_minor, reference_id, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    entry.id(),
                    entry.journalId(),
                    entry.account(),
                    entry.currency(),
                    entry.direction().name(),
                    entry.amountMinor(),
                    entry.referenceId(),
                    Timestamp.from(entry.createdAt()));
        }
    }

    @Override
    public List<LedgerEntry> listEntries(
            UUID journalId, String account, String currency, UUID afterId, int limit) {
        StringBuilder sql = new StringBuilder(
                """
                SELECT id, journal_id, account, currency, direction, amount_minor, reference_id, created_at
                FROM settlement.ledger_entries
                WHERE 1=1
                """);
        List<Object> params = new ArrayList<>();

        if (journalId != null) {
            sql.append(" AND journal_id = ?");
            params.add(journalId);
        }
        if (account != null && !account.isBlank()) {
            sql.append(" AND account = ?");
            params.add(account);
        }
        if (currency != null && !currency.isBlank()) {
            sql.append(" AND currency = ?");
            params.add(currency);
        }
        if (afterId != null) {
            sql.append(" AND id > ?");
            params.add(afterId);
        }
        sql.append(" ORDER BY id ASC LIMIT ?");
        params.add(limit);

        return jdbcTemplate.query(
                sql.toString(),
                (rs, rowNum) -> new LedgerEntry(
                        rs.getObject("id", UUID.class),
                        rs.getObject("journal_id", UUID.class),
                        rs.getString("account"),
                        rs.getString("currency").trim(),
                        LedgerDirection.valueOf(rs.getString("direction")),
                        rs.getLong("amount_minor"),
                        rs.getString("reference_id"),
                        rs.getTimestamp("created_at").toInstant()),
                params.toArray());
    }

    @Override
    public List<LedgerBalance> listBalances(String account, String currency) {
        StringBuilder sql = new StringBuilder(
                """
                SELECT
                    account,
                    currency,
                    COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE 0 END), 0) AS debit_total,
                    COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount_minor ELSE 0 END), 0) AS credit_total
                FROM settlement.ledger_entries
                WHERE 1=1
                """);
        List<Object> params = new ArrayList<>();

        if (account != null && !account.isBlank()) {
            sql.append(" AND account = ?");
            params.add(account);
        }
        if (currency != null && !currency.isBlank()) {
            sql.append(" AND currency = ?");
            params.add(currency);
        }
        sql.append(" GROUP BY account, currency ORDER BY account ASC, currency ASC");

        return jdbcTemplate.query(
                sql.toString(),
                (rs, rowNum) -> {
                    String acct = rs.getString("account");
                    String curr = rs.getString("currency").trim();
                    long debits = rs.getLong("debit_total");
                    long credits = rs.getLong("credit_total");
                    long balance = LedgerAccounts.isDebitNormal(acct)
                            ? debits - credits
                            : credits - debits;
                    return new LedgerBalance(acct, curr, balance);
                },
                params.toArray());
    }
}
