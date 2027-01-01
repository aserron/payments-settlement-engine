package com.pse.settlement.sales.infrastructure.http;

import com.pse.settlement.sales.application.IngestSaleUseCase;
import com.pse.settlement.sales.infrastructure.http.SaleDto.CreateSaleRequest;
import com.pse.settlement.sales.infrastructure.http.SaleDto.SaleResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
public class SaleController {

    private final IngestSaleUseCase ingestSaleUseCase;

    public SaleController(IngestSaleUseCase ingestSaleUseCase) {
        this.ingestSaleUseCase = ingestSaleUseCase;
    }

    @PostMapping("/sales")
    public ResponseEntity<SaleResponse> createSale(@RequestBody CreateSaleRequest request) {
        IngestSaleUseCase.Result result = ingestSaleUseCase.ingest(new IngestSaleUseCase.Command(
                request.merchantId(),
                request.transactionId(),
                request.presentmentAmountMinor(),
                request.presentmentCurrency()));

        HttpStatus status = result.created() ? HttpStatus.CREATED : HttpStatus.OK;
        return ResponseEntity.status(status).body(SaleResponse.from(result.sale()));
    }
}
