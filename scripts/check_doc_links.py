#!/usr/bin/env python3
"""相对链接检查：确保 Markdown 文档内的相对链接指向真实文件。

扫描 README.md 与 docs/**/*.md，忽略 http(s)/mailto/锚点与代码块内的示例。
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")


def iter_markdown_files() -> list[Path]:
    files = [REPO / "README.md"]
    files.extend(sorted((REPO / "docs").rglob("*.md")))
    return [path for path in files if path.exists()]


def strip_fenced_code(text: str) -> str:
    lines: list[str] = []
    in_fence = False
    for line in text.splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if not in_fence:
            lines.append(line)
    return "\n".join(lines)


def main() -> int:
    failures: list[str] = []
    checked = 0
    for md_file in iter_markdown_files():
        text = strip_fenced_code(md_file.read_text(encoding="utf-8"))
        for match in LINK_RE.finditer(text):
            target = match.group(1).strip().split()[0]
            if not target or target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            target_path = target.split("#", 1)[0]
            if not target_path:
                continue
            checked += 1
            resolved = (md_file.parent / target_path).resolve()
            if not resolved.exists():
                failures.append(f"{md_file.relative_to(REPO)} -> {target}")
    if failures:
        print(f"FAILED: 相对链接失效（{len(failures)} 项，检查 {checked} 条）")
        for item in failures:
            print(f"  - {item}")
        return 1
    print(f"OK: 文档相对链接检查通过（{checked} 条）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
