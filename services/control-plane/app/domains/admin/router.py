"""管理台接口（P1-D/P1-F）：学校/profile 管理、审计日志检索（含关键词 q）与 CSV 导出。

认证：管理员账号会话令牌或 CAMPUS_CP_ADMIN_TOKEN 破窗令牌（仅 local/dev/test），见 ADR-0010/ADR-0013；
审核队列与申诉接口仍在 app/domains/community/admin_router.py（P1-C）。
"""

from __future__ import annotations

import base64
import binascii
import csv
import io
import json
import uuid
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlmodel import Session, select

from app.api.v1.deps import (
    AdminContext,
    ensure_school_access,
    get_admin_context,
    is_platform_admin,
    require_idempotency_key,
    require_platform_admin,
    resolve_school_scope,
)
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.schemas import ensure_utc
from app.core.security import utcnow
from app.domains.admin.approvals import approval_required_error
from app.domains.admin.schemas import (
    AdminSchoolListOut,
    AdminSchoolOut,
    SchoolCreateIn,
    SchoolUpdateIn,
)
from app.domains.community import service as community_service
from app.domains.community.models import AuditLog
from app.domains.community.schemas import AuditLogListOut
from app.domains.school.models import Campus, School, SchoolProfile
from app.domains.school.schemas import CampusOut, PageMeta

router = APIRouter(prefix="/admin", tags=["Admin"])

PROFILE_FIELDS = {
    "profile_version",
    "min_client",
    "capabilities",
    "signature_required",
    "download_url",
}


def _parse_optional_uuid(value: str | None, field: str) -> uuid.UUID | None:
    if value is None or not value.strip():
        return None
    try:
        return uuid.UUID(value.strip())
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", f"{field} 必须是有效的 UUID") from exc


def _iso(value: datetime) -> str:
    return ensure_utc(value).isoformat()


def _latest_profile(session: Session, school_id: uuid.UUID) -> SchoolProfile | None:
    return session.exec(
        select(SchoolProfile)
        .where(SchoolProfile.school_id == school_id)
        .order_by(SchoolProfile.published_at.desc(), SchoolProfile.created_at.desc())
    ).first()


def _to_admin_school_out(session: Session, school: School) -> AdminSchoolOut:
    campuses = session.exec(
        select(Campus).where(Campus.school_id == school.id).order_by(Campus.id)
    ).all()
    profile = _latest_profile(session, school.id)
    return AdminSchoolOut(
        id=school.id,
        slug=school.slug,
        name=school.name,
        short_name=school.short_name,
        city=school.city,
        domains=list(school.domains or []),
        status=school.status,
        source=school.source,
        campuses=[CampusOut(id=c.id, name=c.name, code=c.code) for c in campuses],
        policy=dict(school.policy or {}),
        profile_version=profile.version if profile is not None else None,
        min_client=profile.min_client if profile is not None else None,
        capabilities=list(profile.capabilities or []) if profile is not None else [],
        signature_required=profile.signature_required if profile is not None else None,
        profile_published_at=profile.published_at if profile is not None else None,
        created_at=school.created_at,
        updated_at=school.updated_at,
    )


def _encode_slug_cursor(slug: str) -> str:
    return base64.urlsafe_b64encode(slug.encode("utf-8")).decode("ascii")


def _decode_slug_cursor(cursor: str) -> str:
    try:
        return base64.urlsafe_b64decode(cursor.encode("utf-8")).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
        raise ProblemError("BAD_REQUEST", "cursor 无效") from exc


