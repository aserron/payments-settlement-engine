package com.pse.settlement.batches.domain;

public sealed interface BankPayoutDecision {

    record Paid() implements BankPayoutDecision {}

    record Rejected(String failureReason) implements BankPayoutDecision {
        public Rejected {
            if (failureReason == null || failureReason.isBlank()) {
                throw new IllegalArgumentException("failureReason must not be blank.");
            }
        }
    }

    static Paid paid() {
        return new Paid();
    }

    static Rejected rejected(String failureReason) {
        return new Rejected(failureReason);
    }
}
