package com.pse.settlement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.pse.settlement.sales.domain.FxClientPort;
import com.pse.settlement.sales.domain.MerchantClientPort;
import com.pse.settlement.sales.domain.MerchantProfile;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class SalesAndLedgerReadIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine")
            .withDatabaseName("payments_settlement")
            .withUsername("settlement_app")
            .withPassword("settlement_dev_pass");

    @Autowired
    MockMvc mockMvc;

    @Autowired
    ObjectMapper objectMapper;

    @MockitoBean
    MerchantClientPort merchantClient;

    @MockitoBean
    FxClientPort fxClient;

    @Test
    void supportsSalesLookupCursorPaginationFiltersAndLedgerBalanceAggregation() throws Exception {
        when(merchantClient.getMerchant("mrc_r1"))
                .thenReturn(new MerchantProfile("mrc_r1", "USD", 200, 0L, 0L, "ACTIVE"));
        when(merchantClient.getMerchant("mrc_r2"))
                .thenReturn(new MerchantProfile("mrc_r2", "UYU", 100, 0L, 0L, "ACTIVE"));

        // Ingest 3 USD sales for mrc_r1 and 1 UYU sale for mrc_r2.
        List<String> createdSaleIds = new ArrayList<>();
        for (int i = 1; i <= 3; i++) {
            MvcResult res = mockMvc.perform(post("/v1/sales")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"merchant_id":"mrc_r1","transaction_id":"tx_r1_%d","presentment_amount_minor":1000,"presentment_currency":"USD"}
                                    """.formatted(i)))
                    .andExpect(status().isCreated())
                    .andReturn();
            createdSaleIds.add(objectMapper.readTree(res.getResponse().getContentAsString()).get("sale_id").asString());
        }
        MvcResult uyuRes = mockMvc.perform(post("/v1/sales")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"merchant_id":"mrc_r2","transaction_id":"tx_r2_1","presentment_amount_minor":5000,"presentment_currency":"UYU"}
                                """))
                .andExpect(status().isCreated())
                .andReturn();
        createdSaleIds.add(objectMapper.readTree(uyuRes.getResponse().getContentAsString()).get("sale_id").asString());

        // Lookup by internal UUIDv7 sale_id and external key.
        String firstSaleId = createdSaleIds.getFirst();
        mockMvc.perform(get("/v1/sales/{sale_id}", firstSaleId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sale_id").value(firstSaleId))
                .andExpect(jsonPath("$.transaction_id").value("tx_r1_1"))
                .andExpect(jsonPath("$.status").value("POSTED"));

        mockMvc.perform(get("/v1/merchants/mrc_r1/sales/tx_r1_2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.merchant_id").value("mrc_r1"))
                .andExpect(jsonPath("$.transaction_id").value("tx_r1_2"));

        // Missing sale -> 404 RFC 9457; bad UUID -> 400 RFC 9457.
        mockMvc.perform(get("/v1/sales/{sale_id}", UUID.randomUUID()))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        mockMvc.perform(get("/v1/sales/not-a-uuid"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        // Cursor pagination across all 4 sales with limit=2 (strict UUIDv7 ascending order, no gaps/dupes).
        MvcResult p1 = mockMvc.perform(get("/v1/sales?limit=2"))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode p1Json = objectMapper.readTree(p1.getResponse().getContentAsString());
        assertThat(p1Json.get("items").size()).isEqualTo(2);
        String cursor = p1Json.get("next_cursor").asString();
        assertThat(cursor).isNotBlank();

        MvcResult p2 = mockMvc.perform(get("/v1/sales?limit=2&cursor=" + cursor))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode p2Json = objectMapper.readTree(p2.getResponse().getContentAsString());
        assertThat(p2Json.get("items").size()).isEqualTo(2);
        assertThat(p2Json.get("next_cursor").isNull()).isTrue();

        List<String> pagedIds = new ArrayList<>();
        p1Json.get("items").forEach(n -> pagedIds.add(n.get("sale_id").asString()));
        p2Json.get("items").forEach(n -> pagedIds.add(n.get("sale_id").asString()));
        assertThat(new HashSet<>(pagedIds)).containsExactlyInAnyOrderElementsOf(createdSaleIds);

        // Filters.
        mockMvc.perform(get("/v1/sales?merchant_id=mrc_r1&currency=USD&status=POSTED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3));

        mockMvc.perform(get("/v1/sales?status=PAID"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));

        mockMvc.perform(get("/v1/sales?batch_id={bid}", UUID.randomUUID()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));

        mockMvc.perform(get("/v1/sales?currency=usd"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"));

        mockMvc.perform(get("/v1/sales?cursor=bad-cursor"))
                .andExpect(status().isBadRequest());

        // Ledger entries pagination and filtering.
        MvcResult entriesRes = mockMvc.perform(get("/v1/ledger/entries?currency=USD&limit=5"))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode entriesJson = objectMapper.readTree(entriesRes.getResponse().getContentAsString());
        assertThat(entriesJson.get("items").size()).isEqualTo(5);
        assertThat(entriesJson.get("next_cursor").asString()).isNotBlank();

        // Exact aggregated balances:
        // mrc_r1 (3 x 1000 USD, 200bps fee): gross=3000, fee=60, net=2940.
        // mrc_r2 (1 x 5000 UYU, 100bps fee): gross=5000, fee=50, net=4950.
        mockMvc.perform(get("/v1/ledger/balances?account=MERCHANT_PAYABLE:mrc_r1&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(2940));

        mockMvc.perform(get("/v1/ledger/balances?account=CLEARING_RECEIVABLE&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(3000));

        mockMvc.perform(get("/v1/ledger/balances?account=PLATFORM_FEE_REVENUE&currency=USD"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(60));

        mockMvc.perform(get("/v1/ledger/balances?account=MERCHANT_PAYABLE:mrc_r2&currency=UYU"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].balance_minor").value(4950));
    }
}
