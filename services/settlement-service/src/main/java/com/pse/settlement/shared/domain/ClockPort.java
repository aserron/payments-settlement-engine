package com.pse.settlement.shared.domain;

import java.time.Instant;

/**
 * Time source abstraction for deterministic tests.
 */
@FunctionalInterface
public interface ClockPort {
    Instant now();
}
