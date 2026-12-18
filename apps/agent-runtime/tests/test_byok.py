"""BYOK 自定义模型（OpenAI 兼容 /chat/completions）：直连、工具调用转换、错误映射与密钥不泄露。"""

from __future__ import annotations

import json
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest
from fakes import FakeModelClient, make_runtime
from pydantic import ValidationError

from campus_buddy_agent_runtime.schemas import ByokModel, RunCreateRequest

AUTH = "token-0123456789abcdef"


def _sse(events: list[dict[str, Any]]) -> str:
    lines = [f"data: {json.dumps(event, ensure_ascii=False)}\n\n" for event in events]
    lines.append("data: [DONE]\n\n")
    return "".join(lines)


def _text_sse(*pieces: str) -> str:
    return _sse(
        [{"choices": [{"index": 0, "delta": {"content": piece}}]} for piece in pieces]
    )


def _tool_call_sse(call_id: str, name: str, arguments: str) -> str:
    half = len(arguments) // 2
    return _sse(
        [
            {
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": call_id,
                                    "type": "function",
                                    "function": {"name": name, "arguments": arguments[:half]},
                                }
                            ]
                        },
                    }
                ]
            },
            {
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {"index": 0, "function": {"arguments": arguments[half:]}}
                            ]
                        },
                    }
                ]
            },
        ]
    )


class FakeModelServer:
    def __init__(self, responses: list[tuple[int, str, str]]) -> None:
        self.responses = list(responses)
        self.requests: list[dict[str, Any]] = []
        server_self = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return None

            def do_POST(self) -> None:
                length = int(self.headers.get("content-length") or "0")
                raw = self.rfile.read(length).decode("utf-8")
                try:
                    body = json.loads(raw)
                except json.JSONDecodeError:
                    body = {}
                server_self.requests.append(
                    {
                        "path": self.path,
                        "authorization": self.headers.get("authorization", ""),
                        "body": body,
                    }
                )
                if server_self.responses:
                    status, content_type, payload = server_self.responses.pop(0)
                else:
                    status, content_type, payload = 200, "text/event-stream", _text_sse("好的")
                data = payload.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}/v1"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


def _wait_finished(runtime: Any, run_id: str) -> Any:
    state = runtime.get_run(run_id)
    assert state is not None
    deadline = time.time() + 5
    while state.status == "running" and time.time() < deadline:
        time.sleep(0.02)
    assert state.status != "running"
    return state


def _make_request(**extra: Any) -> RunCreateRequest:
    payload: dict[str, Any] = {
        "runId": str(uuid.uuid4()),
        "conversationId": "conv-byok-12345678",
        "text": "你好",
    }
    payload.update(extra)
    return RunCreateRequest.model_validate(payload)


def test_byok_streams_directly_with_custom_base_url_and_key() -> None:
    server = FakeModelServer([(200, "text/event-stream", _text_sse("你好，", "来自自定义模型"))])
    try:
        fake = FakeModelClient([])
        runtime = make_runtime(fake)
        request = _make_request(
            byokModel={
                "baseUrl": server.base_url + "/",
                "apiKey": "sk-byok-secret-123",
                "model": "custom-model-a",
            }
        )
        state = runtime.create_run(request, AUTH)
        done = _wait_finished(runtime, state.run_id)
        assert done.status == "completed"
        completed = next(event.data for event in done.events if event.event == "run.completed")
        assert completed["content"] == "你好，来自自定义模型"
        assert len(server.requests) == 1
        sent = server.requests[0]
        assert sent["path"] == "/v1/chat/completions"
        assert sent["authorization"] == "Bearer sk-byok-secret-123"
        assert sent["body"]["model"] == "custom-model-a"
        assert sent["body"]["stream"] is True
        assert sent["body"]["messages"][0]["role"] == "system"
        assert sent["body"]["messages"][-1] == {"role": "user", "content": "你好"}
        # 未调用控制面模型客户端（不查询 /ai/models、不走 /ai/chat）
        assert fake.payloads == []
        assert fake.tokens == []
        # 事件中不得出现 API Key
        serialized = json.dumps([event.data for event in done.events], ensure_ascii=False)
        assert "sk-byok-secret-123" not in serialized
    finally:
        server.close()


