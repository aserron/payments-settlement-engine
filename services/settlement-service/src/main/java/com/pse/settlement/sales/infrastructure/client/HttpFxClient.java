package com.pse.settlement.sales.infrastructure.client;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.FxQuoteSnapshot;
import com.pse.settlement.shared.domain.DomainException;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

@Component
public class HttpFxClient implements FxClientPort {

    private final RestClient restClient;

    public HttpFxClient(@Value("${settlement.clients.fx-base-url}") String baseUrl) {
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

    private record FxQuoteResponse(
            @JsonProperty("quote_id") String quoteId,
            @JsonProperty("base_currency") String baseCurrency,
            @JsonProperty("quote_currency") String quoteCurrency,
            @JsonProperty("effective_rate") String effectiveRate,
            @JsonProperty("expires_at") Instant expiresAt) {}

    @Override
    public FxQuoteSnapshot getQuote(String fromCurrency, String toCurrency) {
        try {
            FxQuoteResponse res = restClient
                    .get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/v1/fx/quote")
                            .queryParam("from", fromCurrency)
                            .queryParam("to", toCurrency)
                            .build())
                    .retrieve()
                    .body(FxQuoteResponse.class);
            if (res == null) {
                throw DomainException.serviceUnavailable(
                        "FX_UNAVAILABLE", "Empty response from fx-service.");
            }
            return new FxQuoteSnapshot(
                    res.quoteId(),
                    res.baseCurrency(),
                    res.quoteCurrency(),
                    res.effectiveRate(),
                    res.expiresAt());
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode() == HttpStatus.UNPROCESSABLE_ENTITY) {
                throw DomainException.unprocessable(
                        "UNSUPPORTED_CURRENCY_PAIR",
                        "Unsupported FX pair " + fromCurrency + " -> " + toCurrency + ".");
            }
            throw DomainException.serviceUnavailable(
                    "FX_UNAVAILABLE",
                    "fx-service returned HTTP " + ex.getStatusCode().value() + ".");
        } catch (ResourceAccessException ex) {
            throw DomainException.serviceUnavailable(
                    "FX_UNAVAILABLE", "fx-service is unreachable.");
        }
    }
}
