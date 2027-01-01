package com.pse.settlement.sales;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

import com.pse.settlement.sales.application.IngestSaleUseCase;
import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.FxQuoteSnapshot;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(properties = {
    "spring.datasource.hikari.maximum-pool-size=3",
    "spring.datasource.hikari.connection-timeout=1500"
})
@Testcontainers
class SaleIngestionConcurrencyIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine")
            .withDatabaseName("payments_settlement")
            .withUsername("settlement_app")
            .withPassword("settlement_dev_pass");

    @Autowired
    IngestSaleUseCase ingestSaleUseCase;

    @Autowired
    JdbcTemplate jdbcTemplate;

    @MockitoBean
    MerchantClientPort merchantClient;

    @MockitoBean
    FxClientPort fxClient;

    @Test
    void slowFxRpcAcrossManyVirtualThreadsDoesNotExhaustTinyDbPool() throws Exception {
        when(merchantClient.getMerchant("mrc_pool_1"))
                .thenReturn(new MerchantProfile("mrc_pool_1", "USD", 100, 0L, 0L, "ACTIVE"));
        when(fxClient.getQuote(anyString(), anyString())).thenAnswer(invocation -> {
            Thread.sleep(600);
            return new FxQuoteSnapshot(
                    "fxq_slow", "EUR", "USD", "1.08000000", Instant.now().plusSeconds(60));
        });

        int callers = 18;
        CountDownLatch start = new CountDownLatch(1);
        List<Future<IngestSaleUseCase.Result>> futures = new ArrayList<>(callers);
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < callers; i++) {
                final String txId = "tx_slow_pool_" + i;
                futures.add(executor.submit(() -> {
                    start.await();
                    return ingestSaleUseCase.ingest(
                            new IngestSaleUseCase.Command("mrc_pool_1", txId, 1000L, "EUR"));
                }));
            }
            start.countDown();
            for (Future<IngestSaleUseCase.Result> f : futures) {
                IngestSaleUseCase.Result res = f.get();
                assertThat(res.created()).isTrue();
            }
        }

        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.sales WHERE merchant_id = 'mrc_pool_1'",
                Integer.class);
        assertThat(count).isEqualTo(callers);
    }
}
