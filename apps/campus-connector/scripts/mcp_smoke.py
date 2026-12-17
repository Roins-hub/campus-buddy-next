"""MCP stdio 冒烟脚本：校验工具列表/入参与契约一致，并调用工具验证返回信封。

用法（在 apps/campus-connector 目录）：
    uv run python scripts/mcp_smoke.py            # 默认模式：未配置学校 profile
    uv run python scripts/mcp_smoke.py --fixture  # fixture 模式：虚构 example-univ profile + 匿名化 HTML fixture
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

CONNECTOR_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = CONNECTOR_DIR.parents[1]
CONTRACT_TOOLS_DIR = REPO_ROOT / "packages" / "contracts" / "tools" / "campus"
FIXTURE_PROFILE = (
    REPO_ROOT / "packages" / "contracts" / "school-profile" / "examples" / "example-univ.profile.yaml"
)
FIXTURE_DIR = CONNECTOR_DIR / "tests" / "fixtures" / "example-univ"


def load_contract() -> dict[str, dict]:
    return {
        path.stem: json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(CONTRACT_TOOLS_DIR.glob("*.json"))
    }


def extract_payload(result: Any) -> dict[str, Any]:
    if result.isError:
        raise RuntimeError(f"工具调用失败: {result.content}")
    text = next((getattr(item, "text", None) for item in result.content), None)
    if text is None:
        raise RuntimeError("工具没有返回文本内容")
    return json.loads(text)


def validate(contract: dict[str, dict], name: str, payload: dict[str, Any]) -> None:
    Draft202012Validator(contract[name]["outputSchema"]).validate(payload)


async def run(fixture_mode: bool) -> int:
    contract = load_contract()
    env = os.environ.copy()
    env.pop("CAMPUS_CONNECTOR_PROFILE", None)
    env.pop("CAMPUS_CONNECTOR_FIXTURE_DIR", None)
    env.pop("CAMPUS_CONNECTOR_SECRET_BACKEND", None)
    if fixture_mode:
        env["CAMPUS_CONNECTOR_PROFILE"] = str(FIXTURE_PROFILE)
        env["CAMPUS_CONNECTOR_FIXTURE_DIR"] = str(FIXTURE_DIR)
        env["CAMPUS_CONNECTOR_SECRET_BACKEND"] = "memory"

    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "campus_connector"],
        cwd=str(CONNECTOR_DIR),
        env=env,
    )
    async with (
        stdio_client(params) as (read_stream, write_stream),
        ClientSession(read_stream, write_stream) as session,
    ):
        init = await session.initialize()
        listed = await session.list_tools()
        names = sorted(tool.name for tool in listed.tools)
        expected = sorted(contract)
        if names != expected:
            print(f"FAIL: 工具列表与契约不一致\n  actual:   {names}\n  expected: {expected}")
            return 1
        for tool in listed.tools:
            actual_props = set((tool.inputSchema.get("properties") or {}).keys())
            expected_props = set((contract[tool.name]["inputSchema"].get("properties") or {}).keys())
            if actual_props != expected_props:
                print(
                    f"FAIL: {tool.name} 输入参数与契约不一致\n"
                    f"  actual:   {sorted(actual_props)}\n  expected: {sorted(expected_props)}"
                )
                return 1

        status = extract_payload(await session.call_tool("auth_get_status", {}))
        validate(contract, "auth_get_status", status)
        if status.get("ok") is not True or status["data"].get("bound") is not False:
            print(f"FAIL: auth_get_status 返回异常: {status}")
            return 1

        if not fixture_mode:
            calendar = extract_payload(await session.call_tool("academic_get_calendar", {}))
            validate(contract, "academic_get_calendar", calendar)
            if calendar.get("ok") is not False or calendar["error"]["kind"] != "NOT_CONFIGURED":
                print(f"FAIL: 未配置 profile 时 calendar 应返回 NOT_CONFIGURED: {calendar}")
                return 1
            print(
                f"OK: MCP 冒烟通过 (server={init.serverInfo.name} {init.serverInfo.version}, "
                f"mode=unconfigured, tools={len(names)}, calendar=NOT_CONFIGURED)"
            )
            return 0

        calendar = extract_payload(
            await session.call_tool("academic_get_calendar", {"date": "2026-12-17"})
        )
        validate(contract, "academic_get_calendar", calendar)
        calendar_data = calendar.get("data") or {}
        if (
            calendar.get("ok") is not True
            or calendar_data.get("teachingWeek") != 15
            or calendar_data.get("weekday") != 4
        ):
            print(f"FAIL: fixture 模式 calendar 异常: {calendar}")
            return 1

        schedule = extract_payload(await session.call_tool("academic_get_schedule", {}))
        validate(contract, "academic_get_schedule", schedule)
        if schedule.get("ok") is not False or schedule["error"]["kind"] != "AUTH_REQUIRED":
            print(f"FAIL: fixture 模式未绑定时 schedule 应返回 AUTH_REQUIRED: {schedule}")
            return 1

        print(
            f"OK: MCP 冒烟通过 (server={init.serverInfo.name} {init.serverInfo.version}, "
            f"mode=fixture, tools={len(names)}, calendar.week=15, schedule=AUTH_REQUIRED)"
        )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="campus-connector MCP stdio 冒烟")
    parser.add_argument(
        "--fixture",
        action="store_true",
        help="使用虚构 example-univ profile 与匿名化 HTML fixture",
    )
    args = parser.parse_args()
    return asyncio.run(run(args.fixture))


if __name__ == "__main__":
    sys.exit(main())
