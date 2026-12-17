"""工具注册表与两种只读工具来源：桌面回环 toolBridge（复用已绑定连接器）与 MCP stdio（独立运行）。"""

from __future__ import annotations

import json
import logging
import os
import queue
import shlex
import subprocess
import threading
import time
from typing import Any, Protocol

import httpx

from .config import Settings
from .errors import AgentError
from .schemas import RunCreateRequest

logger = logging.getLogger("campus.agent.tools")

ACADEMIC_TOOL_CAPABILITIES: dict[str, str] = {
    "academic_get_calendar": "academic.calendar",
    "academic_get_schedule": "academic.schedule",
    "academic_get_grades": "academic.grades",
    "academic_get_exams": "academic.exams",
}
ALLOWED_CAMPUS_TOOLS = set(ACADEMIC_TOOL_CAPABILITIES)


def resolve_tools(capabilities: list[str] | None, *, has_school: bool) -> list[str]:
    tools: list[str] = []
    for name, capability in ACADEMIC_TOOL_CAPABILITIES.items():
        if capabilities is None or capability in capabilities:
            tools.append(name)
    if has_school and "knowledge_search" not in tools:
        tools.append("knowledge_search")
    return tools


def _error_envelope(kind: str, message: str, retryable: bool | None = None) -> dict[str, Any]:
    return {
        "ok": False,
        "error": {
            "kind": kind,
            "message": message,
            "retryable": (kind in {"UPSTREAM_DOWN", "RATE_LIMITED", "RATE_LIMITED_API", "INTERNAL"})
            if retryable is None
            else retryable,
        },
    }


class ToolProvider(Protocol):
    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]: ...
    def close(self) -> None: ...


class HttpToolBridgeProvider:
    """桌面主进程提供的本机回环工具桥（只读白名单）；复用桌面已绑定的连接器会话。"""

    def __init__(self, url: str, token: str, timeout_seconds: float = 25.0) -> None:
        self.url = url
        self.token = token
        self.timeout_seconds = timeout_seconds

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        if name not in ALLOWED_CAMPUS_TOOLS:
            return _error_envelope("UNSUPPORTED_CAPABILITY", "当前能力不支持该工具", retryable=False)
        try:
            with httpx.Client(timeout=self.timeout_seconds, trust_env=False) as client:
                response = client.post(
                    self.url,
                    headers={"Authorization": f"Bearer {self.token}"},
                    json={"name": name, "arguments": arguments},
                )
        except httpx.HTTPError:
            return _error_envelope("UPSTREAM_DOWN", "本地连接器不可用，请稍后重试")
        if response.status_code >= 400:
            return _error_envelope("UPSTREAM_DOWN", "本地连接器返回异常，请稍后重试")
        try:
            body = response.json()
        except ValueError:
            return _error_envelope("UPSTREAM_DOWN", "本地连接器返回异常，请稍后重试")
        if not isinstance(body, dict) or not isinstance(body.get("ok"), bool):
            return _error_envelope("UPSTREAM_DOWN", "本地连接器返回异常，请稍后重试")
        return body

    def close(self) -> None:
        return None


