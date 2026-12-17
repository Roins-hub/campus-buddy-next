"""组件测试：策略/提示词、工具解析、toolBridge HTTP、MCP stdio、控制面 SSE 客户端。"""

from __future__ import annotations

import json
import socket
import sys
import threading
from collections.abc import Generator
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from typing import Any, ClassVar

import pytest

from campus_buddy_agent_runtime.errors import AgentError
from campus_buddy_agent_runtime.model_client import ControlPlaneModelClient, ModelToolCall
from campus_buddy_agent_runtime.policy import (
    build_context,
    extract_citations,
    friendly_tool_title,
    redact_text,
    summarize_arguments,
    summarize_tool_result,
    system_prompt,
)
from campus_buddy_agent_runtime.tools import (
    ALLOWED_CAMPUS_TOOLS,
    HttpToolBridgeProvider,
    McpStdioToolProvider,
    resolve_tools,
)


def _unused_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


# ---------------------------------------------------------------------------
# 策略与提示词
# ---------------------------------------------------------------------------


def test_build_context_and_tomorrow_rollover() -> None:
    context = build_context(datetime(2026, 12, 17, 10, 30))
    assert context == {
        "date": "2026-12-17",
        "weekday": 4,
        "weekdayName": "周四",
        "hour": 10,
        "tomorrowDate": "2026-12-18",
        "tomorrowWeekdayName": "周五",
    }
    rollover = build_context(datetime(2026, 12, 31, 23, 59))
    assert rollover["tomorrowDate"] == "2027-01-01"
    assert rollover["tomorrowWeekdayName"] == "周五"


def test_system_prompt_embeds_rules_and_current_context() -> None:
    context = build_context(datetime(2026, 12, 17, 10, 0))
    prompt = system_prompt(context)
    assert "CURRENT_CONTEXT: " in prompt
    assert '"date": "2026-12-17"' in prompt
    assert "knowledge_search" in prompt
    assert "绑定" in prompt
    assert "不得声称已代为提交" in prompt
    assert "不提及工具英文名" in prompt
    assert "绝不向用户索要密码" in prompt


def test_friendly_tool_titles_are_chinese_without_internal_names() -> None:
    for name in [*ALLOWED_CAMPUS_TOOLS, "knowledge_search"]:
        title = friendly_tool_title(name)
        assert title
        assert "_" not in title
        assert name not in title
        assert all(ord(char) > 127 or char == " " for char in title)
    assert friendly_tool_title("unknown_tool") == "校园数据查询"


def test_summarize_arguments_strips_sensitive_keys_and_truncates() -> None:
    summary = summarize_arguments(
        {"query": "补考", "password": "123", "accessToken": "x", "cookie": "y", "verifyCode": "z"}
    )
    assert json.loads(summary) == {"query": "补考"}
    long_summary = summarize_arguments({"query": "长" * 200})
    assert len(long_summary) == 120
    assert long_summary.endswith("…")


def test_summarize_tool_result_formats_known_tools_and_errors() -> None:
    assert summarize_tool_result("knowledge_search", {"ok": True, "data": {"chunks": [{}, {}]}}) == (
        "命中 2 条相关条款"
    )
    assert summarize_tool_result("academic_get_schedule", {"ok": True, "data": {"courses": [{}]}}) == (
        "返回 1 门课程"
    )
    assert summarize_tool_result(
        "academic_get_grades", {"ok": True, "data": {"items": [{}, {}, {}], "weightedGpa": 3.62}}
    ) == "返回 3 条成绩，学分加权绩点 3.62"
    assert summarize_tool_result("academic_get_exams", {"ok": True, "data": {"items": []}}) == (
        "返回 0 场考试"
    )
    assert summarize_tool_result(
        "academic_get_calendar",
        {"ok": True, "data": {"date": "2026-12-17", "teachingWeek": 16}},
    ) == "2026-12-17 · 第 16 教学周"
    assert summarize_tool_result(
        "academic_get_schedule",
        {"ok": False, "error": {"kind": "AUTH_REQUIRED", "message": "未绑定", "retryable": False}},
    ) == "查询失败（AUTH_REQUIRED）"


