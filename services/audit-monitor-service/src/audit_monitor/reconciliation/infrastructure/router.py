"""FastAPI router for reconciliation endpoints matching contracts/audit.openapi.yaml."""

from datetime import UTC
from uuid import UUID

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel

from audit_monitor.reconciliation.application.service import ReconciliationService
from audit_monitor.reconciliation.domain.models import InvariantResult, ReconciliationReport
from audit_monitor.shared.domain.errors import DomainError

router = APIRouter(prefix="/v1/audit", tags=["Reconciliation"])


class InvariantResultDto(BaseModel):
    passed: bool
    violation_count: int
    details: list[str]

    @classmethod
    def from_domain(cls, result: InvariantResult) -> "InvariantResultDto":
        return cls(
            passed=result.passed,
            violation_count=result.violation_count,
            details=list(result.details),
        )


class ReconciliationReportDto(BaseModel):
    id: str
    passed: bool
    zero_sum_ledger: InvariantResultDto
    merchant_payable_integrity: InvariantResultDto
    active_sale_batch_1to1: InvariantResultDto
    fx_quote_expiry_compliance: InvariantResultDto
    created_at: str

    @classmethod
    def from_domain(cls, report: ReconciliationReport) -> "ReconciliationReportDto":
        ts = (
            report.created_at.astimezone(UTC).isoformat().replace("+00:00", "Z")
            if report.created_at.tzinfo is not None
            else report.created_at.replace(tzinfo=UTC).isoformat().replace("+00:00", "Z")
        )
        return cls(
            id=str(report.id),
            passed=report.passed,
            zero_sum_ledger=InvariantResultDto.from_domain(report.zero_sum_ledger),
            merchant_payable_integrity=InvariantResultDto.from_domain(
                report.merchant_payable_integrity
            ),
            active_sale_batch_1to1=InvariantResultDto.from_domain(report.active_sale_batch_1to1),
            fx_quote_expiry_compliance=InvariantResultDto.from_domain(
                report.fx_quote_expiry_compliance
            ),
            created_at=ts,
        )


class ReconciliationPageDto(BaseModel):
    items: list[ReconciliationReportDto]
    next_cursor: str | None = None


def _get_service(request: Request) -> ReconciliationService:
    svc: ReconciliationService = request.app.state.reconciliation_service
    return svc


@router.post("/reconcile", status_code=201, response_model=ReconciliationReportDto)
def run_reconciliation(request: Request) -> ReconciliationReportDto:
    report = _get_service(request).run_reconciliation()
    return ReconciliationReportDto.from_domain(report)


@router.get("/reconciliations", response_model=ReconciliationPageDto)
def list_reconciliations(
    request: Request,
    limit: int | None = Query(default=None),
    cursor: str | None = Query(default=None),
) -> ReconciliationPageDto:
    items, next_cursor = _get_service(request).list_reconciliations(cursor=cursor, limit=limit)
    return ReconciliationPageDto(
        items=[ReconciliationReportDto.from_domain(r) for r in items],
        next_cursor=next_cursor,
    )


@router.get("/reconciliations/{report_id}", response_model=ReconciliationReportDto)
def get_reconciliation(request: Request, report_id: str) -> ReconciliationReportDto:
    try:
        parsed_id = UUID(report_id)
    except ValueError as exc:
        raise DomainError.bad_request(
            "INVALID_UUID",
            "Parameter 'id' must be a valid UUID.",
        ) from exc

    report = _get_service(request).get_reconciliation(parsed_id)
    return ReconciliationReportDto.from_domain(report)
