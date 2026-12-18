"""契约测试：连接器暴露的工具名、输入参数与输出信封必须与 packages/contracts 一致。"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from campus_connector.server import mcp

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACT_TOOLS_DIR = REPO_ROOT / "packages" / "contracts" / "tools" / "campus"

# 各工具的最小合法入参（与契约 inputSchema 对齐）
MINIMAL_ARGS: dict[str, dict[str, Any]] = {
    "auth_get_status": {},
    "auth_bind": {},
    "auth_logout": {},
    "academic_get_calendar": {},
    "academic_get_schedule": {},
    "academic_get_grades": {},
    "academic_get_exams": {},
    "adapter_diagnose": {},
}


def load_contract() -> dict[str, dict]:
    return {
        path.stem: json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(CONTRACT_TOOLS_DIR.glob("*.json"))
    }


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    result = asyncio.run(mcp.call_tool(name, arguments))
    if isinstance(result, dict):
        return result
    # FastMCP 返回 (content_blocks, structured_content) 二元组
    if isinstance(result, tuple) and len(result) == 2 and isinstance(result[1], dict):
        return result[1]
    text = next((getattr(item, "text", None) for item in result), None)
    assert text is not None, f"{name} 没有返回文本内容"
    return json.loads(text)


def test_tool_names_and_inputs_match_contract() -> None:
    contract = load_contract()
    assert contract, "未找到契约工具描述符"
    tools = asyncio.run(mcp.list_tools())
    assert sorted(tool.name for tool in tools) == sorted(contract)
    for tool in tools:
        spec = contract[tool.name]
        actual_props = set((tool.inputSchema.get("properties") or {}).keys())
        expected_props = set((spec["inputSchema"].get("properties") or {}).keys())
        assert actual_props == expected_props, f"{tool.name} 输入参数与契约不一致"


def test_stub_outputs_conform_to_contract() -> None:
    contract = load_contract()
    for name, spec in contract.items():
        payload = call_tool(name, MINIMAL_ARGS[name])
        Draft202012Validator(spec["outputSchema"]).validate(payload)
        assert isinstance(payload["ok"], bool)


def test_unconfigured_stubs_do_not_return_fake_data() -> None:
    # 占位实现尚未接入学校 profile / 教务系统，必须返回可解释错误而不是伪数据
    for name in (
        "auth_bind",
        "academic_get_calendar",
        "academic_get_schedule",
        "academic_get_grades",
        "academic_get_exams",
        "adapter_diagnose",
    ):
        payload = call_tool(name, MINIMAL_ARGS[name])
        assert payload["ok"] is False
        assert payload["error"]["kind"] == "NOT_CONFIGURED"
        assert "data" not in payload
