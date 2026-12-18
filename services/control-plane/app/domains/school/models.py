from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class School(SQLModel, table=True):
    __tablename__ = "school"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    slug: str = Field(max_length=63, unique=True, index=True)
    name: str = Field(max_length=80)
    short_name: str = Field(max_length=24)
    city: str | None = Field(default=None, max_length=40)
    domains: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    status: str = Field(default="draft", max_length=16)
    # 学校来源：platform=平台预置/管理台创建；user=用户自建（P1-G，见 ADR-0014）
    source: str = Field(default="platform", max_length=16)
    policy: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class Campus(SQLModel, table=True):
    __tablename__ = "campus"

    school_id: uuid.UUID = Field(foreign_key="school.id", primary_key=True)
    id: str = Field(primary_key=True, max_length=32)
    name: str = Field(max_length=40)
    code: str | None = Field(default=None, max_length=16)
    timezone: str | None = Field(default=None, max_length=64)


class SchoolProfile(SQLModel, table=True):
    __tablename__ = "school_profile"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    version: str = Field(max_length=32)
    min_client: str = Field(max_length=32)
    capabilities: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    signature_required: bool = Field(default=True)
    download_url: str | None = Field(default=None, max_length=500)
    # 用户自助适配器配置（camelCase，与契约 SchoolSelfAdapterConfig 一致）；NULL 表示未配置（P1-G）
    adapter_config: dict[str, Any] | None = Field(
        default=None, sa_column=Column(JSON, nullable=True)
    )
    published_at: datetime = Field(default_factory=utcnow)
    created_at: datetime = Field(default_factory=utcnow)


class SchoolMaintainer(SQLModel, table=True):
    """学校维护者关系（P1-G）：用户自建学校的创建者自动成为 owner。"""

    __tablename__ = "school_maintainer"

    school_id: uuid.UUID = Field(foreign_key="school.id", primary_key=True)
    user_id: uuid.UUID = Field(foreign_key="app_user.id", primary_key=True, index=True)
    role: str = Field(default="owner", max_length=16)
    created_at: datetime = Field(default_factory=utcnow)


class ConnectorRelease(SQLModel, table=True):
    __tablename__ = "connector_release"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    # 为空表示全局 release；按学校发布时填写 school.id
    school_id: uuid.UUID | None = Field(default=None, foreign_key="school.id", index=True)
    version: str = Field(max_length=32)
    platform: str = Field(max_length=16)
    arch: str = Field(max_length=16)
    url: str = Field(max_length=500)
    sha256: str = Field(max_length=64)
    size_bytes: int
    channel: str = Field(default="stable", max_length=16)
    min_client: str = Field(max_length=32)
    published_at: datetime = Field(default_factory=utcnow)
    created_at: datetime = Field(default_factory=utcnow)
