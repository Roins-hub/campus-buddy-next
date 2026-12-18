"""管理员账号引导 CLI（P1-F，见 ADR-0013）。

用法（在 services/control-plane 目录，先完成数据库迁移）：
    uv run python -m app.admin_bootstrap --username admin --password '<至少 8 位>' \\
        [--role platform_admin|school_admin] [--school-slug example-univ] [--display-name 运营管理员]

也可通过环境变量 CAMPUS_CP_BOOTSTRAP_ADMIN_USERNAME / PASSWORD / ROLE / SCHOOL_SLUG / DISPLAY_NAME 提供。
同名账号已存在时只启用账号并更新密码（不覆盖角色与绑定学校）；不写审计、不打印密码。
"""

from __future__ import annotations

import argparse
import json
import os
from collections.abc import Sequence

from sqlmodel import Session, select

from app.core.db import engine
from app.core.security import hash_password, utcnow
from app.domains.admin.models import AdminUser
from app.domains.admin.schemas import USERNAME_RE
from app.domains.school.models import School


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.admin_bootstrap",
        description="创建或重置管理员账号（platform_admin / school_admin）",
    )
    parser.add_argument(
        "--username",
        default=os.environ.get("CAMPUS_CP_BOOTSTRAP_ADMIN_USERNAME", ""),
    )
    parser.add_argument(
        "--password",
        default=os.environ.get("CAMPUS_CP_BOOTSTRAP_ADMIN_PASSWORD", ""),
    )
    parser.add_argument(
        "--role",
        default=os.environ.get("CAMPUS_CP_BOOTSTRAP_ADMIN_ROLE", "platform_admin"),
    )
    parser.add_argument(
        "--school-slug",
        default=os.environ.get("CAMPUS_CP_BOOTSTRAP_ADMIN_SCHOOL_SLUG", ""),
    )
    parser.add_argument(
        "--display-name",
        default=os.environ.get("CAMPUS_CP_BOOTSTRAP_ADMIN_DISPLAY_NAME", ""),
    )
    args = parser.parse_args(argv)

    username = args.username.strip().lower()
    if not USERNAME_RE.fullmatch(username):
        parser.error("username 需为 3～32 位小写字母、数字、点、下划线或连字符，且以字母或数字开头")
    if len(args.password) < 8 or len(args.password) > 128 or not args.password.strip():
        parser.error("password 长度需为 8～128 位且不能全为空白")
    if args.role not in {"platform_admin", "school_admin"}:
        parser.error("role 只能是 platform_admin 或 school_admin")
    display_name = args.display_name.strip() or None
    school_id = None
    with Session(engine) as session:
        if args.role == "school_admin":
            slug = args.school_slug.strip().lower()
            school = session.exec(select(School).where(School.slug == slug)).first()
            if school is None:
                parser.error(f"学校不存在：{slug or '(未提供 --school-slug)'}")
            school_id = school.id
        existing = session.exec(
            select(AdminUser).where(AdminUser.username == username)
        ).first()
        now = utcnow()
        if existing is not None:
            existing.password_hash = hash_password(args.password)
            existing.status = "active"
            existing.updated_at = now
            if display_name is not None:
                existing.display_name = display_name
            session.add(existing)
            result = {
                "status": "updated",
                "username": existing.username,
                "role": existing.role,
                "userId": str(existing.id),
            }
        else:
            admin = AdminUser(
                username=username,
                password_hash=hash_password(args.password),
                role=args.role,
                school_id=school_id,
                display_name=display_name,
                status="active",
                created_at=now,
                updated_at=now,
            )
            session.add(admin)
            session.flush()
            result = {
                "status": "created",
                "username": admin.username,
                "role": admin.role,
                "userId": str(admin.id),
                "schoolId": str(admin.school_id) if admin.school_id else None,
            }
        session.commit()
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
