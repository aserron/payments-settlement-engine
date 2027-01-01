package com.pse.settlement.batches.domain;

import java.util.UUID;

public record EligibleSale(UUID saleId, long netMerchantMinor) {}
