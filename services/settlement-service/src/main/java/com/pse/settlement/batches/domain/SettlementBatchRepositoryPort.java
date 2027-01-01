package com.pse.settlement.batches.domain;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface SettlementBatchRepositoryPort {

    List<MerchantCurrencyKey> findUnbatchedMerchantCurrencies(Instant cutoffAt, String merchantIdFilter);

    void acquireNettingLock(String merchantId, String currency);

    List<EligibleSale> findEligibleUnbatchedSales(String merchantId, String currency, Instant cutoffAt);

    void insertBatchWithItems(SettlementBatch batch, List<EligibleSale> items, List<UUID> itemIds);
}
