"""运行接口测试：事件顺序、工具循环、引用、取消、会话隔离、错误信封、令牌不泄露。"""

from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from collections.abc import Generator
from typing import Any

import pytest
from fakes import (
    FakeModelClient,
    FakeToolProvider,
    SlowModelClient,
    make_runtime,
    multi_tool_call_step,
    parse_sse,
    text_step,
    tool_call_step,
)
from fastapi.testclient import TestClient

from campus_buddy_agent_runtime.errors import AgentError
from campus_buddy_agent_runtime.main import app
from campus_buddy_agent_runtime.runtime import AgentRuntime, get_runtime

AUTH = {"Authorization": "Bearer test-access-token-0123456789"}


@pytest.fixture
def client() -> Generator[TestClient, None, None]:
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def use_runtime(runtime: AgentRuntime) -> None:
    app.dependency_overrides[get_runtime] = lambda: runtime


def start_run(
    client: TestClient,
    *,
    text: str = "你好",
    conversation_id: str = "conv-12345678",
    school_id: str | None = "school-uuid-1",
    capabilities: list[str] | None = None,
    run_id: str | None = None,
    headers: dict[str, str] | None = None,
    **extra: Any,
):
    payload: dict[str, Any] = {
        "runId": run_id or str(uuid.uuid4()),
        "conversationId": conversation_id,
        "text": text,
    }
    if school_id is not None:
        payload["schoolId"] = school_id
    if capabilities is not None:
        payload["capabilities"] = capabilities
    payload.update(extra)
    return client.post("/v1/runs", json=payload, headers=headers or AUTH)


def collect_events(
    client: TestClient, run_id: str, *, headers: dict[str, str] | None = None
) -> list[dict[str, Any]]:
    merged = dict(AUTH)
    merged.update(headers or {})
    response = client.get(f"/v1/runs/{run_id}/events", headers=merged)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["cache-control"] == "no-store"
    return parse_sse(response.text)


def event_data(frame: dict[str, Any]) -> dict[str, Any]:
    envelope = frame["data"]
    assert envelope["seq"] == frame["id"]
    assert envelope["event"] == frame["event"]
    return envelope["data"]


