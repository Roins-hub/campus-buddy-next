"""校验学校 profile 与可选 fixture 目录（接入真实学校前的本地门禁）。

用法（在 apps/campus-connector 目录）：
    uv run python scripts/validate_profile.py <profile.yaml>
    uv run python scripts/validate_profile.py <profile.yaml> --fixture tests/fixtures/<school-slug>
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from urllib.parse import urlparse

from campus_connector.egress import check_egress
from campus_connector.errors import ConnectorError
from campus_connector.http_client import load_fixture_routes
from campus_connector.profile import ProfileError, load_profile


def main() -> int:
    parser = argparse.ArgumentParser(description="校验学校 profile（与连接器运行时同一套规则）")
    parser.add_argument("profile", type=Path, help="profile YAML 路径")
    parser.add_argument(
        "--fixture",
        type=Path,
        default=None,
        help="可选：fixture 目录（含 routes.json 与响应文件），校验路由主机均在白名单内",
    )
    args = parser.parse_args()

    try:
        profile = load_profile(args.profile)
    except ProfileError as exc:
        print(f"FAIL: profile 校验失败: {exc}", file=sys.stderr)
        return 1

    print(f"OK: profile 校验通过: school={profile.school.id} ({profile.school.name})")
    print(f"    adapter: {profile.adapter_id} (kit={profile.adapter.kit})")
    print(f"    capabilities: {', '.join(profile.adapter.capabilities) or '-'}")
    print(f"    egressAllowlist: {', '.join(profile.egress_allowlist)}")
    print(
        "    calendar: "
        f"terms={len(profile.calendar.terms)}, "
        f"anchor={profile.calendar.teaching_week_anchor.date} "
        f"week={profile.calendar.teaching_week_anchor.week}"
    )
    print(
        "    rateLimit: "
        f"rps={profile.rate_limit.rps}, loginFailureLimit={profile.rate_limit.login_failure_limit}"
    )

    if args.fixture is not None:
        fixture_dir = args.fixture
        routes_file = fixture_dir / "routes.json"
        if not routes_file.is_file():
            print(f"FAIL: fixture 目录缺少 routes.json: {fixture_dir}", file=sys.stderr)
            return 1
        try:
            routes = load_fixture_routes(fixture_dir)
        except (OSError, ValueError, KeyError) as exc:
            print(f"FAIL: fixture 路由/响应文件解析失败: {exc}", file=sys.stderr)
            return 1
        if not routes:
            print("FAIL: routes.json 中没有任何路由", file=sys.stderr)
            return 1
        for route in routes:
            parsed = urlparse(route.url)
            if parsed.scheme not in {"http", "https"} or not parsed.hostname:
                print(f"FAIL: fixture 路由 URL 非法: {route.url}", file=sys.stderr)
                return 1
            try:
                check_egress(route.url, profile.egress_allowlist)
            except ConnectorError as exc:
                print(f"FAIL: fixture 路由主机不在 egressAllowlist: {route.url} ({exc.message})", file=sys.stderr)
                return 1
        print(f"OK: fixture 路由校验通过: {len(routes)} 条路由，主机均在 egressAllowlist 内")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
