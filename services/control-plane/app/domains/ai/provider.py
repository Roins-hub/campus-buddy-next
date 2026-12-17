"""模型上游适配器：mock（本地/CI 确定性回放，支持工具调用）与 OpenAI 兼容云端模型。

零留存：本模块不写日志正文；只由路由层记录 token 用量与延迟。
"""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Protocol

from app.core.config import Settings, settings
from app.domains.ai.schemas import ChatMessage, ChatRequest

WEEKDAY_NAMES = {1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六", 7: "周日"}

TOOL_SPECS: dict[str, dict[str, Any]] = {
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
                "day": {"type": "string", "enum": ["today", "tomorrow", "this_week", "next_week"]},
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


@dataclass
class UsageTracker:
    tokens_in: int = 0
    tokens_out: int = 0


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 2) if text else 0


def _sse_chunk(
    *,
    completion_id: str,
    model: str,
    delta: dict[str, Any],
    finish_reason: str | None = None,
    usage: dict[str, int] | None = None,
) -> str:
    body: dict[str, Any] = {
        "id": completion_id,
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}],
    }
    if usage is not None:
        body["usage"] = usage
    return f"data: {json.dumps(body, ensure_ascii=False)}\n\n"


class ChatProvider(Protocol):
    name: str
    context_window: int
    ready: bool

    def models(self) -> list[str]: ...
    def stream_chat(self, request: ChatRequest, tracker: UsageTracker) -> Iterator[str]: ...


# ---------------------------------------------------------------------------
# mock provider（本地/CI 确定性回放；不调用任何外部服务）
# ---------------------------------------------------------------------------

_SYSTEM_CONTEXT_MARKER = "CURRENT_CONTEXT:"


def _parse_context(messages: list[ChatMessage]) -> dict[str, Any]:
    for message in messages:
        if message.role != "system":
            continue
        for line in message.content.splitlines():
            if line.startswith(_SYSTEM_CONTEXT_MARKER):
                try:
                    parsed = json.loads(line[len(_SYSTEM_CONTEXT_MARKER) :].strip())
                    if isinstance(parsed, dict):
                        return parsed
                except json.JSONDecodeError:
                    continue
    return {}


def _last_user_text(messages: list[ChatMessage]) -> tuple[str, int]:
    for index in range(len(messages) - 1, -1, -1):
        if messages[index].role == "user":
            return messages[index].content, index
    return "", -1


def _tool_messages_since(messages: list[ChatMessage], start_index: int) -> list[dict[str, Any]]:
    collected: list[dict[str, Any]] = []
    for message in messages[start_index + 1 :]:
        if message.role != "tool":
            continue
        try:
            parsed = json.loads(message.content)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            collected.append(parsed)
    return collected


def _choose_tool(text: str, available: list[str]) -> tuple[str, dict[str, Any]] | None:
    knowledge_keywords = (
        "补考",
        "请假",
        "复核",
        "制度",
        "规定",
        "办法",
        "指南",
        "材料",
        "流程",
        "申请",
        "规章",
        "政策",
        "手续",
        "办事",
    )
    if any(keyword in text for keyword in knowledge_keywords):
        return ("knowledge_search", {"query": text[:500], "topK": 5}) if "knowledge_search" in available else None
    if any(keyword in text for keyword in ("成绩", "绩点", "分数", "gpa", "GPA", "挂科")):
        return ("academic_get_grades", {}) if "academic_get_grades" in available else None
    if any(keyword in text for keyword in ("考试", "考场", "座位")):
        return ("academic_get_exams", {}) if "academic_get_exams" in available else None
    if any(keyword in text for keyword in ("校历", "第几周", "教学周")):
        return ("academic_get_calendar", {}) if "academic_get_calendar" in available else None
    if any(keyword in text for keyword in ("课", "明天", "今天", "本周", "下周", "几节", "上课")):
        if "academic_get_schedule" not in available:
            return None
        if "明天" in text:
            day = "tomorrow"
        elif "下周" in text:
            day = "next_week"
        elif any(keyword in text for keyword in ("本周", "这周", "还有", "几节", "剩余")):
            day = "this_week"
        elif "今天" in text:
            day = "today"
        else:
            day = "today"
        return ("academic_get_schedule", {"day": day})
    return None


