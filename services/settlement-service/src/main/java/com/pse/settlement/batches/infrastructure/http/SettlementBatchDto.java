package com.pse.settlement.batches.infrastructure.http;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.pse.settlement.batches.application.RunSettlementUseCase;
import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.SettlementBatch;
import java.util.List;
import java.util.UUID;

public final class SettlementBatchDto {

    private SettlementBatchDto() {}

    public record RunSettlementRequest(
            @JsonProperty("cutoff_at") String cutoffAt,
            @JsonProperty("merchant_id") String merchantId) {}

    public record SettlementBatchResponse(
            @JsonProperty("batch_id") UUID batchId,
            @JsonProperty("merchant_id") String merchantId,
            String currency,
            @JsonProperty("item_count") int itemCount,
            @JsonProperty("total_net_minor") long totalNetMinor,
            BatchStatus status,
            @JsonProperty("failure_reason") String failureReason,
            @JsonProperty("cutoff_at") String cutoffAt,
            @JsonProperty("created_at") String createdAt,
            @JsonProperty("updated_at") String updatedAt) {

        public static SettlementBatchResponse from(SettlementBatch batch) {
            return new SettlementBatchResponse(
                    batch.id(),
                    batch.merchantId(),
                    batch.currency(),
                    batch.itemCount(),
                    batch.totalNetMinor(),
                    batch.status(),
                    batch.failureReason(),
                    batch.cutoffAt().toString(),
                    batch.createdAt().toString(),
                    batch.updatedAt().toString());
        }
    }

    public record RunSettlementResponse(
            @JsonProperty("batches_created") int batchesCreated,
            @JsonProperty("skipped_payout_hold") int skippedPayoutHold,
            @JsonProperty("skipped_below_threshold") int skippedBelowThreshold,
            List<SettlementBatchResponse> batches) {

        public static RunSettlementResponse from(RunSettlementUseCase.RunResult result) {
            return new RunSettlementResponse(
                    result.batchesCreated(),
                    result.skippedPayoutHold(),
                    result.skippedBelowThreshold(),
                    result.batches().stream().map(SettlementBatchResponse::from).toList());
        }
    }

    public record SettlementBatchPageResponse(
            List<SettlementBatchResponse> items,
            @JsonProperty("next_cursor") String nextCursor) {}
}
