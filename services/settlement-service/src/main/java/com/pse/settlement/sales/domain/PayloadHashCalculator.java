package com.pse.settlement.sales.domain;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Computes the canonical SHA-256 hex digest over normalized sale request fields
 * for idempotency and conflict detection.
 */
public final class PayloadHashCalculator {

    private PayloadHashCalculator() {}

    public static String compute(
            String merchantId,
            String transactionId,
            long presentmentAmountMinor,
            String presentmentCurrency) {
        String canonical = merchantId.trim()
                + "|"
                + transactionId.trim()
                + "|"
                + presentmentAmountMinor
                + "|"
                + presentmentCurrency.trim();
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashed = digest.digest(canonical.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hashed);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 algorithm unavailable.", ex);
        }
    }
}
