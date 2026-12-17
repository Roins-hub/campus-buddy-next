"""统一错误类型与工具返回信封（ok=false 时带 error）。"""

from __future__ import annotations

RETRYABLE_KINDS = {"RATE_LIMITED", "UPSTREAM_DOWN", "INTERNAL"}


class ConnectorError(Exception):
    def __init__(self, kind: str, message: str, *, retryable: bool | None = None) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.retryable = kind in RETRYABLE_KINDS if retryable is None else retryable


def error_envelope(kind: str, message: str, *, retryable: bool | None = None) -> dict[str, object]:
    if retryable is None:
        retryable = kind in RETRYABLE_KINDS
    return {"ok": False, "error": {"kind": kind, "message": message, "retryable": retryable}}
