package com.pse.settlement.batches.application;

import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.SettlementBatch;
import com.pse.settlement.batches.domain.SettlementBatchRepositoryPort;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.UuidCursorCodec;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

@Service
public class BatchQueryService {

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 200;
    private static final Pattern CURRENCY_PATTERN = Pattern.compile("^[A-Z]{3}$");

    private final SettlementBatchRepositoryPort batchRepository;

    public BatchQueryService(SettlementBatchRepositoryPort batchRepository) {
        this.batchRepository = batchRepository;
    }

    public record BatchPage(List<SettlementBatch> items, String nextCursor) {}

    public SettlementBatch getById(UUID batchId) {
        return batchRepository
                .findById(batchId)
                .orElseThrow(() -> DomainException.notFound(
                        "BATCH_NOT_FOUND", "Settlement batch '" + batchId + "' was not found."));
    }

    public BatchPage listBatches(
            String cursor,
            Integer limitParam,
            String merchantId,
            String statusParam,
            String currency) {
        int limit = limitParam == null ? DEFAULT_LIMIT : limitParam;
        if (limit < 1 || limit > MAX_LIMIT) {
            throw DomainException.badRequest(
                    "INVALID_LIMIT", "Limit must be between 1 and " + MAX_LIMIT + ".");
        }

        BatchStatus status = null;
        if (statusParam != null && !statusParam.isBlank()) {
            try {
                status = BatchStatus.valueOf(statusParam);
            } catch (IllegalArgumentException ex) {
                throw DomainException.badRequest(
                        "INVALID_STATUS", "Status must be one of: LOCKED, PAID, REJECTED.");
            }
        }

        String validCurrency = null;
        if (currency != null && !currency.isBlank()) {
            if (!CURRENCY_PATTERN.matcher(currency).matches()) {
                throw DomainException.badRequest(
                        "INVALID_CURRENCY", "Currency must be an uppercase 3-letter ISO 4217 code.");
            }
            validCurrency = currency;
        }

        UUID afterId = UuidCursorCodec.decode(cursor);
        List<SettlementBatch> rows =
                batchRepository.search(merchantId, status, validCurrency, afterId, limit + 1);
        boolean hasNext = rows.size() > limit;
        List<SettlementBatch> items = hasNext ? rows.subList(0, limit) : rows;
        String nextCursor = hasNext ? UuidCursorCodec.encode(items.getLast().id()) : null;

        return new BatchPage(items, nextCursor);
    }
}
