package com.pse.settlement.sales.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.pse.settlement.ledger.domain.LedgerAccounts;
import com.pse.settlement.ledger.domain.LedgerDirection;
import com.pse.settlement.ledger.domain.LedgerEntry;
import com.pse.settlement.ledger.domain.LedgerJournal;
import com.pse.settlement.shared.domain.DomainException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SaleValuationCalculatorTest {

    private static final Instant NOW = Instant.parse("2027-01-01T12:00:00Z");

    @Test
    void domesticSameCurrencyBypassSetsLockedRateToOneAndBalancesJournal() {
        MerchantProfile merchant = new MerchantProfile("mrc_01", "USD", 250, 30L, 5000L, "ACTIVE");
        SaleValuation valuation = SaleValuationCalculator.evaluate(10000L, "USD", merchant, null, NOW);

        assertThat(valuation.fxQuoteId()).isNull();
        assertThat(valuation.lockedRate()).isEqualTo("1");
        assertThat(valuation.settlementGrossMinor()).isEqualTo(10000L);
        assertThat(valuation.feeMinor()).isEqualTo(280L); // 250 + 30
        assertThat(valuation.netMerchantMinor()).isEqualTo(9720L);
        assertThat(valuation.roundingVarianceCreditMinor()).isZero();

        LedgerJournal journal = SaleValuationCalculator.buildSaleJournal(
                UUID.randomUUID(), UUID.randomUUID(), merchant.id(), "USD", valuation, NOW);
        assertBalanced(journal);
        assertThat(journal.entries()).hasSize(3);
    }

    @Test
    void crossCurrencyAppliesHalfEvenRoundingAndBooksRoundingVarianceCreditAndDebit() {
        // Case 1: gross = 201, fee_bps = 5000 (50%) -> exact fee = 100.5 -> HALF_EVEN 100;
        // exact net = 100.5 -> HALF_EVEN 100; residual = 201 - 100 - 100 = +1 CREDIT ROUNDING_VARIANCE.
        MerchantProfile halfEvenDown = new MerchantProfile("mrc_02", "USD", 5000, 0L, 0L, "ACTIVE");
        FxQuoteSnapshot quote = new FxQuoteSnapshot(
                "fxq_001", "EUR", "USD", "1.00500000", NOW.plusSeconds(30));

        SaleValuation creditCase = SaleValuationCalculator.evaluate(200L, "EUR", halfEvenDown, quote, NOW);
        assertThat(creditCase.settlementGrossMinor()).isEqualTo(201L);
        assertThat(creditCase.feeMinor()).isEqualTo(100L);
        assertThat(creditCase.netMerchantMinor()).isEqualTo(100L);
        assertThat(creditCase.roundingVarianceCreditMinor()).isEqualTo(1L);

        LedgerJournal creditJournal = SaleValuationCalculator.buildSaleJournal(
                UUID.randomUUID(), UUID.randomUUID(), "mrc_02", "USD", creditCase, NOW);
        assertBalanced(creditJournal);
        assertThat(creditJournal.entries())
                .anySatisfy(e -> {
                    assertThat(e.account()).isEqualTo(LedgerAccounts.ROUNDING_VARIANCE);
                    assertThat(e.direction()).isEqualTo(LedgerDirection.CREDIT);
                    assertThat(e.amountMinor()).isEqualTo(1L);
                });

        // Case 2: gross = 203, fee_bps = 5000 (50%) -> exact fee = 101.5 -> HALF_EVEN 102;
        // exact net = 101.5 -> HALF_EVEN 102; residual = 203 - 102 - 102 = -1 DEBIT ROUNDING_VARIANCE.
        FxQuoteSnapshot quote2 = new FxQuoteSnapshot(
                "fxq_002", "EUR", "USD", "1.01500000", NOW.plusSeconds(30));
        SaleValuation debitCase = SaleValuationCalculator.evaluate(200L, "EUR", halfEvenDown, quote2, NOW);
        assertThat(debitCase.settlementGrossMinor()).isEqualTo(203L);
        assertThat(debitCase.feeMinor()).isEqualTo(102L);
        assertThat(debitCase.netMerchantMinor()).isEqualTo(102L);
        assertThat(debitCase.roundingVarianceCreditMinor()).isEqualTo(-1L);

        LedgerJournal debitJournal = SaleValuationCalculator.buildSaleJournal(
                UUID.randomUUID(), UUID.randomUUID(), "mrc_02", "USD", debitCase, NOW);
        assertBalanced(debitJournal);
        assertThat(debitJournal.entries())
                .anySatisfy(e -> {
                    assertThat(e.account()).isEqualTo(LedgerAccounts.ROUNDING_VARIANCE);
                    assertThat(e.direction()).isEqualTo(LedgerDirection.DEBIT);
                    assertThat(e.amountMinor()).isEqualTo(1L);
                });
    }

    @Test
    void rejectsNonPositiveNetAndExpiredFxQuotes() {
        MerchantProfile highFee = new MerchantProfile("mrc_fee", "USD", 5000, 100L, 0L, "ACTIVE");
        assertThatThrownBy(() -> SaleValuationCalculator.evaluate(100L, "USD", highFee, null, NOW))
                .isInstanceOf(DomainException.class)
                .extracting(ex -> ((DomainException) ex).getStatus())
                .isEqualTo(422);

        MerchantProfile normal = new MerchantProfile("mrc_fx", "USD", 200, 0L, 0L, "ACTIVE");
        FxQuoteSnapshot expired = new FxQuoteSnapshot(
                "fxq_expired", "EUR", "USD", "1.08000000", NOW.minusSeconds(1));
        assertThatThrownBy(() -> SaleValuationCalculator.evaluate(1000L, "EUR", normal, expired, NOW))
                .isInstanceOf(DomainException.class)
                .extracting(ex -> ((DomainException) ex).getStatus())
                .isEqualTo(503);
    }

    private static void assertBalanced(LedgerJournal journal) {
        long debits = journal.entries().stream()
                .filter(e -> e.direction() == LedgerDirection.DEBIT)
                .mapToLong(LedgerEntry::amountMinor)
                .sum();
        long credits = journal.entries().stream()
                .filter(e -> e.direction() == LedgerDirection.CREDIT)
                .mapToLong(LedgerEntry::amountMinor)
                .sum();
        assertThat(debits).isEqualTo(credits);
    }
}
