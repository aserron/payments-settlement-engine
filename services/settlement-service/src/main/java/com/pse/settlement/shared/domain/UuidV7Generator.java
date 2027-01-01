package com.pse.settlement.shared.domain;

import java.security.SecureRandom;
import java.util.UUID;

/**
 * Thread-safe, monotonic RFC 9562 UUIDv7 generator for time-ordered primary keys.
 */
public final class UuidV7Generator {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static long lastTimestampMs = 0L;
    private static int sequence = 0;

    private UuidV7Generator() {}

    public static UUID generate() {
        return generate(System.currentTimeMillis());
    }

    public static synchronized UUID generate(long timestampMs) {
        if (timestampMs <= lastTimestampMs) {
            timestampMs = lastTimestampMs;
            sequence = (sequence + 1) & 0x0FFF;
            if (sequence == 0) {
                timestampMs++;
                lastTimestampMs = timestampMs;
            }
        } else {
            lastTimestampMs = timestampMs;
            sequence = RANDOM.nextInt(0x0400);
        }

        long msb = (timestampMs & 0xFFFFFFFFFFFFL) << 16;
        msb |= 0x7000L; // Version 7
        msb |= (sequence & 0x0FFFL);

        long lsb = RANDOM.nextLong();
        lsb = (lsb & 0x3FFFFFFFFFFFFFFFL) | 0x8000000000000000L; // RFC 4122/9562 variant

        return new UUID(msb, lsb);
    }
}
