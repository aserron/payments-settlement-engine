-- =============================================================================
-- V2: Settlement batches and batch items with 1:1 active sale-to-batch index.
-- Underlying sales, ledger_journals, and ledger_entries remain immutable.
-- =============================================================================

CREATE TABLE settlement_batches (
    id              UUID         PRIMARY KEY,
    merchant_id     VARCHAR(128) NOT NULL,
    currency        CHAR(3)      NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    item_count      INTEGER      NOT NULL CHECK (item_count >= 0),
    total_net_minor BIGINT       NOT NULL CHECK (total_net_minor >= 0),
    status          VARCHAR(16)  NOT NULL CHECK (status IN ('LOCKED', 'PAID', 'REJECTED')),
    failure_reason  TEXT         NULL,
    cutoff_at       TIMESTAMPTZ  NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL,
    updated_at      TIMESTAMPTZ  NOT NULL
);

CREATE INDEX idx_settlement_batches_merchant_id ON settlement_batches (merchant_id, id);
CREATE INDEX idx_settlement_batches_status_id ON settlement_batches (status, id);
CREATE INDEX idx_settlement_batches_currency_id ON settlement_batches (currency, id);

CREATE TABLE settlement_batch_items (
    id                 UUID        PRIMARY KEY,
    batch_id           UUID        NOT NULL REFERENCES settlement_batches(id) ON DELETE RESTRICT,
    sale_id            UUID        NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
    net_merchant_minor BIGINT      NOT NULL CHECK (net_merchant_minor > 0),
    is_active          BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at         TIMESTAMPTZ NOT NULL,
    released_at        TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX uq_active_sale_settlement
    ON settlement_batch_items (sale_id)
    WHERE is_active = TRUE;

CREATE INDEX idx_settlement_batch_items_batch_id
    ON settlement_batch_items (batch_id);
