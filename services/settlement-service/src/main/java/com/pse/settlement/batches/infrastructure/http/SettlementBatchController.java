package com.pse.settlement.batches.infrastructure.http;

import com.pse.settlement.batches.application.RunSettlementUseCase;
import com.pse.settlement.batches.infrastructure.http.SettlementBatchDto.RunSettlementRequest;
import com.pse.settlement.batches.infrastructure.http.SettlementBatchDto.RunSettlementResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/settlements")
public class SettlementBatchController {

    private final RunSettlementUseCase runSettlementUseCase;

    public SettlementBatchController(RunSettlementUseCase runSettlementUseCase) {
        this.runSettlementUseCase = runSettlementUseCase;
    }

    @PostMapping("/run")
    public RunSettlementResponse runSettlement(
            @RequestBody(required = false) RunSettlementRequest request) {
        RunSettlementUseCase.Command command = request == null
                ? new RunSettlementUseCase.Command(null, null)
                : new RunSettlementUseCase.Command(request.cutoffAt(), request.merchantId());
        return RunSettlementResponse.from(runSettlementUseCase.run(command));
    }
}
