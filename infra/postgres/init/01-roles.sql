-- =============================================================================
-- Least-privilege PostgreSQL roles and schema isolation for payments_settlement
--
-- settlement_app : Owns schema `settlement` (RW for settlement-service / Flyway).
-- audit_app      : Owns schema `audit` (RW for audit-monitor-service) and holds
--                  SELECT-only access on `settlement.*`.
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'settlement_app') THEN
        CREATE ROLE settlement_app LOGIN PASSWORD 'settlement_dev_pass';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'audit_app') THEN
        CREATE ROLE audit_app LOGIN PASSWORD 'audit_dev_pass';
    END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS settlement AUTHORIZATION settlement_app;
CREATE SCHEMA IF NOT EXISTS audit AUTHORIZATION audit_app;

-- Remove implicit public access across schemas
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA settlement FROM PUBLIC;
REVOKE ALL ON SCHEMA audit FROM PUBLIC;

-- Grant database connectivity
GRANT CONNECT ON DATABASE payments_settlement TO settlement_app, audit_app;

-- Full schema ownership rights for each service role
GRANT USAGE, CREATE ON SCHEMA settlement TO settlement_app;
GRANT USAGE, CREATE ON SCHEMA audit TO audit_app;

-- Read-only visibility for audit_app on existing and future settlement tables
GRANT USAGE ON SCHEMA settlement TO audit_app;
GRANT SELECT ON ALL TABLES IN SCHEMA settlement TO audit_app;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA settlement TO audit_app;

ALTER DEFAULT PRIVILEGES FOR ROLE settlement_app IN SCHEMA settlement
    GRANT SELECT ON TABLES TO audit_app;
ALTER DEFAULT PRIVILEGES FOR ROLE settlement_app IN SCHEMA settlement
    GRANT SELECT ON SEQUENCES TO audit_app;

-- Pin deterministic search_path per role
ALTER ROLE settlement_app SET search_path = settlement;
ALTER ROLE audit_app SET search_path = audit, settlement;