class McpStdioToolProvider:
    """连接器 MCP stdio 客户端（独立运行/测试用；仅暴露只读教务工具白名单）。"""

    def __init__(
        self,
        command: list[str],
        *,
        cwd: str | None = None,
        env: dict[str, str] | None = None,
        timeout_seconds: float = 25.0,
    ) -> None:
        self.command = command
        self.cwd = cwd
        self.env = env
        self.timeout_seconds = timeout_seconds
        self._process: subprocess.Popen[str] | None = None
        self._responses: queue.Queue[dict[str, Any] | None] = queue.Queue()
        self._next_id = 1
        self._lock = threading.Lock()
        self._exited = False

    def _reader(self, process: subprocess.Popen[str]) -> None:
        assert process.stdout is not None
        responses = self._responses
        try:
            for line in process.stdout:
                text = line.strip()
                if not text:
                    continue
                try:
                    message = json.loads(text)
                except json.JSONDecodeError:
                    continue
                if isinstance(message, dict) and message.get("id") is not None:
                    responses.put(message)
        finally:
            self._exited = True
            responses.put(None)

    def _start(self) -> None:
        if self._process is not None and not self._exited and self._process.poll() is None:
            return
        self._exited = False
        self._responses = queue.Queue()
        process = subprocess.Popen(
            self.command,
            cwd=self.cwd,
            env=self.env or os.environ.copy(),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        self._process = process
        thread = threading.Thread(target=self._reader, args=(process,), daemon=True)
        thread.start()
        self._request(
            "initialize",
            {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "campus-buddy-agent-runtime", "version": "0.1.0"},
            },
        )
        self._write({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def _write(self, payload: dict[str, Any]) -> None:
        process = self._process
        if process is None or process.stdin is None:
            raise AgentError("UPSTREAM_DOWN", "本地连接器不可用", retryable=True)
        process.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        process.stdin.flush()

    def _request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        request_id = self._next_id
        self._next_id += 1
        self._write({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params})
        deadline = time.monotonic() + self.timeout_seconds
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise AgentError("UPSTREAM_DOWN", "本地连接器响应超时", retryable=True)
            try:
                message = self._responses.get(timeout=remaining)
            except queue.Empty as exc:
                raise AgentError("UPSTREAM_DOWN", "本地连接器响应超时", retryable=True) from exc
            if message is None:
                raise AgentError("UPSTREAM_DOWN", "本地连接器进程已退出", retryable=True)
            if int(message.get("id", -1)) != request_id:
                continue
            if isinstance(message.get("error"), dict):
                raise AgentError("UPSTREAM_DOWN", "本地连接器返回协议错误", retryable=True)
            result = message.get("result")
            return result if isinstance(result, dict) else {}

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        if name not in ALLOWED_CAMPUS_TOOLS:
            return _error_envelope("UNSUPPORTED_CAPABILITY", "当前能力不支持该工具", retryable=False)
        with self._lock:
            try:
                self._start()
                result = self._request("tools/call", {"name": name, "arguments": arguments})
            except AgentError as exc:
                return _error_envelope(exc.kind, exc.message, exc.retryable)
            except Exception:  # noqa: BLE001 - 子进程异常统一映射
                logger.warning("mcp tool call failed tool=%s", name)
                return _error_envelope("UPSTREAM_DOWN", "本地连接器不可用，请稍后重试")
        envelope = self._parse_result(result)
        return envelope

    @staticmethod
    def _parse_result(result: dict[str, Any]) -> dict[str, Any]:
        structured = result.get("structuredContent")
        if isinstance(structured, dict) and isinstance(structured.get("ok"), bool):
            return structured
        content = result.get("content")
        if isinstance(content, list):
            for item in content:
                if isinstance(item, dict) and isinstance(item.get("text"), str):
                    try:
                        parsed = json.loads(item["text"])
                    except json.JSONDecodeError:
                        continue
                    if isinstance(parsed, dict) and isinstance(parsed.get("ok"), bool):
                        return parsed
        return _error_envelope("INTERNAL", "连接器返回结果无法解析", retryable=True)

    def close(self) -> None:
        process = self._process
        self._process = None
        if process is None:
            return
        try:
            process.terminate()
            process.wait(timeout=2)
        except Exception:  # noqa: BLE001 - 关闭阶段忽略
            try:
                process.kill()
            except Exception:  # noqa: BLE001
                logger.debug("mcp provider kill failed")


def build_tool_provider(request: RunCreateRequest, current: Settings) -> ToolProvider | None:
    if request.tool_bridge is not None:
        return HttpToolBridgeProvider(
            url=str(request.tool_bridge.url), token=request.tool_bridge.token
        )
    if current.connector_command:
        return McpStdioToolProvider(
            shlex.split(current.connector_command),
            cwd=current.connector_cwd or None,
        )
    return None
