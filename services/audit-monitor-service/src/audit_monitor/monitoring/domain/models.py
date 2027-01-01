"""Pure domain models for sale tracing, operational alerts, and telemetry metrics."""

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID


class AlertStatus(StrEnum):
    OPEN = "OPEN"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    RESOLVED = "RESOLVED"


class AlertSeverity(StrEnum):
    WARNING = "WARNING"
    CRITICAL = "CRITICAL"


class AlertTransitionOutcome(StrEnum):
    UPDATED = "UPDATED"
    NOT_FOUND = "NOT_FOUND"
    ALREADY_RESOLVED = "ALREADY_RESOLVED"


@dataclass(frozen=True)
class AlertTransitionResult:
    outcome: AlertTransitionOutcome
    alert: "Alert | None" = None


@dataclass(frozen=True)
class SaleTrace:
    sale_id: UUID
    sale: dict[str, Any]
    fx_quote: dict[str, Any] | None
    ledger_entries: tuple[dict[str, Any], ...]
    batch_history: tuple[dict[str, Any], ...]


@dataclass(frozen=True)
class Alert:
    id: UUID
    dedup_key: str
    code: str
    severity: AlertSeverity
    status: AlertStatus
    message: str
    entity_id: str | None
    note: str | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class AlertCandidate:
    dedup_key: str
    code: str
    severity: AlertSeverity
    message: str
    entity_id: str | None


@dataclass(frozen=True)
class MerchantRule:
    id: str
    status: str
    min_payout_minor: int


@dataclass(frozen=True)
class CurrencyVolume:
    currency: str
    gross_minor: int
    net_minor: int


@dataclass(frozen=True)
class MetricsSummary:
    total_sales: int
    open_alerts: int
    last_reconciliation_passed: bool | None
    volumes_by_currency: tuple[CurrencyVolume, ...]


@dataclass(frozen=True)
class TimeseriesPoint:
    timestamp: datetime
    sales_count: int
    settled_count: int


@dataclass(frozen=True)
class MetricsTimeseries:
    bucket: str
    points: tuple[TimeseriesPoint, ...]
