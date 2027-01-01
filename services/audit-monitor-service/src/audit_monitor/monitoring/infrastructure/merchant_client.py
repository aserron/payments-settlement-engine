"""HTTP client fetching merchant rules and status from merchant-service."""

import httpx

from audit_monitor.monitoring.domain.models import MerchantRule
from audit_monitor.shared.domain.errors import DomainError


class HttpMerchantClient:
    """Outbound adapter querying GET /v1/merchants/{id}."""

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

    def get_merchant(self, merchant_id: str) -> MerchantRule | None:
        try:
            response = self._client.get(f"/v1/merchants/{merchant_id}")
        except httpx.HTTPError as exc:
            raise DomainError.service_unavailable(
                "MERCHANT_SERVICE_UNAVAILABLE",
                f"merchant-service is unreachable while fetching '{merchant_id}'.",
            ) from exc

        if response.status_code == 404:
            return None
        if response.status_code >= 400:
            raise DomainError.service_unavailable(
                "MERCHANT_SERVICE_UNAVAILABLE",
                f"merchant-service returned HTTP {response.status_code} for '{merchant_id}'.",
            )

        data = response.json()
        return MerchantRule(
            id=str(data["id"]),
            status=str(data["status"]),
            min_payout_minor=int(data["min_payout_minor"]),
        )

    def close(self) -> None:
        self._client.close()
