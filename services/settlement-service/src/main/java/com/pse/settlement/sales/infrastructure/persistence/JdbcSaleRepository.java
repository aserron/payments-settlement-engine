package com.pse.settlement.sales.infrastructure.persistence;

import com.pse.settlement.sales.domain.Sale;
import com.pse.settlement.sales.domain.SaleRepositoryPort;
import com.pse.settlement.sales.domain.SaleStatus;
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
public class JdbcSaleRepository implements SaleRepositoryPort {

    private final JdbcTemplate jdbcTemplate;

    public JdbcSaleRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public boolean insertIfAbsent(Sale sale) {
        List<UUID> inserted = jdbcTemplate.query(
                """
                INSERT INTO settlement.sales
                  (id, merchant_id, transaction_id, payload_hash,
                   presentment_amount_minor, presentment_currency, settlement_currency,
                   settlement_gross_minor, fee_minor, net_merchant_minor,
                   fx_quote_id, locked_rate, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (merchant_id, transaction_id) DO NOTHING
                RETURNING id
                """,
                (rs, rowNum) -> rs.getObject("id", UUID.class),
                sale.id(),
                sale.merchantId(),
                sale.transactionId(),
                sale.payloadHash(),
                sale.presentmentAmountMinor(),
                sale.presentmentCurrency(),
                sale.settlementCurrency(),
                sale.settlementGrossMinor(),
                sale.feeMinor(),
                sale.netMerchantMinor(),
                sale.fxQuoteId(),
                sale.lockedRate(),
                Timestamp.from(sale.createdAt()));
        return !inserted.isEmpty();
    }

    @Override
    public Optional<Sale> findById(UUID saleId) {
        List<Sale> rows = jdbcTemplate.query(
                """
                SELECT s.id, s.merchant_id, s.transaction_id, s.payload_hash,
                       s.presentment_amount_minor, s.presentment_currency, s.settlement_currency,
                       s.settlement_gross_minor, s.fee_minor, s.net_merchant_minor,
                       s.fx_quote_id, s.locked_rate, s.created_at,
                       sbi.batch_id AS active_batch_id, b.status AS batch_status
                FROM settlement.sales s
                LEFT JOIN settlement.settlement_batch_items sbi
                  ON sbi.sale_id = s.id AND sbi.is_active = TRUE
                LEFT JOIN settlement.settlement_batches b
                  ON b.id = sbi.batch_id
                WHERE s.id = ?
                """,
                JdbcSaleRepository::mapRow,
                saleId);
        return rows.stream().findFirst();
    }

    @Override
    public Optional<Sale> findByMerchantAndTransactionId(String merchantId, String transactionId) {
        List<Sale> rows = jdbcTemplate.query(
                """
                SELECT s.id, s.merchant_id, s.transaction_id, s.payload_hash,
                       s.presentment_amount_minor, s.presentment_currency, s.settlement_currency,
                       s.settlement_gross_minor, s.fee_minor, s.net_merchant_minor,
                       s.fx_quote_id, s.locked_rate, s.created_at,
                       sbi.batch_id AS active_batch_id, b.status AS batch_status
                FROM settlement.sales s
                LEFT JOIN settlement.settlement_batch_items sbi
                  ON sbi.sale_id = s.id AND sbi.is_active = TRUE
                LEFT JOIN settlement.settlement_batches b
                  ON b.id = sbi.batch_id
                WHERE s.merchant_id = ? AND s.transaction_id = ?
                """,
                JdbcSaleRepository::mapRow,
                merchantId,
                transactionId);
        return rows.stream().findFirst();
    }

    @Override
    public List<Sale> search(
            String merchantId,
            SaleStatus status,
            UUID batchId,
            String currency,
            Instant fromInclusive,
            Instant toExclusive,
            UUID afterId,
            int limit) {
        StringBuilder sql = new StringBuilder(
                """
                SELECT s.id, s.merchant_id, s.transaction_id, s.payload_hash,
                       s.presentment_amount_minor, s.presentment_currency, s.settlement_currency,
                       s.settlement_gross_minor, s.fee_minor, s.net_merchant_minor,
                       s.fx_quote_id, s.locked_rate, s.created_at,
                       sbi.batch_id AS active_batch_id, b.status AS batch_status
                FROM settlement.sales s
                LEFT JOIN settlement.settlement_batch_items sbi
                  ON sbi.sale_id = s.id AND sbi.is_active = TRUE
                LEFT JOIN settlement.settlement_batches b
                  ON b.id = sbi.batch_id
                WHERE 1=1
                """);
        List<Object> params = new ArrayList<>();

        if (merchantId != null && !merchantId.isBlank()) {
            sql.append(" AND s.merchant_id = ?");
            params.add(merchantId);
        }
        if (status == SaleStatus.POSTED) {
            sql.append(" AND sbi.batch_id IS NULL");
        } else if (status == SaleStatus.LOCKED) {
            sql.append(" AND sbi.batch_id IS NOT NULL AND b.status IN ('LOCKED', 'REJECTED')");
        } else if (status == SaleStatus.PAID) {
            sql.append(" AND b.status = 'PAID'");
        }
        if (batchId != null) {
            sql.append(" AND sbi.batch_id = ?");
            params.add(batchId);
        }
        if (currency != null && !currency.isBlank()) {
            sql.append(" AND s.settlement_currency = ?");
            params.add(currency);
        }
        if (fromInclusive != null) {
            sql.append(" AND s.created_at >= ?");
            params.add(Timestamp.from(fromInclusive));
        }
        if (toExclusive != null) {
            sql.append(" AND s.created_at < ?");
            params.add(Timestamp.from(toExclusive));
        }
        if (afterId != null) {
            sql.append(" AND s.id > ?");
            params.add(afterId);
        }

        sql.append(" ORDER BY s.id ASC LIMIT ?");
        params.add(limit);

        return jdbcTemplate.query(sql.toString(), JdbcSaleRepository::mapRow, params.toArray());
    }

    private static Sale mapRow(ResultSet rs, int rowNum) throws SQLException {
        UUID activeBatchId = rs.getObject("active_batch_id", UUID.class);
        String batchStatus = rs.getString("batch_status");
        SaleStatus saleStatus;
        if (batchStatus == null) {
            saleStatus = SaleStatus.POSTED;
        } else if ("PAID".equals(batchStatus)) {
            saleStatus = SaleStatus.PAID;
        } else {
            saleStatus = SaleStatus.LOCKED;
        }

        return new Sale(
                rs.getObject("id", UUID.class),
                rs.getString("merchant_id"),
                rs.getString("transaction_id"),
                rs.getString("payload_hash").trim(),
                rs.getLong("presentment_amount_minor"),
                rs.getString("presentment_currency").trim(),
                rs.getString("settlement_currency").trim(),
                rs.getLong("settlement_gross_minor"),
                rs.getLong("fee_minor"),
                rs.getLong("net_merchant_minor"),
                rs.getString("fx_quote_id"),
                rs.getString("locked_rate"),
                saleStatus,
                activeBatchId,
                rs.getTimestamp("created_at").toInstant());
    }
}
