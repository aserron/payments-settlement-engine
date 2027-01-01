-- =============================================================================
-- V3: Payout claim lease columns preventing concurrent external double-disbursement.
-- =============================================================================

ALTER TABLE settlement_batches
    ADD COLUMN payout_claim_token UUID        NULL,
    ADD COLUMN payout_claimed_at  TIMESTAMPTZ NULL;

CREATE INDEX idx_settlement_batches_payout_claim
    ON settlement_batches (id, status, payout_claim_token);