def test_run_with_knowledge_tool_emits_ordered_events_and_citations(client: TestClient) -> None:
    model = FakeModelClient(
        [
            tool_call_step("call_1", "knowledge_search", {"query": "补考申请", "topK": 5}),
            text_step("根据《补考申请指南》第 1 页，", "需在考试结束后 5 个工作日内提交申请。"),
        ]
    )
    use_runtime(make_runtime(model))

    response = start_run(
        client, text="补考怎么申请？", capabilities=["academic.schedule"]
    )
    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "running"
    assert body["conversationId"] == "conv-12345678"
    run_id = body["runId"]

    frames = collect_events(client, run_id)
    assert [frame["id"] for frame in frames] == list(range(1, len(frames) + 1))
    assert all(frame["data"]["runId"] == run_id for frame in frames)
    names = [frame["event"] for frame in frames]
    assert names[0] == "run.started"
    assert names[-1] == "run.completed"
    call_index = names.index("tool.call")
    result_index = names.index("tool.result")
    delta_index = names.index("message.delta")
    assert call_index < result_index < delta_index

    call_data = event_data(frames[call_index])
    assert call_data["callId"] == "call_1"
    assert call_data["tool"] == "knowledge_search"
    assert call_data["title"] == "检索校内制度和办事指南"
    assert "补考申请" in call_data["argsSummary"]

    result_data = event_data(frames[result_index])
    assert result_data["ok"] is True
    assert result_data["summary"] == "命中 2 条相关条款"
    assert "error" not in result_data

    streamed = "".join(event_data(frame)["delta"] for frame in frames if frame["event"] == "message.delta")
    completed = event_data(frames[-1])
    assert completed["content"] == streamed == (
        "根据《补考申请指南》第 1 页，需在考试结束后 5 个工作日内提交申请。"
    )
    assert completed["toolCalls"] == 1
    citations = completed["citations"]
    assert [item["docId"] for item in citations] == ["doc-makeup", "doc-makeup"]
    assert [item["page"] for item in citations] == [1, 2]
    assert citations[0]["docTitle"] == "补考申请指南"
    assert citations[0]["sourceUrl"] == "https://www.example.edu.cn/rules/makeup-exam"
    assert "5 个工作日" in citations[0]["snippet"]

    assert model.knowledge_calls == [{"schoolId": "school-uuid-1", "query": "补考申请", "topK": 5}]
    assert len(model.payloads) == 2
    first = model.payloads[0]
    assert first["model"] == "campus-mock-1"
    assert first["stream"] is True
    assert first["schoolId"] == "school-uuid-1"
    assert first["tools"] == ["academic_get_schedule", "knowledge_search"]
    system_message = first["messages"][0]
    assert system_message["role"] == "system"
    assert "CURRENT_CONTEXT:" in system_message["content"]
    assert '"date": "2026-12-17"' in system_message["content"]
    assert '"weekdayName": "周四"' in system_message["content"]

    second_messages = model.payloads[1]["messages"]
    assert [item["role"] for item in second_messages] == ["system", "user", "assistant", "tool"]
    assistant = second_messages[2]
    assert assistant["toolCalls"][0]["id"] == "call_1"
    assert assistant["toolCalls"][0]["type"] == "function"
    assert assistant["toolCalls"][0]["function"]["name"] == "knowledge_search"
    tool_message = second_messages[3]
    assert tool_message["toolCallId"] == "call_1"
    parsed_tool = json.loads(tool_message["content"])
    assert parsed_tool["tool"] == "knowledge_search"
    assert parsed_tool["arguments"] == {"query": "补考申请", "topK": 5}
    assert parsed_tool["result"]["ok"] is True
    assert model.tokens == ["test-access-token-0123456789"] * 3


def test_schedule_tool_uses_provider_and_respects_capabilities(client: TestClient) -> None:
    provider = FakeToolProvider(
        {
            "academic_get_schedule": {
                "ok": True,
                "data": {
                    "term": "2026-2027-1",
                    "teachingWeek": 16,
                    "courses": [
                        {"name": "高等数学", "weekday": 5, "periods": "1-2节", "location": "教一 101"}
                    ],
                },
            }
        }
    )
    model = FakeModelClient(
        [
            tool_call_step("call_s", "academic_get_schedule", {"day": "tomorrow"}),
            text_step("明天（2026-12-18，周五）是第 16 教学周，共 1 门课程。"),
        ]
    )
    use_runtime(make_runtime(model, tool_provider=provider))

    response = start_run(client, text="明天有什么课", school_id=None, capabilities=["academic.schedule"])
    assert response.status_code == 202
    frames = collect_events(client, response.json()["runId"])
    result_data = event_data(next(frame for frame in frames if frame["event"] == "tool.result"))
    assert result_data["title"] == "查询课表"
    assert result_data["ok"] is True
    assert result_data["summary"] == "返回 1 门课程"

    assert model.payloads[0]["tools"] == ["academic_get_schedule"]
    assert "schoolId" not in model.payloads[0]
    assert provider.calls == [("academic_get_schedule", {"day": "tomorrow"})]
    assert provider.closed is True

    completed = event_data(frames[-1])
    assert completed["toolCalls"] == 1
    assert completed["citations"] == []


def test_tool_outside_enabled_capabilities_is_rejected_without_calling_provider(
    client: TestClient,
) -> None:
    provider = FakeToolProvider()
    model = FakeModelClient(
        [
            tool_call_step("call_x", "academic_get_schedule", {"day": "today"}),
            text_step("当前学校未开通课表查询。"),
        ]
    )
    use_runtime(make_runtime(model, tool_provider=provider))

    response = start_run(client, text="今天有什么课", school_id=None, capabilities=["academic.calendar"])
    frames = collect_events(client, response.json()["runId"])
    result_data = event_data(next(frame for frame in frames if frame["event"] == "tool.result"))
    assert result_data["ok"] is False
    assert result_data["error"] == {
        "kind": "UNSUPPORTED_CAPABILITY",
        "message": "当前学校未开通该能力",
        "retryable": False,
    }
    assert provider.calls == []
    assert model.payloads[0]["tools"] == ["academic_get_calendar"]