def _format_tool_error(error: dict[str, Any]) -> str:
    kind = str(error.get("kind", "INTERNAL"))
    if kind == "AUTH_REQUIRED":
        return (
            "你还没有绑定校园账号，暂时不能查询个人课表、成绩等数据。"
            "请先在「我的」或「今天」页面点击「绑定学校账号」，完成后再来问我；"
            "也可以在「导入」页面手工导入课表。"
        )
    if kind == "UPSTREAM_DOWN":
        return "学校系统暂时不可用，本次没有查到最新数据。请稍后重试，我不会用旧数据代替。"
    if kind == "RATE_LIMITED":
        return "学校系统请求过于频繁，请稍后再试。"
    if kind == "SCHEMA_CHANGED":
        return "学校系统页面结构发生变化，该查询暂时维护中，请稍后再试或前往学校官方入口查看。"
    if kind == "NOT_CONFIGURED":
        return "当前学校尚未配置该查询能力，请稍后再试或联系管理员。"
    return "本次查询没有成功，请稍后重试；如果持续失败，可以前往学校官方入口查询。"


def _format_schedule(data: dict[str, Any], arguments: dict[str, Any], context: dict[str, Any], user_text: str) -> str:
    courses = data.get("courses") or []
    term = str(data.get("term") or context.get("term") or "本学期")
    week = data.get("teachingWeek") or context.get("teachingWeek")
    asked_remaining = any(keyword in user_text for keyword in ("还剩", "还有几", "剩余"))
    if asked_remaining and week:
        today_weekday = int(context.get("weekday") or 0)
        hour = int(context.get("hour") or 18)
        if hour < 12:
            remaining = [c for c in courses if int(c.get("weekday", 0)) >= today_weekday]
        else:
            remaining = [c for c in courses if int(c.get("weekday", 0)) > today_weekday]
        if not remaining:
            return f"{term} 第 {week} 教学周，按当前时间计算，本周剩余时间已经没有课程了。"
        parts = []
        for course in remaining:
            weekday = WEEKDAY_NAMES.get(int(course.get("weekday", 0)), "")
            location = f"（{course['location']}）" if course.get("location") else ""
            parts.append(f"{weekday} {course.get('periods', '')} {course.get('name', '')}{location}".strip())
        return (
            f"{term} 第 {week} 教学周，按当前时间计算，本周还剩 {len(remaining)} 节课：\n"
            + "\n".join(f"- {part}" for part in parts)
            + "\n已过去的课程未计入。"
        )
    if not courses:
        return f"{term} 第 {week} 教学周没有课程安排。"
    day = str(arguments.get("day") or "today")
    if day == "tomorrow":
        date_part = context.get("tomorrowDate")
        weekday_part = context.get("tomorrowWeekdayName")
        prefix = f"明天（{date_part}，{weekday_part}）" if date_part else "明天"
    elif day == "next_week":
        prefix = "下周"
    elif day == "this_week":
        prefix = "本周"
    else:
        date_part = context.get("date")
        weekday_part = context.get("weekdayName")
        prefix = f"今天（{date_part}，{weekday_part}）" if date_part else "今天"
    lines = [f"{prefix}是 {term} 第 {week} 教学周，共 {len(courses)} 门课程："]
    for course in courses:
        weekday = WEEKDAY_NAMES.get(int(course.get("weekday", 0)), "")
        teacher = f"，{course['teacher']}" if course.get("teacher") else ""
        location = course.get("location") or "地点未公布"
        lines.append(
            f"- {weekday} {course.get('periods', '')} {course.get('name', '')}（{location}{teacher}）"
        )
    return "\n".join(lines)


