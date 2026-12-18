from __future__ import annotations

import uuid
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ToolBridge(CamelModel):
    url: str = Field(min_length=8, max_length=2048)
    token: str = Field(min_length=16, max_length=256)


class ByokModel(CamelModel):
    """桌面端 BYOK 自定义模型配置（仅本次运行通过本机回环传入，不落盘、不写日志）。"""

    base_url: str = Field(min_length=8, max_length=2048)
    api_key: str = Field(default="", max_length=512)
    model: str = Field(min_length=1, max_length=128)

    @field_validator("base_url")
    @classmethod
    def _check_base_url(cls, value: str) -> str:
        stripped = value.strip().rstrip("/")
        parsed = urlparse(stripped)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("模型 Base URL 必须为 http/https 地址")
        if parsed.username or parsed.password:
            raise ValueError("模型 Base URL 不能包含用户名或密码")
        if parsed.query or parsed.fragment:
            raise ValueError("模型 Base URL 不能包含查询参数或片段")
        return stripped.removesuffix("/chat/completions")

    @field_validator("model")
    @classmethod
    def _check_model(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("模型名称不能为空")
        return stripped

    @field_validator("api_key")
    @classmethod
    def _clean_api_key(cls, value: str) -> str:
        return value.strip()


class RunCreateRequest(CamelModel):
    run_id: uuid.UUID
    conversation_id: str = Field(min_length=8, max_length=64)
    text: str = Field(min_length=1, max_length=4000)
    school_id: str | None = Field(default=None, max_length=64)
    school_slug: str | None = Field(default=None, max_length=64)
    capabilities: list[str] | None = None
    tool_bridge: ToolBridge | None = None
    reset_history: bool = False
    byok_model: ByokModel | None = None


class RunAccepted(CamelModel):
    run_id: uuid.UUID
    conversation_id: str
    status: str = "running"


class RunEventPayload(CamelModel):
    run_id: uuid.UUID
    seq: int
    event: str
    data: dict[str, object]


class RunCancelResponse(CamelModel):
    ok: bool


class RuntimeInfo(CamelModel):
    name: str
    version: str
    engine: str
    agents: list[str]
