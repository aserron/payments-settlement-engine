package com.pse.settlement.batches;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import com.pse.settlement.shared.domain.DomainException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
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
@TestPropertySource(properties = "settlement.bank.enabled=false")
class SettlementBatchNettingIntegrationTest {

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

    @MockitoBean
    MerchantClientPort merchantClient;

    @MockitoBean
    FxClientPort fxClient;

    @Test
    void enforcesPartialUniqueIndexOnActiveBatchItem() throws Exception {
        when(merchantClient.getMerchant("mrc_idx"))
                .thenReturn(new MerchantProfile("mrc_idx", "USD", 0, 0L, 0L, "ACTIVE"));

        UUID saleId = ingestSale("mrc_idx", "tx_idx_1", 1000L, "USD");
        UUID batch1 = UUID.randomUUID();
        UUID batch2 = UUID.randomUUID();
        Timestamp now = Timestamp.from(Instant.now());

        jdbcTemplate.update(
                """
                INSERT INTO settlement.settlement_batches
                  (id, merchant_id, currency, item_count, total_net_minor, status, cutoff_at, created_at, updated_at)
                VALUES (?, 'mrc_idx', 'USD', 1, 1000, 'LOCKED', ?, ?, ?)
                """,
                batch1, now, now, now);
        jdbcTemplate.update(
                """
                INSERT INTO settlement.settlement_batches
                  (id, merchant_id, currency, item_count, total_net_minor, status, cutoff_at, created_at, updated_at)
                VALUES (?, 'mrc_idx', 'USD', 1, 1000, 'LOCKED', ?, ?, ?)
                """,
                batch2, now, now, now);

        jdbcTemplate.update(
                """
                INSERT INTO settlement.settlement_batch_items
                  (id, batch_id, sale_id, net_merchant_minor, is_active, created_at)
                VALUES (?, ?, ?, 1000, TRUE, ?)
                """,
                UUID.randomUUID(), batch1, saleId, now);

        assertThatThrownBy(() -> jdbcTemplate.update(
                        """
                        INSERT INTO settlement.settlement_batch_items
                          (id, batch_id, sale_id, net_merchant_minor, is_active, created_at)
                        VALUES (?, ?, ?, 1000, TRUE, ?)
                        """,
                        UUID.randomUUID(), batch2, saleId, now))
                .isInstanceOf(DataIntegrityViolationException.class);

        // Flipping is_active = FALSE frees the partial unique index for re-batching.
        jdbcTemplate.update(
                "UPDATE settlement.settlement_batch_items SET is_active = FALSE, released_at = ? WHERE batch_id = ?",
                now, batch1);

        jdbcTemplate.update(
                """
                INSERT INTO settlement.settlement_batch_items
                  (id, batch_id, sale_id, net_merchant_minor, is_active, created_at)
                VALUES (?, ?, ?, 1000, TRUE, ?)
                """,
                UUID.randomUUID(), batch2, saleId, now);
    }

