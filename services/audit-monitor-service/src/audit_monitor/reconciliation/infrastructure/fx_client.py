"""HTTP client fetching immutable FX quote snapshots from fx-service."""

from datetime import UTC, datetime

import httpx

from audit_monitor.reconciliation.domain.models import FxQuoteSnapshot
from audit_monitor.shared.domain.errors import DomainError


def _parse_utc(raw: str) -> datetime:
    normalized = raw.replace("Z", "+00:00")
    dt = datetime.fromisoformat(normalized)
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


class HttpFxQuoteClient:
    """Outbound adapter querying GET /v1/fx/quotes/{quote_id}."""

    def __init__(
        self,
        base_url: str,
        *,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 5.0,
    ) -> None:
        self._client = httpx.Client(
            base_url=base_url.rstrip("/"),
            transport=transport,
            timeout=timeout,
        )

    def get_quote(self, quote_id: str) -> FxQuoteSnapshot | None:
        try:
            response = self._client.get(f"/v1/fx/quotes/{quote_id}")
        except httpx.HTTPError as exc:
            raise DomainError.service_unavailable(
                "FX_SERVICE_UNAVAILABLE",
                f"fx-service is unreachable while fetching quote '{quote_id}'.",
            ) from exc

        if response.status_code == 404:
            return None
        if response.status_code >= 400:
            raise DomainError.service_unavailable(
                "FX_SERVICE_UNAVAILABLE",
                f"fx-service returned HTTP {response.status_code} for quote '{quote_id}'.",
            )

        data = response.json()
        return FxQuoteSnapshot(
            quote_id=str(data["quote_id"]),
            base_currency=str(data["base_currency"]),
            quote_currency=str(data["quote_currency"]),
            effective_rate=str(data["effective_rate"]),
            quoted_at=_parse_utc(str(data["quoted_at"])),
            expires_at=_parse_utc(str(data["expires_at"])),
        )

    def close(self) -> None:
        self._client.close()
