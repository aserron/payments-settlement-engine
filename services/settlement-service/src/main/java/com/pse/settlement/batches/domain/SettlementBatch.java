package com.pse.settlement.batches.domain;

import java.time.Instant;
import java.util.UUID;

public record SettlementBatch(
        UUID id,
        String merchantId,
        String currency,
        int itemCount,
        long totalNetMinor,
        BatchStatus status,
        String failureReason,
        Instant cutoffAt,
        Instant createdAt,
        Instant updatedAt) {}
