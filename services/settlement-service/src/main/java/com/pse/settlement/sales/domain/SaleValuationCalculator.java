package com.pse.settlement.sales.domain;

import com.pse.settlement.ledger.domain.LedgerAccounts;
import com.pse.settlement.ledger.domain.LedgerDirection;
import com.pse.settlement.ledger.domain.LedgerEntry;
import com.pse.settlement.ledger.domain.LedgerJournal;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.UuidV7Generator;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Currency;
import java.util.List;
import java.util.UUID;

/**
 * Exact BigDecimal valuation calculator using deterministic HALF_EVEN (banker's rounding)
 * and explicit ROUNDING_VARIANCE booking so every journal sums strictly to zero.
 */
public final class SaleValuationCalculator {

    private static final BigDecimal BPS_DIVISOR = BigDecimal.valueOf(10_000L);

    private SaleValuationCalculator() {}

    public static SaleValuation evaluate(
            long presentmentAmountMinor,
            String presentmentCurrency,
            MerchantProfile merchant,
            FxQuoteSnapshot fxQuote,
            Instant saleCreatedAt) {
        String settlementCurrency = merchant.settlementCurrency();
        long settlementGrossMinor;
        String fxQuoteId;
        String lockedRate;

        if (presentmentCurrency.equals(settlementCurrency)) {
            settlementGrossMinor = presentmentAmountMinor;
            fxQuoteId = null;
            lockedRate = "1";
        } else {
            if (fxQuote == null) {
                throw DomainException.serviceUnavailable(
                        "FX_UNAVAILABLE", "FX quote is required for cross-currency sale.");
            }
            if (fxQuote.expiresAt().isBefore(saleCreatedAt)) {
                throw DomainException.serviceUnavailable(
                        "FX_QUOTE_EXPIRED",
                        "FX quote '" + fxQuote.quoteId() + "' expired before sale ingestion.");
            }
            BigDecimal rate = new BigDecimal(fxQuote.effectiveRate());
            int fromDigits = Currency.getInstance(presentmentCurrency).getDefaultFractionDigits();
            int toDigits = Currency.getInstance(settlementCurrency).getDefaultFractionDigits();
            BigDecimal scaleAdjust = BigDecimal.TEN.pow(toDigits - fromDigits);
            BigDecimal grossDecimal = BigDecimal.valueOf(presentmentAmountMinor)
                    .multiply(rate)
                    .multiply(scaleAdjust);
            settlementGrossMinor = grossDecimal.setScale(0, RoundingMode.HALF_EVEN).longValueExact();
            if (settlementGrossMinor <= 0) {
                throw DomainException.unprocessable(
                        "NON_POSITIVE_GROSS",
                        "Converted settlement gross amount must be strictly positive.");
            }
            fxQuoteId = fxQuote.quoteId();
            lockedRate = fxQuote.effectiveRate();
        }

        // Compute blended fee and net independently using HALF_EVEN to expose any rounding remainder.
        BigDecimal grossBd = BigDecimal.valueOf(settlementGrossMinor);
        BigDecimal percentageFeeBd = grossBd
                .multiply(BigDecimal.valueOf(merchant.feeBps()))
                .divide(BPS_DIVISOR, 8, RoundingMode.HALF_EVEN);
        BigDecimal exactFeeBd = percentageFeeBd.add(BigDecimal.valueOf(merchant.fixedFeeMinor()));
        BigDecimal exactNetBd = grossBd.subtract(exactFeeBd);

        long feeMinor = exactFeeBd.setScale(0, RoundingMode.HALF_EVEN).longValueExact();
        long netMerchantMinor = exactNetBd.setScale(0, RoundingMode.HALF_EVEN).longValueExact();

        if (feeMinor >= settlementGrossMinor || netMerchantMinor <= 0) {
            throw DomainException.unprocessable(
                    "NON_POSITIVE_NET",
                    "Computed net merchant amount must be strictly positive (fee_minor="
                            + feeMinor
                            + ", settlement_gross_minor="
                            + settlementGrossMinor
                            + ").");
        }

        long roundingVarianceCreditMinor = settlementGrossMinor - feeMinor - netMerchantMinor;

        return new SaleValuation(
                settlementGrossMinor,
                feeMinor,
                netMerchantMinor,
                roundingVarianceCreditMinor,
                fxQuoteId,
                lockedRate);
    }

    public static LedgerJournal buildSaleJournal(
            UUID journalId,
            UUID saleId,
            String merchantId,
            String settlementCurrency,
            SaleValuation valuation,
            Instant createdAt) {
        String refId = saleId.toString();
        List<LedgerEntry> entries = new ArrayList<>(4);

        entries.add(new LedgerEntry(
                UuidV7Generator.generate(),
                journalId,
                LedgerAccounts.CLEARING_RECEIVABLE,
                settlementCurrency,
                LedgerDirection.DEBIT,
                valuation.settlementGrossMinor(),
                refId,
                createdAt));

        entries.add(new LedgerEntry(
                UuidV7Generator.generate(),
                journalId,
                LedgerAccounts.merchantPayable(merchantId),
                settlementCurrency,
                LedgerDirection.CREDIT,
                valuation.netMerchantMinor(),
                refId,
                createdAt));

        if (valuation.feeMinor() > 0) {
            entries.add(new LedgerEntry(
                    UuidV7Generator.generate(),
                    journalId,
                    LedgerAccounts.PLATFORM_FEE_REVENUE,
                    settlementCurrency,
                    LedgerDirection.CREDIT,
                    valuation.feeMinor(),
                    refId,
                    createdAt));
        }

        long variance = valuation.roundingVarianceCreditMinor();
        if (variance > 0) {
            entries.add(new LedgerEntry(
                    UuidV7Generator.generate(),
                    journalId,
                    LedgerAccounts.ROUNDING_VARIANCE,
                    settlementCurrency,
                    LedgerDirection.CREDIT,
                    variance,
                    refId,
                    createdAt));
        } else if (variance < 0) {
            entries.add(new LedgerEntry(
                    UuidV7Generator.generate(),
                    journalId,
                    LedgerAccounts.ROUNDING_VARIANCE,
                    settlementCurrency,
                    LedgerDirection.DEBIT,
                    Math.abs(variance),
                    refId,
                    createdAt));
        }

        return new LedgerJournal(journalId, "SALE_INGESTION", refId, createdAt, entries);
    }
}