def test_auth_required_is_passed_back_to_model_for_binding_guidance(client: TestClient) -> None:
    provider = FakeToolProvider(
        {
            "academic_get_grades": {
                "ok": False,
                "error": {
                    "kind": "AUTH_REQUIRED",
                    "message": "请先绑定学校账号",
                    "retryable": False,
                },
            }
        }
    )
    model = FakeModelClient(
        [
            tool_call_step("call_g", "academic_get_grades", {}),
            text_step("你还没有绑定学校账号，请先在「我的」页面绑定后再查询成绩。"),
        ]
    )
    use_runtime(make_runtime(model, tool_provider=provider))

    response = start_run(client, text="查一下我的成绩", school_id=None, capabilities=["academic.grades"])
    frames = collect_events(client, response.json()["runId"])
    result_data = event_data(next(frame for frame in frames if frame["event"] == "tool.result"))
    assert result_data["ok"] is False
    assert result_data["summary"] == "查询失败（AUTH_REQUIRED）"
    assert result_data["error"]["kind"] == "AUTH_REQUIRED"

    tool_message = model.payloads[1]["messages"][-1]
    assert tool_message["role"] == "tool"
    assert "AUTH_REQUIRED" in tool_message["content"]
    completed = event_data(frames[-1])
    assert "绑定" in completed["content"]
    assert completed["citations"] == []


def test_knowledge_tool_error_is_reported_without_citations(client: TestClient) -> None:
    model = FakeModelClient(
        [
            tool_call_step("call_k", "knowledge_search", {"query": "补考"}),
            text_step("知识库暂时不可用，请稍后重试。"),
        ],
        knowledge={
            "ok": False,
            "error": {"kind": "RATE_LIMITED_API", "message": "请求过于频繁", "retryable": True},
        },
    )
    use_runtime(make_runtime(model))

    response = start_run(client, text="补考有什么规定")
    frames = collect_events(client, response.json()["runId"])
    result_data = event_data(next(frame for frame in frames if frame["event"] == "tool.result"))
    assert result_data["ok"] is False
    assert result_data["error"]["kind"] == "RATE_LIMITED_API"
    completed = event_data(frames[-1])
    assert completed["citations"] == []
    assert completed["toolCalls"] == 1


def test_multiple_tool_calls_in_one_round_are_all_reported(client: TestClient) -> None:
    provider = FakeToolProvider(
        {
            "academic_get_calendar": {
                "ok": True,
                "data": {
                    "date": "2026-12-17",
                    "weekdayName": "周四",
                    "term": "2026-2027-1",
                    "teachingWeek": 16,
                },
            },
            "academic_get_schedule": {
                "ok": True,
                "data": {"courses": [{"name": "大学英语", "weekday": 4, "periods": "3-4节"}]},
            },
        }
    )
    model = FakeModelClient(
        [
            multi_tool_call_step(
                [
                    ("call_c", "academic_get_calendar", {}),
                    ("call_s", "academic_get_schedule", {"day": "today"}),
                ]
            ),
            text_step("今天是第 16 教学周，今天有 1 门课。"),
        ]
    )
    use_runtime(make_runtime(model, tool_provider=provider))

    response = start_run(
        client,
        text="今天第几周，有什么课",
        school_id=None,
        capabilities=["academic.calendar", "academic.schedule"],
    )
    frames = collect_events(client, response.json()["runId"])
    results = [event_data(frame) for frame in frames if frame["event"] == "tool.result"]
    assert [item["callId"] for item in results] == ["call_c", "call_s"]
    assert results[0]["summary"] == "2026-12-17 · 第 16 教学周"
    assert results[1]["summary"] == "返回 1 门课程"
    completed = event_data(frames[-1])
    assert completed["toolCalls"] == 2
    assert [name for name, _ in provider.calls] == [
        "academic_get_calendar",
        "academic_get_schedule",
    ]


