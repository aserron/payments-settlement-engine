package com.pse.settlement.shared.domain;

/**
 * Field-level validation error included in RFC 9457 Problem Details payloads.
 */
public record ValidationError(String field, String message) {}
