package com.pse.settlement.sales.infrastructure.http;

import com.pse.settlement.sales.application.IngestSaleUseCase;
import com.pse.settlement.sales.application.SaleQueryService;
import com.pse.settlement.sales.infrastructure.http.SaleDto.CreateSaleRequest;
import com.pse.settlement.sales.infrastructure.http.SaleDto.SalePageResponse;
import com.pse.settlement.sales.infrastructure.http.SaleDto.SaleResponse;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
public class SaleController {

    private final IngestSaleUseCase ingestSaleUseCase;
    private final SaleQueryService saleQueryService;

    public SaleController(IngestSaleUseCase ingestSaleUseCase, SaleQueryService saleQueryService) {
        this.ingestSaleUseCase = ingestSaleUseCase;
        this.saleQueryService = saleQueryService;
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

    @GetMapping("/sales")
    public SalePageResponse listSales(
            @RequestParam(name = "cursor", required = false) String cursor,
            @RequestParam(name = "limit", required = false) Integer limit,
            @RequestParam(name = "merchant_id", required = false) String merchantId,
            @RequestParam(name = "status", required = false) String status,
            @RequestParam(name = "batch_id", required = false) String batchId,
            @RequestParam(name = "currency", required = false) String currency,
            @RequestParam(name = "from", required = false) String from,
            @RequestParam(name = "to", required = false) String to) {
        SaleQueryService.SalePage page = saleQueryService.listSales(
                cursor, limit, merchantId, status, batchId, currency, from, to);
        return new SalePageResponse(
                page.items().stream().map(SaleResponse::from).toList(), page.nextCursor());
    }

    @GetMapping("/sales/{sale_id}")
    public SaleResponse getSaleById(@PathVariable("sale_id") UUID saleId) {
        return SaleResponse.from(saleQueryService.getById(saleId));
    }

    @GetMapping("/merchants/{merchant_id}/sales/{transaction_id}")
    public SaleResponse getSaleByExternalKey(
            @PathVariable("merchant_id") String merchantId,
            @PathVariable("transaction_id") String transactionId) {
        return SaleResponse.from(saleQueryService.getByExternalKey(merchantId, transactionId));
    }
}
