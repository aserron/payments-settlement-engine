"""Clock port for deterministic time injection in domain and application services."""

from datetime import UTC, datetime
from typing import Protocol


class ClockPort(Protocol):
    def now(self) -> datetime:
        """Return the current UTC timestamp."""
        ...


class SystemClock:
    """Default production clock returning timezone-aware UTC timestamps."""

    def now(self) -> datetime:
        return datetime.now(UTC)
