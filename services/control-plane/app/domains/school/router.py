"""学校目录接口（只读；学校/校区/profile 摘要/适配器版本列表）。"""

from __future__ import annotations

import base64
import binascii
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.api.v1.deps import AuthContext, get_auth_context
from app.core.db import get_session
from app.core.errors import ProblemError
from app.domains.admin.calendar import serialize_calendar
from app.domains.admin.content_schemas import SchoolCalendarOut
from app.domains.admin.models import SchoolCalendar
from app.domains.school.models import Campus, ConnectorRelease, School, SchoolProfile
from app.domains.school.schemas import (
    CampusOut,
    ConnectorReleaseListResponse,
    ConnectorReleaseOut,
    PageMeta,
    SchoolListResponse,
    SchoolOut,
    SchoolProfileSummaryOut,
)

router = APIRouter(prefix="/schools", tags=["Schools"])


def _to_school_out(session: Session, school: School) -> SchoolOut:
    campuses = session.exec(select(Campus).where(Campus.school_id == school.id).order_by(Campus.id)).all()
    return SchoolOut(
        id=school.id,
        slug=school.slug,
        name=school.name,
        short_name=school.short_name,
        city=school.city,
        domains=list(school.domains or []),
        status=school.status,
        campuses=[CampusOut(id=c.id, name=c.name, code=c.code) for c in campuses],
        policy=dict(school.policy or {}),
    )


def _get_school_by_slug(session: Session, slug: str) -> School:
    school = session.exec(select(School).where(School.slug == slug)).first()
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    return school


@router.get("", response_model=SchoolListResponse, response_model_exclude_none=True)
def list_schools(
    q: str | None = Query(default=None, max_length=40),
    city: str | None = Query(default=None, max_length=40),
    domain: str | None = Query(default=None, max_length=100),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> SchoolListResponse:
    schools = session.exec(select(School).order_by(School.slug)).all()

    q_needle = q.strip().lower() if q else None
    city_needle = city.strip().lower() if city else None
    domain_needle = domain.strip().lower() if domain else None

    filtered: list[School] = []
    for school in schools:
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
        if city_needle and city_needle not in (school.city or "").lower():
            continue
        if domain_needle and not any(domain_needle in (item or "").lower() for item in (school.domains or [])):
            continue
        filtered.append(school)

    start = 0
    if cursor:
        try:
            after_slug = base64.urlsafe_b64decode(cursor.encode("utf-8")).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
            raise ProblemError("BAD_REQUEST", "cursor 无效") from exc
        start = len(filtered)
        for index, school in enumerate(filtered):
            if school.slug > after_slug:
                start = index
                break

    page_items = filtered[start : start + limit]
    has_more = start + limit < len(filtered)
    next_cursor = None
    if has_more and page_items:
        next_cursor = base64.urlsafe_b64encode(page_items[-1].slug.encode("utf-8")).decode("utf-8")
    return SchoolListResponse(
        items=[_to_school_out(session, school) for school in page_items],
        page=PageMeta(next_cursor=next_cursor, has_more=has_more),
    )


@router.get("/{slug}", response_model=SchoolOut, response_model_exclude_none=True)
def get_school(
    slug: str,
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> SchoolOut:
    school = _get_school_by_slug(session, slug)
    return _to_school_out(session, school)


@router.get("/{slug}/profile", response_model=SchoolProfileSummaryOut, response_model_exclude_none=True)
def get_school_profile(
    slug: str,
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> SchoolProfileSummaryOut:
    school = _get_school_by_slug(session, slug)
    profile = session.exec(
        select(SchoolProfile)
        .where(SchoolProfile.school_id == school.id)
        .order_by(SchoolProfile.published_at.desc())
    ).first()
    if profile is None:
        raise ProblemError("NOT_FOUND", "学校尚未发布 profile")
    return SchoolProfileSummaryOut(
        school_id=str(school.id),
        profile_version=profile.version,
        min_client=profile.min_client,
        capabilities=list(profile.capabilities or []),
        signature_required=profile.signature_required,
        download_url=profile.download_url,
    )


@router.get(
    "/{slug}/calendar",
    response_model=SchoolCalendarOut,
    response_model_exclude_none=True,
)
def get_school_calendar(
    slug: str,
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> SchoolCalendarOut:
    school = _get_school_by_slug(session, slug)
    row = session.get(SchoolCalendar, school.id)
    if row is None:
        raise ProblemError("NOT_FOUND", "学校尚未配置校历")
    return serialize_calendar(school.id, row)


@router.get("/{slug}/connectors", response_model=ConnectorReleaseListResponse)
def list_connector_releases(
    slug: str,
    platform: Literal["win32", "darwin", "linux"] = Query(...),
    arch: Literal["x64", "arm64"] = Query(...),
    channel: Literal["stable", "beta", "canary"] = Query(default="stable"),
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> ConnectorReleaseListResponse:
    school = _get_school_by_slug(session, slug)
    releases = session.exec(
        select(ConnectorRelease)
        .where(ConnectorRelease.platform == platform)
        .where(ConnectorRelease.arch == arch)
        .where(ConnectorRelease.channel == channel)
        .where(
            (ConnectorRelease.school_id == school.id) | (ConnectorRelease.school_id.is_(None))
        )
        .order_by(ConnectorRelease.published_at.desc())
    ).all()
    items = [
        ConnectorReleaseOut(
            id=release.id,
            version=release.version,
            platform=release.platform,
            arch=release.arch,
            url=release.url,
            sha256=release.sha256,
            size_bytes=release.size_bytes,
            channel=release.channel,
            min_client=release.min_client,
            published_at=release.published_at,
        )
        for release in releases
    ]
    return ConnectorReleaseListResponse(items=items)
