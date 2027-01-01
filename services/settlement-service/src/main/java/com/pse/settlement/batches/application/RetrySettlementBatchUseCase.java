package com.pse.settlement.batches.application;

import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.SettlementBatch;
import com.pse.settlement.batches.domain.SettlementBatchRepositoryPort;
import com.pse.settlement.shared.domain.ClockPort;
import com.pse.settlement.shared.domain.DomainException;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RetrySettlementBatchUseCase {

    private final SettlementBatchRepositoryPort batchRepository;
    private final ClockPort clock;

    public RetrySettlementBatchUseCase(
            SettlementBatchRepositoryPort batchRepository, ClockPort clock) {
        this.batchRepository = batchRepository;
        this.clock = clock;
    }

    @Transactional
    public SettlementBatch retry(UUID batchId) {
        SettlementBatch batch = batchRepository
                .findByIdForUpdate(batchId)
                .orElseThrow(() -> DomainException.notFound(
                        "BATCH_NOT_FOUND", "Settlement batch '" + batchId + "' was not found."));

        if (batch.status() != BatchStatus.REJECTED) {
            throw DomainException.conflict(
                    "INVALID_BATCH_STATE",
                    "Only REJECTED batches can be released for retry.");
        }

        Instant now = clock.now();
        int released = batchRepository.releaseActiveItemsForBatch(batchId, now);
        if (released == 0) {
            throw DomainException.conflict(
                    "BATCH_ALREADY_RELEASED",
                    "Rejected batch items have already been released for retry.");
        }

        batchRepository.touchUpdatedAt(batchId, now);
        return new SettlementBatch(
                batch.id(),
                batch.merchantId(),
                batch.currency(),
                batch.itemCount(),
                batch.totalNetMinor(),
                batch.status(),
                batch.failureReason(),
                batch.cutoffAt(),
                batch.createdAt(),
                now);
    }
}
