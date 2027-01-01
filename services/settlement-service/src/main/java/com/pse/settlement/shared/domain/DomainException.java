package com.pse.settlement.shared.domain;

import java.util.List;

/**
 * Base domain exception mapped to RFC 9457 Problem Details at the HTTP boundary.
 */
public class DomainException extends RuntimeException {

    private final int status;
    private final String typeSlug;
    private final String title;
    private final String code;
    private final List<ValidationError> errors;

    public DomainException(int status, String typeSlug, String title, String code, String detail) {
        this(status, typeSlug, title, code, detail, List.of());
    }

    public DomainException(
            int status,
            String typeSlug,
            String title,
            String code,
            String detail,
            List<ValidationError> errors) {
        super(detail);
        this.status = status;
        this.typeSlug = typeSlug;
        this.title = title;
        this.code = code;
        this.errors = errors == null ? List.of() : List.copyOf(errors);
    }

    public int getStatus() {
        return status;
    }

    public String getTypeSlug() {
        return typeSlug;
    }

    public String getTitle() {
        return title;
    }

    public String getCode() {
        return code;
    }

    public List<ValidationError> getErrors() {
        return errors;
    }

    public static DomainException badRequest(String code, String detail) {
        return new DomainException(400, "bad-request", "Bad Request", code, detail);
    }

    public static DomainException notFound(String code, String detail) {
        return new DomainException(404, "not-found", "Not Found", code, detail);
    }

    public static DomainException conflict(String code, String detail) {
        return new DomainException(409, "conflict", "Conflict", code, detail);
    }

    public static DomainException unprocessable(String code, String detail) {
        return new DomainException(422, "unprocessable-entity", "Unprocessable Entity", code, detail);
    }

    public static DomainException unprocessable(String code, String detail, List<ValidationError> errors) {
        return new DomainException(422, "unprocessable-entity", "Unprocessable Entity", code, detail, errors);
    }

    public static DomainException serviceUnavailable(String code, String detail) {
        return new DomainException(503, "service-unavailable", "Service Unavailable", code, detail);
    }
}
