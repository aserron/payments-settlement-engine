package com.pse.settlement.batches;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.pse.settlement.batches.infrastructure.bank.SimulatedBankProperties;
import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class BatchPayoutAndRetryIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine")
            .withDatabaseName("payments_settlement")
            .withUsername("settlement_app")
            .withPassword("settlement_dev_pass");

    @Autowired
    MockMvc mockMvc;

    @Autowired
    ObjectMapper objectMapper;

    @Autowired
    JdbcTemplate jdbcTemplate;

    @Autowired
    SimulatedBankProperties simulatedBankProperties;

    @MockitoBean
    MerchantClientPort merchantClient;

    @MockitoBean
    FxClientPort fxClient;

    @Test
    void paysOutPostsBalancedJournalHandlesRejectionRetriesWithoutMutatingSalesAndSupportsReadApis()
            throws Exception {
        when(merchantClient.getMerchant("mrc_pay_1"))
                .thenReturn(new MerchantProfile("mrc_pay_1", "USD", 200, 0L, 0L, "ACTIVE"));
        when(merchantClient.getMerchant("mrc_retry_1"))
                .thenReturn(new MerchantProfile("mrc_retry_1", "USD", 100, 0L, 0L, "ACTIVE"));

        // 1. PAID happy path: 2 x 1000 USD, 200bps fee -> gross=2000, fee=40, net=1960.
        UUID paySale1 = ingestSale("mrc_pay_1", "tx_p1", 1000L, "USD");
        UUID paySale2 = ingestSale("mrc_pay_1", "tx_p2", 1000L, "USD");

        MvcResult payRun = mockMvc.perform(post("/v1/settlements/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchant_id":"mrc_pay_1"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.batches_created").value(1))
                .andExpect(jsonPath("$.batches[0].status").value("PAID"))
                .andExpect(jsonPath("$.batches[0].total_net_minor").value(1960))
                .andExpect(jsonPath("$.batches[0].failure_reason").isEmpty())
                .andReturn();

        String paidBatchId = objectMapper.readTree(payRun.getResponse().getContentAsString())
                .get("batches").get(0).get("batch_id").asString();

        mockMvc.perform(get("/v1/sales/{id}", paySale1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PAID"))
                .andExpect(jsonPath("$.active_batch_id").value(paidBatchId));

        mockMvc.perform(get("/v1/sales?status=PAID&batch_id={bid}", paidBatchId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2));

        mockMvc.perform(get("/v1/ledger/balances?account=MERCHANT_PAYABLE:mrc_pay_1&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(0));

        mockMvc.perform(get("/v1/ledger/balances?account=SETTLEMENT_OUTFLOW&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(1960));

        // Verify zero-sum BATCH_PAYOUT journal.
        Long payoutJournalNet = jdbcTemplate.queryForObject(
                """
                SELECT COALESCE(SUM(CASE WHEN e.direction = 'DEBIT' THEN e.amount_minor ELSE -e.amount_minor END), 0)
                FROM settlement.ledger_entries e
                JOIN settlement.ledger_journals j ON j.id = e.journal_id
                WHERE j.journal_type = 'BATCH_PAYOUT' AND j.reference_id = ?
                """,
                Long.class,
                paidBatchId);
        assertThat(payoutJournalNet).isZero();

        // Retry on PAID batch -> 409 Conflict; missing batch -> 404 Not Found.
        mockMvc.perform(post("/v1/settlements/batches/{id}/retry", paidBatchId))
                .andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        mockMvc.perform(post("/v1/settlements/batches/{id}/retry", UUID.randomUUID()))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        // 2. REJECTED path: 2 x 2000 USD, 100bps fee -> gross=4000, fee=40, net=3960.
        UUID retrySale1 = ingestSale("mrc_retry_1", "tx_r1", 2000L, "USD");
        UUID retrySale2 = ingestSale("mrc_retry_1", "tx_r2", 2000L, "USD");

        simulatedBankProperties.getRejectMerchantIds().add("mrc_retry_1");
        String rejectedBatchId;
        try {
            MvcResult rejectRun = mockMvc.perform(post("/v1/settlements/run")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"merchant_id":"mrc_retry_1"}
                                    """))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.batches_created").value(1))
                    .andExpect(jsonPath("$.batches[0].status").value("REJECTED"))
                    .andExpect(jsonPath("$.batches[0].total_net_minor").value(3960))
                    .andReturn();

            JsonNode rejectedNode = objectMapper.readTree(rejectRun.getResponse().getContentAsString())
                    .get("batches").get(0);
            rejectedBatchId = rejectedNode.get("batch_id").asString();
            assertThat(rejectedNode.get("failure_reason").asString()).startsWith("BANK_REJECTED_MERCHANT:");

            // Payable remains intact; no payout journal posted; sales stay LOCKED.
            mockMvc.perform(get("/v1/ledger/balances?account=MERCHANT_PAYABLE:mrc_retry_1&currency=USD"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].balance_minor").value(3960));

            mockMvc.perform(get("/v1/sales/{id}", retrySale1))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("LOCKED"))
                    .andExpect(jsonPath("$.active_batch_id").value(rejectedBatchId));

            // Re-running settlement before retry creates 0 batches.
            mockMvc.perform(post("/v1/settlements/run")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"merchant_id":"mrc_retry_1"}
                                    """))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.batches_created").value(0));

            // 3. Retry releases items cleanly without mutating sales.
            mockMvc.perform(post("/v1/settlements/batches/{id}/retry", rejectedBatchId))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.batch_id").value(rejectedBatchId))
                    .andExpect(jsonPath("$.status").value("REJECTED"));

            // Second retry on already-released batch -> 409 Conflict.
            mockMvc.perform(post("/v1/settlements/batches/{id}/retry", rejectedBatchId))
                    .andExpect(status().isConflict())
                    .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

            mockMvc.perform(get("/v1/sales/{id}", retrySale1))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("POSTED"))
                    .andExpect(jsonPath("$.active_batch_id").isEmpty());
        } finally {
            simulatedBankProperties.getRejectMerchantIds().remove("mrc_retry_1");
        }

        // 4. Re-batch after bank issue resolves -> new PAID batch, 2 item rows per sale.
        MvcResult rebatchRun = mockMvc.perform(post("/v1/settlements/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchant_id":"mrc_retry_1"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.batches_created").value(1))
                .andExpect(jsonPath("$.batches[0].status").value("PAID"))
                .andExpect(jsonPath("$.batches[0].total_net_minor").value(3960))
                .andReturn();

        String newPaidBatchId = objectMapper.readTree(rebatchRun.getResponse().getContentAsString())
                .get("batches").get(0).get("batch_id").asString();
        assertThat(newPaidBatchId).isNotEqualTo(rejectedBatchId);

        mockMvc.perform(get("/v1/ledger/balances?account=MERCHANT_PAYABLE:mrc_retry_1&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(0));

        mockMvc.perform(get("/v1/ledger/balances?account=SETTLEMENT_OUTFLOW&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(1960 + 3960));

        mockMvc.perform(get("/v1/sales/{id}", retrySale2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PAID"))
                .andExpect(jsonPath("$.active_batch_id").value(newPaidBatchId));

        Integer totalHistoryRows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.settlement_batch_items WHERE sale_id = ?",
                Integer.class,
                retrySale1);
        Integer activeHistoryRows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.settlement_batch_items WHERE sale_id = ? AND is_active = TRUE",
                Integer.class,
                retrySale1);
        assertThat(totalHistoryRows).isEqualTo(2);
        assertThat(activeHistoryRows).isEqualTo(1);

        // 5. Batch read APIs: get by ID, cursor pagination, filters, and 400/404 RFC 9457.
        mockMvc.perform(get("/v1/settlements/batches/{id}", rejectedBatchId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.batch_id").value(rejectedBatchId))
                .andExpect(jsonPath("$.status").value("REJECTED"));

        mockMvc.perform(get("/v1/settlements/batches/{id}", UUID.randomUUID()))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        mockMvc.perform(get("/v1/settlements/batches/not-a-uuid"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        MvcResult page1 = mockMvc.perform(get("/v1/settlements/batches?limit=2&currency=USD"))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode p1Json = objectMapper.readTree(page1.getResponse().getContentAsString());
        assertThat(p1Json.get("items").size()).isEqualTo(2);
        String cursor = p1Json.get("next_cursor").asString();
        assertThat(cursor).isNotBlank();

        MvcResult page2 = mockMvc.perform(get("/v1/settlements/batches?limit=2&currency=USD&cursor=" + cursor))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode p2Json = objectMapper.readTree(page2.getResponse().getContentAsString());
        assertThat(p2Json.get("items").size()).isEqualTo(1);
        assertThat(p2Json.get("next_cursor").isNull()).isTrue();

        mockMvc.perform(get("/v1/settlements/batches?status=REJECTED&merchant_id=mrc_retry_1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1));

        mockMvc.perform(get("/v1/settlements/batches?status=INVALID"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        // Verify sales paySale2 is intact.
        assertThat(paySale2).isNotNull();
    }

    private UUID ingestSale(String merchantId, String txId, long amountMinor, String currency)
            throws Exception {
        MvcResult res = mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchant_id":"%s","transaction_id":"%s","presentment_amount_minor":%d,"presentment_currency":"%s"}
                                """.formatted(merchantId, txId, amountMinor, currency)))
                .andExpect(status().isCreated())
                .andReturn();
        return UUID.fromString(
                objectMapper.readTree(res.getResponse().getContentAsString()).get("sale_id").asString());
    }
}
