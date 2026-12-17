"""统一错误类型（kind 对齐 packages/contracts/errors/error-codes.yaml）。"""

from __future__ import annotations

RETRYABLE_KINDS = {"UPSTREAM_DOWN", "RATE_LIMITED", "RATE_LIMITED_API", "INTERNAL"}

_KIND_STATUS = {
    "BAD_REQUEST": 400,
    "UNAUTHORIZED": 401,
    "FORBIDDEN": 403,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "VALIDATION_FAILED": 422,
    "RATE_LIMITED": 429,
    "RATE_LIMITED_API": 429,
    "INTERNAL": 500,
    "UPSTREAM_DOWN": 502,
}


class AgentError(Exception):
    def __init__(
        self,
        kind: str,
        message: str,
        *,
        retryable: bool | None = None,
        status_code: int | None = None,
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.retryable = kind in RETRYABLE_KINDS if retryable is None else retryable
        self.status_code = status_code or _KIND_STATUS.get(kind, 500)