def test_extract_citations_dedupes_and_skips_incomplete_entries() -> None:
    envelope = {
        "ok": True,
        "data": {
            "chunks": [
                {
                    "docId": "doc-1",
                    "docTitle": "补考申请指南",
                    "page": 1,
                    "sourceUrl": "https://www.example.edu.cn/rules/makeup-exam",
                    "snippet": "s" * 400,
                },
                {
                    "docId": "doc-1",
                    "docTitle": "补考申请指南",
                    "page": 1,
                    "sourceUrl": "https://www.example.edu.cn/rules/makeup-exam",
                    "snippet": "重复",
                },
                {"docId": "doc-1", "docTitle": "补考申请指南", "page": 2, "sourceUrl": "https://a"},
                {"docId": "doc-2", "docTitle": "无来源", "page": 1},
                {"docId": "", "docTitle": "x", "sourceUrl": "https://a"},
            ]
        },
    }
    citations = extract_citations(envelope)
    assert len(citations) == 2
    assert citations[0]["page"] == 1
    assert len(citations[0]["snippet"]) == 300
    assert citations[1]["page"] == 2
    assert "snippet" not in citations[1]
    assert extract_citations({"ok": False, "data": {"chunks": [{"docId": "x"}]}}) == []


def test_redact_text_masks_long_digit_runs() -> None:
    assert redact_text("学号 20261234567 已登录") == "学号 *** 已登录"
    assert redact_text("第 16 周") == "第 16 周"


# ---------------------------------------------------------------------------
# 工具解析
# ---------------------------------------------------------------------------


def test_resolve_tools_respects_capabilities_and_school() -> None:
    assert resolve_tools(None, has_school=False) == [
        "academic_get_calendar",
        "academic_get_schedule",
        "academic_get_grades",
        "academic_get_exams",
    ]
    assert resolve_tools(None, has_school=True) == [
        "academic_get_calendar",
        "academic_get_schedule",
        "academic_get_grades",
        "academic_get_exams",
        "knowledge_search",
    ]
    assert resolve_tools(["academic.schedule"], has_school=True) == [
        "academic_get_schedule",
        "knowledge_search",
    ]
    assert resolve_tools(["academic.schedule"], has_school=False) == ["academic_get_schedule"]
    assert resolve_tools([], has_school=False) == []


# ---------------------------------------------------------------------------
# toolBridge（桌面主进程回环 HTTP）
# ---------------------------------------------------------------------------


