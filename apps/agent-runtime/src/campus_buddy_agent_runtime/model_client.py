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


BYOK_TOOL_SPECS: dict[str, dict[str, Any]] = {
    "knowledge_search": {
        "name": "knowledge_search",
        "description": "检索当前学校的制度、通知与办事指南，回答规章/办事类问题必须调用并注明出处",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "topK": {"type": "integer", "minimum": 1, "maximum": 10},
            },
            "required": ["query"],
        },
    },
    "academic_get_calendar": {
        "name": "academic_get_calendar",
        "description": "查询学校校历、日期、星期、学期与教学周",
        "parameters": {
            "type": "object",
            "properties": {"date": {"type": "string"}},
        },
    },
    "academic_get_schedule": {
        "name": "academic_get_schedule",
        "description": "查询本人课表（今天/明天/本周/下周或指定周次）",
        "parameters": {
            "type": "object",
            "properties": {
                "day": {
                    "type": "string",
                    "enum": ["today", "tomorrow", "this_week", "next_week"],
                },
                "weekday": {"type": "integer", "minimum": 1, "maximum": 7},
                "week": {"type": "integer", "minimum": 1, "maximum": 30},
            },
        },
    },
    "academic_get_grades": {
        "name": "academic_get_grades",
        "description": "查询本人成绩与学分加权绩点（以教务处为准）",
        "parameters": {"type": "object", "properties": {}},
    },
    "academic_get_exams": {
        "name": "academic_get_exams",
        "description": "查询本人考试安排（时间、考场、座位号）",
        "parameters": {"type": "object", "properties": {}},
    },
}