def _format_tool_result(entry: dict[str, Any], context: dict[str, Any], user_text: str) -> str:
    tool_name = str(entry.get("tool", ""))
    arguments = entry.get("arguments") if isinstance(entry.get("arguments"), dict) else {}
    result = entry.get("result") if isinstance(entry.get("result"), dict) else {}
    if not result.get("ok"):
        error = result.get("error") if isinstance(result.get("error"), dict) else {}
        return _format_tool_error(error)
    data = result.get("data") if isinstance(result.get("data"), dict) else {}
    if tool_name == "knowledge_search":
        chunks = data.get("chunks") or []
        if not chunks:
            return "知识库里没有找到相关规定，建议咨询辅导员或查阅学校官网；我不会编造条款。"
        lines = ["根据知识库检索结果："]
        for chunk in chunks[:3]:
            title = chunk.get("docTitle", "")
            page = chunk.get("page")
            reference = f"《{title}》" + (f"第 {page} 页" if page else "")
            lines.append(f"- {reference}：{chunk.get('snippet', '')}")
        lines.append("以上为知识库原文摘录，具体办理请以学校最新通知为准；需要本人提交的事项请前往学校官方入口办理，我不能代为提交。")
        return "\n".join(lines)
    if tool_name == "academic_get_schedule":
        return _format_schedule(data, arguments, context, user_text)
    if tool_name == "academic_get_grades":
        items = data.get("items") or []
        if not items:
            return "本学期暂无成绩记录。"
        gpa = data.get("weightedGpa")
        lines = [f"本学期学分加权绩点为 {gpa}（仅供参考，以教务处为准）。成绩明细："]
        for item in items[:10]:
            lines.append(
                f"- {item.get('name', '')}：{item.get('score', '—')}（{item.get('credit', '')} 学分，绩点 {item.get('gradePoint', '')}）"
            )
        return "\n".join(lines)
    if tool_name == "academic_get_exams":
        items = data.get("items") or []
        if not items:
            return "暂无考试安排。"
        lines = [f"共 {len(items)} 场考试："]
        for item in items:
            seat = f"，座位 {item['seat']}" if item.get("seat") else ""
            lines.append(f"- {item.get('course', '')}：{item.get('time', '')}，{item.get('location', '')}{seat}")
        return "\n".join(lines)
    if tool_name == "academic_get_calendar":
        return (
            f"{data.get('date', '')} 是{data.get('weekdayName', '')}，"
            f"{data.get('term', '')} 第 {data.get('teachingWeek', '')} 教学周。{data.get('calendarNote', '')}"
        ).strip()
    return "已完成查询。"


class MockChatProvider:
    """确定性回放模型：根据用户问题决定调用哪个工具，再基于工具结果生成中文回答。

    仅用于本地/CI/离线演示；不代表真实模型效果。真实模型通过 openai_compatible 接入。
    """

    name = "mock"
    context_window = 8192
    ready = True

    def __init__(self, default_model: str = "campus-mock-1") -> None:
        self.default_model = default_model

    def models(self) -> list[str]:
        return [self.default_model]

    def stream_chat(self, request: ChatRequest, tracker: UsageTracker) -> Iterator[str]:
        completion_id = f"chatcmpl-{uuid.uuid4().hex[:16]}"
        user_text, user_index = _last_user_text(request.messages)
        available = [name for name in (request.tools or []) if name in TOOL_SPECS]
        context = _parse_context(request.messages)
        tool_messages = _tool_messages_since(request.messages, user_index)
        tracker.tokens_in = estimate_tokens("\n".join(m.content for m in request.messages))

        if tool_messages:
            answer = _format_tool_result(tool_messages[-1], context, user_text)
            yield from self._stream_text(completion_id, request.model, answer, tracker)
            return

        decision = _choose_tool(user_text, available)
        if decision is None:
            if not any(keyword in user_text for keyword in ("课", "成绩", "考试", "校历", "第几周")) and user_text.strip():
                answer = (
                    "我可以帮你查询校历与教学周、课表、成绩、考试安排，以及校内制度和办事指南。"
                    "涉及选课、评教、请假提交、缴费等写操作，请前往学校官方入口办理，我不能代为提交。"
                )
            else:
                answer = "当前学校暂未开通该查询能力，或需要先在「我的」绑定校园账号后再试。"
            yield from self._stream_text(completion_id, request.model, answer, tracker)
            return

        name, arguments = decision
        call_id = f"call_{uuid.uuid4().hex[:12]}"
        delta = {
            "role": "assistant",
            "tool_calls": [
                {
                    "index": 0,
                    "id": call_id,
                    "type": "function",
                    "function": {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)},
                }
            ],
        }
        yield _sse_chunk(
            completion_id=completion_id,
            model=request.model,
            delta=delta,
            finish_reason="tool_calls",
        )
        tracker.tokens_out = estimate_tokens(json.dumps(delta, ensure_ascii=False))
        yield "data: [DONE]\n\n"

    def _stream_text(
        self, completion_id: str, model: str, answer: str, tracker: UsageTracker
    ) -> Iterator[str]:
        step = 12
        for offset in range(0, len(answer), step):
            piece = answer[offset : offset + step]
            delta: dict[str, Any] = {"content": piece}
            if offset == 0:
                delta["role"] = "assistant"
            yield _sse_chunk(completion_id=completion_id, model=model, delta=delta)
        yield _sse_chunk(
            completion_id=completion_id,
            model=model,
            delta={},
            finish_reason="stop",
            usage={
                "prompt_tokens": tracker.tokens_in,
                "completion_tokens": estimate_tokens(answer),
                "total_tokens": tracker.tokens_in + estimate_tokens(answer),
            },
        )
        tracker.tokens_out = estimate_tokens(answer)
        yield "data: [DONE]\n\n"


