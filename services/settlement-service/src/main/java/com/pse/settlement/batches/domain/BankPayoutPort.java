package com.pse.settlement.batches.domain;

public interface BankPayoutPort {
    BankPayoutDecision disburse(SettlementBatch batch);

    default BankPayoutDecision disburse(SettlementBatch batch, String idempotencyKey) {
        return disburse(batch);
    }
}
