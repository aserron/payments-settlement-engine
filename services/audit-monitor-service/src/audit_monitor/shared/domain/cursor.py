"""Opaque URL-safe base64 cursor codec for UUIDv7 pagination."""

import base64
from uuid import UUID

from audit_monitor.shared.domain.errors import DomainError


def encode_uuid_cursor(value: UUID) -> str:
    """Encode a UUID as a padding-free URL-safe base64 cursor."""
    return base64.urlsafe_b64encode(value.bytes).rstrip(b"=").decode("ascii")


def decode_uuid_cursor(cursor: str | None) -> UUID | None:
    """Decode an opaque UUID cursor or raise a 400 DomainError if malformed."""
    if cursor is None or cursor == "":
        return None
    try:
        padding = "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(cursor + padding)
        if len(raw) != 16:
            raise ValueError("Cursor must decode to 16 bytes.")
        return UUID(bytes=raw)
    except Exception as exc:
        raise DomainError.bad_request(
            "INVALID_CURSOR",
            "Pagination cursor is malformed.",
        ) from exc
