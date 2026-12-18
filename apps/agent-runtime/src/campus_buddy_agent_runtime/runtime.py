"""单 Agent 工具循环与运行事件存储（会话仅本地内存；不落盘 L2 原文与 token 明文）。"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from .config import Settings
from .config import settings as default_settings
from .errors import AgentError
from .model_client import ByokModelClient, ControlPlaneModelClient, ModelClient, ModelToolCall
from .policy import (
    build_context,
    extract_citations,
    friendly_tool_title,
    summarize_arguments,
    summarize_tool_result,
    system_prompt,
)
from .schemas import RunCreateRequest
from .tools import ToolProvider, build_tool_provider, resolve_tools

logger = logging.getLogger("campus.agent.runtime")

MAX_RUNS_KEPT = 50


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@dataclass
class RunEvent:
    seq: int
    event: str
    data: dict[str, Any]


@dataclass
class RunState:
    run_id: str
    conversation_id: str
    auth_digest: str
    created_at: float = field(default_factory=time.monotonic)
    last_activity: float = field(default_factory=time.monotonic)
    events: list[RunEvent] = field(default_factory=list)
    seq: int = 0
    status: str = "running"
    cancel: threading.Event = field(default_factory=threading.Event)
    condition: threading.Condition = field(default_factory=threading.Condition)

    def append(self, event: str, data: dict[str, Any]) -> None:
        with self.condition:
            if self.status != "running":
                return
            self.seq += 1
            self.events.append(RunEvent(seq=self.seq, event=event, data=data))
            self.last_activity = time.monotonic()
            self.condition.notify_all()

    def finish(self, status: str, event: str, data: dict[str, Any]) -> bool:
        """写入终态事件；只生效一次（取消与执行线程可能竞争终态）。"""
        with self.condition:
            if self.status != "running":
                return False
            self.seq += 1
            self.events.append(RunEvent(seq=self.seq, event=event, data=data))
            self.status = status
            self.last_activity = time.monotonic()
            self.condition.notify_all()
            return True


class AgentRuntime:
    def __init__(
        self,
        current: Settings | None = None,
        *,
        now_provider: Callable[[], datetime] | None = None,
        model_client: ModelClient | None = None,
        tool_provider_factory: Callable[[RunCreateRequest], ToolProvider | None] | None = None,
    ) -> None:
        self.settings = current or default_settings
        self.now_provider = now_provider or datetime.now
        self.model_client: ModelClient = model_client or ControlPlaneModelClient(
            self.settings.control_plane_url, self.settings.request_timeout_seconds
        )
        self.tool_provider_factory = tool_provider_factory or (
            lambda request: build_tool_provider(request, self.settings)
        )
        self._history: dict[str, list[dict[str, Any]]] = {}
        self._runs: OrderedDict[str, RunState] = OrderedDict()
        self._lock = threading.Lock()

    # ---- run lifecycle ----

    def create_run(self, request: RunCreateRequest, token: str) -> RunState:
        run_id = str(request.run_id)
        with self._lock:
            if run_id in self._runs:
                raise AgentError("BAD_REQUEST", "runId 已存在，请使用新的 runId", retryable=False)
            self._prune_locked()
            state = RunState(
                run_id=run_id,
                conversation_id=request.conversation_id,
                auth_digest=token_digest(token),
            )
            self._runs[run_id] = state
        thread = threading.Thread(
            target=self._execute, args=(state, request, token), daemon=True
        )
        thread.start()
        return state

    def _prune_locked(self) -> None:
        if len(self._runs) < MAX_RUNS_KEPT:
            return
        for key in list(self._runs.keys()):
            if len(self._runs) < MAX_RUNS_KEPT:
                break
            if self._runs[key].status != "running":
                del self._runs[key]

    def get_run(self, run_id: str) -> RunState | None:
        with self._lock:
            return self._runs.get(run_id)

    def cancel(self, run_id: str) -> bool:
        state = self.get_run(run_id)
        if state is None:
            return False
        state.cancel.set()
        state.finish(
            "failed",
            "run.failed",
            {"kind": "CANCELLED", "message": "已取消本次回答", "retryable": True},
        )
        return True

    # ---- helpers ----

    def _resolve_model(self, token: str, school_id: str | None) -> str:
        if self.settings.ai_model:
            return self.settings.ai_model
        items = self.model_client.list_models(token, school_id)
        for item in items:
            if item.get("allowed") is True and item.get("id"):
                return str(item["id"])
        raise AgentError("NOT_CONFIGURED", "当前学校未开通助手模型", retryable=False)

    def _run_tool(
        self,
        request: RunCreateRequest,
        token: str,
        provider: ToolProvider | None,
        name: str,
        arguments: dict[str, Any],
        enabled_tools: list[str],
    ) -> dict[str, Any]:
        if name not in enabled_tools:
            return {
                "ok": False,
                "error": {
                    "kind": "UNSUPPORTED_CAPABILITY",
                    "message": "当前学校未开通该能力",
                    "retryable": False,
                },
            }
        if name == "knowledge_search":
            if not request.school_id:
                return {
                    "ok": False,
                    "error": {
                        "kind": "NOT_CONFIGURED",
                        "message": "尚未选择学校，无法检索校内制度",
                        "retryable": False,
                    },
                }
            query = str(arguments.get("query") or "").strip()
            if not query:
                return {
                    "ok": False,
                    "error": {
                        "kind": "BAD_REQUEST",
                        "message": "检索关键词不能为空",
                        "retryable": False,
                    },
                }
            raw_top_k = arguments.get("topK", arguments.get("top_k", 5))
            try:
                top_k = max(1, min(10, int(raw_top_k)))
            except (TypeError, ValueError):
                top_k = 5
            return self.model_client.knowledge_search(token, request.school_id, query[:500], top_k)
        if provider is None:
            return {
                "ok": False,
                "error": {
                    "kind": "NOT_CONFIGURED",
                    "message": "本地连接器不可用，请稍后重试",
                    "retryable": False,
                },
            }
        try:
            return provider.call(name, arguments)
        except AgentError as exc:
            return {
                "ok": False,
                "error": {"kind": exc.kind, "message": exc.message, "retryable": exc.retryable},
            }
        except Exception:  # noqa: BLE001 - 工具异常统一映射，不泄露细节
            logger.warning("tool provider failed tool=%s", name)
            return {
                "ok": False,
                "error": {
                    "kind": "UPSTREAM_DOWN",
                    "message": "本地连接器不可用，请稍后重试",
                    "retryable": True,
                },
            }

    def _append_history(self, conversation_id: str, user_text: str, answer: str) -> None:
        limit = max(2, self.settings.max_history_messages)
        history = self._history.setdefault(conversation_id, [])
        history.append({"role": "user", "content": user_text})
        history.append({"role": "assistant", "content": answer})
        if len(history) > limit:
            del history[: len(history) - limit]

    # ---- execution ----

    def _execute(self, state: RunState, request: RunCreateRequest, token: str) -> None:
        provider: ToolProvider | None = None
        try:
            state.append("run.started", {"conversationId": request.conversation_id})
            if request.reset_history:
                self._history.pop(request.conversation_id, None)
            context = build_context(self.now_provider())
            enabled_tools = resolve_tools(
                request.capabilities, has_school=bool(request.school_id)
            )
            history = list(self._history.get(request.conversation_id, []))
            messages: list[dict[str, Any]] = [
                {"role": "system", "content": system_prompt(context)},
                *history,
                {"role": "user", "content": request.text},
            ]
            model = (
                request.byok_model.model
                if request.byok_model is not None
                else self._resolve_model(token, request.school_id)
            )
            chat_client: ModelClient = (
                ByokModelClient(
                    request.byok_model.base_url,
                    request.byok_model.api_key,
                    request.byok_model.model,
                    self.settings.request_timeout_seconds,
                )
                if request.byok_model is not None
                else self.model_client
            )
            provider = self.tool_provider_factory(request)
            citations: dict[tuple[str, int], dict[str, Any]] = {}
            tool_call_count = 0

            for round_index in range(self.settings.max_tool_rounds + 1):
                if state.cancel.is_set():
                    state.finish(
                        "failed",
                        "run.failed",
                        {"kind": "CANCELLED", "message": "已取消本次回答", "retryable": True},
                    )
                    return
                payload: dict[str, Any] = {
                    "model": model,
                    "messages": messages,
                    "tools": enabled_tools,
                    "stream": True,
                }
                if request.school_id:
                    payload["schoolId"] = request.school_id
                answer_parts: list[str] = []
                tool_calls: list[ModelToolCall] = []
                for kind, value in chat_client.stream_chat(token, payload):
                    if state.cancel.is_set():
                        state.finish(
                            "failed",
                            "run.failed",
                            {"kind": "CANCELLED", "message": "已取消本次回答", "retryable": True},
                        )
                        return
                    if kind == "delta" and isinstance(value, str) and value:
                        answer_parts.append(value)
                        state.append("message.delta", {"delta": value})
                    elif kind == "tool_calls" and isinstance(value, list):
                        tool_calls = value
                if tool_calls and round_index >= self.settings.max_tool_rounds:
                    state.finish(
                        "failed",
                        "run.failed",
                        {
                            "kind": "INTERNAL",
                            "message": "本次查询步骤过多，请换一种问法重试",
                            "retryable": True,
                        },
                    )
                    return
                if not tool_calls:
                    final_content = "".join(answer_parts).strip()
                    if not final_content:
                        state.finish(
                            "failed",
                            "run.failed",
                            {
                                "kind": "UPSTREAM_DOWN",
                                "message": "模型没有返回有效回答，请稍后重试",
                                "retryable": True,
                            },
                        )
                        return
                    self._append_history(request.conversation_id, request.text, final_content)
                    state.finish(
                        "completed",
                        "run.completed",
                        {
                            "content": final_content,
                            "citations": list(citations.values()),
                            "toolCalls": tool_call_count,
                        },
                    )
                    return

                messages.append(
                    {
                        "role": "assistant",
                        "content": "".join(answer_parts),
                        "toolCalls": [
                            {
                                "id": call.id,
                                "type": "function",
                                "function": {"name": call.name, "arguments": call.arguments},
                            }
                            for call in tool_calls
                        ],
                    }
                )
                for call in tool_calls:
                    if state.cancel.is_set():
                        state.finish(
                            "failed",
                            "run.failed",
                            {"kind": "CANCELLED", "message": "已取消本次回答", "retryable": True},
                        )
                        return
                    title = friendly_tool_title(call.name)
                    arguments: dict[str, Any] = {}
                    try:
                        parsed_arguments = json.loads(call.arguments) if call.arguments else {}
                        if isinstance(parsed_arguments, dict):
                            arguments = parsed_arguments
                    except json.JSONDecodeError:
                        arguments = {}
                    state.append(
                        "tool.call",
                        {
                            "callId": call.id,
                            "tool": call.name,
                            "title": title,
                            "argsSummary": summarize_arguments(arguments),
                        },
                    )
                    envelope = self._run_tool(
                        request, token, provider, call.name, arguments, enabled_tools
                    )
                    tool_call_count += 1
                    if call.name == "knowledge_search":
                        for citation in extract_citations(envelope):
                            citations[(citation["docId"], int(citation.get("page") or 0))] = citation
                    result_data: dict[str, Any] = {
                        "callId": call.id,
                        "tool": call.name,
                        "title": title,
                        "ok": bool(envelope.get("ok")),
                        "summary": summarize_tool_result(call.name, envelope),
                    }
                    if not envelope.get("ok") and isinstance(envelope.get("error"), dict):
                        result_data["error"] = envelope["error"]
                    state.append("tool.result", result_data)
                    messages.append(
                        {
                            "role": "tool",
                            "toolCallId": call.id,
                            "content": json.dumps(
                                {
                                    "tool": call.name,
                                    "arguments": arguments,
                                    "result": envelope,
                                },
                                ensure_ascii=False,
                            ),
                        }
                    )
        except AgentError as exc:
            state.finish(
                "failed",
                "run.failed",
                {"kind": exc.kind, "message": exc.message, "retryable": exc.retryable},
            )
        except Exception:
            logger.exception("run failed run_id=%s", state.run_id)
            state.finish(
                "failed",
                "run.failed",
                {"kind": "INTERNAL", "message": "助手暂时不可用，请稍后重试", "retryable": True},
            )
        finally:
            if provider is not None:
                try:
                    provider.close()
                except Exception:  # noqa: BLE001
                    logger.debug("tool provider close failed")


_runtime: AgentRuntime | None = None
_runtime_lock = threading.Lock()


def get_runtime() -> AgentRuntime:
    global _runtime
    with _runtime_lock:
        if _runtime is None:
            _runtime = AgentRuntime()
        return _runtime


def reset_runtime() -> None:
    global _runtime
    with _runtime_lock:
        _runtime = None
