"""Unit tests for the four independent financial invariants."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from audit_monitor.reconciliation.domain.invariants import evaluate_all_invariants
from audit_monitor.reconciliation.domain.models import (
    BatchItemSnapshot,
    BatchSnapshot,
    FxQuoteSnapshot,
    LedgerEntrySnapshot,
    SaleSnapshot,
)

BASE_TIME = datetime(2027, 1, 1, 12, 0, 0, tzinfo=UTC)


def _valid_fixture() -> tuple[
    list[SaleSnapshot],
    list[LedgerEntrySnapshot],
    list[BatchSnapshot],
    list[BatchItemSnapshot],
    dict[str, FxQuoteSnapshot],
]:
    sale_dom = SaleSnapshot(
        id=UUID("01950a00-0000-7000-8000-000000000001"),
        merchant_id="mrc_001",
        presentment_currency="USD",
        settlement_currency="USD",
        settlement_gross_minor=1000,
        fee_minor=20,
        net_merchant_minor=980,
        fx_quote_id=None,
        locked_rate="1",
        created_at=BASE_TIME,
    )
    sale_fx = SaleSnapshot(
        id=UUID("01950a00-0000-7000-8000-000000000002"),
        merchant_id="mrc_002",
        presentment_currency="EUR",
        settlement_currency="USD",
        settlement_gross_minor=2000,
        fee_minor=50,
        net_merchant_minor=1950,
        fx_quote_id="fxq_valid_1",
        locked_rate="1.08000000",
        created_at=BASE_TIME,
    )
    j1 = uuid4()
    j2 = uuid4()
    j_pay = uuid4()
    paid_batch = BatchSnapshot(
        id=UUID("01950a00-0000-7000-8000-000000000010"),
        merchant_id="mrc_001",
        currency="USD",
        item_count=1,
        total_net_minor=980,
        status="PAID",
        failure_reason=None,
        cutoff_at=BASE_TIME,
        created_at=BASE_TIME,
        updated_at=BASE_TIME,
    )
    rejected_batch = BatchSnapshot(
        id=UUID("01950a00-0000-7000-8000-000000000011"),
        merchant_id="mrc_002",
        currency="USD",
        item_count=1,
        total_net_minor=1950,
        status="REJECTED",
        failure_reason="BANK_REJECTED_MERCHANT",
        cutoff_at=BASE_TIME,
        created_at=BASE_TIME,
        updated_at=BASE_TIME,
    )
    entries = [
        LedgerEntrySnapshot(
            uuid4(), j1, "CLEARING_RECEIVABLE", "USD", "DEBIT", 1000, None, BASE_TIME
        ),
        LedgerEntrySnapshot(
            uuid4(), j1, "MERCHANT_PAYABLE:mrc_001", "USD", "CREDIT", 980, None, BASE_TIME
        ),
        LedgerEntrySnapshot(
            uuid4(), j1, "PLATFORM_FEE_REVENUE", "USD", "CREDIT", 20, None, BASE_TIME
        ),
        LedgerEntrySnapshot(
            uuid4(), j2, "CLEARING_RECEIVABLE", "USD", "DEBIT", 2000, None, BASE_TIME
        ),
        LedgerEntrySnapshot(
            uuid4(), j2, "MERCHANT_PAYABLE:mrc_002", "USD", "CREDIT", 1950, None, BASE_TIME
        ),
        LedgerEntrySnapshot(
            uuid4(), j2, "PLATFORM_FEE_REVENUE", "USD", "CREDIT", 50, None, BASE_TIME
        ),
        LedgerEntrySnapshot(
            uuid4(),
            j_pay,
            "MERCHANT_PAYABLE:mrc_001",
            "USD",
            "DEBIT",
            980,
            str(paid_batch.id),
            BASE_TIME,
        ),
        LedgerEntrySnapshot(
            uuid4(),
            j_pay,
            "SETTLEMENT_OUTFLOW",
            "USD",
            "CREDIT",
            980,
            str(paid_batch.id),
            BASE_TIME,
        ),
    ]
    batch_items = [
        BatchItemSnapshot(uuid4(), paid_batch.id, sale_dom.id, 980, True, BASE_TIME, None),
        BatchItemSnapshot(
            uuid4(), rejected_batch.id, sale_fx.id, 1950, False, BASE_TIME, BASE_TIME
        ),
    ]
    quotes = {
        "fxq_valid_1": FxQuoteSnapshot(
            quote_id="fxq_valid_1",
            base_currency="EUR",
            quote_currency="USD",
            effective_rate="1.08000000",
            quoted_at=BASE_TIME - timedelta(seconds=5),
            expires_at=BASE_TIME + timedelta(seconds=25),
        )
    }
    return [sale_dom, sale_fx], entries, [paid_batch, rejected_batch], batch_items, quotes


def test_all_four_invariants_pass_on_valid_data() -> None:
    sales, entries, batches, items, quotes = _valid_fixture()
    zero_sum, payable, mapping, fx = evaluate_all_invariants(
        sales=sales, entries=entries, batches=batches, batch_items=items, fx_quotes=quotes
    )
    assert zero_sum.passed and zero_sum.violation_count == 0
    assert payable.passed and payable.violation_count == 0
    assert mapping.passed and mapping.violation_count == 0
    assert fx.passed and fx.violation_count == 0


def test_detects_unbalanced_ledger_journal() -> None:
    sales, entries, batches, items, quotes = _valid_fixture()
    entries.append(
        LedgerEntrySnapshot(
            uuid4(), uuid4(), "CLEARING_RECEIVABLE", "USD", "DEBIT", 55, None, BASE_TIME
        )
    )
    zero_sum, _, _, _ = evaluate_all_invariants(
        sales=sales, entries=entries, batches=batches, batch_items=items, fx_quotes=quotes
    )
    assert not zero_sum.passed
    assert zero_sum.violation_count == 1


def test_detects_merchant_payable_mismatch_and_negative_balance() -> None:
    sales, entries, batches, items, quotes = _valid_fixture()
    # Remove the PAID payout debit entry so payable is overstated.
    entries = [
        e
        for e in entries
        if not (e.account == "MERCHANT_PAYABLE:mrc_001" and e.direction == "DEBIT")
    ]
    _, payable, _, _ = evaluate_all_invariants(
        sales=sales, entries=entries, batches=batches, batch_items=items, fx_quotes=quotes
    )
    assert not payable.passed
    assert payable.violation_count == 1


def test_detects_duplicate_active_sale_to_batch_mapping() -> None:
    sales, entries, batches, items, quotes = _valid_fixture()
    # Add a second active item for sale_dom.
    items.append(BatchItemSnapshot(uuid4(), batches[1].id, sales[0].id, 980, True, BASE_TIME, None))
    _, _, mapping, _ = evaluate_all_invariants(
        sales=sales, entries=entries, batches=batches, batch_items=items, fx_quotes=quotes
    )
    assert not mapping.passed
    assert mapping.violation_count == 1


def test_detects_expired_missing_and_mismatched_fx_quote() -> None:
    sales, entries, batches, items, quotes = _valid_fixture()
    quotes["fxq_valid_1"] = FxQuoteSnapshot(
        quote_id="fxq_valid_1",
        base_currency="EUR",
        quote_currency="USD",
        effective_rate="1.09000000",
        quoted_at=BASE_TIME - timedelta(seconds=60),
        expires_at=BASE_TIME - timedelta(seconds=1),
    )
    _, _, _, fx = evaluate_all_invariants(
        sales=sales, entries=entries, batches=batches, batch_items=items, fx_quotes=quotes
    )
    assert not fx.passed
    assert fx.violation_count == 2  # expired + rate mismatch

    _, _, _, fx_missing = evaluate_all_invariants(
        sales=sales, entries=entries, batches=batches, batch_items=items, fx_quotes={}
    )
    assert not fx_missing.passed
    assert fx_missing.violation_count == 1
