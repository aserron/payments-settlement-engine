package com.pse.settlement.sales.application;

import com.pse.settlement.sales.domain.Sale;
import com.pse.settlement.sales.domain.SaleRepositoryPort;
import com.pse.settlement.sales.domain.SaleStatus;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.UuidCursorCodec;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

@Service
public class SaleQueryService {

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 200;
    private static final Pattern CURRENCY_PATTERN = Pattern.compile("^[A-Z]{3}$");

    private final SaleRepositoryPort saleRepository;

    public SaleQueryService(SaleRepositoryPort saleRepository) {
        this.saleRepository = saleRepository;
    }

    public record SalePage(List<Sale> items, String nextCursor) {}

    public Sale getById(UUID saleId) {
        return saleRepository
                .findById(saleId)
                .orElseThrow(() -> DomainException.notFound(
                        "SALE_NOT_FOUND", "Sale '" + saleId + "' was not found."));
    }

    public Sale getByExternalKey(String merchantId, String transactionId) {
        return saleRepository
                .findByMerchantAndTransactionId(merchantId, transactionId)
                .orElseThrow(() -> DomainException.notFound(
                        "SALE_NOT_FOUND",
                        "Sale for merchant '"
                                + merchantId
                                + "' and transaction '"
                                + transactionId
                                + "' was not found."));
    }

    public SalePage listSales(
            String cursor,
            Integer limitParam,
            String merchantId,
            String statusParam,
            String batchIdParam,
            String currency,
            String fromParam,
            String toParam) {
        int limit = limitParam == null ? DEFAULT_LIMIT : limitParam;
        if (limit < 1 || limit > MAX_LIMIT) {
            throw DomainException.badRequest(
                    "INVALID_LIMIT", "Limit must be between 1 and " + MAX_LIMIT + ".");
        }

        SaleStatus status = null;
        if (statusParam != null && !statusParam.isBlank()) {
            try {
                status = SaleStatus.valueOf(statusParam);
            } catch (IllegalArgumentException ex) {
                throw DomainException.badRequest(
                        "INVALID_STATUS", "Status must be one of: POSTED, LOCKED, PAID.");
            }
        }

        UUID batchId = null;
        if (batchIdParam != null && !batchIdParam.isBlank()) {
            batchId = parseUuid(batchIdParam, "batch_id");
        }

        String validCurrency = null;
        if (currency != null && !currency.isBlank()) {
            if (!CURRENCY_PATTERN.matcher(currency).matches()) {
                throw DomainException.badRequest(
                        "INVALID_CURRENCY", "Currency must be an uppercase 3-letter ISO 4217 code.");
            }
            validCurrency = currency;
        }

        Instant from = parseInstant(fromParam, "from");
        Instant to = parseInstant(toParam, "to");
        UUID afterId = UuidCursorCodec.decode(cursor);

        List<Sale> rows = saleRepository.search(
                merchantId, status, batchId, validCurrency, from, to, afterId, limit + 1);
        boolean hasNext = rows.size() > limit;
        List<Sale> items = hasNext ? rows.subList(0, limit) : rows;
        String nextCursor = hasNext ? UuidCursorCodec.encode(items.getLast().id()) : null;

        return new SalePage(items, nextCursor);
    }

    private static UUID parseUuid(String value, String field) {
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException ex) {
            throw DomainException.badRequest(
                    "INVALID_UUID", "Parameter '" + field + "' must be a valid UUID.");
        }
    }

    private static Instant parseInstant(String value, String field) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException ex) {
            throw DomainException.badRequest(
                    "INVALID_TIMESTAMP",
                    "Parameter '" + field + "' must be a valid RFC 3339 UTC timestamp.");
        }
    }
}
