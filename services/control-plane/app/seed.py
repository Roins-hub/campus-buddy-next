"""开发/测试用 seed：写入虚构示例学校 example-univ（与契约示例 profile 一致）。

用法（在 services/control-plane 目录）：
    uv run python -m app.seed

注意：生产环境应使用 Alembic 迁移建表后再执行 seed；不写入任何真实学校账号或凭据。
"""

from __future__ import annotations

from sqlmodel import Session, select

from app.core.config import settings
from app.core.db import create_db_and_tables, engine
from app.core.security import utcnow
from app.domains.admin.models import SchoolCalendar
from app.domains.school.models import Campus, School, SchoolProfile

EXAMPLE_SLUG = "example-univ"

# 与桌面端 fixture 一致的示例校历（2026-2027 学年两学期 + 国庆假期）
EXAMPLE_CALENDAR: dict[str, object] = {
    "calendar_note": "校历以学校官网公布为准；节假日仅用于课表推算。",
    "terms": [
        {
            "name": "2026-2027 学年第一学期",
            "startDate": "2026-09-07",
            "endDate": "2027-01-15",
            "firstWeekMonday": "2026-09-07",
        },
        {
            "name": "2026-2027 学年第二学期",
            "startDate": "2027-03-01",
            "endDate": "2027-07-09",
            "firstWeekMonday": "2027-03-01",
        },
    ],
    "holidays": ["2026-10-01", "2026-10-02", "2026-10-03"],
}


def seed_example_calendar(session: Session, school: School) -> bool:
    if session.get(SchoolCalendar, school.id) is not None:
        return False
    session.add(
        SchoolCalendar(
            school_id=school.id,
            calendar_note=str(EXAMPLE_CALENDAR["calendar_note"]),
            terms=list(EXAMPLE_CALENDAR["terms"]),  # type: ignore[arg-type]
            holidays=list(EXAMPLE_CALENDAR["holidays"]),  # type: ignore[arg-type]
            updated_at=utcnow(),
            updated_by="seed",
        )
    )
    session.commit()
    return True


def seed_demo_school(session: Session) -> bool:
    existing = session.exec(select(School).where(School.slug == EXAMPLE_SLUG)).first()
    if existing is not None:
        seed_example_calendar(session, existing)
        return False
    now = utcnow()
    school = School(
        slug=EXAMPLE_SLUG,
        name="示例大学",
        short_name="示例大",
        city="示例市",
        domains=["example.edu.cn"],
        status="pilot",
        policy={
            # 虚构示例学校允许云端模型编排（P1-B 演示用；真实学校默认收紧，由学校策略控制）
            "allowCloudOrchestration": True,
            "allowTelemetry": False,
            "allowOfflineCache": False,
            "contentRetentionDays": 30,
        },
        created_at=now,
        updated_at=now,
    )
    session.add(school)
    session.flush()
    session.add(
        Campus(
            school_id=school.id,
            id="main",
            name="主校区",
            code="01",
            timezone="Asia/Shanghai",
        )
    )
    session.add(
        SchoolProfile(
            school_id=school.id,
            version="2026.12.1",
            min_client="1.0.0",
            capabilities=[
                "auth.cas",
                "auth.jw_password",
                "academic.calendar",
                "academic.schedule",
                "academic.grades",
                "academic.exams",
            ],
            # 本地示例 profile 未签名；真实学校 profile 必须签名（signature_required=true）
            signature_required=False,
            download_url=None,
            published_at=now,
            created_at=now,
        )
    )
    session.add(
        SchoolCalendar(
            school_id=school.id,
            calendar_note=str(EXAMPLE_CALENDAR["calendar_note"]),
            terms=list(EXAMPLE_CALENDAR["terms"]),  # type: ignore[arg-type]
            holidays=list(EXAMPLE_CALENDAR["holidays"]),  # type: ignore[arg-type]
            updated_at=now,
            updated_by="seed",
        )
    )
    session.commit()
    return True


def main() -> None:
    if not settings.seed_demo_school:
        print("CAMPUS_CP_SEED_DEMO_SCHOOL=false，跳过 seed")
        return
    from app.domains.knowledge.sample_docs import seed_example_knowledge

    create_db_and_tables()
    with Session(engine) as session:
        created = seed_demo_school(session)
        knowledge_count = seed_example_knowledge(session)
    print("seeded example-univ" if created else "example-univ already exists")
    print(f"seeded {knowledge_count} example knowledge docs")


if __name__ == "__main__":
    main()