# ---------------------------------------------------------------------------
# OpenAI 兼容云端适配器（Key 仅来自控制面环境变量；不记录正文）
# ---------------------------------------------------------------------------


class OpenAICompatibleProvider:
    name = "openai_compatible"
    context_window = 128000

    def __init__(self, current: Settings) -> None:
        self._settings = current
        self.ready = bool(current.ai_base_url and current.ai_api_key)

    def models(self) -> list[str]:
        raw = self._settings.ai_models or self._settings.ai_default_model
        return [item.strip() for item in raw.split(",") if item.strip()]

    def _convert_messages(self, messages: list[ChatMessage]) -> list[dict[str, Any]]:
        converted: list[dict[str, Any]] = []
        for message in messages:
            item: dict[str, Any] = {"role": message.role, "content": message.content}
            if message.tool_call_id:
                item["tool_call_id"] = message.tool_call_id
            if message.tool_calls:
                item["tool_calls"] = [
                    {
                        "id": call.id,
                        "type": call.type,
                        "function": {"name": call.function.name, "arguments": call.function.arguments},
                    }
                    for call in message.tool_calls
                ]
            converted.append(item)
        return converted

    def stream_chat(self, request: ChatRequest, tracker: UsageTracker) -> Iterator[str]:
        import httpx

        payload: dict[str, Any] = {
            "model": request.model,
            "messages": self._convert_messages(request.messages),
            "stream": True,
        }
        tool_defs = [
            {"type": "function", "function": TOOL_SPECS[name]}
            for name in (request.tools or [])
            if name in TOOL_SPECS
        ]
        if tool_defs:
            payload["tools"] = tool_defs
        tracker.tokens_in = estimate_tokens("\n".join(message.content for message in request.messages))
        output_chars = 0
        url = f"{self._settings.ai_base_url.rstrip('/')}/chat/completions"
        headers = {"Authorization": f"Bearer {self._settings.ai_api_key}"}
        try:
            with (
                httpx.Client(timeout=self._settings.ai_timeout_seconds) as client,
                client.stream("POST", url, headers=headers, json=payload) as response,
            ):
                if response.status_code >= 400:
                    yield _sse_chunk(
                        completion_id=f"chatcmpl-{uuid.uuid4().hex[:16]}",
                        model=request.model,
                        delta={},
                        finish_reason="stop",
                    )
                    yield (
                        'data: {"error":{"kind":"UPSTREAM_DOWN","message":"模型服务暂时不可用",'
                        '"retryable":true}}\n\n'
                    )
                    yield "data: [DONE]\n\n"
                    return
                saw_done = False
                for line in response.iter_lines():
                    if not line:
                        continue
                    if line.startswith("data:"):
                        data_part = line[5:].strip()
                        if data_part == "[DONE]":
                            saw_done = True
                            yield "data: [DONE]\n\n"
                            break
                        try:
                            parsed = json.loads(data_part)
                        except json.JSONDecodeError:
                            continue
                        if isinstance(parsed, dict):
                            usage = parsed.get("usage")
                            if isinstance(usage, dict):
                                tracker.tokens_in = int(usage.get("prompt_tokens", tracker.tokens_in))
                                tracker.tokens_out = int(
                                    usage.get("completion_tokens", tracker.tokens_out)
                                )
                            for choice in parsed.get("choices") or []:
                                delta = choice.get("delta") or {}
                                output_chars += len(str(delta.get("content") or ""))
                                for call in delta.get("tool_calls") or []:
                                    function = call.get("function") or {}
                                    output_chars += len(str(function.get("arguments") or ""))
                        yield f"{line}\n\n"
                if not saw_done:
                    yield "data: [DONE]\n\n"
        except httpx.HTTPError:
            yield (
                'data: {"error":{"kind":"UPSTREAM_DOWN","message":"模型服务暂时不可用",'
                '"retryable":true}}\n\n'
            )
            yield "data: [DONE]\n\n"
        finally:
            if tracker.tokens_out == 0 and output_chars:
                tracker.tokens_out = max(1, output_chars // 2)


def get_provider() -> ChatProvider:
    if settings.ai_provider == "openai_compatible":
        return OpenAICompatibleProvider(settings)
    return MockChatProvider(settings.ai_default_model)
