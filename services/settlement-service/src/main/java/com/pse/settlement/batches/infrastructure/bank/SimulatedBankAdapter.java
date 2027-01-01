package com.pse.settlement.batches.infrastructure.bank;

import com.pse.settlement.batches.domain.BankPayoutDecision;
import com.pse.settlement.batches.domain.BankPayoutPort;
import com.pse.settlement.batches.domain.SettlementBatch;
import org.springframework.stereotype.Component;

@Component
public class SimulatedBankAdapter implements BankPayoutPort {

    private final SimulatedBankProperties properties;

    public SimulatedBankAdapter(SimulatedBankProperties properties) {
        this.properties = properties;
    }

    @Override
    public BankPayoutDecision disburse(SettlementBatch batch) {
        if (properties.getRejectMerchantIds().contains(batch.merchantId())) {
            return BankPayoutDecision.rejected(
                    "BANK_REJECTED_MERCHANT: Merchant '" + batch.merchantId() + "' is blocked by bank rail.");
        }

        String prefix = properties.getRejectMerchantPrefix();
        if (prefix != null && !prefix.isBlank() && batch.merchantId().startsWith(prefix)) {
            return BankPayoutDecision.rejected(
                    "BANK_REJECTED_MERCHANT_PREFIX: Merchant '" + batch.merchantId() + "' matched rejection prefix '" + prefix + "'.");
        }

        if (properties.getRejectCurrencies().contains(batch.currency())) {
            return BankPayoutDecision.rejected(
                    "BANK_UNSUPPORTED_CURRENCY: Currency '" + batch.currency() + "' is rejected by bank rail.");
        }

        Long rejectExact = properties.getRejectExactAmountMinor();
        if (rejectExact != null && batch.totalNetMinor() == rejectExact) {
            return BankPayoutDecision.rejected(
                    "BANK_REJECTED_AMOUNT: Payout amount " + batch.totalNetMinor() + " matched rejection rule.");
        }

        Long maxPayout = properties.getMaxSinglePayoutMinor();
        if (maxPayout != null && batch.totalNetMinor() > maxPayout) {
            return BankPayoutDecision.rejected(
                    "BANK_LIMIT_EXCEEDED: Payout amount " + batch.totalNetMinor() + " exceeds bank limit " + maxPayout + ".");
        }

        return BankPayoutDecision.paid();
    }
}
