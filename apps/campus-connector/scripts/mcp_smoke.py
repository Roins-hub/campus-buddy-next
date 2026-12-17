"""MCP stdio 冒烟脚本：启动 campus-connector，校验工具列表与契约一致，并调用一次 auth_get_status。

用法（在 apps/campus-connector 目录）：
    uv run python scripts/mcp_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

from jsonschema import Draft202012Validator
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

CONNECTOR_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = CONNECTOR_DIR.parents[1]
CONTRACT_TOOLS_DIR = REPO_ROOT / "packages" / "contracts" / "tools" / "campus"


def load_contract() -> dict[str, dict]:
    return {
        path.stem: json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(CONTRACT_TOOLS_DIR.glob("*.json"))
    }


async def main() -> int:
    contract = load_contract()
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "campus_connector"],
        cwd=str(CONNECTOR_DIR),
        env=os.environ.copy(),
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

        result = await session.call_tool("auth_get_status", {})
        if result.isError:
            print(f"FAIL: auth_get_status 调用失败: {result.content}")
            return 1
        text = next((getattr(item, "text", None) for item in result.content), None)
        if text is None:
            print("FAIL: auth_get_status 没有返回文本内容")
            return 1
        payload = json.loads(text)
        Draft202012Validator(contract["auth_get_status"]["outputSchema"]).validate(payload)
        print(
            f"OK: MCP 冒烟通过 (server={init.serverInfo.name} {init.serverInfo.version}, "
            f"tools={len(names)}, auth_get_status.ok={payload.get('ok')})"
        )
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
