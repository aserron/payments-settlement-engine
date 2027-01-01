package com.pse.settlement.shared.infrastructure.http;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.pse.settlement.shared.domain.DomainException;
import com.pse.settlement.shared.domain.ValidationError;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestControllerAdvice
public class ProblemDetailsExceptionHandler {

    private static final String ERROR_BASE_URI = "https://errors.payments-settlement-engine.local";
    private static final MediaType PROBLEM_JSON = MediaType.parseMediaType("application/problem+json");

    @JsonInclude(JsonInclude.Include.NON_EMPTY)
    public record ProblemDetailsPayload(
            String type,
            String title,
            int status,
            String detail,
            String instance,
            String code,
            List<ValidationError> errors) {}

    @ExceptionHandler(DomainException.class)
    ResponseEntity<ProblemDetailsPayload> handleDomainException(DomainException ex, HttpServletRequest request) {
        ProblemDetailsPayload body = new ProblemDetailsPayload(
                ERROR_BASE_URI + "/" + ex.getTypeSlug(),
                ex.getTitle(),
                ex.getStatus(),
                ex.getMessage(),
                request.getRequestURI(),
                ex.getCode(),
                ex.getErrors().isEmpty() ? null : ex.getErrors());
        return ResponseEntity.status(ex.getStatus()).contentType(PROBLEM_JSON).body(body);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ProblemDetailsPayload> handleUnreadableBody(
            HttpMessageNotReadableException ex, HttpServletRequest request) {
        ProblemDetailsPayload body = new ProblemDetailsPayload(
                ERROR_BASE_URI + "/bad-request",
                "Bad Request",
                HttpStatus.BAD_REQUEST.value(),
                "Malformed JSON request payload.",
                request.getRequestURI(),
                "MALFORMED_JSON",
                null);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).contentType(PROBLEM_JSON).body(body);
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<ProblemDetailsPayload> handleTypeMismatch(
            MethodArgumentTypeMismatchException ex, HttpServletRequest request) {
        ProblemDetailsPayload body = new ProblemDetailsPayload(
                ERROR_BASE_URI + "/bad-request",
                "Bad Request",
                HttpStatus.BAD_REQUEST.value(),
                "Invalid parameter value for '" + ex.getName() + "'.",
                request.getRequestURI(),
                "INVALID_PARAMETER",
                null);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).contentType(PROBLEM_JSON).body(body);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetailsPayload> handleUnexpected(Exception ex, HttpServletRequest request) {
        ProblemDetailsPayload body = new ProblemDetailsPayload(
                ERROR_BASE_URI + "/internal-error",
                "Internal Server Error",
                HttpStatus.INTERNAL_SERVER_ERROR.value(),
                "An unexpected internal error occurred.",
                request.getRequestURI(),
                "INTERNAL_ERROR",
                null);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).contentType(PROBLEM_JSON).body(body);
    }
}