    @Test
    void respectsCutoffPayoutHoldThresholdAndUpdatesLiveSaleStatus() throws Exception {
        when(merchantClient.getMerchant("mrc_hold"))
                .thenReturn(new MerchantProfile("mrc_hold", "USD", 0, 0L, 0L, "PAYOUT_HOLD"));
        when(merchantClient.getMerchant("mrc_low"))
                .thenReturn(new MerchantProfile("mrc_low", "USD", 0, 0L, 2000L, "ACTIVE"));
        when(merchantClient.getMerchant("mrc_ok"))
                .thenReturn(new MerchantProfile("mrc_ok", "USD", 0, 0L, 500L, "ACTIVE"));
        when(merchantClient.getMerchant("mrc_missing"))
                .thenThrow(DomainException.unprocessable("MERCHANT_NOT_FOUND", "Merchant does not exist."));

        UUID holdSale = ingestSale("mrc_hold", "tx_hold_1", 5000L, "USD");
        UUID lowSale1 = ingestSale("mrc_low", "tx_low_1", 1000L, "USD");
        UUID okSaleEarly = ingestSale("mrc_ok", "tx_ok_1", 1000L, "USD");
        Instant cutoff = Instant.now().plusMillis(5);
        Thread.sleep(20);
        UUID okSaleLate = ingestSale("mrc_ok", "tx_ok_2", 1000L, "USD");

        MvcResult runRes = mockMvc.perform(post("/v1/settlements/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"cutoff_at":"%s"}
                                """.formatted(cutoff.toString())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.batches_created").value(1))
                .andExpect(jsonPath("$.skipped_payout_hold").value(1))
                .andExpect(jsonPath("$.skipped_below_threshold").value(1))
                .andExpect(jsonPath("$.batches[0].merchant_id").value("mrc_ok"))
                .andExpect(jsonPath("$.batches[0].item_count").value(1))
                .andExpect(jsonPath("$.batches[0].total_net_minor").value(1000))
                .andExpect(jsonPath("$.batches[0].status").value("LOCKED"))
                .andReturn();

        String batchId = objectMapper.readTree(runRes.getResponse().getContentAsString())
                .get("batches").get(0).get("batch_id").asString();

        // Live SaleStatus derivation and filters.
        mockMvc.perform(get("/v1/sales/{id}", okSaleEarly))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("LOCKED"))
                .andExpect(jsonPath("$.active_batch_id").value(batchId));

        mockMvc.perform(get("/v1/sales?status=LOCKED&batch_id={bid}", batchId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].sale_id").value(okSaleEarly.toString()));

        mockMvc.perform(get("/v1/sales/{id}", okSaleLate))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("POSTED"))
                .andExpect(jsonPath("$.active_batch_id").isEmpty());

        mockMvc.perform(get("/v1/sales/{id}", holdSale))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("POSTED"));

        mockMvc.perform(get("/v1/sales/{id}", lowSale1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("POSTED"));

        // Sub-threshold merchant crosses threshold after second sale.
        ingestSale("mrc_low", "tx_low_2", 1500L, "USD");
        mockMvc.perform(post("/v1/settlements/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchant_id":"mrc_low"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.batches_created").value(1))
                .andExpect(jsonPath("$.skipped_below_threshold").value(0))
                .andExpect(jsonPath("$.batches[0].item_count").value(2))
                .andExpect(jsonPath("$.batches[0].total_net_minor").value(2500));

        // Validation errors return RFC 9457 problem+json.
        mockMvc.perform(post("/v1/settlements/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"cutoff_at":"not-a-timestamp"}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        mockMvc.perform(post("/v1/settlements/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchant_id":"mrc_missing"}
                                """))
                .andExpect(status().isUnprocessableContent())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));
    }

    @Test
    void concurrentSettlementRunsNeverDoubleBatchAnySale() throws Exception {
        for (int m = 1; m <= 3; m++) {
            String merchantId = "mrc_conc_" + m;
            when(merchantClient.getMerchant(merchantId))
                    .thenReturn(new MerchantProfile(merchantId, "USD", 0, 0L, 0L, "ACTIVE"));
            for (int s = 1; s <= 4; s++) {
                ingestSale(merchantId, "tx_c_" + m + "_" + s, 1000L, "USD");
            }
        }

        int concurrency = 10;
        CountDownLatch ready = new CountDownLatch(concurrency);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<JsonNode>> futures = new ArrayList<>();

        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < concurrency; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    MvcResult res = mockMvc.perform(post("/v1/settlements/run")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("{}"))
                            .andExpect(status().isOk())
                            .andReturn();
                    return objectMapper.readTree(res.getResponse().getContentAsString());
                }));
            }

            ready.await();
            start.countDown();

            int totalBatchesCreated = 0;
            for (Future<JsonNode> f : futures) {
                totalBatchesCreated += f.get().get("batches_created").asInt();
            }

            assertThat(totalBatchesCreated).isEqualTo(3);
        }

        Integer activeItems = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*)
                FROM settlement.settlement_batch_items sbi
                JOIN settlement.sales s ON s.id = sbi.sale_id
                WHERE s.merchant_id LIKE 'mrc_conc_%' AND sbi.is_active = TRUE
                """,
                Integer.class);
        Integer distinctSales = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(DISTINCT sbi.sale_id)
                FROM settlement.settlement_batch_items sbi
                JOIN settlement.sales s ON s.id = sbi.sale_id
                WHERE s.merchant_id LIKE 'mrc_conc_%' AND sbi.is_active = TRUE
                """,
                Integer.class);
        assertThat(activeItems).isEqualTo(12);
        assertThat(distinctSales).isEqualTo(12);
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
