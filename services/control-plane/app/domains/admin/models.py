"""管理台内容配置模型（P1-E1）：学校校历与学校审核策略（一校一条）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel

from app.core.security import utcnow


class SchoolCalendar(SQLModel, table=True):
    __tablename__ = "school_calendar"

    school_id: uuid.UUID = Field(foreign_key="school.id", primary_key=True)
    calendar_note: str = Field(default="", max_length=300)
    # 学期列表：[{name, startDate, endDate, firstWeekMonday}]（日期为 YYYY-MM-DD 字符串）
    terms: list[dict[str, str]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    # 假期日期：去重排序后的 YYYY-MM-DD 字符串列表
    holidays: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    updated_at: datetime = Field(default_factory=utcnow)
    updated_by: str | None = Field(default=None, max_length=64)


class SchoolModerationPolicy(SQLModel, table=True):
    __tablename__ = "school_moderation_policy"

    school_id: uuid.UUID = Field(foreign_key="school.id", primary_key=True)
    review_mode: str = Field(default="pre", max_length=16)
    sensitive_words: list[str] = Field(
        default_factory=list, sa_column=Column(JSON, nullable=False)
    )
    # 空表示跟随全局 CAMPUS_CP_POST_DAILY_LIMIT；0 表示不限
    post_daily_limit: int | None = Field(default=None)
    updated_at: datetime = Field(default_factory=utcnow)
    updated_by: str | None = Field(default=None, max_length=64)