@router.get("/schools", response_model=AdminSchoolListOut, response_model_exclude_none=True)
def admin_list_schools(
    q: str | None = Query(default=None, max_length=40),
    city: str | None = Query(default=None, max_length=40),
    status: Literal["draft", "pilot", "active", "suspended"] | None = Query(default=None),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AdminSchoolListOut:
    schools = session.exec(select(School).order_by(School.slug)).all()
    q_needle = q.strip().lower() if q else None
    city_needle = city.strip().lower() if city else None

    filtered: list[School] = []
    for school in schools:
        if admin.role != "platform_admin" and school.id != admin.school_id:
            continue
        if status and school.status != status:
            continue
        if city_needle and city_needle not in (school.city or "").lower():
            continue
        if q_needle:
            haystack = [
                school.name.lower(),
                school.short_name.lower(),
                school.slug.lower(),
                (school.city or "").lower(),
            ]
            haystack.extend((item or "").lower() for item in (school.domains or []))
            if not any(q_needle in item for item in haystack):
                continue
        filtered.append(school)

    start = 0
    if cursor:
        after_slug = _decode_slug_cursor(cursor)
        start = len(filtered)
        for index, school in enumerate(filtered):
            if school.slug > after_slug:
                start = index
                break
    page_items = filtered[start : start + limit]
    has_more = start + limit < len(filtered)
    next_cursor = _encode_slug_cursor(page_items[-1].slug) if has_more and page_items else None
    return AdminSchoolListOut(
        items=[_to_admin_school_out(session, school) for school in page_items],
        page=PageMeta(next_cursor=next_cursor, has_more=has_more),
    )


@router.post(
    "/schools",
    status_code=201,
    response_model=AdminSchoolOut,
    response_model_exclude_none=True,
)
def admin_create_school(
    payload: SchoolCreateIn,
    admin: AdminContext = Depends(require_platform_admin),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> AdminSchoolOut:
    existing = session.exec(select(School).where(School.slug == payload.slug)).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "slug 已被占用")

    now = utcnow()
    policy = payload.policy.to_policy_dict() if payload.policy is not None else {}
    school = School(
        slug=payload.slug,
        name=payload.name,
        short_name=payload.short_name,
        city=payload.city,
        domains=list(payload.domains or []),
        status=payload.status,
        policy=policy,
        created_at=now,
        updated_at=now,
    )
    session.add(school)
    session.flush()

    for campus in payload.campuses or []:
        session.add(
            Campus(
                school_id=school.id,
                id=campus.id,
                name=campus.name,
                code=campus.code,
            )
        )

    profile = SchoolProfile(
        school_id=school.id,
        version=payload.profile_version or "0.1.0",
        min_client=payload.min_client or "1.0.0",
        capabilities=list(payload.capabilities or []),
        signature_required=True if payload.signature_required is None else payload.signature_required,
        download_url=payload.download_url,
        published_at=now,
        created_at=now,
    )
    session.add(profile)
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="school.create",
        target=f"school:{school.slug}",
        detail={
            "slug": school.slug,
            "status": school.status,
            "profileVersion": profile.version,
            "capabilities": list(profile.capabilities or []),
        },
    )
    session.commit()
    session.refresh(school)
    return _to_admin_school_out(session, school)


