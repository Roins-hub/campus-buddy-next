"""测试替身：脚本化模型客户端、工具提供者、SSE 解析与运行时构造。"""

from __future__ import annotations

import json
import threading
from datetime import datetime
from typing import Any

from campus_buddy_agent_runtime.config import Settings
from campus_buddy_agent_runtime.model_client import ModelToolCall
from campus_buddy_agent_runtime.runtime import AgentRuntime

DEFAULT_NOW = datetime(2026, 12, 17, 10, 0, 0)  # 周四 10:00，便于断言日期/星期/剩余课时

DEFAULT_MODELS = [
    {
        "id": "campus-mock-1",
        "provider": "mock",
        "contextWindow": 8192,
        "modalities": ["text"],
        "allowed": True,
    }
]

DEFAULT_KNOWLEDGE = {
    "ok": True,
    "data": {
        "chunks": [
            {
                "docId": "doc-makeup",
                "docTitle": "补考申请指南",
                "page": 1,
                "snippet": "学生须在考试结束后 5 个工作日内提交补考申请。",
                "sourceUrl": "https://www.example.edu.cn/rules/makeup-exam",
                "score": 0.92,
            },
            {
                "docId": "doc-makeup",
                "docTitle": "补考申请指南",
                "page": 2,
                "snippet": "补考申请由开课学院审核，逾期不再受理。",
                "sourceUrl": "https://www.example.edu.cn/rules/makeup-exam",
                "score": 0.81,
            },
        ],
        "tookMs": 3,
    },
}


class FakeModelClient:
    def __init__(
        self,
        script: list[Any] | None = None,
        *,
        models: list[dict[str, Any]] | None = None,
        knowledge: dict[str, Any] | None = None,
    ) -> None:
        self.script: list[Any] = list(script or [])
        self.models = DEFAULT_MODELS if models is None else models
        self.knowledge = DEFAULT_KNOWLEDGE if knowledge is None else knowledge
        self.payloads: list[dict[str, Any]] = []
        self.knowledge_calls: list[dict[str, Any]] = []
        self.tokens: list[str] = []
        self._lock = threading.Lock()

    def list_models(self, token: str, school_id: str | None) -> list[dict[str, Any]]:
        self.tokens.append(token)
        return list(self.models)

    def knowledge_search(
        self, token: str, school_id: str, query: str, top_k: int = 5
    ) -> dict[str, Any]:
        self.tokens.append(token)
        with self._lock:
            self.knowledge_calls.append({"schoolId": school_id, "query": query, "topK": top_k})
        return self.knowledge

    def stream_chat(self, token: str, payload: dict[str, Any]):
        self.tokens.append(token)
        with self._lock:
            self.payloads.append(payload)
            step = self.script.pop(0) if self.script else [("delta", "好的。")]
        if callable(step):
            step = step(payload)
        yield from step


class SlowModelClient(FakeModelClient):
    """首段输出后阻塞，直到 release 被置位；用于测试取消。"""

    def __init__(self, release: threading.Event, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.release = release

    def stream_chat(self, token: str, payload: dict[str, Any]):
        self.tokens.append(token)
        self.payloads.append(payload)
        yield ("delta", "正在查询")
        self.release.wait(timeout=5)
        yield ("delta", "迟到内容")


class FakeToolProvider:
    def __init__(self, responses: dict[str, Any] | None = None) -> None:
        self.responses = dict(responses or {})
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.closed = False

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        self.calls.append((name, dict(arguments)))
        response = self.responses.get(name)
        if callable(response):
            response = response(arguments)
        return response if response is not None else {"ok": True, "data": {}}

    def close(self) -> None:
        self.closed = True


def tool_call_step(call_id: str, name: str, arguments: dict[str, Any]) -> list[tuple[str, Any]]:
    return [
        (
            "tool_calls",
            [
                ModelToolCall(
                    id=call_id,
                    name=name,
                    arguments=json.dumps(arguments, ensure_ascii=False),
                )
            ],
        )
    ]


def multi_tool_call_step(calls: list[tuple[str, str, dict[str, Any]]]) -> list[tuple[str, Any]]:
    return [
        (
            "tool_calls",
            [
                ModelToolCall(
                    id=call_id,
                    name=name,
                    arguments=json.dumps(arguments, ensure_ascii=False),
                )
                for call_id, name, arguments in calls
            ],
        )
    ]


def text_step(*pieces: str) -> list[tuple[str, Any]]:
    return [("delta", piece) for piece in pieces]


def make_runtime(
    model_client: Any,
    *,
    tool_provider: Any = None,
    settings: Settings | None = None,
    now: datetime = DEFAULT_NOW,
) -> AgentRuntime:
    current = settings or Settings(
        ai_model="campus-mock-1",
        control_plane_url="http://127.0.0.1:1",
        max_tool_rounds=3,
        max_history_messages=12,
        request_timeout_seconds=5.0,
    )
    return AgentRuntime(
        current,
        now_provider=lambda: now,
        model_client=model_client,
        tool_provider_factory=lambda request: tool_provider,
    )


def parse_sse(text: str) -> list[dict[str, Any]]:
    frames: list[dict[str, Any]] = []
    for block in text.split("\n\n"):
        block = block.strip()
        if not block:
            continue
        frame: dict[str, Any] = {}
        for line in block.splitlines():
            if line.startswith("id:"):
                frame["id"] = int(line[3:].strip())
            elif line.startswith("event:"):
                frame["event"] = line[6:].strip()
            elif line.startswith("data:"):
                frame["data"] = json.loads(line[5:].strip())
        if frame:
            frames.append(frame)
    return frames
