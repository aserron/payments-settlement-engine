package com.pse.settlement.batches.infrastructure.http;

import com.pse.settlement.batches.application.BatchQueryService;
import com.pse.settlement.batches.application.RetrySettlementBatchUseCase;
import com.pse.settlement.batches.application.RunSettlementUseCase;
import com.pse.settlement.batches.infrastructure.http.SettlementBatchDto.RunSettlementRequest;
import com.pse.settlement.batches.infrastructure.http.SettlementBatchDto.RunSettlementResponse;
import com.pse.settlement.batches.infrastructure.http.SettlementBatchDto.SettlementBatchPageResponse;
import com.pse.settlement.batches.infrastructure.http.SettlementBatchDto.SettlementBatchResponse;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/settlements")
public class SettlementBatchController {

    private final RunSettlementUseCase runSettlementUseCase;
    private final BatchQueryService batchQueryService;
    private final RetrySettlementBatchUseCase retrySettlementBatchUseCase;

    public SettlementBatchController(
            RunSettlementUseCase runSettlementUseCase,
            BatchQueryService batchQueryService,
            RetrySettlementBatchUseCase retrySettlementBatchUseCase) {
        this.runSettlementUseCase = runSettlementUseCase;
        this.batchQueryService = batchQueryService;
        this.retrySettlementBatchUseCase = retrySettlementBatchUseCase;
    }

    @PostMapping("/run")
    public RunSettlementResponse runSettlement(
            @RequestBody(required = false) RunSettlementRequest request) {
        RunSettlementUseCase.Command command = request == null
                ? new RunSettlementUseCase.Command(null, null)
                : new RunSettlementUseCase.Command(request.cutoffAt(), request.merchantId());
        return RunSettlementResponse.from(runSettlementUseCase.run(command));
    }

    @GetMapping("/batches")
    public SettlementBatchPageResponse listBatches(
            @RequestParam(name = "merchant_id", required = false) String merchantId,
            @RequestParam(name = "status", required = false) String status,
            @RequestParam(name = "currency", required = false) String currency,
            @RequestParam(name = "cursor", required = false) String cursor,
            @RequestParam(name = "limit", required = false) Integer limit) {
        BatchQueryService.BatchPage page =
                batchQueryService.listBatches(cursor, limit, merchantId, status, currency);
        return new SettlementBatchPageResponse(
                page.items().stream().map(SettlementBatchResponse::from).toList(),
                page.nextCursor());
    }

    @GetMapping("/batches/{batch_id}")
    public SettlementBatchResponse getBatch(@PathVariable("batch_id") UUID batchId) {
        return SettlementBatchResponse.from(batchQueryService.getById(batchId));
    }

    @PostMapping("/batches/{batch_id}/retry")
    public SettlementBatchResponse retryBatch(@PathVariable("batch_id") UUID batchId) {
        return SettlementBatchResponse.from(retrySettlementBatchUseCase.retry(batchId));
    }
}
