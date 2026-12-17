"""AI 网关：模型策略过滤、SSE mock 上游（工具调用/最终回答）、零留存用量计量、限流。"""

from __future__ import annotations

import json
from typing import Any

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem
from sqlmodel import Session, select

from app.core.config import settings
from app.core.db import engine
from app.domains.ai.models import AiUsage
from app.domains.school.models import School

MODEL = "campus-mock-1"


def _school_uuid(client: TestClient, device: DeviceClient) -> str:
    return client.get("/v1/schools", headers=device.headers).json()["items"][0]["id"]


def _parse_sse(text: str) -> list[Any]:
    events: list[Any] = []
    for block in text.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                events.append(payload if payload == "[DONE]" else json.loads(payload))
    return events


def _deltas(events: list[Any]) -> list[dict[str, Any]]:
    collected: list[dict[str, Any]] = []
    for event in events:
        if isinstance(event, dict) and event.get("choices"):
            delta = event["choices"][0].get("delta") or {}
            if delta:
                collected.append(delta)
    return collected


def _set_policy(school_id: str, policy: dict[str, Any]) -> None:
    import uuid

    with Session(engine) as session:
        school = session.get(School, uuid.UUID(school_id))
        assert school is not None
        school.policy = policy
        session.add(school)
        session.commit()


def test_models_endpoint_respects_school_policy(client: TestClient, device: DeviceClient) -> None:
    school_id = _school_uuid(client, device)
    allowed = client.get(
        "/v1/ai/models", headers=device.headers, params={"schoolId": school_id}
    )
    assert allowed.status_code == 200
    items = allowed.json()["items"]
    assert items == [
        {
            "id": MODEL,
            "provider": "mock",
            "contextWindow": 8192,
            "modalities": ["text"],
            "allowed": True,
        }
    ]

    _set_policy(
        school_id,
        {"allowCloudOrchestration": False, "modelAllowlist": []},
    )
    denied = client.get("/v1/ai/models", headers=device.headers, params={"schoolId": school_id})
    assert denied.json()["items"][0]["allowed"] is False

    _set_policy(
        school_id,
        {"allowCloudOrchestration": True, "modelAllowlist": ["another-model"]},
    )
    not_in_allowlist = client.get(
        "/v1/ai/models", headers=device.headers, params={"schoolId": school_id}
    )
    assert not_in_allowlist.json()["items"][0]["allowed"] is False

    bad_school = client.get(
        "/v1/ai/models", headers=device.headers, params={"schoolId": "not-a-uuid"}
    )
    assert_problem(bad_school, 400, "BAD_REQUEST")
    assert_problem(client.get("/v1/ai/models"), 401, "UNAUTHORIZED")


def test_chat_mock_tool_call_then_cited_answer_and_zero_retention(
    client: TestClient, device: DeviceClient
) -> None:
    school_id = _school_uuid(client, device)
    first = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": [{"role": "user", "content": "补考怎么申请"}],
            "tools": ["knowledge_search"],
            "stream": True,
        },
    )
    assert first.status_code == 200
    assert first.headers["content-type"].startswith("text/event-stream")
    events = _parse_sse(first.text)
    assert events[-1] == "[DONE]"
    tool_calls = [
        call
        for delta in _deltas(events)
        for call in (delta.get("tool_calls") or [])
    ]
    assert tool_calls and tool_calls[0]["function"]["name"] == "knowledge_search"
    arguments = json.loads(tool_calls[0]["function"]["arguments"])
    assert "补考" in arguments["query"]
    call_id = tool_calls[0]["id"]

    tool_payload = {
        "tool": "knowledge_search",
        "arguments": arguments,
        "result": {
            "ok": True,
            "data": {
                "chunks": [
                    {
                        "docId": "doc-1",
                        "docTitle": "补考申请指南",
                        "page": 1,
                        "snippet": "课程考核不及格的本科生可在下一学期开学第 1-2 周提交补考申请。",
                        "sourceUrl": "https://www.example.edu.cn/rules/makeup-exam",
                        "score": 0.98,
                    }
                ],
                "tookMs": 3,
            },
        },
    }
    second = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": [
                {
                    "role": "system",
                    "content": 'CURRENT_CONTEXT: {"date":"2026-12-17","weekday":4}',
                },
                {"role": "user", "content": "补考怎么申请"},
                {
                    "role": "assistant",
                    "content": "",
                    "toolCalls": [
                        {
                            "id": call_id,
                            "type": "function",
                            "function": {
                                "name": "knowledge_search",
                                "arguments": json.dumps(arguments, ensure_ascii=False),
                            },
                        }
                    ],
                },
                {
                    "role": "tool",
                    "toolCallId": call_id,
                    "content": json.dumps(tool_payload, ensure_ascii=False),
                },
            ],
            "tools": ["knowledge_search"],
            "stream": True,
        },
    )
    assert second.status_code == 200
    events2 = _parse_sse(second.text)
    answer = "".join(delta.get("content", "") for delta in _deltas(events2))
    assert "补考申请指南" in answer and "第 1 页" in answer
    assert "knowledge_search" not in answer
    finish = [
        choice.get("finish_reason")
        for event in events2
        if isinstance(event, dict)
        for choice in (event.get("choices") or [])
        if choice.get("finish_reason")
    ]
    assert finish == ["stop"]

    with Session(engine) as session:
        usages = session.exec(select(AiUsage)).all()
    assert len(usages) == 2
    assert all(usage.model == MODEL and usage.purpose == "chat" for usage in usages)
    assert all(usage.tokens_in > 0 and usage.tokens_out > 0 for usage in usages)
    assert not hasattr(usages[0], "content")
    assert not hasattr(usages[0], "prompt")


