"""管理台校历与学期接口（P1-E1，10-A2；见 ADR-0011）。

GET 未配置返回空配置；PUT 整体替换并写审计 school.calendar.update（不记录校历全文）。
公共读取 GET /schools/{slug}/calendar 复用同一序列化函数（未配置 404）。
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends
from sqlmodel import Session

from app.api.v1.deps import (
    AdminContext,
    ensure_school_access,
    get_admin_context,
    require_idempotency_key,
)
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow
from app.domains.admin.content_schemas import (
    SchoolCalendarOut,
    SchoolCalendarUpdateIn,
    SchoolTerm,
)
from app.domains.admin.models import SchoolCalendar
from app.domains.community import service as community_service
from app.domains.school.models import School

router = APIRouter(prefix="/admin", tags=["Admin"])


def serialize_calendar(school_id: uuid.UUID, row: SchoolCalendar | None) -> SchoolCalendarOut:
    if row is None:
        return SchoolCalendarOut(school_id=school_id, calendar_note="", terms=[], holidays=[])
    terms = [SchoolTerm.model_validate(item) for item in (row.terms or [])]
    holidays = [date.fromisoformat(item) for item in (row.holidays or [])]
    return SchoolCalendarOut(
        school_id=school_id,
        calendar_note=row.calendar_note or "",
        terms=terms,
        holidays=holidays,
        updated_at=row.updated_at,
        updated_by=row.updated_by,
    )


@router.get(
    "/schools/{school_id}/calendar",
    response_model=SchoolCalendarOut,
    response_model_exclude_none=True,
)
def admin_get_school_calendar(
    school_id: uuid.UUID,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> SchoolCalendarOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)
    row = session.get(SchoolCalendar, school.id)
    return serialize_calendar(school.id, row)


@router.put(
    "/schools/{school_id}/calendar",
    response_model=SchoolCalendarOut,
    response_model_exclude_none=True,
)
def admin_put_school_calendar(
    school_id: uuid.UUID,
    payload: SchoolCalendarUpdateIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> SchoolCalendarOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)

    terms_json = [
        term.model_dump(mode="json", by_alias=True) for term in payload.terms
    ]
    holidays_json = [item.isoformat() for item in payload.holidays]
    now = utcnow()
    row = session.get(SchoolCalendar, school.id)
    if row is None:
        row = SchoolCalendar(school_id=school.id)
    row.calendar_note = payload.calendar_note
    row.terms = terms_json
    row.holidays = holidays_json
    row.updated_at = now
    row.updated_by = admin.actor_id
    session.add(row)
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="school.calendar.update",
        target=f"school:{school.slug}",
        detail={
            "termCount": len(terms_json),
            "holidayCount": len(holidays_json),
            "calendarNoteLength": len(payload.calendar_note),
        },
    )
    session.commit()
    session.refresh(row)
    return serialize_calendar(school.id, row)
