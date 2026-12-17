"""测试用最小 MCP stdio 服务器（newline JSON-RPC 2.0）。

支持 initialize 与 tools/call；arguments 含 crash=true 时进程直接退出（模拟连接器崩溃）。
"""

from __future__ import annotations

import json
import sys


def main() -> None:
    for line in sys.stdin:
        text = line.strip()
        if not text:
            continue
        message = json.loads(text)
        method = message.get("method")
        request_id = message.get("id")
        if request_id is None:
            continue
        if method == "initialize":
            result: dict = {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "serverInfo": {"name": "fake-mcp", "version": "0.1.0"},
            }
        elif method == "tools/call":
            params = message.get("params") or {}
            name = params.get("name")
            arguments = params.get("arguments") or {}
            if arguments.get("crash"):
                sys.exit(3)
            if name == "academic_get_schedule":
                envelope = {
                    "ok": True,
                    "data": {"courses": [{"name": "高等数学", "weekday": 5, "periods": "1-2节"}]},
                }
            elif name == "academic_get_exams":
                envelope = {"ok": True, "data": {"items": []}}
            else:
                envelope = {
                    "ok": False,
                    "error": {"kind": "UNKNOWN", "message": "未支持", "retryable": False},
                }
            result = {
                "content": [{"type": "text", "text": json.dumps(envelope, ensure_ascii=False)}]
            }
        else:
            result = {}
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": request_id, "result": result}) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
