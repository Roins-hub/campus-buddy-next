"""控制面客户端：SSE 对话流解析、模型列表、知识库检索。

只转发脱敏后的对话消息；不持久化 access token，不写含正文的日志。
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from .config import settings
from .errors import AgentError


@dataclass
class ModelToolCall:
    id: str
    name: str
    arguments: str


class ModelClient(Protocol):
    def list_models(self, token: str, school_id: str | None) -> list[dict[str, Any]]: ...
    def stream_chat(self, token: str, payload: dict[str, Any]) -> Iterator[tuple[str, Any]]: ...
    def knowledge_search(
        self, token: str, school_id: str, query: str, top_k: int = 5
    ) -> dict[str, Any]: ...


def _error_envelope(kind: str, message: str, retryable: bool | None = None) -> dict[str, Any]:
    return {
        "ok": False,
        "error": {
            "kind": kind,
            "message": message,
            "retryable": (kind in {"UPSTREAM_DOWN", "RATE_LIMITED", "RATE_LIMITED_API", "INTERNAL"})
            if retryable is None
            else retryable,
        },
    }


def _wire_from_response(response: httpx.Response) -> AgentError:
    try:
        body = response.json()
    except ValueError:
        body = {}
    if isinstance(body, dict) and isinstance(body.get("kind"), str):
        return AgentError(
            str(body["kind"]),
            str(body.get("message") or "控制面请求失败"),
            retryable=bool(body.get("retryable", False)),
        )
    status = response.status_code
    if status == 401:
        return AgentError("UNAUTHORIZED", "登录已过期，请重新登录", retryable=False)
    if status == 403:
        return AgentError("FORBIDDEN", "没有权限执行该操作", retryable=False)
    if status == 429:
        return AgentError("RATE_LIMITED", "请求过于频繁，请稍后再试", retryable=True)
    if status >= 500:
        return AgentError("UPSTREAM_DOWN", "控制面暂时不可用，请稍后重试", retryable=True)
    return AgentError("BAD_REQUEST", "请求未被控制面接受", retryable=False)


class ControlPlaneModelClient:
    def __init__(self, base_url: str | None = None, timeout_seconds: float | None = None) -> None:
        self.base_url = (base_url or settings.control_plane_url).rstrip("/")
        self.timeout_seconds = timeout_seconds or settings.request_timeout_seconds

    def _headers(self, token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}", "Accept": "application/json"}

    def list_models(self, token: str, school_id: str | None) -> list[dict[str, Any]]:
        params = {"schoolId": school_id} if school_id else None
        try:
            with httpx.Client(timeout=self.timeout_seconds, trust_env=False) as client:
                response = client.get(
                    f"{self.base_url}/v1/ai/models",
                    headers=self._headers(token),
                    params=params,
                )
        except httpx.HTTPError as exc:
            raise AgentError("UPSTREAM_DOWN", "控制面暂时不可用，请稍后重试", retryable=True) from exc
        if response.status_code >= 400:
            raise _wire_from_response(response)
        body = response.json()
        items = body.get("items") if isinstance(body, dict) else []
        return [item for item in items if isinstance(item, dict)]

    def knowledge_search(
        self, token: str, school_id: str, query: str, top_k: int = 5
    ) -> dict[str, Any]:
        try:
            with httpx.Client(timeout=self.timeout_seconds, trust_env=False) as client:
                response = client.post(
                    f"{self.base_url}/v1/knowledge/search",
                    headers=self._headers(token),
                    json={"schoolId": school_id, "query": query, "topK": top_k},
                )
        except httpx.HTTPError:
            return _error_envelope("UPSTREAM_DOWN", "知识库暂时不可用，请稍后重试")
        if response.status_code >= 400:
            error = _wire_from_response(response)
            return _error_envelope(error.kind, error.message, error.retryable)
        body = response.json()
        return {"ok": True, "data": body}

    def stream_chat(self, token: str, payload: dict[str, Any]) -> Iterator[tuple[str, Any]]:
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "text/event-stream",
            "Content-Type": "application/json",
        }
        timeout = httpx.Timeout(self.timeout_seconds, read=self.timeout_seconds)
        tool_calls: dict[int, dict[str, str]] = {}
        try:
            with (
                httpx.Client(timeout=timeout, trust_env=False) as client,
                client.stream(
                    "POST", f"{self.base_url}/v1/ai/chat", headers=headers, json=payload
                ) as response,
            ):
                if response.status_code >= 400:
                    response.read()
                    raise _wire_from_response(response)
                for line in response.iter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    data_part = line[5:].strip()
                    if data_part == "[DONE]":
                        break
                    try:
                        event = json.loads(data_part)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(event, dict):
                        continue
                    if isinstance(event.get("error"), dict):
                        error = event["error"]
                        raise AgentError(
                            str(error.get("kind") or "UPSTREAM_DOWN"),
                            str(error.get("message") or "模型服务暂时不可用"),
                            retryable=bool(error.get("retryable", True)),
                        )
                    for choice in event.get("choices") or []:
                        delta = choice.get("delta") or {}
                        content = delta.get("content")
                        if isinstance(content, str) and content:
                            yield ("delta", content)
                        for call in delta.get("tool_calls") or []:
                            index = int(call.get("index", 0))
                            entry = tool_calls.setdefault(
                                index, {"id": "", "name": "", "arguments": ""}
                            )
                            if call.get("id"):
                                entry["id"] = str(call["id"])
                            function = call.get("function") or {}
                            if function.get("name"):
                                entry["name"] = str(function["name"])
                            if function.get("arguments"):
                                entry["arguments"] += str(function["arguments"])
        except httpx.HTTPError as exc:
            raise AgentError("UPSTREAM_DOWN", "控制面暂时不可用，请稍后重试", retryable=True) from exc

        if tool_calls:
            calls = [
                ModelToolCall(
                    id=entry["id"] or f"call_{index}",
                    name=entry["name"],
                    arguments=entry["arguments"],
                )
                for index, entry in sorted(tool_calls.items())
                if entry["name"]
            ]
            if calls:
                yield ("tool_calls", calls)


__all__ = ["ControlPlaneModelClient", "ModelClient", "ModelToolCall"]
