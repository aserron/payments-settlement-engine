-- =============================================================================
-- V1: Immutable sales, ledger_journals, and append-only ledger_entries tables.
-- Database-level BEFORE UPDATE OR DELETE triggers enforce financial immutability.
-- =============================================================================

CREATE OR REPLACE FUNCTION prevent_immutable_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Table %.% is immutable: % operations are strictly forbidden',
        TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
        USING ERRCODE = '55000';
END;
$$;

CREATE TABLE sales (
    id                       UUID         PRIMARY KEY,
    merchant_id              VARCHAR(128) NOT NULL,
    transaction_id           VARCHAR(128) NOT NULL,
    payload_hash             CHAR(64)     NOT NULL,
    presentment_amount_minor BIGINT       NOT NULL CHECK (presentment_amount_minor > 0),
    presentment_currency     CHAR(3)      NOT NULL CHECK (presentment_currency ~ '^[A-Z]{3}$'),
    settlement_currency      CHAR(3)      NOT NULL CHECK (settlement_currency ~ '^[A-Z]{3}$'),
    settlement_gross_minor   BIGINT       NOT NULL CHECK (settlement_gross_minor > 0),
    fee_minor                BIGINT       NOT NULL CHECK (fee_minor >= 0),
    net_merchant_minor       BIGINT       NOT NULL CHECK (net_merchant_minor > 0),
    fx_quote_id              VARCHAR(128) NULL,
    locked_rate              VARCHAR(32)  NOT NULL,
    created_at               TIMESTAMPTZ  NOT NULL,
    CONSTRAINT uq_sales_merchant_tx UNIQUE (merchant_id, transaction_id)
);

CREATE INDEX idx_sales_merchant_created_id ON sales (merchant_id, created_at, id);
CREATE INDEX idx_sales_settlement_currency_id ON sales (settlement_currency, id);
CREATE INDEX idx_sales_created_at ON sales (created_at);

CREATE TRIGGER trg_sales_immutable
    BEFORE UPDATE OR DELETE ON sales
    FOR EACH ROW
    EXECUTE FUNCTION prevent_immutable_modification();

CREATE TABLE ledger_journals (
    id           UUID         PRIMARY KEY,
    journal_type VARCHAR(32)  NOT NULL CHECK (journal_type IN ('SALE_INGESTION', 'BATCH_PAYOUT')),
    reference_id VARCHAR(128) NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL
);

CREATE TRIGGER trg_ledger_journals_immutable
    BEFORE UPDATE OR DELETE ON ledger_journals
    FOR EACH ROW
    EXECUTE FUNCTION prevent_immutable_modification();

CREATE TABLE ledger_entries (
    id           UUID         PRIMARY KEY,
    journal_id   UUID         NOT NULL REFERENCES ledger_journals(id) ON DELETE RESTRICT,
    account      VARCHAR(160) NOT NULL,
    currency     CHAR(3)      NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    direction    VARCHAR(6)   NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
    amount_minor BIGINT       NOT NULL CHECK (amount_minor > 0),
    reference_id VARCHAR(128) NULL,
    created_at   TIMESTAMPTZ  NOT NULL
);

CREATE INDEX idx_ledger_entries_journal_id ON ledger_entries (journal_id);
CREATE INDEX idx_ledger_entries_account_currency_id ON ledger_entries (account, currency, id);
CREATE INDEX idx_ledger_entries_currency_id ON ledger_entries (currency, id);

CREATE TRIGGER trg_ledger_entries_immutable
    BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW
    EXECUTE FUNCTION prevent_immutable_modification();
