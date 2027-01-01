package com.pse.settlement.batches.infrastructure.bank;

import java.util.HashSet;
import java.util.Set;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "settlement.bank")
public class SimulatedBankProperties {

    private boolean enabled = true;
    private String rejectMerchantPrefix = "mrc_reject_";
    private Set<String> rejectMerchantIds = new HashSet<>();
    private Set<String> rejectCurrencies = new HashSet<>();
    private Long rejectExactAmountMinor;
    private Long maxSinglePayoutMinor;

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public String getRejectMerchantPrefix() {
        return rejectMerchantPrefix;
    }

    public void setRejectMerchantPrefix(String rejectMerchantPrefix) {
        this.rejectMerchantPrefix = rejectMerchantPrefix;
    }

    public Set<String> getRejectMerchantIds() {
        return rejectMerchantIds;
    }

    public void setRejectMerchantIds(Set<String> rejectMerchantIds) {
        this.rejectMerchantIds = rejectMerchantIds == null ? new HashSet<>() : new HashSet<>(rejectMerchantIds);
    }

    public Set<String> getRejectCurrencies() {
        return rejectCurrencies;
    }

    public void setRejectCurrencies(Set<String> rejectCurrencies) {
        this.rejectCurrencies = rejectCurrencies == null ? new HashSet<>() : new HashSet<>(rejectCurrencies);
    }

    public Long getRejectExactAmountMinor() {
        return rejectExactAmountMinor;
    }

    public void setRejectExactAmountMinor(Long rejectExactAmountMinor) {
        this.rejectExactAmountMinor = rejectExactAmountMinor;
    }

    public Long getMaxSinglePayoutMinor() {
        return maxSinglePayoutMinor;
    }

    public void setMaxSinglePayoutMinor(Long maxSinglePayoutMinor) {
        this.maxSinglePayoutMinor = maxSinglePayoutMinor;
    }
}
