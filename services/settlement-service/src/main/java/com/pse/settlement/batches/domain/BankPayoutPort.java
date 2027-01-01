package com.pse.settlement.batches.domain;

public interface BankPayoutPort {
    BankPayoutDecision disburse(SettlementBatch batch);
}
