package com.pse.settlement.batches.application;

import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.EligibleSale;
import com.pse.settlement.batches.domain.MerchantCurrencyKey;
import com.pse.settlement.batches.domain.SettlementBatch;
import com.pse.settlement.batches.domain.SettlementBatchRepositoryPort;
import com.pse.settlement.batches.infrastructure.bank.SimulatedBankProperties;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import com.pse.settlement.shared.domain.ClockPort;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.UuidV7Generator;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class RunSettlementUseCase {

    private final SettlementBatchRepositoryPort batchRepository;
    private final MerchantClientPort merchantClient;
    private final BatchPayoutProcessor batchPayoutProcessor;
    private final SimulatedBankProperties bankProperties;
    private final TransactionTemplate transactionTemplate;
    private final ClockPort clock;

    public RunSettlementUseCase(
            SettlementBatchRepositoryPort batchRepository,
            MerchantClientPort merchantClient,
            BatchPayoutProcessor batchPayoutProcessor,
            SimulatedBankProperties bankProperties,
            TransactionTemplate transactionTemplate,
            ClockPort clock) {
        this.batchRepository = batchRepository;
        this.merchantClient = merchantClient;
        this.batchPayoutProcessor = batchPayoutProcessor;
        this.bankProperties = bankProperties;
        this.transactionTemplate = transactionTemplate;
        this.clock = clock;
    }

    public record Command(String cutoffAt, String merchantId) {}

    public record RunResult(
            int batchesCreated,
            int skippedPayoutHold,
            int skippedBelowThreshold,
            List<SettlementBatch> batches) {}

    private record MerchantOutcome(
            int skippedPayoutHold,
            int skippedBelowThreshold,
            List<SettlementBatch> batches) {}

    public RunResult run(Command command) {
        Instant cutoffAt = parseCutoffAt(command == null ? null : command.cutoffAt());
        String merchantIdFilter = command == null ? null : command.merchantId();

        MerchantProfile preloadedMerchant = null;
        if (merchantIdFilter != null) {
            if (merchantIdFilter.isBlank()) {
                throw DomainException.badRequest(
                        "INVALID_MERCHANT_ID", "merchant_id must not be blank when provided.");
            }
            preloadedMerchant = merchantClient.getMerchant(merchantIdFilter);
        }

        List<MerchantCurrencyKey> keys =
                batchRepository.findUnbatchedMerchantCurrencies(cutoffAt, merchantIdFilter);
        if (keys.isEmpty()) {
            return new RunResult(0, 0, 0, List.of());
        }

        Map<String, List<String>> currenciesByMerchant = new LinkedHashMap<>();
        for (MerchantCurrencyKey key : keys) {
            currenciesByMerchant
                    .computeIfAbsent(key.merchantId(), ignored -> new ArrayList<>())
                    .add(key.currency());
        }

        final MerchantProfile cachedProfile = preloadedMerchant;
        List<Future<MerchantOutcome>> futures = new ArrayList<>(currenciesByMerchant.size());
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (Map.Entry<String, List<String>> entry : currenciesByMerchant.entrySet()) {
                String merchantId = entry.getKey();
                List<String> currencies = entry.getValue();
                futures.add(executor.submit(() -> {
                    MerchantProfile profile = (cachedProfile != null && cachedProfile.id().equals(merchantId))
                            ? cachedProfile
                            : merchantClient.getMerchant(merchantId);
                    return processMerchant(profile, currencies, cutoffAt);
                }));
            }

            List<SettlementBatch> createdBatches = new ArrayList<>();
            int skippedPayoutHold = 0;
            int skippedBelowThreshold = 0;

            for (Future<MerchantOutcome> future : futures) {
                MerchantOutcome outcome = future.get();
                skippedPayoutHold += outcome.skippedPayoutHold();
                skippedBelowThreshold += outcome.skippedBelowThreshold();
                createdBatches.addAll(outcome.batches());
            }

            return new RunResult(
                    createdBatches.size(),
                    skippedPayoutHold,
                    skippedBelowThreshold,
                    createdBatches);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw DomainException.serviceUnavailable(
                    "SETTLEMENT_INTERRUPTED", "Settlement netting run was interrupted.");
        } catch (ExecutionException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof DomainException domainException) {
                throw domainException;
            }
            if (cause instanceof RuntimeException runtimeException) {
                throw runtimeException;
            }
            throw new IllegalStateException("Settlement netting run failed.", cause);
        }
    }

    private MerchantOutcome processMerchant(
            MerchantProfile merchant, List<String> currencies, Instant cutoffAt) {
        if (merchant.isPayoutHold()) {
            return new MerchantOutcome(1, 0, List.of());
        }

        int skippedBelowThreshold = 0;
        List<SettlementBatch> batches = new ArrayList<>();

        for (String currency : currencies) {
            MerchantProfile freshProfile = merchantClient.getMerchant(merchant.id());
            if (freshProfile.isPayoutHold()) {
                return new MerchantOutcome(1, skippedBelowThreshold, batches);
            }

            CurrencyOutcome outcome = transactionTemplate.execute(
                    status -> netMerchantCurrency(freshProfile, currency, cutoffAt));
            if (outcome == null) {
                continue;
            }
            if (outcome.belowThreshold()) {
                skippedBelowThreshold++;
            } else if (outcome.batch() != null) {
                SettlementBatch resultBatch = bankProperties.isEnabled()
                        ? batchPayoutProcessor.process(outcome.batch())
                        : outcome.batch();
                batches.add(resultBatch);
            }
        }

        return new MerchantOutcome(0, skippedBelowThreshold, batches);
    }

    private record CurrencyOutcome(boolean belowThreshold, SettlementBatch batch) {}

    private CurrencyOutcome netMerchantCurrency(
            MerchantProfile merchant, String currency, Instant cutoffAt) {
        batchRepository.acquireNettingLock(merchant.id(), currency);

        List<EligibleSale> eligible =
                batchRepository.findEligibleUnbatchedSales(merchant.id(), currency, cutoffAt);
        if (eligible.isEmpty()) {
            return new CurrencyOutcome(false, null);
        }

        long totalNet = eligible.stream()
                .mapToLong(EligibleSale::netMerchantMinor)
                .reduce(0L, Math::addExact);
        if (totalNet < merchant.minPayoutMinor()) {
            return new CurrencyOutcome(true, null);
        }

        Instant now = clock.now();
        UUID batchId = UuidV7Generator.generate(now.toEpochMilli());
        SettlementBatch batch = new SettlementBatch(
                batchId,
                merchant.id(),
                currency,
                eligible.size(),
                totalNet,
                BatchStatus.LOCKED,
                null,
                cutoffAt,
                now,
                now);

        List<UUID> itemIds = new ArrayList<>(eligible.size());
        for (int i = 0; i < eligible.size(); i++) {
            itemIds.add(UuidV7Generator.generate(now.toEpochMilli()));
        }

        batchRepository.insertBatchWithItems(batch, eligible, itemIds);
        return new CurrencyOutcome(false, batch);
    }

    private Instant parseCutoffAt(String cutoffAtRaw) {
        if (cutoffAtRaw == null) {
            return clock.now();
        }
        if (cutoffAtRaw.isBlank()) {
            throw DomainException.badRequest(
                    "INVALID_TIMESTAMP", "Parameter 'cutoff_at' must be a valid RFC 3339 UTC timestamp.");
        }
        try {
            return OffsetDateTime.parse(cutoffAtRaw).toInstant();
        } catch (DateTimeParseException ex) {
            throw DomainException.badRequest(
                    "INVALID_TIMESTAMP", "Parameter 'cutoff_at' must be a valid RFC 3339 UTC timestamp.");
        }
    }
}
