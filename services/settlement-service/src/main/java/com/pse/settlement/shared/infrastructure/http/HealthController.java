package com.pse.settlement.shared.infrastructure.http;

import com.pse.settlement.shared.domain.ClockPort;
import com.pse.settlement.shared.domain.DomainException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final JdbcTemplate jdbcTemplate;
    private final ClockPort clock;

    public HealthController(JdbcTemplate jdbcTemplate, ClockPort clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    public record HealthResponse(String status, String service, String timestamp) {}

    @GetMapping("/health")
    public HealthResponse health() {
        try {
            Integer ok = jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            if (ok == null || ok != 1) {
                throw DomainException.serviceUnavailable("DB_UNAVAILABLE", "PostgreSQL probe returned unexpected result.");
            }
        } catch (DomainException ex) {
            throw ex;
        } catch (Exception ex) {
            throw DomainException.serviceUnavailable("DB_UNAVAILABLE", "PostgreSQL datastore is unreachable.");
        }
        return new HealthResponse("ok", "settlement-service", clock.now().toString());
    }
}
