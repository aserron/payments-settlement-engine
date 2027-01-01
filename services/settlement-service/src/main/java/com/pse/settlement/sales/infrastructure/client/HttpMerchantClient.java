package com.pse.settlement.sales.infrastructure.client;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import com.pse.settlement.shared.domain.DomainException;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

@Component
public class HttpMerchantClient implements MerchantClientPort {

    private final RestClient restClient;

    public HttpMerchantClient(
            @Value("${settlement.clients.merchant-base-url}") String baseUrl) {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(2))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(5));
        this.restClient = RestClient.builder()
                .baseUrl(baseUrl)
                .requestFactory(requestFactory)
                .build();
    }

    private record MerchantResponse(
            String id,
            @JsonProperty("settlement_currency") String settlementCurrency,
            @JsonProperty("fee_bps") int feeBps,
            @JsonProperty("fixed_fee_minor") long fixedFeeMinor,
            @JsonProperty("min_payout_minor") long minPayoutMinor,
            String status) {}

    @Override
    public MerchantProfile getMerchant(String merchantId) {
        try {
            MerchantResponse res = restClient
                    .get()
                    .uri("/v1/merchants/{id}", merchantId)
                    .retrieve()
                    .body(MerchantResponse.class);
            if (res == null) {
                throw DomainException.serviceUnavailable(
                        "MERCHANT_SERVICE_UNAVAILABLE", "Empty response from merchant-service.");
            }
            return new MerchantProfile(
                    res.id(),
                    res.settlementCurrency(),
                    res.feeBps(),
                    res.fixedFeeMinor(),
                    res.minPayoutMinor(),
                    res.status());
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode() == HttpStatus.NOT_FOUND) {
                throw DomainException.unprocessable(
                        "MERCHANT_NOT_FOUND", "Merchant '" + merchantId + "' does not exist.");
            }
            throw DomainException.serviceUnavailable(
                    "MERCHANT_SERVICE_UNAVAILABLE",
                    "merchant-service returned HTTP " + ex.getStatusCode().value() + ".");
        } catch (ResourceAccessException ex) {
            throw DomainException.serviceUnavailable(
                    "MERCHANT_SERVICE_UNAVAILABLE", "merchant-service is unreachable.");
        }
    }
}
