package com.pse.settlement.sales.domain;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface SaleRepositoryPort {

    boolean insertIfAbsent(Sale sale);

    Optional<Sale> findById(UUID saleId);

    Optional<Sale> findByMerchantAndTransactionId(String merchantId, String transactionId);

    List<Sale> search(
            String merchantId,
            SaleStatus status,
            UUID batchId,
            String currency,
            Instant fromInclusive,
            Instant toExclusive,
            UUID afterId,
            int limit);
}
