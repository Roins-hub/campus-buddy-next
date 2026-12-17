from __future__ import annotations

import uuid

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ToolBridge(CamelModel):
    url: str = Field(min_length=8, max_length=2048)
    token: str = Field(min_length=16, max_length=256)


class RunCreateRequest(CamelModel):
    run_id: uuid.UUID
    conversation_id: str = Field(min_length=8, max_length=64)
    text: str = Field(min_length=1, max_length=4000)
    school_id: str | None = Field(default=None, max_length=64)
    school_slug: str | None = Field(default=None, max_length=64)
    capabilities: list[str] | None = None
    tool_bridge: ToolBridge | None = None
    reset_history: bool = False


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
