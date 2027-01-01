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
                SELECT id, merchant_id, transaction_id, payload_hash,
                       presentment_amount_minor, presentment_currency, settlement_currency,
                       settlement_gross_minor, fee_minor, net_merchant_minor,
                       fx_quote_id, locked_rate, created_at
                FROM settlement.sales
                WHERE id = ?
                """,
                JdbcSaleRepository::mapRow,
                saleId);
        return rows.stream().findFirst();
    }

    @Override
    public Optional<Sale> findByMerchantAndTransactionId(String merchantId, String transactionId) {
        List<Sale> rows = jdbcTemplate.query(
                """
                SELECT id, merchant_id, transaction_id, payload_hash,
                       presentment_amount_minor, presentment_currency, settlement_currency,
                       settlement_gross_minor, fee_minor, net_merchant_minor,
                       fx_quote_id, locked_rate, created_at
                FROM settlement.sales
                WHERE merchant_id = ? AND transaction_id = ?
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
        // Phase 3 only has POSTED sales (batch tables arrive in Flyway V2 / PSE-011).
        if ((status != null && status != SaleStatus.POSTED) || batchId != null) {
            return List.of();
        }

        StringBuilder sql = new StringBuilder(
                """
                SELECT id, merchant_id, transaction_id, payload_hash,
                       presentment_amount_minor, presentment_currency, settlement_currency,
                       settlement_gross_minor, fee_minor, net_merchant_minor,
                       fx_quote_id, locked_rate, created_at
                FROM settlement.sales
                WHERE 1=1
                """);
        List<Object> params = new ArrayList<>();

        if (merchantId != null && !merchantId.isBlank()) {
            sql.append(" AND merchant_id = ?");
            params.add(merchantId);
        }
        if (currency != null && !currency.isBlank()) {
            sql.append(" AND settlement_currency = ?");
            params.add(currency);
        }
        if (fromInclusive != null) {
            sql.append(" AND created_at >= ?");
            params.add(Timestamp.from(fromInclusive));
        }
        if (toExclusive != null) {
            sql.append(" AND created_at < ?");
            params.add(Timestamp.from(toExclusive));
        }
        if (afterId != null) {
            sql.append(" AND id > ?");
            params.add(afterId);
        }

        sql.append(" ORDER BY id ASC LIMIT ?");
        params.add(limit);

        return jdbcTemplate.query(sql.toString(), JdbcSaleRepository::mapRow, params.toArray());
    }

    private static Sale mapRow(ResultSet rs, int rowNum) throws SQLException {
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
                SaleStatus.POSTED,
                null,
                rs.getTimestamp("created_at").toInstant());
    }
}
