from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class PrivacyExportRequest(SQLModel, table=True):
    """数据导出工单：同步生成 JSON 导出包，24 小时内可下载。"""

    __tablename__ = "privacy_export_request"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    status: str = Field(default="ready", max_length=16)
    format_version: str = Field(default="1.0", max_length=16)
    payload: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=utcnow)
    expires_at: datetime


class PrivacyDeleteRequest(SQLModel, table=True):
    """账号注销工单：申请时立即匿名化，到期后由清理 CLI 硬删残留。"""

    __tablename__ = "privacy_delete_request"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    status: str = Field(default="processing", max_length=16)
    reason: str | None = Field(default=None, max_length=200)
    scheduled_at: datetime
    completed_at: datetime | None = None
    created_at: datetime = Field(default_factory=utcnow)