def test_cancel_run_emits_cancelled_terminal_event_and_stops_appending(client: TestClient) -> None:
    release = threading.Event()
    model = SlowModelClient(release)
    runtime = make_runtime(model)
    use_runtime(runtime)

    response = start_run(client, text="明天有什么课", school_id=None, capabilities=["academic.schedule"])
    run_id = response.json()["runId"]
    state = runtime.get_run(run_id)
    assert state is not None
    deadline = time.monotonic() + 3
    while len(state.events) < 2 and time.monotonic() < deadline:
        time.sleep(0.01)
    assert [item.event for item in state.events][:2] == ["run.started", "message.delta"]

    cancel = client.post(f"/v1/runs/{run_id}/cancel", headers=AUTH)
    assert cancel.status_code == 200
    assert cancel.json() == {"ok": True}

    frames = collect_events(client, run_id)
    assert [frame["event"] for frame in frames] == ["run.started", "message.delta", "run.failed"]
    failed = event_data(frames[-1])
    assert failed == {"kind": "CANCELLED", "message": "已取消本次回答", "retryable": True}

    release.set()
    time.sleep(0.1)
    assert state.status == "failed"
    assert [item.event for item in state.events] == ["run.started", "message.delta", "run.failed"]


def test_conversation_history_reset_and_cross_conversation_isolation(client: TestClient) -> None:
    model = FakeModelClient(
        [
            text_step("第一轮回答"),
            text_step("第二轮回答"),
            text_step("清空后回答"),
            text_step("另一会话回答"),
            text_step("再次回答"),
        ]
    )
    use_runtime(make_runtime(model))

    def run(conversation_id: str, text: str, reset: bool = False) -> None:
        response = start_run(
            client,
            text=text,
            conversation_id=conversation_id,
            school_id=None,
            resetHistory=reset,
        )
        assert response.status_code == 202
        frames = collect_events(client, response.json()["runId"])
        assert frames[-1]["event"] == "run.completed"

    run("conv-aaaa1111", "第一个问题")
    run("conv-aaaa1111", "追问")
    run("conv-aaaa1111", "清空后再问", reset=True)
    run("conv-bbbb2222", "另一个会话")
    run("conv-aaaa1111", "回到原会话")

    assert len(model.payloads) == 5
    first = model.payloads[0]["messages"]
    assert [item["role"] for item in first] == ["system", "user"]
    assert first[1]["content"] == "第一个问题"

    second = model.payloads[1]["messages"]
    assert [item["role"] for item in second] == ["system", "user", "assistant", "user"]
    assert [item["content"] for item in second[1:]] == ["第一个问题", "第一轮回答", "追问"]

    third = model.payloads[2]["messages"]
    assert [item["role"] for item in third] == ["system", "user"]
    assert third[1]["content"] == "清空后再问"

    fourth = model.payloads[3]["messages"]
    assert [item["role"] for item in fourth] == ["system", "user"]
    assert fourth[1]["content"] == "另一个会话"

    fifth = model.payloads[4]["messages"]
    assert [item["role"] for item in fifth] == ["system", "user", "assistant", "user"]
    assert [item["content"] for item in fifth[1:]] == ["清空后再问", "清空后回答", "回到原会话"]


