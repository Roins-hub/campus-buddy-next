"""AI 网关内存滑动窗口限流（按 user+device；多实例部署时替换为 Valkey）。"""

from __future__ import annotations

import threading
import time


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._events: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window_seconds: float = 60.0) -> tuple[bool, int]:
        if limit <= 0:
            return True, 0
        now = time.monotonic()
        with self._lock:
            events = [stamp for stamp in self._events.get(key, []) if now - stamp < window_seconds]
            if len(events) >= limit:
                retry_after = int(window_seconds - (now - events[0])) + 1
                self._events[key] = events
                return False, max(1, retry_after)
            events.append(now)
            self._events[key] = events
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


limiter = SlidingWindowLimiter()


def reset_limiter() -> None:
    limiter.reset()
