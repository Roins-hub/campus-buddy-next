from __future__ import annotations

import uuid
from datetime import datetime

from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class AiUsage(SQLModel, table=True):
    """模型用量计量：只记录 token/模型/延迟/用途，绝不保存 prompt/response 正文。"""

    __tablename__ = "ai_usage"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", index=True)
    device_id: uuid.UUID = Field(foreign_key="device.id", index=True)
    school_id: uuid.UUID | None = Field(default=None, foreign_key="school.id", index=True)
    model: str = Field(max_length=64)
    tokens_in: int = Field(default=0)
    tokens_out: int = Field(default=0)
    purpose: str = Field(default="chat", max_length=32)
    latency_ms: int = Field(default=0)
    created_at: datetime = Field(default_factory=utcnow)
