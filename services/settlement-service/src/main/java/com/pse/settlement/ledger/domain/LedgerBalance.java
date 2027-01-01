package com.pse.settlement.ledger.domain;

public record LedgerBalance(String account, String currency, long balanceMinor) {}
