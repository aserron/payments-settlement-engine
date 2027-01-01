package com.pse.settlement.batches.infrastructure.bank;

import static org.assertj.core.api.Assertions.assertThat;

import com.pse.settlement.batches.domain.BankPayoutDecision;
import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.SettlementBatch;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SimulatedBankAdapterTest {

    private static SettlementBatch batch(String merchantId, String currency, long totalNetMinor) {
        Instant now = Instant.parse("2027-01-01T12:00:00Z");
        return new SettlementBatch(
                UUID.randomUUID(),
                merchantId,
                currency,
                1,
                totalNetMinor,
                BatchStatus.LOCKED,
                null,
                now,
                now,
                now);
    }

    @Test
    void paysByDefaultWhenNoRejectionRuleMatches() {
        SimulatedBankProperties props = new SimulatedBankProperties();
        SimulatedBankAdapter adapter = new SimulatedBankAdapter(props);

        BankPayoutDecision decision = adapter.disburse(batch("mrc_normal", "USD", 10_000L));
        assertThat(decision).isInstanceOf(BankPayoutDecision.Paid.class);
    }

    @Test
    void rejectsExplicitMerchantId() {
        SimulatedBankProperties props = new SimulatedBankProperties();
        props.setRejectMerchantIds(Set.of("mrc_blocked"));
        SimulatedBankAdapter adapter = new SimulatedBankAdapter(props);

        BankPayoutDecision decision = adapter.disburse(batch("mrc_blocked", "USD", 10_000L));
        assertThat(decision).isInstanceOf(BankPayoutDecision.Rejected.class);
        assertThat(((BankPayoutDecision.Rejected) decision).failureReason())
                .startsWith("BANK_REJECTED_MERCHANT:");
    }

    @Test
    void rejectsMerchantPrefix() {
        SimulatedBankProperties props = new SimulatedBankProperties();
        SimulatedBankAdapter adapter = new SimulatedBankAdapter(props);

        BankPayoutDecision decision = adapter.disburse(batch("mrc_reject_01", "USD", 10_000L));
        assertThat(decision).isInstanceOf(BankPayoutDecision.Rejected.class);
        assertThat(((BankPayoutDecision.Rejected) decision).failureReason())
                .startsWith("BANK_REJECTED_MERCHANT_PREFIX:");
    }

    @Test
    void rejectsUnsupportedCurrency() {
        SimulatedBankProperties props = new SimulatedBankProperties();
        props.setRejectCurrencies(Set.of("ARS"));
        SimulatedBankAdapter adapter = new SimulatedBankAdapter(props);

        BankPayoutDecision decision = adapter.disburse(batch("mrc_normal", "ARS", 10_000L));
        assertThat(decision).isInstanceOf(BankPayoutDecision.Rejected.class);
        assertThat(((BankPayoutDecision.Rejected) decision).failureReason())
                .startsWith("BANK_UNSUPPORTED_CURRENCY:");
    }

    @Test
    void rejectsExactAmountRule() {
        SimulatedBankProperties props = new SimulatedBankProperties();
        props.setRejectExactAmountMinor(6666L);
        SimulatedBankAdapter adapter = new SimulatedBankAdapter(props);

        BankPayoutDecision decision = adapter.disburse(batch("mrc_normal", "USD", 6666L));
        assertThat(decision).isInstanceOf(BankPayoutDecision.Rejected.class);
        assertThat(((BankPayoutDecision.Rejected) decision).failureReason())
                .startsWith("BANK_REJECTED_AMOUNT:");
    }

    @Test
    void rejectsAmountExceedingMaxSinglePayout() {
        SimulatedBankProperties props = new SimulatedBankProperties();
        props.setMaxSinglePayoutMinor(50_000L);
        SimulatedBankAdapter adapter = new SimulatedBankAdapter(props);

        assertThat(adapter.disburse(batch("mrc_normal", "USD", 50_000L)))
                .isInstanceOf(BankPayoutDecision.Paid.class);
        BankPayoutDecision decision = adapter.disburse(batch("mrc_normal", "USD", 50_001L));
        assertThat(decision).isInstanceOf(BankPayoutDecision.Rejected.class);
        assertThat(((BankPayoutDecision.Rejected) decision).failureReason())
                .startsWith("BANK_LIMIT_EXCEEDED:");
    }
}
