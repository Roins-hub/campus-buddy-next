"""账号注销到期硬删 CLI（P1-D，见 ADR-0010）。

用法（在 services/control-plane 目录）：
    uv run python -m app.privacy_purge [--now 2027-01-16T00:00:00+00:00] [--dry-run]

扫描 privacy_delete_request 中 scheduled_at <= now 且未完成的工单，硬删残留个人数据并把工单置为
completed；写入系统审计（action=privacy.purge）。可重复执行（幂等）；--dry-run 仅预览不修改数据。
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlmodel import Session

from app.core.db import engine
from app.domains.privacy.service import purge_due


def _parse_now(raw: str | None) -> datetime | None:
    if not raw:
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.privacy_purge",
        description="硬删已到期（注销满 30 天）账号的云端残留数据",
    )
    parser.add_argument(
        "--now",
        default=None,
        help="以指定 ISO-8601 时间作为当前时间（便于演练/测试），默认使用系统当前时间",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅列出到期工单数量，不执行删除",
    )
    args = parser.parse_args(argv)
    now = _parse_now(args.now)
    with Session(engine) as session:
        summary = purge_due(session, now=now, dry_run=args.dry_run)
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