def test_chat_schedule_answer_uses_context_and_remaining_courses(
    client: TestClient, device: DeviceClient
) -> None:
    school_id = _school_uuid(client, device)
    # 1) 明天有什么课 → 选 tomorrow 工具调用
    first = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": [{"role": "user", "content": "明天有什么课"}],
            "tools": ["academic_get_schedule"],
        },
    )
    events = _parse_sse(first.text)
    tool_calls = [
        call for delta in _deltas(events) for call in (delta.get("tool_calls") or [])
    ]
    assert tool_calls[0]["function"]["name"] == "academic_get_schedule"
    args = json.loads(tool_calls[0]["function"]["arguments"])
    assert args == {"day": "tomorrow"}
    call_id = tool_calls[0]["id"]

    # 2) 收到课表工具结果后的回答包含日期/星期/教学周/课程/教室
    tool_payload = {
        "tool": "academic_get_schedule",
        "arguments": args,
        "result": {
            "ok": True,
            "data": {
                "term": "2026-2027 学年第一学期",
                "teachingWeek": 15,
                "courses": [
                    {
                        "name": "线性代数",
                        "teacher": "陈老师",
                        "weekday": 5,
                        "periods": "1-2",
                        "weeks": "1-16",
                        "location": "A202",
                    }
                ],
                "others": [],
            },
        },
    }
    context = {
        "date": "2026-12-17",
        "weekday": 4,
        "weekdayName": "周四",
        "hour": 18,
        "term": "2026-2027 学年第一学期",
        "teachingWeek": 15,
        "tomorrowDate": "2026-12-18",
        "tomorrowWeekdayName": "周五",
    }
    messages = [
        {"role": "system", "content": f"CURRENT_CONTEXT: {json.dumps(context)}"},
        {"role": "user", "content": "明天有什么课"},
        {
            "role": "assistant",
            "content": "",
            "toolCalls": [
                {
                    "id": call_id,
                    "type": "function",
                    "function": {
                        "name": "academic_get_schedule",
                        "arguments": json.dumps(args),
                    },
                }
            ],
        },
        {"role": "tool", "toolCallId": call_id, "content": json.dumps(tool_payload, ensure_ascii=False)},
    ]
    second = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": messages,
            "tools": ["academic_get_schedule"],
        },
    )
    answer = "".join(delta.get("content", "") for delta in _deltas(_parse_sse(second.text)))
    assert "明天（2026-12-18，周五）" in answer
    assert "第 15 教学周" in answer
    assert "线性代数" in answer and "A202" in answer

    # 3) 这周还有几节课 → 按当前时间剔除已过去的课（周四 18:00 只剩周五课程）
    today_first = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": [{"role": "user", "content": "这周还有几节课"}],
            "tools": ["academic_get_schedule"],
        },
    )
    today_calls = [
        call
        for delta in _deltas(_parse_sse(today_first.text))
        for call in (delta.get("tool_calls") or [])
    ]
    assert json.loads(today_calls[0]["function"]["arguments"]) == {"day": "this_week"}
    week_payload = {
        "tool": "academic_get_schedule",
        "arguments": {"day": "this_week"},
        "result": {
            "ok": True,
            "data": {
                "term": "2026-2027 学年第一学期",
                "teachingWeek": 15,
                "courses": [
                    {"name": "数据结构", "weekday": 4, "periods": "5-6", "location": "C305"},
                    {"name": "线性代数", "weekday": 5, "periods": "1-2", "location": "A202"},
                ],
                "others": [],
            },
        },
    }
    third_messages = [
        {"role": "system", "content": f"CURRENT_CONTEXT: {json.dumps(context)}"},
        {"role": "user", "content": "这周还有几节课"},
        {
            "role": "assistant",
            "content": "",
            "toolCalls": [
                {
                    "id": "call_week",
                    "type": "function",
                    "function": {
                        "name": "academic_get_schedule",
                        "arguments": json.dumps({"day": "this_week"}),
                    },
                }
            ],
        },
        {
            "role": "tool",
            "toolCallId": "call_week",
            "content": json.dumps(week_payload, ensure_ascii=False),
        },
    ]
    third = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": third_messages,
            "tools": ["academic_get_schedule"],
        },
    )
    week_answer = "".join(delta.get("content", "") for delta in _deltas(_parse_sse(third.text)))
    assert "还剩 1 节课" in week_answer
    assert "线性代数" in week_answer
    assert "数据结构" not in week_answer


