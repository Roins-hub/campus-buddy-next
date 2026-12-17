from __future__ import annotations

import uuid
from typing import Literal

from pydantic import Field

from app.core.schemas import CamelModel


class ChatToolFunction(CamelModel):
    name: str = Field(max_length=64)
    arguments: str = Field(max_length=20000)


class ChatToolCall(CamelModel):
    id: str = Field(max_length=64)
    type: Literal["function"] = "function"
    function: ChatToolFunction


class ChatMessage(CamelModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = Field(max_length=20000)
    tool_call_id: str | None = None
    tool_calls: list[ChatToolCall] | None = None


class ChatRequest(CamelModel):
    model: str = Field(min_length=1, max_length=64)
    messages: list[ChatMessage] = Field(min_length=1, max_length=50)
    school_id: str | None = Field(default=None, max_length=64)
    conversation_id: uuid.UUID | None = None
    tools: list[str] | None = None
    stream: bool = True


class ModelOut(CamelModel):
    id: str
    provider: str
    context_window: int
    modalities: list[str] = Field(default_factory=lambda: ["text"])
    allowed: bool


class ModelListResponse(CamelModel):
    items: list[ModelOut]