def test_http_tool_bridge_provider_whitelists_and_authenticates() -> None:
    calls: list[dict[str, Any]] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return None

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            calls.append({"auth": self.headers.get("Authorization"), "body": body})
            if body["arguments"].get("fail"):
                self.send_response(500)
                self.end_headers()
                return
            payload = json.dumps({"ok": True, "data": {"courses": []}}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/tools/call"
    provider = HttpToolBridgeProvider(url, "bridge-token-0123456789")
    try:
        ok = provider.call("academic_get_schedule", {"day": "tomorrow"})
        assert ok == {"ok": True, "data": {"courses": []}}
        assert calls == [
            {
                "auth": "Bearer bridge-token-0123456789",
                "body": {"name": "academic_get_schedule", "arguments": {"day": "tomorrow"}},
            }
        ]

        rejected = provider.call("community_list_posts", {})
        assert rejected["ok"] is False
        assert rejected["error"]["kind"] == "UNSUPPORTED_CAPABILITY"
        assert len(calls) == 1

        failed = provider.call("academic_get_exams", {"fail": True})
        assert failed["ok"] is False
        assert failed["error"]["kind"] == "UPSTREAM_DOWN"
        provider.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_http_tool_bridge_provider_maps_connection_failure() -> None:
    provider = HttpToolBridgeProvider(
        f"http://127.0.0.1:{_unused_port()}/tools/call",
        "bridge-token-0123456789",
        timeout_seconds=1.0,
    )
    envelope = provider.call("academic_get_calendar", {})
    assert envelope["ok"] is False
    assert envelope["error"]["kind"] == "UPSTREAM_DOWN"
    assert envelope["error"]["retryable"] is True


# ---------------------------------------------------------------------------
# MCP stdio（独立运行/测试用）
# ---------------------------------------------------------------------------


def test_mcp_stdio_provider_calls_whitelisted_tools_and_recovers_after_crash() -> None:
    script = Path(__file__).resolve().parent / "fake_mcp_server.py"
    provider = McpStdioToolProvider([sys.executable, str(script)], timeout_seconds=15)
    try:
        ok = provider.call("academic_get_schedule", {"day": "tomorrow"})
        assert ok["ok"] is True
        assert ok["data"]["courses"][0]["name"] == "高等数学"

        rejected = provider.call("auth_bind", {})
        assert rejected["ok"] is False
        assert rejected["error"]["kind"] == "UNSUPPORTED_CAPABILITY"

        crashed = provider.call("academic_get_exams", {"crash": True})
        assert crashed["ok"] is False
        assert crashed["error"]["kind"] == "UPSTREAM_DOWN"

        restarted = provider.call("academic_get_exams", {})
        assert restarted == {"ok": True, "data": {"items": []}}
    finally:
        provider.close()


# ---------------------------------------------------------------------------
# 控制面客户端（模型列表 / 知识检索 / SSE 对话流）
# ---------------------------------------------------------------------------


def _sse_chunk(delta: dict[str, Any], finish_reason: str | None = None) -> str:
    body = {"choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}]}
    return f"data: {json.dumps(body, ensure_ascii=False)}\n\n"


class _FakeControlPlaneHandler(BaseHTTPRequestHandler):
    requests: ClassVar[list[dict[str, Any]]] = []

    def log_message(self, format: str, *args: Any) -> None:
        return None

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _problem(self, status: int, kind: str, message: str, retryable: bool = False) -> None:
        self._send_json(
            status,
            {
                "code": kind,
                "kind": kind,
                "message": message,
                "retryable": retryable,
                "traceId": "trace-test",
            },
        )

    def do_GET(self) -> None:
        self.requests.append(
            {"method": "GET", "path": self.path, "auth": self.headers.get("Authorization")}
        )
        if not self.path.startswith("/v1/ai/models"):
            self._problem(404, "NOT_FOUND", "接口不存在")
            return
        if self.headers.get("Authorization") == "Bearer bad-token":
            self._problem(401, "UNAUTHORIZED", "未认证或登录已过期")
            return
        self._send_json(
            200,
            {
                "items": [
                    {
                        "id": "campus-mock-1",
                        "provider": "mock",
                        "contextWindow": 8192,
                        "modalities": ["text"],
                        "allowed": True,
                    }
                ]
            },
        )

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        self.requests.append(
            {
                "method": "POST",
                "path": self.path,
                "auth": self.headers.get("Authorization"),
                "body": body,
            }
        )
        if self.path == "/v1/knowledge/search":
            if body.get("schoolId") == "bad-school":
                self._problem(403, "FORBIDDEN", "当前学校未开通知识库检索")
                return
            self._send_json(
                200,
                {
                    "chunks": [
                        {
                            "docId": "doc-1",
                            "docTitle": "补考申请指南",
                            "page": 1,
                            "snippet": "摘录",
                            "sourceUrl": "https://www.example.edu.cn/rules/makeup-exam",
                            "score": 0.9,
                        }
                    ],
                    "tookMs": 2,
                },
            )
            return
        if self.path != "/v1/ai/chat":
            self._problem(404, "NOT_FOUND", "接口不存在")
            return
        model = body.get("model")
        if model == "limited":
            self._problem(429, "RATE_LIMITED_API", "对话请求过于频繁，请稍后再试", True)
            return
        if model == "errorframe":
            frames = [
                (
                    'data: {"error":{"kind":"UPSTREAM_DOWN","message":"模型服务暂时不可用",'
                    '"retryable":true}}\n\n'
                ),
                "data: [DONE]\n\n",
            ]
        else:
            frames = [
                _sse_chunk({"role": "assistant", "content": "你"}),
                _sse_chunk({"content": "好"}),
                _sse_chunk(
                    {
                        "tool_calls": [
                            {
                                "index": 0,
                                "id": "call_1",
                                "type": "function",
                                "function": {
                                    "name": "knowledge_search",
                                    "arguments": '{"query":',
                                },
                            }
                        ]
                    }
                ),
                _sse_chunk({"tool_calls": [{"index": 0, "function": {"arguments": '"补考"}'}}]}),
                _sse_chunk({}, finish_reason="tool_calls"),
                "data: [DONE]\n\n",
            ]
        payload = "".join(frames).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


@pytest.fixture
def cp_server() -> Generator[SimpleNamespace, None, None]:
    _FakeControlPlaneHandler.requests = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), _FakeControlPlaneHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield SimpleNamespace(
            url=f"http://127.0.0.1:{server.server_port}",
            requests=_FakeControlPlaneHandler.requests,
        )
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_control_plane_client_models_and_knowledge_search(cp_server: SimpleNamespace) -> None:
    client = ControlPlaneModelClient(cp_server.url, timeout_seconds=5)
    items = client.list_models("token-abc", "school-1")
    assert items[0]["id"] == "campus-mock-1"
    assert cp_server.requests[-1]["path"] == "/v1/ai/models?schoolId=school-1"
    assert cp_server.requests[-1]["auth"] == "Bearer token-abc"

    envelope = client.knowledge_search("token-abc", "school-1", "补考", top_k=3)
    assert envelope["ok"] is True
    assert envelope["data"]["chunks"][0]["docId"] == "doc-1"
    search_request = cp_server.requests[-1]
    assert search_request["path"] == "/v1/knowledge/search"
    assert search_request["body"] == {"schoolId": "school-1", "query": "补考", "topK": 3}

    forbidden = client.knowledge_search("token-abc", "bad-school", "补考")
    assert forbidden["ok"] is False
    assert forbidden["error"]["kind"] == "FORBIDDEN"

    with pytest.raises(AgentError) as excinfo:
        client.list_models("bad-token", None)
    assert excinfo.value.kind == "UNAUTHORIZED"
    assert excinfo.value.retryable is False


def test_control_plane_client_streams_deltas_and_assembles_tool_calls(
    cp_server: SimpleNamespace,
) -> None:
    client = ControlPlaneModelClient(cp_server.url, timeout_seconds=5)
    payload = {
        "model": "campus-mock-1",
        "messages": [{"role": "user", "content": "补考怎么申请"}],
        "tools": ["knowledge_search"],
        "stream": True,
    }
    received = list(client.stream_chat("token-abc", payload))
    assert received[0] == ("delta", "你")
    assert received[1] == ("delta", "好")
    assert received[2] == (
        "tool_calls",
        [
            ModelToolCall(
                id="call_1",
                name="knowledge_search",
                arguments='{"query":"补考"}',
            )
        ],
    )
    chat_request = cp_server.requests[-1]
    assert chat_request["auth"] == "Bearer token-abc"
    assert chat_request["body"] == payload


def test_control_plane_client_maps_rate_limit_and_error_frames(cp_server: SimpleNamespace) -> None:
    client = ControlPlaneModelClient(cp_server.url, timeout_seconds=5)
    with pytest.raises(AgentError) as limited:
        list(client.stream_chat("token-abc", {"model": "limited", "messages": []}))
    assert limited.value.kind == "RATE_LIMITED_API"
    assert limited.value.retryable is True

    with pytest.raises(AgentError) as frame:
        list(client.stream_chat("token-abc", {"model": "errorframe", "messages": []}))
    assert frame.value.kind == "UPSTREAM_DOWN"
    assert frame.value.retryable is True


def test_control_plane_client_maps_connection_failure() -> None:
    client = ControlPlaneModelClient(f"http://127.0.0.1:{_unused_port()}", timeout_seconds=1.0)
    with pytest.raises(AgentError) as excinfo:
        client.list_models("token-abc", None)
    assert excinfo.value.kind == "UPSTREAM_DOWN"
    assert excinfo.value.retryable is True

    envelope = client.knowledge_search("token-abc", "school-1", "补考")
    assert envelope["ok"] is False
    assert envelope["error"]["kind"] == "UPSTREAM_DOWN"

    with pytest.raises(AgentError) as stream_error:
        list(client.stream_chat("token-abc", {"model": "campus-mock-1", "messages": []}))
    assert stream_error.value.kind == "UPSTREAM_DOWN"


def test_build_tool_provider_prefers_tool_bridge_and_uses_connector_command() -> None:
    import uuid

    from campus_buddy_agent_runtime.config import Settings
    from campus_buddy_agent_runtime.schemas import RunCreateRequest, ToolBridge
    from campus_buddy_agent_runtime.tools import build_tool_provider

    bridge_request = RunCreateRequest(
        run_id=uuid.uuid4(),
        conversation_id="conv-12345678",
        text="hi",
        tool_bridge=ToolBridge(url="http://127.0.0.1:9999/tools", token="bridge-token-0123456789"),
    )
    bridge = build_tool_provider(
        bridge_request, Settings(connector_command="python -m campus_connector")
    )
    assert isinstance(bridge, HttpToolBridgeProvider)
    assert bridge.url == "http://127.0.0.1:9999/tools"

    plain_request = RunCreateRequest(
        run_id=uuid.uuid4(), conversation_id="conv-12345678", text="hi"
    )
    assert build_tool_provider(plain_request, Settings(connector_command="")) is None
    mcp = build_tool_provider(
        plain_request,
        Settings(connector_command="python -m campus_connector", connector_cwd="/tmp"),
    )
    assert isinstance(mcp, McpStdioToolProvider)
    assert mcp.command == ["python", "-m", "campus_connector"]
    assert mcp.cwd == "/tmp"
    mcp.close()
