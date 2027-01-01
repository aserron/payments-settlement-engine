package com.pse.settlement.ledger.infrastructure.http;

import com.pse.settlement.ledger.application.LedgerQueryService;
import com.pse.settlement.ledger.infrastructure.http.LedgerDto.LedgerBalanceListResponse;
import com.pse.settlement.ledger.infrastructure.http.LedgerDto.LedgerBalanceResponse;
import com.pse.settlement.ledger.infrastructure.http.LedgerDto.LedgerEntryPageResponse;
import com.pse.settlement.ledger.infrastructure.http.LedgerDto.LedgerEntryResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/ledger")
public class LedgerController {

    private final LedgerQueryService ledgerQueryService;

    public LedgerController(LedgerQueryService ledgerQueryService) {
        this.ledgerQueryService = ledgerQueryService;
    }

    @GetMapping("/entries")
    public LedgerEntryPageResponse listEntries(
            @RequestParam(name = "journal_id", required = false) String journalId,
            @RequestParam(name = "account", required = false) String account,
            @RequestParam(name = "currency", required = false) String currency,
            @RequestParam(name = "cursor", required = false) String cursor,
            @RequestParam(name = "limit", required = false) Integer limit) {
        LedgerQueryService.LedgerEntryPage page =
                ledgerQueryService.listEntries(journalId, account, currency, cursor, limit);
        return new LedgerEntryPageResponse(
                page.items().stream().map(LedgerEntryResponse::from).toList(), page.nextCursor());
    }

    @GetMapping("/balances")
    public LedgerBalanceListResponse listBalances(
            @RequestParam(name = "account", required = false) String account,
            @RequestParam(name = "currency", required = false) String currency) {
        return new LedgerBalanceListResponse(ledgerQueryService.listBalances(account, currency).stream()
                .map(LedgerBalanceResponse::from)
                .toList());
    }
}
