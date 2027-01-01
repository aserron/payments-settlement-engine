package com.pse.settlement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.pse.settlement.shared.domain.UuidV7Generator;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class FlywayImmutabilityIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine")
            .withDatabaseName("payments_settlement")
            .withUsername("settlement_app")
            .withPassword("settlement_dev_pass");

    @Autowired
    JdbcTemplate jdbcTemplate;

    @Autowired
    MockMvc mockMvc;

    @Test
    void healthEndpointReportsOkAndFlywayV1TablesAreImmutable() throws Exception {
        mockMvc.perform(get("/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"))
                .andExpect(jsonPath("$.service").value("settlement-service"));

        UUID saleId = UuidV7Generator.generate();
        UUID journalId = UuidV7Generator.generate();
        UUID entryId = UuidV7Generator.generate();
        Timestamp now = Timestamp.from(Instant.parse("2027-01-01T12:00:00Z"));
        String hash = "a".repeat(64);

        jdbcTemplate.update(
                """
                INSERT INTO settlement.sales
                  (id, merchant_id, transaction_id, payload_hash,
                   presentment_amount_minor, presentment_currency, settlement_currency,
                   settlement_gross_minor, fee_minor, net_merchant_minor,
                   fx_quote_id, locked_rate, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                saleId,
                "mrc_v1_test",
                "tx_v1_001",
                hash,
                10000L,
                "USD",
                "USD",
                10000L,
                250L,
                9750L,
                null,
                "1",
                now);

        // Duplicate (merchant_id, transaction_id) must fail.
        assertThatThrownBy(() -> jdbcTemplate.update(
                        """
                        INSERT INTO settlement.sales
                          (id, merchant_id, transaction_id, payload_hash,
                           presentment_amount_minor, presentment_currency, settlement_currency,
                           settlement_gross_minor, fee_minor, net_merchant_minor,
                           fx_quote_id, locked_rate, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        UuidV7Generator.generate(),
                        "mrc_v1_test",
                        "tx_v1_001",
                        hash,
                        10000L,
                        "USD",
                        "USD",
                        10000L,
                        250L,
                        9750L,
                        null,
                        "1",
                        now))
                .isInstanceOf(DuplicateKeyException.class);

        jdbcTemplate.update(
                """
                INSERT INTO settlement.ledger_journals (id, journal_type, reference_id, created_at)
                VALUES (?, 'SALE_INGESTION', ?, ?)
                """,
                journalId,
                saleId.toString(),
                now);

        jdbcTemplate.update(
                """
                INSERT INTO settlement.ledger_entries
                  (id, journal_id, account, currency, direction, amount_minor, reference_id, created_at)
                VALUES (?, ?, 'CLEARING_RECEIVABLE', 'USD', 'DEBIT', 10000, ?, ?)
                """,
                entryId,
                journalId,
                saleId.toString(),
                now);

        // UPDATE and DELETE on sales must raise PostgreSQL trigger exceptions.
        assertThatThrownBy(() -> jdbcTemplate.update(
                        "UPDATE settlement.sales SET fee_minor = 0 WHERE id = ?", saleId))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("immutable");

        assertThatThrownBy(() -> jdbcTemplate.update("DELETE FROM settlement.sales WHERE id = ?", saleId))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("immutable");

        // UPDATE and DELETE on ledger_journals must raise PostgreSQL trigger exceptions.
        assertThatThrownBy(() -> jdbcTemplate.update(
                        "UPDATE settlement.ledger_journals SET reference_id = 'hack' WHERE id = ?", journalId))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("immutable");

        assertThatThrownBy(() ->
                        jdbcTemplate.update("DELETE FROM settlement.ledger_journals WHERE id = ?", journalId))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("immutable");

        // UPDATE and DELETE on ledger_entries must raise PostgreSQL trigger exceptions.
        assertThatThrownBy(() -> jdbcTemplate.update(
                        "UPDATE settlement.ledger_entries SET amount_minor = 1 WHERE id = ?", entryId))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("immutable");

        assertThatThrownBy(() ->
                        jdbcTemplate.update("DELETE FROM settlement.ledger_entries WHERE id = ?", entryId))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("immutable");

        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.sales WHERE id = ?", Integer.class, saleId);
        assertThat(count).isEqualTo(1);
    }
}