class ByokModelClient:
    """BYOK：本机直连用户自定义的 OpenAI 兼容模型服务（/chat/completions）。

    - 仅把本轮脱敏后的消息、工具定义与模型名发往用户配置的 Base URL；
    - API Key 只在请求头使用，不写日志、不出现在错误消息或事件中；
    - 知识库检索仍可复用控制面（由 runtime 持有原 model_client 处理 knowledge_search）。
    """

    def __init__(self, base_url: str, api_key: str, model: str, timeout_seconds: float = 60.0) -> None:
        base = base_url.strip().rstrip("/")
        base = base.removesuffix("/chat/completions")
        self.endpoint = f"{base}/chat/completions"
        self.api_key = api_key.strip()
        self.model = model.strip()
        self.timeout_seconds = timeout_seconds

    def list_models(self, token: str, school_id: str | None) -> list[dict[str, Any]]:
        return [{"id": self.model, "allowed": True}]

    def knowledge_search(
        self, token: str, school_id: str, query: str, top_k: int = 5
    ) -> dict[str, Any]:
        return _error_envelope("NOT_CONFIGURED", "当前自定义模型模式未启用知识库检索", retryable=False)

    @staticmethod
    def _convert_messages(messages: list[Any]) -> list[dict[str, Any]]:
        converted: list[dict[str, Any]] = []
        for raw in messages:
            if not isinstance(raw, dict):
                continue
            role = str(raw.get("role") or "")
            if role not in {"system", "user", "assistant", "tool"}:
                continue
            content = raw.get("content")
            item: dict[str, Any] = {
                "role": role,
                "content": content if isinstance(content, str) else "",
            }
            tool_call_id = raw.get("toolCallId") or raw.get("tool_call_id")
            if isinstance(tool_call_id, str) and tool_call_id:
                item["tool_call_id"] = tool_call_id
            tool_calls = raw.get("toolCalls") or raw.get("tool_calls")
            if isinstance(tool_calls, list) and tool_calls:
                converted_calls: list[dict[str, Any]] = []
                for call in tool_calls:
                    if not isinstance(call, dict):
                        continue
                    function = call.get("function")
                    if not isinstance(function, dict):
                        continue
                    converted_calls.append(
                        {
                            "id": str(call.get("id") or ""),
                            "type": str(call.get("type") or "function"),
                            "function": {
                                "name": str(function.get("name") or ""),
                                "arguments": str(function.get("arguments") or ""),
                            },
                        }
                    )
                if converted_calls:
                    item["tool_calls"] = converted_calls
            converted.append(item)
        return converted

    def build_payload(self, payload: dict[str, Any]) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": self._convert_messages(payload.get("messages") or []),
            "stream": True,
        }
        tool_defs = [
            {"type": "function", "function": BYOK_TOOL_SPECS[name]}
            for name in (payload.get("tools") or [])
            if isinstance(name, str) and name in BYOK_TOOL_SPECS
        ]
        if tool_defs:
            body["tools"] = tool_defs
        return body

    def _http_error(self, status: int) -> AgentError:
        if status in {401, 403}:
            return AgentError(
                "MODEL_AUTH_FAILED", "自定义模型服务认证失败，请检查 API Key", retryable=False
            )
        if status in {400, 404, 422}:
            return AgentError(
                "MODEL_CONFIG_INVALID",
                f"自定义模型服务拒绝请求（HTTP {status}），请检查 Base URL 与模型名称",
                retryable=False,
            )
        if status == 429:
            return AgentError("RATE_LIMITED", "自定义模型服务限流，请稍后重试", retryable=True)
        return AgentError(
            "MODEL_UNAVAILABLE", f"自定义模型服务暂时不可用（HTTP {status}）", retryable=True
        )

    def _parse_json_response(self, body: Any) -> tuple[list[tuple[str, Any]], list[ModelToolCall]]:
        deltas: list[tuple[str, Any]] = []
        calls: list[ModelToolCall] = []
        if not isinstance(body, dict):
            return deltas, calls
        for choice in body.get("choices") or []:
            if not isinstance(choice, dict):
                continue
            message = choice.get("message") or {}
            content = message.get("content") if isinstance(message, dict) else None
            if isinstance(content, str) and content:
                deltas.append(("delta", content))
            for index, call in enumerate(
                (message.get("tool_calls") or []) if isinstance(message, dict) else []
            ):
                if not isinstance(call, dict):
                    continue
                function = call.get("function") or {}
                if isinstance(function, dict) and function.get("name"):
                    calls.append(
                        ModelToolCall(
                            id=str(call.get("id") or f"call_{index}"),
                            name=str(function["name"]),
                            arguments=str(function.get("arguments") or ""),
                        )
                    )
        return deltas, calls

    def stream_chat(self, token: str, payload: dict[str, Any]) -> Iterator[tuple[str, Any]]:
        headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        timeout = httpx.Timeout(
            self.timeout_seconds,
            connect=min(10.0, self.timeout_seconds),
            read=max(self.timeout_seconds, 90.0),
        )
        tool_calls: dict[int, dict[str, str]] = {}
        try:
            with (
                httpx.Client(timeout=timeout, trust_env=False) as client,
                client.stream(
                    "POST",
                    self.endpoint,
                    headers=headers,
                    json=self.build_payload(payload),
                ) as response,
            ):
                if response.status_code >= 400:
                    response.read()
                    raise self._http_error(response.status_code)
                content_type = response.headers.get("content-type", "")
                if "application/json" in content_type and "text/event-stream" not in content_type:
                    response.read()
                    deltas, calls = self._parse_json_response(response.json())
                    yield from deltas
                    if calls:
                        yield ("tool_calls", calls)
                    return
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
                            "MODEL_UNAVAILABLE",
                            str(error.get("message") or "自定义模型服务返回错误")[:200],
                            retryable=True,
                        )
                    for choice in event.get("choices") or []:
                        if not isinstance(choice, dict):
                            continue
                        delta = choice.get("delta") or {}
                        content = delta.get("content") if isinstance(delta, dict) else None
                        if isinstance(content, str) and content:
                            yield ("delta", content)
                        for call in (
                            (delta.get("tool_calls") or []) if isinstance(delta, dict) else []
                        ):
                            if not isinstance(call, dict):
                                continue
                            index = int(call.get("index", 0))
                            entry = tool_calls.setdefault(
                                index, {"id": "", "name": "", "arguments": ""}
                            )
                            if call.get("id"):
                                entry["id"] = str(call["id"])
                            function = call.get("function") or {}
                            if isinstance(function, dict):
                                if function.get("name"):
                                    entry["name"] = str(function["name"])
                                if function.get("arguments"):
                                    entry["arguments"] += str(function["arguments"])
        except AgentError:
            raise
        except httpx.TimeoutException as exc:
            raise AgentError(
                "MODEL_UNAVAILABLE", "自定义模型服务响应超时，请检查 Base URL 与网络", retryable=True
            ) from exc
        except httpx.HTTPError as exc:
            raise AgentError(
                "MODEL_UNAVAILABLE", "无法连接自定义模型服务，请检查 Base URL 与网络", retryable=True
            ) from exc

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


__all__ = ["ByokModelClient", "ControlPlaneModelClient", "ModelClient", "ModelToolCall"]
