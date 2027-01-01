package com.pse.settlement.batches;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

import com.pse.settlement.batches.application.BatchPayoutProcessor;
import com.pse.settlement.batches.domain.BankPayoutDecision;
import com.pse.settlement.batches.domain.BankPayoutPort;
import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.SettlementBatch;
import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.MerchantClientPort;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest
@Testcontainers
class BatchPayoutConcurrencyIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine")
            .withDatabaseName("payments_settlement")
            .withUsername("settlement_app")
            .withPassword("settlement_dev_pass");

    @Autowired
    BatchPayoutProcessor batchPayoutProcessor;

    @Autowired
    JdbcTemplate jdbcTemplate;

    @MockitoBean
    BankPayoutPort bankPayoutPort;

    @MockitoBean
    MerchantClientPort merchantClient;

    @MockitoBean
    FxClientPort fxClient;

    @Test
    void concurrentWorkersClaimingSameLockedBatchDisburseAtMostOnce() throws Exception {
        UUID batchId = UUID.randomUUID();
        Instant now = Instant.now();
        jdbcTemplate.update(
                """
                INSERT INTO settlement.settlement_batches
                  (id, merchant_id, currency, item_count, total_net_minor,
                   status, failure_reason, cutoff_at, created_at, updated_at)
                VALUES (?, 'mrc_race_pay', 'USD', 1, 2500, 'LOCKED', NULL, ?, ?, ?)
                """,
                batchId,
                Timestamp.from(now),
                Timestamp.from(now),
                Timestamp.from(now));

        AtomicInteger bankDisburseCalls = new AtomicInteger();
        when(bankPayoutPort.disburse(any(), anyString())).thenAnswer(invocation -> {
            bankDisburseCalls.incrementAndGet();
            Thread.sleep(100);
            return BankPayoutDecision.paid();
        });

        SettlementBatch lockedBatch = new SettlementBatch(
                batchId,
                "mrc_race_pay",
                "USD",
                1,
                2500L,
                BatchStatus.LOCKED,
                null,
                now,
                now,
                now);

        int workers = 8;
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Throwable>> outcomes = new ArrayList<>(workers);
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < workers; i++) {
                outcomes.add(executor.submit(() -> {
                    start.await();
                    try {
                        batchPayoutProcessor.process(lockedBatch);
                        return null;
                    } catch (Throwable ex) {
                        return ex;
                    }
                }));
            }
            start.countDown();
        }

        int successes = 0;
        int rejections = 0;
        for (Future<Throwable> f : outcomes) {
            if (f.get() == null) {
                successes++;
            } else {
                rejections++;
            }
        }

        assertThat(successes).isEqualTo(1);
        assertThat(rejections).isEqualTo(workers - 1);
        assertThat(bankDisburseCalls.get()).isEqualTo(1);

        Integer journalCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM settlement.ledger_journals WHERE journal_type = 'BATCH_PAYOUT' AND reference_id = ?",
                Integer.class,
                batchId.toString());
        assertThat(journalCount).isEqualTo(1);
    }
}
