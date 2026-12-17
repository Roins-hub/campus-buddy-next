"""管理台内容配置接口的请求/响应模型（P1-E1，字段与 OpenAPI 0.5.0 对齐）。

覆盖：校历与学期（10-A2）、知识库文档上传（10-A3）、审核策略（10-A4）。
"""

from __future__ import annotations

import itertools
import uuid
from datetime import date
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.core.schemas import CamelModel, UtcDatetime
from app.domains.school.schemas import PageMeta

# ---------------------------------------------------------------------------
# 校历与学期（10-A2）
# ---------------------------------------------------------------------------
MAX_TERMS = 30
MAX_HOLIDAYS = 200


class SchoolTerm(CamelModel):
    name: str = Field(min_length=1, max_length=40)
    start_date: date
    end_date: date
    first_week_monday: date

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("学期名称不能为空")
        return stripped


class SchoolCalendarOut(CamelModel):
    school_id: uuid.UUID
    calendar_note: str
    terms: list[SchoolTerm] = Field(default_factory=list)
    holidays: list[date] = Field(default_factory=list)
    updated_at: UtcDatetime | None = None
    updated_by: str | None = None


class SchoolCalendarUpdateIn(CamelModel):
    calendar_note: str = Field(default="", max_length=300)
    terms: list[SchoolTerm] = Field(max_length=MAX_TERMS)
    holidays: list[date] = Field(max_length=MAX_HOLIDAYS)

    @field_validator("calendar_note")
    @classmethod
    def _clean_note(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def _validate_calendar(self) -> SchoolCalendarUpdateIn:
        names: set[str] = set()
        for term in self.terms:
            if term.name in names:
                raise ValueError(f"学期名称重复：{term.name}")
            names.add(term.name)
            if term.start_date > term.end_date:
                raise ValueError(f"学期「{term.name}」开始日期不能晚于结束日期")
            if term.first_week_monday > term.end_date:
                raise ValueError(f"学期「{term.name}」第 1 周周一不能晚于学期结束日期")
        ordered = sorted(self.terms, key=lambda term: term.start_date)
        for previous, current in itertools.pairwise(ordered):
            if current.start_date <= previous.end_date:
                raise ValueError("学期日期区间不能重叠")
        # 假期去重并排序（输出与存储保持一致）
        self.holidays = sorted(set(self.holidays))
        return self


# ---------------------------------------------------------------------------
# 知识库文档上传（10-A3）
# ---------------------------------------------------------------------------
class KnowledgeDocUploadIn(CamelModel):
    title: str = Field(min_length=1, max_length=200)
    filename: str = Field(min_length=1, max_length=120)
    content_base64: str = Field(min_length=1, max_length=3_000_000)
    source_url: str | None = Field(default=None, max_length=500)
    license: str | None = Field(default=None, max_length=64)

    @field_validator("title", "filename")
    @classmethod
    def _clean_required(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("必填项不能为空")
        return stripped

    @field_validator("source_url", "license")
    @classmethod
    def _clean_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class KnowledgeDocSummaryOut(CamelModel):
    id: uuid.UUID
    title: str
    source_url: str
    filename: str | None = None
    content_type: str | None = None
    status: str
    chunk_count: int
    created_at: UtcDatetime


class KnowledgeDocListOut(CamelModel):
    items: list[KnowledgeDocSummaryOut]
    page: PageMeta


# ---------------------------------------------------------------------------
# 学校审核策略（10-A4）
# ---------------------------------------------------------------------------
ReviewMode = Literal["pre", "post"]
MAX_SENSITIVE_WORDS = 200
MAX_SENSITIVE_WORD_LENGTH = 24


class SchoolModerationPolicyOut(CamelModel):
    school_id: uuid.UUID
    review_mode: ReviewMode
    sensitive_words: list[str] = Field(default_factory=list)
    post_daily_limit: int | None = None
    effective_post_daily_limit: int
    updated_at: UtcDatetime | None = None
    updated_by: str | None = None


class SchoolModerationPolicyUpdateIn(CamelModel):
    review_mode: ReviewMode
    sensitive_words: list[str]
    post_daily_limit: int | None = Field(default=None, ge=0, le=100)

    @field_validator("sensitive_words")
    @classmethod
    def _normalize_words(cls, value: list[str]) -> list[str]:
        result: list[str] = []
        for raw in value:
            word = raw.strip()
            if not word:
                raise ValueError("敏感词不能为空")
            if len(word) > MAX_SENSITIVE_WORD_LENGTH:
                raise ValueError(f"敏感词最长 {MAX_SENSITIVE_WORD_LENGTH} 个字符")
            if word not in result:
                result.append(word)
        if len(result) > MAX_SENSITIVE_WORDS:
            raise ValueError(f"敏感词最多 {MAX_SENSITIVE_WORDS} 个")
        return result
