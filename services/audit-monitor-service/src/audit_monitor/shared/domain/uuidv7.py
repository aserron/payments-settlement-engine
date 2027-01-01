"""Thread-safe monotonic RFC 9562 UUIDv7 generator."""

import secrets
import threading
import time
from uuid import UUID

_lock = threading.Lock()
_last_timestamp_ms = 0
_sequence = 0


def generate_uuidv7(timestamp_ms: int | None = None) -> UUID:
    """Generate a time-ordered RFC 9562 UUIDv7 identifier."""
    global _last_timestamp_ms, _sequence

    ts = int(time.time() * 1000) if timestamp_ms is None else timestamp_ms
    with _lock:
        if ts <= _last_timestamp_ms:
            ts = _last_timestamp_ms
            _sequence = (_sequence + 1) & 0x0FFF
            if _sequence == 0:
                ts += 1
                _last_timestamp_ms = ts
        else:
            _last_timestamp_ms = ts
            _sequence = secrets.randbelow(0x0400)

        msb = ((ts & 0xFFFFFFFFFFFF) << 16) | 0x7000 | (_sequence & 0x0FFF)
        lsb = (secrets.randbits(64) & 0x3FFFFFFFFFFFFFFF) | 0x8000000000000000
        return UUID(int=(msb << 64) | lsb)
