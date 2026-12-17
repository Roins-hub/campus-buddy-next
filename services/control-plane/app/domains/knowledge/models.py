from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class KnowledgeDoc(SQLModel, table=True):
    __tablename__ = "knowledge_doc"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    title: str = Field(max_length=200)
    source_url: str = Field(max_length=500)
    license: str = Field(default="", max_length=64)
    sha256: str = Field(max_length=64, index=True)
    status: str = Field(default="active", max_length=16)
    # P1-E1 管理台上传来源（seed=示例/CLI 种子；upload=管理台上传）
    source_type: str = Field(default="seed", max_length=16)
    filename: str | None = Field(default=None, max_length=120)
    content_type: str | None = Field(default=None, max_length=64)
    uploaded_by: str | None = Field(default=None, max_length=64)
    created_at: datetime = Field(default_factory=utcnow)


class KnowledgeChunk(SQLModel, table=True):
    __tablename__ = "knowledge_chunk"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    doc_id: uuid.UUID = Field(foreign_key="knowledge_doc.id", index=True)
    school_id: uuid.UUID = Field(foreign_key="school.id", index=True)
    chunk_index: int = Field(default=0)
    page: int | None = Field(default=None)
    section: str | None = Field(default=None, max_length=120)
    content: str = Field(max_length=4000)
    # 预留向量检索字段（BM25 第一版不写入；切换 embedding 模型时需重建索引并记录版本）
    embedding: list[float] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    created_at: datetime = Field(default_factory=utcnow)