def test_auth_validation_and_not_found_use_problem_envelope(client: TestClient) -> None:
    model = FakeModelClient([text_step("不会用到")])
    use_runtime(make_runtime(model))

    missing = client.post(
        "/v1/runs",
        json={"runId": str(uuid.uuid4()), "conversationId": "conv-12345678", "text": "hi"},
    )
    assert missing.status_code == 401
    assert missing.headers["content-type"].startswith("application/problem+json")
    missing_body = missing.json()
    assert missing_body["code"] == "UNAUTHORIZED"
    assert missing_body["kind"] == "UNAUTHORIZED"
    assert missing_body["retryable"] is False
    assert missing_body["traceId"]

    bad_scheme = start_run(client, headers={"Authorization": "Basic abc"})
    assert bad_scheme.status_code == 401
    assert bad_scheme.json()["kind"] == "UNAUTHORIZED"

    invalid = client.post(
        "/v1/runs",
        json={"runId": "not-a-uuid", "conversationId": "short", "text": ""},
        headers=AUTH,
    )
    assert invalid.status_code == 422
    invalid_body = invalid.json()
    assert invalid_body["kind"] == "VALIDATION_FAILED"
    assert invalid_body["retryable"] is False
    assert invalid_body["details"]["errors"]
    assert "access-token" not in invalid.text

    unknown = uuid.uuid4()
    unknown_events = client.get(f"/v1/runs/{unknown}/events", headers=AUTH)
    assert unknown_events.status_code == 404
    assert unknown_events.json()["kind"] == "NOT_FOUND"
    unknown_cancel = client.post(f"/v1/runs/{unknown}/cancel", headers=AUTH)
    assert unknown_cancel.status_code == 404

    bad_last_event = client.get(
        f"/v1/runs/{unknown}/events",
        headers={**AUTH, "Last-Event-ID": "abc"},
    )
    assert bad_last_event.status_code == 404
    assert model.payloads == []


