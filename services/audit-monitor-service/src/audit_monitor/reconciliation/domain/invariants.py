"""Independent financial invariant checks using Decimal(ROUND_HALF_EVEN)."""

from collections import defaultdict
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation, localcontext
from uuid import UUID

from audit_monitor.reconciliation.domain.models import (
    BatchItemSnapshot,
    BatchSnapshot,
    FxQuoteSnapshot,
    InvariantResult,
    LedgerEntrySnapshot,
    SaleSnapshot,
)

MERCHANT_PAYABLE_PREFIX = "MERCHANT_PAYABLE:"


def check_zero_sum_ledger(entries: list[LedgerEntrySnapshot]) -> InvariantResult:
    """Verify SUM(DEBIT) == SUM(CREDIT) for every (journal_id, currency)."""
    violations: list[str] = []
    with localcontext() as ctx:
        ctx.rounding = ROUND_HALF_EVEN
        totals: dict[tuple[UUID, str], list[Decimal]] = defaultdict(
            lambda: [Decimal(0), Decimal(0)]
        )
        for entry in entries:
            key = (entry.journal_id, entry.currency)
            amount = Decimal(entry.amount_minor)
            if entry.direction == "DEBIT":
                totals[key][0] += amount
            elif entry.direction == "CREDIT":
                totals[key][1] += amount
            else:
                violations.append(
                    f"entry={entry.id} has invalid direction '{entry.direction}'"
                )

        for (journal_id, currency), (debits, credits) in sorted(
            totals.items(), key=lambda item: (str(item[0][0]), item[0][1])
        ):
            if debits != credits:
                violations.append(
                    f"journal={journal_id} currency={currency} unbalanced: "
                    f"debits={debits} credits={credits}"
                )

    return InvariantResult(
        passed=len(violations) == 0,
        violation_count=len(violations),
        details=tuple(violations),
    )


def check_merchant_payable_integrity(
    sales: list[SaleSnapshot],
    entries: list[LedgerEntrySnapshot],
    batches: list[BatchSnapshot],
) -> InvariantResult:
    """Verify MERCHANT_PAYABLE:{id} equals sales net minus PAID batch payouts."""
    violations: list[str] = []
    with localcontext() as ctx:
        ctx.rounding = ROUND_HALF_EVEN
        expected: dict[tuple[str, str], Decimal] = defaultdict(lambda: Decimal(0))
        actual: dict[tuple[str, str], Decimal] = defaultdict(lambda: Decimal(0))
        keys: set[tuple[str, str]] = set()

        for sale in sales:
            key = (sale.merchant_id, sale.settlement_currency)
            keys.add(key)
            expected[key] += Decimal(sale.net_merchant_minor)

        for batch in batches:
            if batch.status == "PAID":
                key = (batch.merchant_id, batch.currency)
                keys.add(key)
                expected[key] -= Decimal(batch.total_net_minor)

        for entry in entries:
            if entry.account.startswith(MERCHANT_PAYABLE_PREFIX):
                merchant_id = entry.account[len(MERCHANT_PAYABLE_PREFIX) :]
                key = (merchant_id, entry.currency)
                keys.add(key)
                amount = Decimal(entry.amount_minor)
                if entry.direction == "CREDIT":
                    actual[key] += amount
                elif entry.direction == "DEBIT":
                    actual[key] -= amount

        for merchant_id, currency in sorted(keys):
            exp = expected[(merchant_id, currency)]
            act = actual[(merchant_id, currency)]
            if act < Decimal(0):
                violations.append(
                    f"merchant={merchant_id} currency={currency} negative payable balance={act}"
                )
            elif act != exp:
                violations.append(
                    f"merchant={merchant_id} currency={currency} payable mismatch: "
                    f"expected={exp} actual={act}"
                )

    return InvariantResult(
        passed=len(violations) == 0,
        violation_count=len(violations),
        details=tuple(violations),
    )


