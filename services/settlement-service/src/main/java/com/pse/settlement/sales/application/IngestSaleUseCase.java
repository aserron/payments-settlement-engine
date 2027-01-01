package com.pse.settlement.sales.application;

import com.pse.settlement.ledger.domain.LedgerJournal;
import com.pse.settlement.ledger.domain.LedgerRepositoryPort;
import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.FxQuoteSnapshot;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import com.pse.settlement.sales.domain.PayloadHashCalculator;
import com.pse.settlement.sales.domain.Sale;
import com.pse.settlement.sales.domain.SaleRepositoryPort;
import com.pse.settlement.sales.domain.SaleStatus;
import com.pse.settlement.sales.domain.SaleValuation;
import com.pse.settlement.sales.domain.SaleValuationCalculator;
import com.pse.settlement.shared.domain.ClockPort;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.UuidV7Generator;
import com.pse.settlement.shared.domain.ValidationError;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class IngestSaleUseCase {

    private static final Pattern CURRENCY_PATTERN = Pattern.compile("^[A-Z]{3}$");

    private final SaleRepositoryPort saleRepository;
    private final LedgerRepositoryPort ledgerRepository;
    private final MerchantClientPort merchantClient;
    private final FxClientPort fxClient;
    private final TransactionTemplate transactionTemplate;
    private final ClockPort clock;

    public IngestSaleUseCase(
            SaleRepositoryPort saleRepository,
            LedgerRepositoryPort ledgerRepository,
            MerchantClientPort merchantClient,
            FxClientPort fxClient,
            TransactionTemplate transactionTemplate,
            ClockPort clock) {
        this.saleRepository = saleRepository;
        this.ledgerRepository = ledgerRepository;
        this.merchantClient = merchantClient;
        this.fxClient = fxClient;
        this.transactionTemplate = transactionTemplate;
        this.clock = clock;
    }

    public record Command(
            String merchantId,
            String transactionId,
            Long presentmentAmountMinor,
            String presentmentCurrency) {}

    public record Result(Sale sale, boolean created) {}

    public Result ingest(Command cmd) {
        validate(cmd);

        String merchantId = cmd.merchantId().trim();
        String transactionId = cmd.transactionId().trim();
        long amountMinor = cmd.presentmentAmountMinor();
        String presentmentCurrency = cmd.presentmentCurrency().trim();
        String payloadHash = PayloadHashCalculator.compute(
                merchantId, transactionId, amountMinor, presentmentCurrency);

        // Fast-path replay lookup without holding a database transaction across HTTP calls.
        Optional<Sale> existingFast =
                saleRepository.findByMerchantAndTransactionId(merchantId, transactionId);
        if (existingFast.isPresent()) {
            return resolveReplay(existingFast.get(), payloadHash);
        }

        // External RPCs run outside any database transaction to avoid Hikari pool starvation.
        MerchantProfile merchant = merchantClient.getMerchant(merchantId);
        if (merchant.isSuspended()) {
            throw DomainException.unprocessable(
                    "MERCHANT_SUSPENDED",
                    "Merchant '" + merchantId + "' is SUSPENDED and cannot accept new sales.");
        }

        Instant quotedAt = clock.now();
        FxQuoteSnapshot fxQuote = null;
        if (!presentmentCurrency.equals(merchant.settlementCurrency())) {
            fxQuote = fxClient.getQuote(presentmentCurrency, merchant.settlementCurrency());
        }

        SaleValuation valuation = SaleValuationCalculator.evaluate(
                amountMinor, presentmentCurrency, merchant, fxQuote, quotedAt);

        return transactionTemplate.execute(status -> {
            Instant createdAt = clock.now();
            UUID saleId = UuidV7Generator.generate(createdAt.toEpochMilli());
            Sale sale = new Sale(
                    saleId,
                    merchantId,
                    transactionId,
                    payloadHash,
                    amountMinor,
                    presentmentCurrency,
                    merchant.settlementCurrency(),
                    valuation.settlementGrossMinor(),
                    valuation.feeMinor(),
                    valuation.netMerchantMinor(),
                    valuation.fxQuoteId(),
                    valuation.lockedRate(),
                    SaleStatus.POSTED,
                    null,
                    createdAt);

            boolean inserted = saleRepository.insertIfAbsent(sale);
            if (!inserted) {
                Sale winner = saleRepository
                        .findByMerchantAndTransactionId(merchantId, transactionId)
                        .orElseThrow(() -> DomainException.conflict(
                                "SALE_CONFLICT", "Concurrent sale conflict occurred."));
                return resolveReplay(winner, payloadHash);
            }

            UUID journalId = UuidV7Generator.generate(createdAt.toEpochMilli());
            LedgerJournal journal = SaleValuationCalculator.buildSaleJournal(
                    journalId, saleId, merchantId, merchant.settlementCurrency(), valuation, createdAt);
            ledgerRepository.insertJournalWithEntries(journal);

            return new Result(sale, true);
        });
    }

    private Result resolveReplay(Sale existing, String incomingHash) {
        if (existing.payloadHash().equals(incomingHash)) {
            return new Result(existing, false);
        }
        throw DomainException.conflict(
                "SALE_PAYLOAD_MISMATCH",
                "Sale payload hash does not match the previously accepted transaction.");
    }

    private void validate(Command cmd) {
        List<ValidationError> errors = new ArrayList<>();
        if (cmd.merchantId() == null || cmd.merchantId().isBlank()) {
            errors.add(new ValidationError("merchant_id", "Must be a non-empty string."));
        }
        if (cmd.transactionId() == null || cmd.transactionId().isBlank()) {
            errors.add(new ValidationError("transaction_id", "Must be a non-empty string."));
        }
        if (cmd.presentmentAmountMinor() == null || cmd.presentmentAmountMinor() <= 0) {
            errors.add(new ValidationError(
                    "presentment_amount_minor", "Must be a strictly positive int64 minor-unit amount."));
        }
        if (cmd.presentmentCurrency() == null
                || !CURRENCY_PATTERN.matcher(cmd.presentmentCurrency().trim()).matches()) {
            errors.add(new ValidationError(
                    "presentment_currency", "Must be an uppercase 3-letter ISO 4217 currency code."));
        }
        if (!errors.isEmpty()) {
            throw DomainException.unprocessable(
                    "VALIDATION_ERROR", "Sale payload failed validation.", errors);
        }
    }
}