def test_run_owned_by_token_last_event_id_resume_and_no_token_leak(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    token = "secret-token-for-owner-9876543210"
    model = FakeModelClient([text_step("你好，", "有什么可以帮你？")])
    runtime = make_runtime(model)
    use_runtime(runtime)

    run_id = str(uuid.uuid4())
    payload = {"runId": run_id, "conversationId": "conv-91919191", "text": "你好"}
    with caplog.at_level(logging.DEBUG):
        created = client.post(
            "/v1/runs", json=payload, headers={"Authorization": f"Bearer {token}"}
        )
        assert created.status_code == 202

        other = client.get(
            f"/v1/runs/{run_id}/events",
            headers={"Authorization": "Bearer another-token-0123456789"},
        )
        assert other.status_code == 401
        assert other.json()["kind"] == "UNAUTHORIZED"
        assert client.post(
            f"/v1/runs/{run_id}/cancel",
            headers={"Authorization": "Bearer another-token-0123456789"},
        ).status_code == 401

        duplicate = client.post(
            "/v1/runs", json=payload, headers={"Authorization": f"Bearer {token}"}
        )
        assert duplicate.status_code == 400
        assert duplicate.json()["kind"] == "BAD_REQUEST"

        frames = collect_events(client, run_id, headers={"Authorization": f"Bearer {token}"})
        assert [frame["event"] for frame in frames] == [
            "run.started",
            "message.delta",
            "message.delta",
            "run.completed",
        ]

        resumed = client.get(
            f"/v1/runs/{run_id}/events",
            headers={"Authorization": f"Bearer {token}", "Last-Event-ID": "2"},
        )
        assert resumed.status_code == 200
        resumed_frames = parse_sse(resumed.text)
        assert [frame["id"] for frame in resumed_frames] == [3, 4]
        assert resumed_frames[-1]["event"] == "run.completed"

        bad_resume = client.get(
            f"/v1/runs/{run_id}/events",
            headers={"Authorization": f"Bearer {token}", "Last-Event-ID": "abc"},
        )
        assert bad_resume.status_code == 400
        assert bad_resume.json()["kind"] == "BAD_REQUEST"

    assert token not in caplog.text
    assert token not in created.text
    assert all(token not in json.dumps(frame, ensure_ascii=False) for frame in frames)
    assert model.tokens == [token]
    assert runtime.get_run(run_id) is not None


def test_run_fails_when_no_allowed_model_and_auto_resolves_first_allowed(
    client: TestClient,
) -> None:
    from campus_buddy_agent_runtime.config import Settings

    settings = Settings(
        ai_model="",
        control_plane_url="http://127.0.0.1:1",
        request_timeout_seconds=5.0,
    )
    denied_model = FakeModelClient(
        [],
        models=[{"id": "campus-mock-1", "provider": "mock", "allowed": False}],
    )
    use_runtime(make_runtime(denied_model, settings=settings))
    frames = collect_events(client, start_run(client, text="明天有课吗").json()["runId"])
    assert [frame["event"] for frame in frames] == ["run.started", "run.failed"]
    failed = event_data(frames[-1])
    assert failed["kind"] == "NOT_CONFIGURED"
    assert failed["retryable"] is False
    assert denied_model.payloads == []

    mixed_model = FakeModelClient(
        [text_step("好的")],
        models=[
            {"id": "blocked-model", "provider": "mock", "allowed": False},
            {"id": "allowed-model", "provider": "mock", "allowed": True},
        ],
    )
    use_runtime(make_runtime(mixed_model, settings=settings))
    frames = collect_events(client, start_run(client, text="你好").json()["runId"])
    assert frames[-1]["event"] == "run.completed"
    assert mixed_model.payloads[0]["model"] == "allowed-model"


def test_run_failed_when_model_raises_agent_error(client: TestClient) -> None:
    class RateLimitedModel(FakeModelClient):
        def stream_chat(self, token: str, payload: dict[str, Any]):
            if False:
                yield ("delta", "")
            raise AgentError("RATE_LIMITED_API", "对话请求过于频繁，请稍后再试", retryable=True)

    use_runtime(make_runtime(RateLimitedModel()))
    frames = collect_events(client, start_run(client, text="你好").json()["runId"])
    assert [frame["event"] for frame in frames] == ["run.started", "run.failed"]
    failed = event_data(frames[-1])
    assert failed == {
        "kind": "RATE_LIMITED_API",
        "message": "对话请求过于频繁，请稍后再试",
        "retryable": True,
    }


def test_run_failed_when_tool_rounds_exhausted(client: TestClient) -> None:
    from campus_buddy_agent_runtime.config import Settings

    settings = Settings(
        ai_model="campus-mock-1",
        control_plane_url="http://127.0.0.1:1",
        max_tool_rounds=1,
        request_timeout_seconds=5.0,
    )
    model = FakeModelClient(
        [
            tool_call_step("c1", "knowledge_search", {"query": "补考"}),
            tool_call_step("c2", "knowledge_search", {"query": "补考"}),
        ]
    )
    use_runtime(make_runtime(model, settings=settings))
    frames = collect_events(client, start_run(client, text="补考规定").json()["runId"])
    assert frames[-1]["event"] == "run.failed"
    failed = event_data(frames[-1])
    assert failed["kind"] == "INTERNAL"
    assert failed["retryable"] is True
    assert len(model.payloads) == 2


def test_tool_provider_exception_is_mapped_to_upstream_down(client: TestClient) -> None:
    def boom(arguments: dict[str, Any]) -> dict[str, Any]:
        raise RuntimeError("connector crashed")

    provider = FakeToolProvider({"academic_get_schedule": boom})
    model = FakeModelClient(
        [
            tool_call_step("call_s", "academic_get_schedule", {"day": "today"}),
            text_step("本地连接器暂时不可用，请稍后重试。"),
        ]
    )
    use_runtime(make_runtime(model, tool_provider=provider))
    response = start_run(client, text="今天有什么课", school_id=None, capabilities=["academic.schedule"])
    frames = collect_events(client, response.json()["runId"])
    result_data = event_data(next(frame for frame in frames if frame["event"] == "tool.result"))
    assert result_data["ok"] is False
    assert result_data["error"]["kind"] == "UPSTREAM_DOWN"
    assert result_data["error"]["retryable"] is True
    assert "connector crashed" not in json.dumps(frames, ensure_ascii=False)
    assert provider.closed is True
