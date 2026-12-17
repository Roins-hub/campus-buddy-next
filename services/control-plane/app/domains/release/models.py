"""桌面发布通道模型（P1-E 发布硬化，见 ADR-0012）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import UniqueConstraint
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class DesktopRelease(SQLModel, table=True):
    __tablename__ = "desktop_release"
    __table_args__ = (
        UniqueConstraint(
            "platform", "arch", "channel", "version", name="uq_desktop_release_version"
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    platform: str = Field(max_length=16)
    arch: str = Field(max_length=16)
    channel: str = Field(default="stable", max_length=16)
    version: str = Field(max_length=32)
    download_url: str = Field(max_length=500)
    sha256: str = Field(max_length=64)
    signature: str = Field(max_length=512)
    size_bytes: int | None = Field(default=None)
    rollout_percent: int = Field(default=100)
    status: str = Field(default="active", max_length=16, index=True)
    release_notes: str | None = Field(default=None, max_length=500)
    published_by: str | None = Field(default=None, max_length=64)
    published_at: datetime = Field(default_factory=utcnow)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
