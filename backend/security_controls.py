from collections import deque
from datetime import datetime, timezone
import time
from typing import Optional


def request_policy(path: str, method: str) -> Optional[tuple[str, int, int]]:
    if method != "POST" or not path.startswith("/api/"):
        return None
    if path == "/api/auth/code":
        return "email-code", 10, 3600
    if path == "/api/auth/reset":
        return "password-reset", 15, 900
    if path == "/api/auth/login":
        return "login", 10, 900
    if path == "/api/auth/register":
        return "register", 5, 3600
    if path == "/api/sessions":
        return "session-create", 10, 3600
    if path == "/api/resume/extract":
        return "resume", 20, 3600
    if path == "/api/speech/transcribe":
        return "transcribe", 20, 3600
    if path.endswith("/answers"):
        return "answer-evaluation", 30, 3600
    return "api", 120, 60


def client_address(forwarded_for: str, socket_host: Optional[str]) -> str:
    forwarded = [part.strip() for part in forwarded_for.split(",") if part.strip()]
    return forwarded[-1] if forwarded else (socket_host or "unknown")


class SlidingWindowLimiter:
    """Single-process limiter; use a shared store when running multiple instances."""

    def __init__(self):
        self._buckets: dict[str, deque[float]] = {}
        self._checks = 0

    def check(self, key: str, limit: int, window_seconds: int, now: Optional[float] = None) -> Optional[int]:
        current = now if now is not None else time.monotonic()
        hits = self._buckets.setdefault(key, deque())
        while hits and current - hits[0] >= window_seconds:
            hits.popleft()
        if len(hits) >= limit:
            return max(1, int(window_seconds - (current - hits[0])))
        hits.append(current)
        self._checks += 1
        if self._checks % 1000 == 0:
            for bucket_key, bucket_hits in list(self._buckets.items()):
                if not bucket_hits or current - bucket_hits[-1] > 3600:
                    self._buckets.pop(bucket_key, None)
        return None


class DailyUserQuota:
    def __init__(self):
        self._counts: dict[tuple[str, int, str], int] = {}

    def consume(self, user_id: int, bucket: str, limit: int, day: Optional[str] = None) -> bool:
        current_day = day or datetime.now(timezone.utc).date().isoformat()
        key = (current_day, user_id, bucket)
        used = self._counts.get(key, 0)
        if used >= limit:
            return False
        self._counts[key] = used + 1
        if len(self._counts) > 50000:
            self._counts = {item: count for item, count in self._counts.items() if item[0] == current_day}
        return True
