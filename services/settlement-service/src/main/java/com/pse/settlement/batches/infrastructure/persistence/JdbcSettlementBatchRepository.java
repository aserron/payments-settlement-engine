package com.pse.settlement.batches.infrastructure.persistence;

import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.EligibleSale;
import com.pse.settlement.batches.domain.MerchantCurrencyKey;
import com.pse.settlement.batches.domain.SettlementBatch;
import com.pse.settlement.batches.domain.SettlementBatchRepositoryPort;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcSettlementBatchRepository implements SettlementBatchRepositoryPort {

    private final JdbcTemplate jdbcTemplate;

    public JdbcSettlementBatchRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public List<MerchantCurrencyKey> findUnbatchedMerchantCurrencies(Instant cutoffAt, String merchantIdFilter) {
        StringBuilder sql = new StringBuilder(
                """
                SELECT DISTINCT s.merchant_id, s.settlement_currency
                FROM settlement.sales s
                WHERE s.created_at <= ?
                  AND NOT EXISTS (
                      SELECT 1
                      FROM settlement.settlement_batch_items sbi
                      WHERE sbi.sale_id = s.id AND sbi.is_active = TRUE
                  )
                """);
        List<Object> params = new ArrayList<>();
        params.add(Timestamp.from(cutoffAt));

        if (merchantIdFilter != null && !merchantIdFilter.isBlank()) {
            sql.append(" AND s.merchant_id = ?");
            params.add(merchantIdFilter);
        }

        sql.append(" ORDER BY s.merchant_id ASC, s.settlement_currency ASC");

        return jdbcTemplate.query(
                sql.toString(),
                (rs, rowNum) -> new MerchantCurrencyKey(
                        rs.getString("merchant_id"),
                        rs.getString("settlement_currency").trim()),
                params.toArray());
    }

    @Override
    public void acquireNettingLock(String merchantId, String currency) {
        String lockKey = merchantId + ":" + currency;
        jdbcTemplate.query(
                "SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                (rs, rowNum) -> null,
                lockKey);
    }

    @Override
    public List<EligibleSale> findEligibleUnbatchedSales(String merchantId, String currency, Instant cutoffAt) {
        return jdbcTemplate.query(
                """
                SELECT s.id, s.net_merchant_minor
                FROM settlement.sales s
                WHERE s.merchant_id = ?
                  AND s.settlement_currency = ?
                  AND s.created_at <= ?
                  AND NOT EXISTS (
                      SELECT 1
                      FROM settlement.settlement_batch_items sbi
                      WHERE sbi.sale_id = s.id AND sbi.is_active = TRUE
                  )
                ORDER BY s.id ASC
                """,
                (rs, rowNum) -> new EligibleSale(
                        rs.getObject("id", UUID.class),
                        rs.getLong("net_merchant_minor")),
                merchantId,
                currency,
                Timestamp.from(cutoffAt));
    }

    @Override
    public void insertBatchWithItems(SettlementBatch batch, List<EligibleSale> items, List<UUID> itemIds) {
        if (items.size() != itemIds.size()) {
            throw new IllegalArgumentException("items and itemIds must have the same size.");
        }

        jdbcTemplate.update(
                """
                INSERT INTO settlement.settlement_batches
                  (id, merchant_id, currency, item_count, total_net_minor,
                   status, failure_reason, cutoff_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                batch.id(),
                batch.merchantId(),
                batch.currency(),
                batch.itemCount(),
                batch.totalNetMinor(),
                batch.status().name(),
                batch.failureReason(),
                Timestamp.from(batch.cutoffAt()),
                Timestamp.from(batch.createdAt()),
                Timestamp.from(batch.updatedAt()));

        Timestamp createdAt = Timestamp.from(batch.createdAt());
        List<Object[]> batchArgs = new ArrayList<>(items.size());
        for (int i = 0; i < items.size(); i++) {
            EligibleSale sale = items.get(i);
            batchArgs.add(new Object[] {
                itemIds.get(i),
                batch.id(),
                sale.saleId(),
                sale.netMerchantMinor(),
                true,
                createdAt
            });
        }

        jdbcTemplate.batchUpdate(
                """
                INSERT INTO settlement.settlement_batch_items
                  (id, batch_id, sale_id, net_merchant_minor, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                batchArgs);
    }

    @Override
    public boolean claimForPayout(UUID batchId, UUID claimToken, Instant claimedAt, Instant staleBefore) {
        int rows = jdbcTemplate.update(
                """
                UPDATE settlement.settlement_batches
                SET payout_claim_token = ?, payout_claimed_at = ?, updated_at = ?
                WHERE id = ?
                  AND status = 'LOCKED'
                  AND (payout_claim_token IS NULL OR payout_claimed_at < ?)
                """,
                claimToken,
                Timestamp.from(claimedAt),
                Timestamp.from(claimedAt),
                batchId,
                Timestamp.from(staleBefore));
        return rows == 1;
    }

    @Override
    public boolean markPaidIfClaimed(UUID batchId, UUID claimToken, Instant updatedAt) {
        int rows = jdbcTemplate.update(
                """
                UPDATE settlement.settlement_batches
                SET status = 'PAID',
                    failure_reason = NULL,
                    payout_claim_token = NULL,
                    payout_claimed_at = NULL,
                    updated_at = ?
                WHERE id = ? AND status = 'LOCKED' AND payout_claim_token = ?
                """,
                Timestamp.from(updatedAt),
                batchId,
                claimToken);
        return rows == 1;
    }

    @Override
    public boolean markRejectedIfClaimed(
            UUID batchId, UUID claimToken, String failureReason, Instant updatedAt) {
        int rows = jdbcTemplate.update(
                """
                UPDATE settlement.settlement_batches
                SET status = 'REJECTED',
                    failure_reason = ?,
                    payout_claim_token = NULL,
                    payout_claimed_at = NULL,
                    updated_at = ?
                WHERE id = ? AND status = 'LOCKED' AND payout_claim_token = ?
                """,
                failureReason,
                Timestamp.from(updatedAt),
                batchId,
                claimToken);
        return rows == 1;
    }

    @Override
    public boolean markPaidIfLocked(UUID batchId, Instant updatedAt) {
        int rows = jdbcTemplate.update(
                """
                UPDATE settlement.settlement_batches
                SET status = 'PAID', failure_reason = NULL, updated_at = ?
                WHERE id = ? AND status = 'LOCKED'
                """,
                Timestamp.from(updatedAt),
                batchId);
        return rows == 1;
    }

    @Override
    public boolean markRejectedIfLocked(UUID batchId, String failureReason, Instant updatedAt) {
        int rows = jdbcTemplate.update(
                """
                UPDATE settlement.settlement_batches
                SET status = 'REJECTED', failure_reason = ?, updated_at = ?
                WHERE id = ? AND status = 'LOCKED'
                """,
                failureReason,
                Timestamp.from(updatedAt),
                batchId);
        return rows == 1;
    }

    @Override
    public Optional<SettlementBatch> findById(UUID batchId) {
        List<SettlementBatch> rows = jdbcTemplate.query(
                """
                SELECT id, merchant_id, currency, item_count, total_net_minor,
                       status, failure_reason, cutoff_at, created_at, updated_at
                FROM settlement.settlement_batches
                WHERE id = ?
                """,
                JdbcSettlementBatchRepository::mapRow,
                batchId);
        return rows.stream().findFirst();
    }

    @Override
    public Optional<SettlementBatch> findByIdForUpdate(UUID batchId) {
        List<SettlementBatch> rows = jdbcTemplate.query(
                """
                SELECT id, merchant_id, currency, item_count, total_net_minor,
                       status, failure_reason, cutoff_at, created_at, updated_at
                FROM settlement.settlement_batches
                WHERE id = ?
                FOR UPDATE
                """,
                JdbcSettlementBatchRepository::mapRow,
                batchId);
        return rows.stream().findFirst();
    }

    @Override
    public int releaseActiveItemsForBatch(UUID batchId, Instant releasedAt) {
        return jdbcTemplate.update(
                """
                UPDATE settlement.settlement_batch_items
                SET is_active = FALSE, released_at = ?
                WHERE batch_id = ? AND is_active = TRUE
                """,
                Timestamp.from(releasedAt),
                batchId);
    }

    @Override
    public void touchUpdatedAt(UUID batchId, Instant updatedAt) {
        jdbcTemplate.update(
                "UPDATE settlement.settlement_batches SET updated_at = ? WHERE id = ?",
                Timestamp.from(updatedAt),
                batchId);
    }

    @Override
    public List<SettlementBatch> search(
            String merchantId, BatchStatus status, String currency, UUID afterId, int limit) {
        StringBuilder sql = new StringBuilder(
                """
                SELECT id, merchant_id, currency, item_count, total_net_minor,
                       status, failure_reason, cutoff_at, created_at, updated_at
                FROM settlement.settlement_batches
                WHERE 1=1
                """);
        List<Object> params = new ArrayList<>();

        if (merchantId != null && !merchantId.isBlank()) {
            sql.append(" AND merchant_id = ?");
            params.add(merchantId);
        }
        if (status != null) {
            sql.append(" AND status = ?");
            params.add(status.name());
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
                sql.toString(), JdbcSettlementBatchRepository::mapRow, params.toArray());
    }

    private static SettlementBatch mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new SettlementBatch(
                rs.getObject("id", UUID.class),
                rs.getString("merchant_id"),
                rs.getString("currency").trim(),
                rs.getInt("item_count"),
                rs.getLong("total_net_minor"),
                BatchStatus.valueOf(rs.getString("status")),
                rs.getString("failure_reason"),
                rs.getTimestamp("cutoff_at").toInstant(),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant());
    }
}
