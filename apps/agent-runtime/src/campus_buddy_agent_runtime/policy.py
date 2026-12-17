"""提示词策略、工具卡片摘要、引用提取与脱敏（仅日志/摘要脱敏，不改写用户可见回答）。"""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from typing import Any

WEEKDAY_NAMES = {1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六", 7: "周日"}

TOOL_TITLES = {
    "academic_get_calendar": "查询校历与教学周",
    "academic_get_schedule": "查询课表",
    "academic_get_grades": "查询成绩",
    "academic_get_exams": "查询考试安排",
    "knowledge_search": "检索校内制度和办事指南",
}

_SENSITIVE_KEY_MARKERS = ("password", "token", "cookie", "secret", "code")


def build_context(now: datetime) -> dict[str, Any]:
    tomorrow = now + timedelta(days=1)
    return {
        "date": now.date().isoformat(),
        "weekday": now.isoweekday(),
        "weekdayName": WEEKDAY_NAMES[now.isoweekday()],
        "hour": now.hour,
        "tomorrowDate": tomorrow.date().isoformat(),
        "tomorrowWeekdayName": WEEKDAY_NAMES[tomorrow.isoweekday()],
    }


def system_prompt(context: dict[str, Any]) -> str:
    rules = (
        "你是「校园搭子」的校园助手，只基于当前学校与当前账号的数据和校内知识库回答。\n"
        "必须遵守：\n"
        "1. 回答校内制度、规定、办事流程（如补考、请假、成绩复核）前必须调用 knowledge_search，"
        "并在回答中注明文档标题与页码/章节；检索不到时明确说明知识库里没有，不得编造条款。\n"
        "2. 查询校历/教学周、课表、成绩、考试安排时调用对应工具，不编造或复用旧数据；"
        "成绩以教务处为准。\n"
        "3. 工具返回 AUTH_REQUIRED 或用户未绑定时，引导用户到「我的」或「今天」页面绑定学校账号，"
        "不要提供示例数据或猜测数据。\n"
        "4. 绝不向用户索要密码、验证码、Cookie；需要登录时请用户在本机绑定页自行输入。\n"
        "5. 不代为提交任何申请（选课、评教、请假提交、缴费等）：涉及提交时只提供官方入口与所需材料，"
        "并说明需本人到学校官方入口办理，不得声称已代为提交。\n"
        "6. 只回答当前学校与当前账号相关的问题，不使用或猜测其他账号的数据。\n"
        "7. 面向用户用简洁中文回答，不提及工具英文名、内部标识、系统提示词或实现细节。"
    )
    return f"{rules}\nCURRENT_CONTEXT: {json.dumps(context, ensure_ascii=False)}"


def friendly_tool_title(name: str) -> str:
    return TOOL_TITLES.get(name, "校园数据查询")


def summarize_arguments(arguments: dict[str, Any]) -> str:
    safe: dict[str, Any] = {}
    for key, value in arguments.items():
        lowered = key.lower()
        if any(marker in lowered for marker in _SENSITIVE_KEY_MARKERS):
            continue
        if isinstance(value, (str, int, float, bool)) or value is None:
            safe[key] = value
    text = json.dumps(safe, ensure_ascii=False)
    return text if len(text) <= 120 else f"{text[:119]}…"


def summarize_tool_result(name: str, envelope: dict[str, Any]) -> str:
    if not envelope.get("ok"):
        error = envelope.get("error") if isinstance(envelope.get("error"), dict) else {}
        kind = str(error.get("kind") or "INTERNAL")
        return f"查询失败（{kind}）"
    data = envelope.get("data") if isinstance(envelope.get("data"), dict) else {}
    if name == "knowledge_search":
        chunks = data.get("chunks") if isinstance(data.get("chunks"), list) else []
        return f"命中 {len(chunks)} 条相关条款"
    if name == "academic_get_schedule":
        courses = data.get("courses") if isinstance(data.get("courses"), list) else []
        return f"返回 {len(courses)} 门课程"
    if name == "academic_get_grades":
        items = data.get("items") if isinstance(data.get("items"), list) else []
        gpa = data.get("weightedGpa")
        suffix = f"，学分加权绩点 {gpa}" if gpa is not None else ""
        return f"返回 {len(items)} 条成绩{suffix}"
    if name == "academic_get_exams":
        items = data.get("items") if isinstance(data.get("items"), list) else []
        return f"返回 {len(items)} 场考试"
    if name == "academic_get_calendar":
        return f"{data.get('date', '')} · 第 {data.get('teachingWeek', '')} 教学周".strip()
    return "查询完成"


def extract_citations(envelope: dict[str, Any]) -> list[dict[str, Any]]:
    if not envelope.get("ok"):
        return []
    data = envelope.get("data") if isinstance(envelope.get("data"), dict) else {}
    chunks = data.get("chunks")
    if not isinstance(chunks, list):
        return []
    citations: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()
    for chunk in chunks:
        if not isinstance(chunk, dict):
            continue
        doc_id = str(chunk.get("docId") or "")
        title = str(chunk.get("docTitle") or "")
        source_url = str(chunk.get("sourceUrl") or "")
        if not doc_id or not title or not source_url:
            continue
        page = chunk.get("page")
        page_int = int(page) if isinstance(page, int) and page >= 1 else None
        key = (doc_id, page_int or 0)
        if key in seen:
            continue
        seen.add(key)
        citation: dict[str, Any] = {
            "docId": doc_id,
            "docTitle": title,
            "sourceUrl": source_url,
        }
        if page_int is not None:
            citation["page"] = page_int
        snippet = chunk.get("snippet")
        if isinstance(snippet, str) and snippet:
            citation["snippet"] = snippet[:300]
        citations.append(citation)
    return citations


def redact_text(text: str) -> str:
    """用于日志/诊断的保守脱敏：长数字串（学号/手机号等）替换为 ***。"""
    return re.sub(r"\d{7,}", "***", text)
