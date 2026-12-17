#!/usr/bin/env python3
"""契约交叉引用校验（漂移门禁）。

校验能力目录 ↔ OpenAPI ↔ 工具描述符 ↔ IPC 通道 ↔ 错误码 ↔ 产品功能映射。
任何一处不对齐都会失败；post-mvp 能力尚未落地的工具描述符按能力阶段放行并打印提示。
只依赖 requirements-dev.txt（PyYAML）；不导入任何业务代码。
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
MVP_MAP = REPO / "docs" / "product" / "mvp-capability-map.md"

METHODS = {"get", "post", "put", "patch", "delete"}
FEATURE_RE = re.compile(r"\| (F-[A-Z]+-\d{2}) \|")
# 校园连接器仅允许认证流程出现写副作用（打开本机绑定页 / 清除本地会话），其余工具必须只读
CAMPUS_WRITE_ALLOWED = {"auth_bind", "auth_logout"}

ERRORS: list[str] = []
PENDING: list[str] = []
CHECKED = 0


def check(condition: bool, message: str) -> None:
    global CHECKED
    CHECKED += 1
    if not condition:
        ERRORS.append(message)


def load_yaml(path: Path):
    with path.open(encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def normalize_path(path: str) -> str:
    """capabilities.yaml 使用带 /v1 前缀的写法；OpenAPI 的 paths 键不含 /v1（在 servers 中声明）。"""
    return path[3:] if path.startswith("/v1/") else path


def main() -> int:
    caps_doc = load_yaml(ROOT / "capabilities/capabilities.yaml")
    spec = load_yaml(ROOT / "openapi/campus-buddy.v1.yaml")
    ipc_doc = load_yaml(ROOT / "ipc/channels.yaml")
    errors_doc = load_yaml(ROOT / "errors/error-codes.yaml")

    operations: set[tuple[str, str]] = set()
    for path, item in (spec.get("paths") or {}).items():
        for method in item:
            if method.lower() in METHODS:
                operations.add((method.upper(), path))

    tools: dict[str, dict] = {}
    for tool_path in sorted(ROOT.glob("tools/*/*.json")):
        with tool_path.open(encoding="utf-8") as fh:
            tool = json.load(fh)
        name = tool.get("name", "")
        check(bool(re.fullmatch(r"[a-z][a-z0-9_]{2,63}", name)), f"tool name invalid: {tool_path}")
        check(name not in tools, f"duplicate tool name: {name}")
        tools[name] = tool

    ipc_names = {ch["name"] for ch in ipc_doc.get("channels", [])}
    error_kinds = {e["kind"] for e in errors_doc.get("errors", [])}

    # 工具描述符自洽性
    for name, tool in tools.items():
        expected_transport = {"campus": "mcp_stdio", "app": "https"}.get(tool.get("namespace"))
        check(
            expected_transport is not None and tool.get("transport") == expected_transport,
            f"tool {name}: namespace/transport mismatch ({tool.get('namespace')}/{tool.get('transport')})",
        )
        for kind in tool.get("errorKinds", []):
            check(kind in error_kinds, f"tool {name}: unknown errorKind {kind}")
        output = tool.get("outputSchema", {})
        props = output.get("properties", {})
        check(output.get("required") == ["ok"], f"tool {name}: outputSchema.required must be ['ok']")
        check("ok" in props, f"tool {name}: outputSchema missing 'ok'")
        if tool.get("errorKinds"):
            check("error" in props, f"tool {name}: outputSchema must declare 'error' when errorKinds is non-empty")
        if tool.get("namespace") == "campus" and tool.get("sideEffects") == "write":
            check(name in CAMPUS_WRITE_ALLOWED, f"campus tool {name}: write side effect not allowed (read-only campus)")

    # 能力目录引用
    referenced_tools: set[str] = set()
    cap_features: set[str] = set()
    cap_ids: set[str] = set()
    for cap in caps_doc.get("capabilities", []):
        cap_id = cap["id"]
        check(cap_id not in cap_ids, f"duplicate capability id: {cap_id}")
        cap_ids.add(cap_id)
        check(cap.get("stage") in {"mvp", "post-mvp", "removed"}, f"{cap_id}: invalid stage")
        cap_features.update(cap.get("features", []))
        contracts = cap.get("contracts") or {}
        for ref in contracts.get("openapi", []) or []:
            try:
                method, path = ref.split(" ", 1)
            except ValueError:
                ERRORS.append(f"{cap_id}: invalid openapi ref {ref!r}")
                continue
            check(
                (method.upper(), normalize_path(path)) in operations,
                f"{cap_id}: openapi ref not found in spec: {ref}",
            )
        for channel in contracts.get("ipc", []) or []:
            check(channel in ipc_names, f"{cap_id}: ipc channel not found: {channel}")
        for tool_name in contracts.get("tools", []) or []:
            referenced_tools.add(tool_name)
            if tool_name not in tools:
                if cap.get("stage") == "post-mvp":
                    PENDING.append(f"{cap_id}（post-mvp）: 工具描述符待补齐 {tool_name}")
                else:
                    ERRORS.append(f"{cap_id}: tool descriptor not found: {tool_name}")

    for name in sorted(set(tools) - referenced_tools):
        ERRORS.append(f"tool {name}: not referenced by any capability in capabilities.yaml")

    # 能力目录 features ↔ 产品功能映射（文件存在时校验双向一致）
    if MVP_MAP.exists():
        map_features = set(FEATURE_RE.findall(MVP_MAP.read_text(encoding="utf-8")))
        for feature in sorted(map_features - cap_features):
            ERRORS.append(f"feature {feature} in mvp-capability-map but not in capabilities.yaml")
        for feature in sorted(cap_features - map_features):
            ERRORS.append(f"feature {feature} in capabilities.yaml but not in mvp-capability-map")

    for note in PENDING:
        print(f"PENDING: {note}")

    if ERRORS:
        print(f"FAILED ({len(ERRORS)} error(s), {CHECKED} check(s))")
        for err in ERRORS:
            print(f"  - {err}")
        return 1

    print(f"OK: {CHECKED} check(s) passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