def test_byok_supports_tool_calls_and_openai_message_conversion() -> None:
    server = FakeModelServer(
        [
            (
                200,
                "text/event-stream",
                _tool_call_sse("call_1", "academic_get_schedule", '{"day": "today"}'),
            ),
            (200, "text/event-stream", _text_sse("今天没有课程。")),
        ]
    )
    try:
        fake = FakeModelClient([])
        runtime = make_runtime(fake)
        request = _make_request(
            capabilities=["academic.schedule"],
            byokModel={
                "baseUrl": server.base_url,
                "apiKey": "sk-tool-test",
                "model": "custom-model-b",
            },
        )
        state = runtime.create_run(request, AUTH)
        done = _wait_finished(runtime, state.run_id)
        assert done.status == "completed"
        completed = next(event.data for event in done.events if event.event == "run.completed")
        assert completed["content"] == "今天没有课程。"
        assert completed["toolCalls"] == 1

        assert len(server.requests) == 2
        first_body = server.requests[0]["body"]
        assert first_body["tools"][0]["type"] == "function"
        tool_names = [item["function"]["name"] for item in first_body["tools"]]
        assert "academic_get_schedule" in tool_names
        second_messages = server.requests[1]["body"]["messages"]
        assistant = next(item for item in second_messages if item["role"] == "assistant")
        assert assistant["tool_calls"][0]["id"] == "call_1"
        assert assistant["tool_calls"][0]["function"]["name"] == "academic_get_schedule"
        tool_message = next(item for item in second_messages if item["role"] == "tool")
        assert tool_message["tool_call_id"] == "call_1"
        tool_payload = json.loads(tool_message["content"])
        assert tool_payload["tool"] == "academic_get_schedule"
        # 未配置 toolBridge 时工具返回错误信封，但模型循环仍可继续完成回答
        assert tool_payload["result"]["ok"] is False
    finally:
        server.close()


def test_byok_auth_error_maps_to_failure_without_leaking_key() -> None:
    server = FakeModelServer(
        [(401, "application/json", '{"error":{"message":"invalid api key"}}')]
    )
    try:
        runtime = make_runtime(FakeModelClient([]))
        request = _make_request(
            byokModel={
                "baseUrl": server.base_url,
                "apiKey": "sk-leak-check-999",
                "model": "custom-model-c",
            }
        )
        state = runtime.create_run(request, AUTH)
        done = _wait_finished(runtime, state.run_id)
        assert done.status == "failed"
        failed = next(event.data for event in done.events if event.event == "run.failed")
        assert failed["kind"] == "MODEL_AUTH_FAILED"
        assert "API Key" in str(failed["message"])
        serialized = json.dumps([event.data for event in done.events], ensure_ascii=False)
        assert "sk-leak-check-999" not in serialized
    finally:
        server.close()


def test_byok_supports_non_streaming_json_response() -> None:
    server = FakeModelServer(
        [
            (
                200,
                "application/json",
                json.dumps(
                    {"choices": [{"message": {"role": "assistant", "content": "整段回答"}}]},
                    ensure_ascii=False,
                ),
            )
        ]
    )
    try:
        runtime = make_runtime(FakeModelClient([]))
        request = _make_request(
            byokModel={"baseUrl": server.base_url, "apiKey": "", "model": "local-model"}
        )
        state = runtime.create_run(request, AUTH)
        done = _wait_finished(runtime, state.run_id)
        assert done.status == "completed"
        completed = next(event.data for event in done.events if event.event == "run.completed")
        assert completed["content"] == "整段回答"
        assert server.requests[0]["authorization"] == ""
    finally:
        server.close()


def test_byok_model_validation_rejects_unsafe_base_url() -> None:
    with pytest.raises(ValidationError):
        ByokModel.model_validate({"baseUrl": "ftp://example.com/v1", "model": "m"})
    with pytest.raises(ValidationError):
        ByokModel.model_validate({"baseUrl": "https://user:pass@example.com/v1", "model": "m"})
    with pytest.raises(ValidationError):
        ByokModel.model_validate({"baseUrl": "https://example.com/v1?x=1", "model": "m"})
    with pytest.raises(ValidationError):
        ByokModel.model_validate({"baseUrl": "https://example.com/v1", "model": "   "})
    normalized = ByokModel.model_validate(
        {"baseUrl": "https://example.com/v1/chat/completions/", "model": " m "}
    )
    assert normalized.base_url == "https://example.com/v1"
    assert normalized.model == "m"
