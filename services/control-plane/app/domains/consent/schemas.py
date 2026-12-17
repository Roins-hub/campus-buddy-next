from __future__ import annotations

import uuid

from pydantic import Field

from app.core.schemas import CamelModel, UtcDatetime


class ConsentUpsert(CamelModel):
    purpose: str = Field(min_length=1, max_length=64)
    policy_version: str = Field(min_length=1, max_length=32)
    granted: bool


class ConsentOut(CamelModel):
    id: uuid.UUID
    purpose: str
    policy_version: str
    granted: bool
    granted_at: UtcDatetime | None = None
    revoked_at: UtcDatetime | None = None


class ConsentListResponse(CamelModel):
    items: list[ConsentOut]
