package com.pse.settlement.batches.domain;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface SettlementBatchRepositoryPort {

    List<MerchantCurrencyKey> findUnbatchedMerchantCurrencies(Instant cutoffAt, String merchantIdFilter);

    void acquireNettingLock(String merchantId, String currency);

    List<EligibleSale> findEligibleUnbatchedSales(String merchantId, String currency, Instant cutoffAt);

    void insertBatchWithItems(SettlementBatch batch, List<EligibleSale> items, List<UUID> itemIds);

    boolean claimForPayout(UUID batchId, UUID claimToken, Instant claimedAt, Instant staleBefore);

    boolean markPaidIfClaimed(UUID batchId, UUID claimToken, Instant updatedAt);

    boolean markRejectedIfClaimed(UUID batchId, UUID claimToken, String failureReason, Instant updatedAt);

    boolean markPaidIfLocked(UUID batchId, Instant updatedAt);

    boolean markRejectedIfLocked(UUID batchId, String failureReason, Instant updatedAt);

    Optional<SettlementBatch> findById(UUID batchId);

    Optional<SettlementBatch> findByIdForUpdate(UUID batchId);

    int releaseActiveItemsForBatch(UUID batchId, Instant releasedAt);

    void touchUpdatedAt(UUID batchId, Instant updatedAt);

    List<SettlementBatch> search(
            String merchantId, BatchStatus status, String currency, UUID afterId, int limit);
}