@router.patch(
    "/schools/{school_id}",
    response_model=AdminSchoolOut,
    response_model_exclude_none=True,
)
def admin_update_school(
    school_id: uuid.UUID,
    payload: SchoolUpdateIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> AdminSchoolOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)

    fields = payload.model_fields_set
    status_change = (
        "status" in fields and payload.status is not None and payload.status != school.status
    )
    if status_change:
        if not is_platform_admin(admin):
            raise ProblemError("FORBIDDEN", "学校管理员无权变更学校状态")
        if admin.auth_kind == "session":
            raise approval_required_error("school.status.change", school.id, payload.status)
    changed: list[str] = []
    now = utcnow()

    if "name" in fields and payload.name is not None and payload.name != school.name:
        school.name = payload.name
        changed.append("name")
    if "short_name" in fields and payload.short_name is not None and payload.short_name != school.short_name:
        school.short_name = payload.short_name
        changed.append("shortName")
    if "city" in fields and payload.city != school.city:
        school.city = payload.city
        changed.append("city")
    if "domains" in fields:
        new_domains = list(payload.domains or [])
        if new_domains != list(school.domains or []):
            school.domains = new_domains
            changed.append("domains")
    if "status" in fields and payload.status is not None and payload.status != school.status:
        school.status = payload.status
        changed.append("status")
    if "campuses" in fields and payload.campuses is not None:
        old_campuses = session.exec(
            select(Campus).where(Campus.school_id == school.id)
        ).all()
        old_signature = sorted((c.id, c.name, c.code) for c in old_campuses)
        new_signature = sorted((c.id, c.name, c.code) for c in payload.campuses)
        if old_signature != new_signature:
            for campus in old_campuses:
                session.delete(campus)
            session.flush()
            for campus in payload.campuses:
                session.add(
                    Campus(
                        school_id=school.id,
                        id=campus.id,
                        name=campus.name,
                        code=campus.code,
                    )
                )
            changed.append("campuses")
    if "policy" in fields and payload.policy is not None:
        merged = dict(school.policy or {})
        merged.update(payload.policy.to_policy_dict())
        if merged != dict(school.policy or {}):
            school.policy = merged
            changed.append("policy")

    profile_fields_sent = PROFILE_FIELDS & fields
    if profile_fields_sent:
        latest = _latest_profile(session, school.id)
        if latest is None:
            new_profile = SchoolProfile(
                school_id=school.id,
                version=payload.profile_version or "0.1.0",
                min_client=payload.min_client or "1.0.0",
                capabilities=list(payload.capabilities or []),
                signature_required=(
                    True if payload.signature_required is None else payload.signature_required
                ),
                download_url=payload.download_url,
                published_at=now,
                created_at=now,
            )
            session.add(new_profile)
            changed.append("profile")
        elif payload.profile_version is not None and payload.profile_version != latest.version:
            new_profile = SchoolProfile(
                school_id=school.id,
                version=payload.profile_version,
                min_client=payload.min_client or latest.min_client,
                capabilities=(
                    list(payload.capabilities)
                    if payload.capabilities is not None
                    else list(latest.capabilities or [])
                ),
                signature_required=(
                    latest.signature_required
                    if payload.signature_required is None
                    else payload.signature_required
                ),
                download_url=(
                    payload.download_url
                    if "download_url" in fields
                    else latest.download_url
                ),
                published_at=now,
                created_at=now,
            )
            session.add(new_profile)
            changed.append("profileVersion")
        else:
            profile_touched = False
            if payload.min_client is not None and payload.min_client != latest.min_client:
                latest.min_client = payload.min_client
                profile_touched = True
                changed.append("minClient")
            if payload.capabilities is not None and list(payload.capabilities) != list(
                latest.capabilities or []
            ):
                latest.capabilities = list(payload.capabilities)
                profile_touched = True
                changed.append("capabilities")
            if (
                payload.signature_required is not None
                and payload.signature_required != latest.signature_required
            ):
                latest.signature_required = payload.signature_required
                profile_touched = True
                changed.append("signatureRequired")
            if "download_url" in fields and payload.download_url != latest.download_url:
                latest.download_url = payload.download_url
                profile_touched = True
                changed.append("downloadUrl")
            if profile_touched:
                session.add(latest)

    school.updated_at = now
    session.add(school)
    detail: dict[str, Any] = {"changed": changed}
    if "status" in changed:
        detail["status"] = school.status
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="school.update",
        target=f"school:{school.slug}",
        detail=detail,
    )
    session.commit()
    session.refresh(school)
    return _to_admin_school_out(session, school)