def test_chat_auth_required_answer_and_no_fabrication(
    client: TestClient, device: DeviceClient
) -> None:
    school_id = _school_uuid(client, device)
    messages = [
        {"role": "user", "content": "明天有什么课"},
        {
            "role": "assistant",
            "content": "",
            "toolCalls": [
                {
                    "id": "call_1",
                    "type": "function",
                    "function": {
                        "name": "academic_get_schedule",
                        "arguments": '{"day": "tomorrow"}',
                    },
                }
            ],
        },
        {
            "role": "tool",
            "toolCallId": "call_1",
            "content": json.dumps(
                {
                    "tool": "academic_get_schedule",
                    "arguments": {"day": "tomorrow"},
                    "result": {
                        "ok": False,
                        "error": {
                            "kind": "AUTH_REQUIRED",
                            "message": "尚未绑定",
                            "retryable": False,
                        },
                    },
                },
                ensure_ascii=False,
            ),
        },
    ]
    response = client.post(
        "/v1/ai/chat",
        headers=device.headers,
        json={
            "model": MODEL,
            "schoolId": school_id,
            "messages": messages,
            "tools": ["academic_get_schedule"],
        },
    )
    answer = "".join(delta.get("content", "") for delta in _deltas(_parse_sse(response.text)))
    assert "绑定校园账号" in answer


def test_chat_validation_policy_and_rate_limit(
    client: TestClient, device: DeviceClient, monkeypatch
) -> None:
    school_id = _school_uuid(client, device)
    base = {
        "model": MODEL,
        "schoolId": school_id,
        "messages": [{"role": "user", "content": "你好"}],
    }
    assert_problem(
        client.post("/v1/ai/chat", headers=device.headers, json={**base, "model": "unknown-model"}),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        client.post("/v1/ai/chat", json=base),
        401,
        "UNAUTHORIZED",
    )

    _set_policy(school_id, {"allowCloudOrchestration": False, "modelAllowlist": []})
    assert_problem(client.post("/v1/ai/chat", headers=device.headers, json=base), 400, "BAD_REQUEST")
    _set_policy(
        school_id,
        {"allowCloudOrchestration": True, "modelAllowlist": []},
    )

    monkeypatch.setattr(settings, "ai_rate_limit_per_minute", 2)
    for _ in range(2):
        ok = client.post("/v1/ai/chat", headers=device.headers, json=base)
        assert ok.status_code == 200
    limited = client.post("/v1/ai/chat", headers=device.headers, json=base)
    assert_problem(limited, 429, "RATE_LIMITED_API")
    assert limited.headers.get("Retry-After")
