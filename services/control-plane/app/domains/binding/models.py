from __future__ import annotations

import uuid
from datetime import datetime

from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class CampusBinding(SQLModel, table=True):
    __tablename__ = "campus_binding"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    device_id: uuid.UUID = Field(foreign_key="device.id", index=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    adapter_id: str = Field(max_length=64)
    # 随机不透明标识，由连接器生成，不得由学号哈希/编码推导
    subject_ref: str = Field(max_length=64)
    masked_subject: str = Field(max_length=32)
    verified_at: datetime
    expires_at: datetime | None = None
    status: str = Field(default="active", max_length=16)
    created_at: datetime = Field(default_factory=utcnow)
    revoked_at: datetime | None = None