def check_active_sale_batch_1to1(
    sales: list[SaleSnapshot],
    batches: list[BatchSnapshot],
    batch_items: list[BatchItemSnapshot],
) -> InvariantResult:
    """Verify no sale_id has >1 active batch item and active batch totals match headers."""
    violations: list[str] = []
    known_sale_ids = {s.id for s in sales}

    with localcontext() as ctx:
        ctx.rounding = ROUND_HALF_EVEN
        active_by_sale: dict[UUID, list[BatchItemSnapshot]] = defaultdict(list)
        active_by_batch: dict[UUID, list[BatchItemSnapshot]] = defaultdict(list)

        for item in batch_items:
            if item.sale_id not in known_sale_ids:
                violations.append(f"batch_item={item.id} references unknown sale={item.sale_id}")
            if item.is_active:
                active_by_sale[item.sale_id].append(item)
                active_by_batch[item.batch_id].append(item)

        for sale_id, items in sorted(active_by_sale.items(), key=lambda x: str(x[0])):
            if len(items) > 1:
                batch_ids = ",".join(str(i.batch_id) for i in items)
                violations.append(
                    f"sale={sale_id} mapped to {len(items)} active batches ({batch_ids})"
                )

        for batch in batches:
            if batch.status in ("LOCKED", "PAID"):
                active_items = active_by_batch.get(batch.id, [])
                if len(active_items) != batch.item_count:
                    violations.append(
                        f"batch={batch.id} status={batch.status} item_count mismatch: "
                        f"header={batch.item_count} active_items={len(active_items)}"
                    )
                sum_net = sum((Decimal(i.net_merchant_minor) for i in active_items), Decimal(0))
                if sum_net != Decimal(batch.total_net_minor):
                    violations.append(
                        f"batch={batch.id} status={batch.status} total_net_minor mismatch: "
                        f"header={batch.total_net_minor} active_sum={sum_net}"
                    )

    return InvariantResult(
        passed=len(violations) == 0,
        violation_count=len(violations),
        details=tuple(violations),
    )


def check_fx_quote_expiry_compliance(
    sales: list[SaleSnapshot],
    fx_quotes: dict[str, FxQuoteSnapshot],
) -> InvariantResult:
    """Verify cross-currency sales lock non-expired quotes with matching effective rate."""
    violations: list[str] = []
    with localcontext() as ctx:
        ctx.rounding = ROUND_HALF_EVEN
        for sale in sales:
            if sale.presentment_currency == sale.settlement_currency:
                try:
                    rate = Decimal(sale.locked_rate)
                except InvalidOperation:
                    violations.append(
                        f"sale={sale.id} domestic invalid locked_rate='{sale.locked_rate}'"
                    )
                    continue
                if rate != Decimal("1"):
                    violations.append(
                        f"sale={sale.id} domestic locked_rate={sale.locked_rate} != 1"
                    )
                continue

            if not sale.fx_quote_id:
                violations.append(f"sale={sale.id} cross-currency missing fx_quote_id")
                continue

            quote = fx_quotes.get(sale.fx_quote_id)
            if quote is None:
                violations.append(
                    f"sale={sale.id} references missing fx_quote_id='{sale.fx_quote_id}'"
                )
                continue

            if quote.expires_at < sale.created_at:
                violations.append(
                    f"sale={sale.id} uses expired fx_quote_id='{sale.fx_quote_id}' "
                    f"(expires_at={quote.expires_at.isoformat()} < created_at={sale.created_at.isoformat()})"
                )

            try:
                quote_rate = Decimal(quote.effective_rate)
                locked_rate = Decimal(sale.locked_rate)
                if quote_rate != locked_rate:
                    violations.append(
                        f"sale={sale.id} locked_rate={sale.locked_rate} != "
                        f"quote.effective_rate={quote.effective_rate}"
                    )
            except InvalidOperation:
                violations.append(
                    f"sale={sale.id} invalid decimal rate comparison: "
                    f"locked='{sale.locked_rate}' quote='{quote.effective_rate}'"
                )

    return InvariantResult(
        passed=len(violations) == 0,
        violation_count=len(violations),
        details=tuple(violations),
    )


def evaluate_all_invariants(
    *,
    sales: list[SaleSnapshot],
    entries: list[LedgerEntrySnapshot],
    batches: list[BatchSnapshot],
    batch_items: list[BatchItemSnapshot],
    fx_quotes: dict[str, FxQuoteSnapshot],
) -> tuple[InvariantResult, InvariantResult, InvariantResult, InvariantResult]:
    """Run all four independent financial invariants."""
    return (
        check_zero_sum_ledger(entries),
        check_merchant_payable_integrity(sales, entries, batches),
        check_active_sale_batch_1to1(sales, batches, batch_items),
        check_fx_quote_expiry_compliance(sales, fx_quotes),
    )
