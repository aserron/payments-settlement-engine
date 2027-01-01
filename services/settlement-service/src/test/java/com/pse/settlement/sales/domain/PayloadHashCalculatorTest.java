package com.pse.settlement.sales.domain;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PayloadHashCalculatorTest {

    @Test
    void computesDeterministicSha256AndDetectsAnyFieldChange() {
        String h1 = PayloadHashCalculator.compute("mrc_01", "tx_01", 12500L, "USD");
        String h2 = PayloadHashCalculator.compute("mrc_01", "tx_01", 12500L, "USD");
        String h3 = PayloadHashCalculator.compute("mrc_01", "tx_01", 12501L, "USD");
        String h4 = PayloadHashCalculator.compute("mrc_01", "tx_01", 12500L, "EUR");
        String h5 = PayloadHashCalculator.compute("mrc_02", "tx_01", 12500L, "USD");

        assertThat(h1).hasSize(64).matches("^[0-9a-f]{64}$");
        assertThat(h1).isEqualTo(h2);
        assertThat(h1).isNotEqualTo(h3);
        assertThat(h1).isNotEqualTo(h4);
        assertThat(h1).isNotEqualTo(h5);
    }
}
