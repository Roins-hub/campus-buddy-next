"""本地脱敏审计：只记录动作、能力、结果、耗时；绝不记录正文、账号、密码或 Cookie。"""

from __future__ import annotations

import logging
from dataclasses import dataclass

logger = logging.getLogger("campus.connector.audit")


@dataclass(frozen=True)
class AuditEntry:
    action: str
    capability: str
    outcome: str
    duration_ms: int


class AuditLog:
    def __init__(self) -> None:
        self.entries: list[AuditEntry] = []

    def record(
        self,
        action: str,
        *,
        capability: str,
        ok: bool,
        error_kind: str | None = None,
        duration_ms: int = 0,
    ) -> None:
        entry = AuditEntry(
            action=action,
            capability=capability,
            outcome="ok" if ok else (error_kind or "error"),
            duration_ms=duration_ms,
        )
        self.entries.append(entry)
        logger.info(
            "audit action=%s capability=%s outcome=%s duration_ms=%s",
            entry.action,
            entry.capability,
            entry.outcome,
            entry.duration_ms,
        )
