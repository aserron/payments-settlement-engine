package com.pse.settlement.sales;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.FxQuoteSnapshot;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import com.pse.settlement.shared.domain.DomainException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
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
class SaleIngestionIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine")
            .withDatabaseName("payments_settlement")
            .withUsername("settlement_app")
            .withPassword("settlement_dev_pass");

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JdbcTemplate jdbcTemplate;

    @Autowired
    ObjectMapper objectMapper;

    @MockitoBean
    MerchantClientPort merchantClient;

    @MockitoBean
    FxClientPort fxClient;

    @BeforeEach
    void setUp() {
        reset(merchantClient, fxClient);
    }

    @Test
    void domesticSaleBypassesFxAndPostsZeroSumLedger() throws Exception {
        when(merchantClient.getMerchant("mrc_dom_1"))
                .thenReturn(new MerchantProfile("mrc_dom_1", "USD", 250, 30L, 5000L, "ACTIVE"));

        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_dom_1","transaction_id":"tx_dom_1","presentment_amount_minor":10000,"presentment_currency":"USD"}
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.fx_quote_id").isEmpty())
                .andExpect(jsonPath("$.locked_rate").value("1"))
                .andExpect(jsonPath("$.settlement_gross_minor").value(10000))
                .andExpect(jsonPath("$.fee_minor").value(280))
                .andExpect(jsonPath("$.net_merchant_minor").value(9720))
                .andExpect(jsonPath("$.status").value("POSTED"));

        verifyNoInteractions(fxClient);
        assertAllJournalsZeroSum();
    }

    @Test
    void crossCurrencySaleLocksQuoteAndBooksRoundingVariance() throws Exception {
        when(merchantClient.getMerchant("mrc_fx_1"))
                .thenReturn(new MerchantProfile("mrc_fx_1", "USD", 5000, 0L, 0L, "ACTIVE"));
        when(fxClient.getQuote("EUR", "USD"))
                .thenReturn(new FxQuoteSnapshot(
                        "fxq_tie_1", "EUR", "USD", "1.00500000", Instant.now().plusSeconds(60)));

        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_fx_1","transaction_id":"tx_fx_tie","presentment_amount_minor":200,"presentment_currency":"EUR"}
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.fx_quote_id").value("fxq_tie_1"))
                .andExpect(jsonPath("$.settlement_gross_minor").value(201))
                .andExpect(jsonPath("$.fee_minor").value(100))
                .andExpect(jsonPath("$.net_merchant_minor").value(100));

        Integer varianceLegs = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.ledger_entries WHERE account = 'ROUNDING_VARIANCE'",
                Integer.class);
        assertThat(varianceLegs).isGreaterThanOrEqualTo(1);
        assertAllJournalsZeroSum();
    }

    @Test
    void concurrentIdempotencyStormCreatesSingleSaleAndSingleJournal() throws Exception {
        when(merchantClient.getMerchant("mrc_storm"))
                .thenReturn(new MerchantProfile("mrc_storm", "USD", 200, 0L, 0L, "ACTIVE"));

        int threads = 20;
        String body =
                """
                {"merchant_id":"mrc_storm","transaction_id":"tx_storm_1","presentment_amount_minor":5000,"presentment_currency":"USD"}
                """;
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor();
        List<Future<MvcResult>> futures = new ArrayList<>();

        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    start.await();
                    return mockMvc.perform(post("/v1/sales")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(body))
                            .andReturn();
                }));
            }
            ready.await();
            start.countDown();

            int createdCount = 0;
            int replayCount = 0;
            List<String> saleIds = new ArrayList<>();
            for (Future<MvcResult> f : futures) {
                MvcResult res = f.get();
                int sc = res.getResponse().getStatus();
                if (sc == 201) {
                    createdCount++;
                } else if (sc == 200) {
                    replayCount++;
                } else {
                    throw new AssertionError("Unexpected status " + sc + ": " + res.getResponse().getContentAsString());
                }
                JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
                saleIds.add(json.get("sale_id").asString());
            }

            assertThat(createdCount).isEqualTo(1);
            assertThat(replayCount).isEqualTo(threads - 1);
            assertThat(Set.copyOf(saleIds)).hasSize(1);
        } finally {
            pool.close();
        }

        Integer saleRows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.sales WHERE merchant_id = 'mrc_storm' AND transaction_id = 'tx_storm_1'",
                Integer.class);
        Integer journalRows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.ledger_journals WHERE reference_id = (SELECT id::text FROM settlement.sales WHERE merchant_id = 'mrc_storm' AND transaction_id = 'tx_storm_1')",
                Integer.class);
        assertThat(saleRows).isEqualTo(1);
        assertThat(journalRows).isEqualTo(1);
        assertAllJournalsZeroSum();
    }

    @Test
    void enforcesConflict409CrossMerchantIsolation422GatesAnd503FxOutage() throws Exception {
        when(merchantClient.getMerchant("mrc_iso_a"))
                .thenReturn(new MerchantProfile("mrc_iso_a", "USD", 100, 0L, 0L, "ACTIVE"));
        when(merchantClient.getMerchant("mrc_iso_b"))
                .thenReturn(new MerchantProfile("mrc_iso_b", "USD", 100, 0L, 0L, "PAYOUT_HOLD"));
        when(merchantClient.getMerchant("mrc_susp"))
                .thenReturn(new MerchantProfile("mrc_susp", "USD", 100, 0L, 0L, "SUSPENDED"));
        when(merchantClient.getMerchant("mrc_high_fee"))
                .thenReturn(new MerchantProfile("mrc_high_fee", "USD", 5000, 500L, 0L, "ACTIVE"));

        // Same transaction_id across two merchants -> both 201 (PAYOUT_HOLD accepts sales).
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_iso_a","transaction_id":"tx_shared","presentment_amount_minor":1000,"presentment_currency":"USD"}
                                """))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_iso_b","transaction_id":"tx_shared","presentment_amount_minor":1000,"presentment_currency":"USD"}
                                """))
                .andExpect(status().isCreated());

        // Conflicting replay (different amount) -> 409 RFC 9457.
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_iso_a","transaction_id":"tx_shared","presentment_amount_minor":9999,"presentment_currency":"USD"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.code").value("SALE_PAYLOAD_MISMATCH"));

        // SUSPENDED merchant -> 422.
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_susp","transaction_id":"tx_susp_1","presentment_amount_minor":1000,"presentment_currency":"USD"}
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.code").value("MERCHANT_SUSPENDED"));

        // Non-positive net -> 422.
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_high_fee","transaction_id":"tx_fee_1","presentment_amount_minor":500,"presentment_currency":"USD"}
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("NON_POSITIVE_NET"));

        // FX outage -> 503.
        when(fxClient.getQuote(anyString(), anyString()))
                .thenThrow(DomainException.serviceUnavailable("FX_UNAVAILABLE", "FX down"));
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_iso_a","transaction_id":"tx_outage_1","presentment_amount_minor":1000,"presentment_currency":"EUR"}
                                """))
                .andExpect(status().isServiceUnavailable())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        // Expired FX quote -> 503.
        reset(fxClient);
        when(fxClient.getQuote("EUR", "USD"))
                .thenReturn(new FxQuoteSnapshot(
                        "fxq_old", "EUR", "USD", "1.08000000", Instant.now().minusSeconds(10)));
        mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                                """
                                {"merchant_id":"mrc_iso_a","transaction_id":"tx_expired_1","presentment_amount_minor":1000,"presentment_currency":"EUR"}
                                """))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("FX_QUOTE_EXPIRED"));

        assertAllJournalsZeroSum();
    }

    private void assertAllJournalsZeroSum() {
        List<Long> unbalanced = jdbcTemplate.query(
                """
                SELECT SUM(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE -amount_minor END) AS net
                FROM settlement.ledger_entries
                GROUP BY journal_id, currency
                HAVING SUM(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE -amount_minor END) <> 0
                """,
                (rs, rowNum) -> rs.getLong("net"));
        assertThat(unbalanced)
                .withFailMessage(() -> "Found unbalanced journals: "
                        + unbalanced.stream().map(String::valueOf).collect(Collectors.joining(", ")))
                .isEmpty();
    }
}