# ---------------------------------------------------------------------------
# 审计日志检索与脱敏 CSV 导出
# ---------------------------------------------------------------------------
def _query_audit_logs(
    session: Session,
    *,
    school_id: uuid.UUID | None,
    actor_type: str | None,
    actor_id: str | None,
    action: str | None,
    q: str | None,
    from_dt: datetime | None,
    to_dt: datetime | None,
) -> list[AuditLog]:
    stmt = select(AuditLog)
    if school_id is not None:
        stmt = stmt.where(AuditLog.school_id == school_id)
    if actor_type:
        stmt = stmt.where(AuditLog.actor_type == actor_type)
    if actor_id and actor_id.strip():
        stmt = stmt.where(AuditLog.actor_id == actor_id.strip())
    if action and action.strip():
        stmt = stmt.where(AuditLog.action == action.strip())
    rows = session.exec(stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())).all()
    needle = q.strip().lower() if q else ""
    filtered: list[AuditLog] = []
    for row in rows:
        created_at = ensure_utc(row.created_at)
        if from_dt is not None and created_at < ensure_utc(from_dt):
            continue
        if to_dt is not None and created_at > ensure_utc(to_dt):
            continue
        if needle:
            detail_text = json.dumps(
                row.detail or {}, ensure_ascii=False, sort_keys=True, separators=(",", ":")
            )
            haystack = (row.actor_id or "", row.action or "", row.target or "", detail_text)
            if not any(needle in part.lower() for part in haystack):
                continue
        filtered.append(row)
    return filtered


@router.get("/audit-logs", response_model=AuditLogListOut, response_model_exclude_none=True)
def list_audit_logs(
    school_id: str | None = Query(default=None, alias="schoolId"),
    actor_type: Literal["user", "admin", "system"] | None = Query(default=None, alias="actorType"),
    actor_id: str | None = Query(default=None, alias="actorId", max_length=64),
    action: str | None = Query(default=None, max_length=80),
    q: str | None = Query(default=None, max_length=80),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> AuditLogListOut:
    school_uuid = resolve_school_scope(admin, _parse_optional_uuid(school_id, "schoolId"))
    filtered = _query_audit_logs(
        session,
        school_id=school_uuid,
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
        q=q,
        from_dt=from_dt,
        to_dt=to_dt,
    )
    page_rows, page = community_service.page_by_time_cursor(filtered, cursor, limit)
    return AuditLogListOut(
        items=[community_service.serialize_audit_log(row) for row in page_rows],
        page=page,
    )


def _csv_safe(value: str) -> str:
    """防 CSV 公式注入：以 = + - @ 等开头的单元格前加单引号。"""
    if value and value[0] in {"=", "+", "-", "@", "\t", "\r"}:
        return "'" + value
    return value


@router.get("/audit-logs/export")
def export_audit_logs(
    school_id: str | None = Query(default=None, alias="schoolId"),
    actor_type: Literal["user", "admin", "system"] | None = Query(default=None, alias="actorType"),
    actor_id: str | None = Query(default=None, alias="actorId", max_length=64),
    action: str | None = Query(default=None, max_length=80),
    q: str | None = Query(default=None, max_length=80),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
    limit: int = Query(default=1000, ge=1, le=5000),
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> Response:
    school_uuid = resolve_school_scope(admin, _parse_optional_uuid(school_id, "schoolId"))
    filtered = _query_audit_logs(
        session,
        school_id=school_uuid,
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
        q=q,
        from_dt=from_dt,
        to_dt=to_dt,
    )
    rows = filtered[:limit]
    buffer = io.StringIO()
    buffer.write("\ufeff")  # UTF-8 BOM，便于 Excel 正确识别中文
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(
        ["id", "createdAt", "schoolId", "actorType", "actorId", "action", "target", "detail"]
    )
    for row in rows:
        writer.writerow(
            [
                str(row.id),
                _iso(row.created_at),
                str(row.school_id) if row.school_id else "",
                _csv_safe(row.actor_type),
                _csv_safe(row.actor_id),
                _csv_safe(row.action),
                _csv_safe(row.target),
                json.dumps(row.detail or {}, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
            ]
        )
    filename = f"audit-logs-{utcnow().strftime('%Y%m%d%H%M%S')}.csv"
    return Response(
        content=buffer.getvalue().encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
