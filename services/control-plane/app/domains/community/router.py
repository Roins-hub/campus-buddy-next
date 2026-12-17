"""P1-C 搭子广场接口：帖子、报名、举报、展示资料（按 X-School-Id 做同校隔离）。"""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlmodel import Session, select

from app.api.v1.deps import (
    AuthContext,
    SchoolContext,
    get_auth_context,
    get_school_context,
    require_idempotency_key,
)
from app.core.config import settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.schemas import ensure_utc
from app.core.security import utcnow
from app.domains.community import service
from app.domains.community.models import (
    CommunityAppeal,
    CommunityPost,
    CommunityReport,
    CommunityUserProfile,
    ModerationItem,
    PostApplication,
)
from app.domains.community.policy import effective_post_daily_limit
from app.domains.community.schemas import (
    AppealCreate,
    AppealOut,
    ApplicationCreate,
    ApplicationDecisionRequest,
    ApplicationOut,
    CommunityPostCreate,
    CommunityPostListOut,
    CommunityPostOut,
    CommunityPostUpdate,
    ContactPolicyUpdate,
    MyApplicationListOut,
    MyApplicationOut,
    PostApplicationListOut,
    PostType,
    PublicUserProfileOut,
    ReportCreate,
    ReportListOut,
    ReportOut,
    UserProfileOut,
    UserProfileUpdate,
)
from app.domains.identity.models import AppUser

router = APIRouter(prefix="/community", tags=["Community"])


# ---------------------------------------------------------------------------
# 查询辅助
# ---------------------------------------------------------------------------
def _load_post_in_school(
    session: Session, school_id: uuid.UUID, post_id: uuid.UUID
) -> CommunityPost:
    post = session.exec(
        select(CommunityPost).where(
            CommunityPost.id == post_id, CommunityPost.school_id == school_id
        )
    ).first()
    if post is None:
        raise ProblemError("NOT_FOUND", "帖子不存在")
    return post


def _load_own_post(
    session: Session,
    school_id: uuid.UUID,
    post_id: uuid.UUID,
    user_id: uuid.UUID,
    message: str,
) -> CommunityPost:
    post = session.exec(
        select(CommunityPost).where(
            CommunityPost.id == post_id, CommunityPost.school_id == school_id
        )
    ).first()
    if post is None:
        raise ProblemError("NOT_FOUND", "帖子不存在")
    if post.author_id != user_id:
        if post.status in {"published", "closed"}:
            raise ProblemError("FORBIDDEN", message)
        raise ProblemError("NOT_FOUND", "帖子不存在")
    return post


def _matches_query(post: CommunityPost, needle: str) -> bool:
    haystack = [post.title.lower(), post.body.lower()]
    haystack.extend(tag.lower() for tag in (post.tags or []))
    return any(needle in item for item in haystack)


def _enforce_post_rate_limit(
    session: Session, user_id: uuid.UUID, school_id: uuid.UUID
) -> None:
    # 学校覆盖值优先（0=不限），否则使用全局配置；统计该用户在该学校 24 小时内发帖数
    limit = effective_post_daily_limit(session, school_id)
    if limit <= 0:
        return
    now = utcnow()
    window_start = now - timedelta(hours=24)
    posts = session.exec(
        select(CommunityPost).where(
            CommunityPost.author_id == user_id,
            CommunityPost.school_id == school_id,
        )
    ).all()
    in_window = [post for post in posts if ensure_utc(post.created_at) >= window_start]
    if len(in_window) < limit:
        return
    oldest = min(in_window, key=lambda post: ensure_utc(post.created_at))
    retry_after = max(
        1,
        int((ensure_utc(oldest.created_at) + timedelta(hours=24) - now).total_seconds()) + 1,
    )
    raise ProblemError(
        "RATE_LIMITED_API",
        f"24 小时内最多发布 {limit} 条帖子，请稍后再试",
        headers={"Retry-After": str(retry_after)},
        details={"limit": limit, "windowHours": 24},
    )


def _enforce_report_rate_limit(session: Session, user_id: uuid.UUID) -> None:
    limit = settings.report_daily_limit
    if limit <= 0:
        return
    now = utcnow()
    window_start = now - timedelta(hours=24)
    reports = session.exec(
        select(CommunityReport).where(CommunityReport.reporter_id == user_id)
    ).all()
    in_window = [report for report in reports if ensure_utc(report.created_at) >= window_start]
    if len(in_window) < limit:
        return
    oldest = min(in_window, key=lambda report: ensure_utc(report.created_at))
    retry_after = max(
        1,
        int((ensure_utc(oldest.created_at) + timedelta(hours=24) - now).total_seconds()) + 1,
    )
    raise ProblemError(
        "RATE_LIMITED_API",
        f"24 小时内最多举报 {limit} 次，请稍后再试",
        headers={"Retry-After": str(retry_after)},
        details={"limit": limit, "windowHours": 24},
    )


# ---------------------------------------------------------------------------
# 帖子
# ---------------------------------------------------------------------------
@router.get("/posts", response_model=CommunityPostListOut, response_model_exclude_none=True)
def list_posts(
    post_type: PostType | None = Query(default=None, alias="type"),
    q: str | None = Query(default=None, max_length=40),
    time: Literal["all", "today", "this_week"] = Query(default="all"),
    campus_id: str | None = Query(default=None, alias="campusId", max_length=32),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> CommunityPostListOut:
    school_id = school_ctx.school.id
    rows = session.exec(
        select(CommunityPost)
        .where(
            CommunityPost.school_id == school_id,
            CommunityPost.status.in_(["published", "closed"]),
        )
        .order_by(CommunityPost.created_at.desc(), CommunityPost.id.desc())
    ).all()
    window = service.starts_window(time)
    campus = campus_id.strip() if campus_id else ""
    needle = q.strip().lower() if q else ""
    filtered: list[CommunityPost] = []
    for row in rows:
        if post_type and row.type != post_type:
            continue
        if campus and (row.campus_id or "") != campus:
            continue
        if window is not None and not (window[0] <= ensure_utc(row.starts_at) < window[1]):
            continue
        if needle and not _matches_query(row, needle):
            continue
        filtered.append(row)
    page_rows, page = service.page_by_time_cursor(filtered, cursor, limit)
    return CommunityPostListOut(
        items=[service.serialize_post(session, row, ctx.user.id) for row in page_rows],
        page=page,
    )


@router.post(
    "/posts",
    status_code=201,
    response_model=CommunityPostOut,
    response_model_exclude_none=True,
)
def create_post(
    payload: CommunityPostCreate,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> CommunityPostOut:
    service.ensure_not_banned(ctx.user)
    school = school_ctx.school
    service.ensure_campus(session, school.id, payload.campus_id)
    _enforce_post_rate_limit(session, ctx.user.id, school.id)
    service.get_profile(session, ctx.user.id)
    now = utcnow()
    post = CommunityPost(
        school_id=school.id,
        author_id=ctx.user.id,
        type=payload.type,
        title=payload.title,
        body=payload.body,
        tags=payload.tags or [],
        starts_at=payload.starts_at,
        location=payload.location,
        campus_id=payload.campus_id,
        capacity=payload.capacity,
        contact=payload.contact,
        contact_policy=payload.contact_policy,
        status="pending_review",
        created_at=now,
        updated_at=now,
    )
    session.add(post)
    session.flush()
    service.submit_post_for_moderation(session, post)
    session.commit()
    session.refresh(post)
    return service.serialize_post(session, post, ctx.user.id)


@router.get("/posts/mine", response_model=CommunityPostListOut, response_model_exclude_none=True)
def list_my_posts(
    status: Literal["pending_review", "published", "rejected", "removed", "closed"] | None = Query(
        default=None
    ),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> CommunityPostListOut:
    school_id = school_ctx.school.id
    stmt = select(CommunityPost).where(
        CommunityPost.school_id == school_id,
        CommunityPost.author_id == ctx.user.id,
    )
    if status:
        stmt = stmt.where(CommunityPost.status == status)
    rows = session.exec(
        stmt.order_by(CommunityPost.created_at.desc(), CommunityPost.id.desc())
    ).all()
    page_rows, page = service.page_by_time_cursor(rows, cursor, limit)
    return CommunityPostListOut(
        items=[service.serialize_post(session, row, ctx.user.id) for row in page_rows],
        page=page,
    )


@router.get("/posts/{post_id}", response_model=CommunityPostOut, response_model_exclude_none=True)
def get_post(
    post_id: uuid.UUID,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> CommunityPostOut:
    post = _load_post_in_school(session, school_ctx.school.id, post_id)
    if post.author_id != ctx.user.id and post.status not in {"published", "closed"}:
        raise ProblemError("NOT_FOUND", "帖子不存在")
    return service.serialize_post(session, post, ctx.user.id)


@router.patch("/posts/{post_id}", response_model=CommunityPostOut, response_model_exclude_none=True)
def update_post(
    post_id: uuid.UUID,
    payload: CommunityPostUpdate,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> CommunityPostOut:
    service.ensure_not_banned(ctx.user)
    post = _load_own_post(
        session, school_ctx.school.id, post_id, ctx.user.id, "仅帖子作者可修改"
    )
    if post.status not in {"pending_review", "rejected"}:
        raise ProblemError("CONFLICT", "仅待审核或已驳回的帖子可修改并重新提交")
    fields = payload.model_fields_set
    if not fields:
        raise ProblemError("VALIDATION_FAILED", "至少需要修改一个字段")
    for scalar in ("type", "title", "body", "starts_at", "location", "capacity", "contact", "contact_policy"):
        if scalar in fields:
            value = getattr(payload, scalar)
            if value is None:
                raise ProblemError("VALIDATION_FAILED", "字段不能为空", details={"field": scalar})
            setattr(post, scalar, value)
    if "tags" in fields:
        post.tags = payload.tags or []
    if "campus_id" in fields:
        service.ensure_campus(session, post.school_id, payload.campus_id)
        post.campus_id = payload.campus_id
    accepted, _total = service.count_applications(session, post.id)
    if post.capacity < accepted:
        raise ProblemError("VALIDATION_FAILED", "人数上限不能小于已通过人数")
    session.add(post)
    service.submit_post_for_moderation(session, post)
    session.commit()
    session.refresh(post)
    return service.serialize_post(session, post, ctx.user.id)


@router.patch(
    "/posts/{post_id}/contact-policy",
    response_model=CommunityPostOut,
    response_model_exclude_none=True,
)
def update_contact_policy(
    post_id: uuid.UUID,
    payload: ContactPolicyUpdate,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> CommunityPostOut:
    post = _load_own_post(
        session, school_ctx.school.id, post_id, ctx.user.id, "仅帖子作者可修改"
    )
    if post.status == "removed":
        raise ProblemError("CONFLICT", "已下架帖子不可修改联系方式可见性")
    post.contact_policy = payload.contact_policy
    post.updated_at = utcnow()
    session.add(post)
    session.commit()
    session.refresh(post)
    return service.serialize_post(session, post, ctx.user.id)


@router.post("/posts/{post_id}/close", response_model=CommunityPostOut, response_model_exclude_none=True)
def close_post(
    post_id: uuid.UUID,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> CommunityPostOut:
    post = _load_own_post(session, school_ctx.school.id, post_id, ctx.user.id, "仅帖子作者可关闭")
    if post.status != "published":
        raise ProblemError("CONFLICT", "仅已发布的帖子可关闭")
    now = utcnow()
    post.status = "closed"
    post.closed_at = now
    post.updated_at = now
    session.add(post)
    applications = session.exec(
        select(PostApplication).where(PostApplication.post_id == post.id)
    ).all()
    for application in applications:
        if application.status == "pending":
            application.status = "rejected"
            application.note = "帖子已关闭"
            application.decided_at = now
            session.add(application)
            service.notify(
                session,
                user_id=application.applicant_id,
                type_="application_decided",
                title="报名申请未通过",
                body=f"你申请加入的《{post.title}》已结束招募",
                link=f"/community/posts/{post.id}",
            )
        elif application.status == "accepted":
            service.notify(
                session,
                user_id=application.applicant_id,
                type_="post_closed",
                title="帖子已结束",
                body=f"你加入的《{post.title}》已被发起人关闭",
                link=f"/community/posts/{post.id}",
            )
    session.commit()
    session.refresh(post)
    return service.serialize_post(session, post, ctx.user.id)


@router.post("/posts/{post_id}/appeal", status_code=201, response_model=AppealOut, response_model_exclude_none=True)
def create_appeal(
    post_id: uuid.UUID,
    payload: AppealCreate,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> AppealOut:
    post = _load_own_post(session, school_ctx.school.id, post_id, ctx.user.id, "仅帖子作者可申诉")
    if post.status not in {"rejected", "removed"}:
        raise ProblemError("CONFLICT", "仅被驳回或下架的帖子可申诉")
    existing = session.exec(
        select(CommunityAppeal).where(
            CommunityAppeal.post_id == post.id,
            CommunityAppeal.status.in_(["pending", "accepted"]),
        )
    ).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "该帖子已提交申诉或申诉已通过")
    now = utcnow()
    appeal = CommunityAppeal(
        post_id=post.id,
        school_id=post.school_id,
        user_id=ctx.user.id,
        reason=payload.reason,
        status="pending",
        created_at=now,
    )
    session.add(appeal)
    session.flush()
    service.write_audit(
        session,
        school_id=post.school_id,
        actor_type="user",
        actor_id=str(ctx.user.id),
        action="appeal.submitted",
        target=f"post:{post.id}",
        detail={"appealId": str(appeal.id), "postId": str(post.id)},
    )
    session.commit()
    session.refresh(appeal)
    return service.serialize_appeal(appeal, post)


# ---------------------------------------------------------------------------
# 报名
# ---------------------------------------------------------------------------
@router.get(
    "/posts/{post_id}/applications",
    response_model=PostApplicationListOut,
    response_model_exclude_none=True,
)
def list_post_applications(
    post_id: uuid.UUID,
    status: Literal["pending", "accepted", "rejected", "withdrawn", "removed"] | None = Query(
        default=None
    ),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> PostApplicationListOut:
    post = _load_post_in_school(session, school_ctx.school.id, post_id)
    if post.author_id != ctx.user.id:
        raise ProblemError("FORBIDDEN", "仅帖子作者可查看报名列表")
    stmt = select(PostApplication).where(PostApplication.post_id == post.id)
    if status:
        stmt = stmt.where(PostApplication.status == status)
    rows = session.exec(
        stmt.order_by(PostApplication.created_at.desc(), PostApplication.id.desc())
    ).all()
    page_rows, page = service.page_by_time_cursor(rows, cursor, limit)
    return PostApplicationListOut(
        items=[service.serialize_application_with_applicant(session, row) for row in page_rows],
        page=page,
    )


@router.post(
    "/posts/{post_id}/applications",
    status_code=201,
    response_model=ApplicationOut,
    response_model_exclude_none=True,
)
def apply_to_post(
    post_id: uuid.UUID,
    payload: ApplicationCreate,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ApplicationOut:
    service.ensure_not_banned(ctx.user)
    post = _load_post_in_school(session, school_ctx.school.id, post_id)
    if post.author_id == ctx.user.id:
        raise ProblemError("BAD_REQUEST", "不能申请自己的帖子")
    if post.status == "closed":
        raise ProblemError("CONFLICT", "帖子已结束，不可再报名")
    if post.status != "published":
        raise ProblemError("NOT_FOUND", "帖子不存在")
    existing = session.exec(
        select(PostApplication).where(
            PostApplication.post_id == post.id,
            PostApplication.applicant_id == ctx.user.id,
        )
    ).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "已申请过该帖子，不可重复申请")
    accepted_count, _total = service.count_applications(session, post.id)
    if accepted_count >= post.capacity:
        raise ProblemError("CONFLICT", "名额已满，无法再报名")
    now = utcnow()
    application = PostApplication(
        post_id=post.id,
        school_id=post.school_id,
        applicant_id=ctx.user.id,
        message=payload.message,
        status="pending",
        created_at=now,
    )
    session.add(application)
    session.flush()
    service.notify(
        session,
        user_id=post.author_id,
        type_="application_created",
        title="收到新的报名申请",
        body=f"有人申请加入《{post.title}》",
        link=f"/community/posts/{post.id}",
    )
    session.commit()
    session.refresh(application)
    return service.serialize_application(application)


@router.delete("/posts/{post_id}/applications/{application_id}", status_code=204)
def remove_applicant(
    post_id: uuid.UUID,
    application_id: uuid.UUID,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> Response:
    post = _load_post_in_school(session, school_ctx.school.id, post_id)
    if post.author_id != ctx.user.id:
        raise ProblemError("FORBIDDEN", "仅帖子作者可移除报名者")
    application = session.exec(
        select(PostApplication).where(
            PostApplication.id == application_id,
            PostApplication.post_id == post.id,
        )
    ).first()
    if application is None:
        raise ProblemError("NOT_FOUND", "报名申请不存在")
    if application.status == "removed":
        return Response(status_code=204)
    if application.status not in {"pending", "accepted"}:
        raise ProblemError("CONFLICT", "该申请已结束，无法移除")
    application.status = "removed"
    application.decided_at = utcnow()
    session.add(application)
    service.notify(
        session,
        user_id=application.applicant_id,
        type_="application_removed",
        title="你已被移出搭子",
        body=f"发起人已将你移出《{post.title}》",
        link=f"/community/posts/{post.id}",
    )
    session.commit()
    return Response(status_code=204)


@router.get(
    "/applications/mine",
    response_model=MyApplicationListOut,
    response_model_exclude_none=True,
)
def list_my_applications(
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> MyApplicationListOut:
    school_id = school_ctx.school.id
    rows = session.exec(
        select(PostApplication)
        .where(
            PostApplication.school_id == school_id,
            PostApplication.applicant_id == ctx.user.id,
        )
        .order_by(PostApplication.created_at.desc(), PostApplication.id.desc())
    ).all()
    page_rows, page = service.page_by_time_cursor(rows, cursor, limit)
    items: list[MyApplicationOut] = []
    for row in page_rows:
        post = session.exec(
            select(CommunityPost).where(
                CommunityPost.id == row.post_id, CommunityPost.school_id == school_id
            )
        ).first()
        if post is None:
            continue
        items.append(
            MyApplicationOut(
                id=row.id,
                post_id=row.post_id,
                applicant_id=row.applicant_id,
                message=row.message,
                status=row.status,
                note=row.note,
                created_at=row.created_at,
                decided_at=row.decided_at,
                post=service.serialize_post(session, post, ctx.user.id),
            )
        )
    return MyApplicationListOut(items=items, page=page)


@router.post(
    "/applications/{application_id}/decision",
    response_model=ApplicationOut,
    response_model_exclude_none=True,
)
def decide_application(
    application_id: uuid.UUID,
    payload: ApplicationDecisionRequest,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ApplicationOut:
    application = session.get(PostApplication, application_id)
    if application is None:
        raise ProblemError("NOT_FOUND", "报名申请不存在")
    post = session.get(CommunityPost, application.post_id)
    if post is None:
        raise ProblemError("NOT_FOUND", "帖子不存在")
    if post.author_id != ctx.user.id:
        raise ProblemError("FORBIDDEN", "仅帖子作者可处理报名申请")
    service.ensure_not_banned(ctx.user)
    if application.status != "pending":
        raise ProblemError("CONFLICT", "该报名申请已处理")
    if post.status != "published":
        raise ProblemError("CONFLICT", "帖子已关闭或不可处理报名")
    now = utcnow()
    if payload.decision == "accept":
        accepted_count, _total = service.count_applications(session, post.id)
        if accepted_count >= post.capacity:
            raise ProblemError("CONFLICT", "名额已满，无法再通过申请")
        application.status = "accepted"
        service.notify(
            session,
            user_id=application.applicant_id,
            type_="application_decided",
            title="报名申请已通过",
            body=f"你申请加入的《{post.title}》已通过，可查看联系方式",
            link=f"/community/posts/{post.id}",
        )
    else:
        application.status = "rejected"
        service.notify(
            session,
            user_id=application.applicant_id,
            type_="application_decided",
            title="报名申请未通过",
            body=f"你申请加入的《{post.title}》暂未通过",
            link=f"/community/posts/{post.id}",
        )
    application.note = payload.note.strip()[:200] if payload.note else None
    application.decided_at = now
    session.add(application)
    session.commit()
    session.refresh(application)
    return service.serialize_application(application)


# ---------------------------------------------------------------------------
# 举报
# ---------------------------------------------------------------------------
@router.post("/reports", status_code=201, response_model=ReportOut, response_model_exclude_none=True)
def create_report(
    payload: ReportCreate,
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ReportOut:
    service.ensure_not_banned(ctx.user)
    school_id = school_ctx.school.id
    target_preview = ""
    if payload.target_type == "post":
        post = session.exec(
            select(CommunityPost).where(
                CommunityPost.id == payload.target_id, CommunityPost.school_id == school_id
            )
        ).first()
        if post is None:
            raise ProblemError("NOT_FOUND", "举报目标不存在")
        if post.author_id == ctx.user.id:
            raise ProblemError("BAD_REQUEST", "不能举报自己的帖子")
        target_preview = f"帖子《{post.title}》"
    elif payload.target_type == "user":
        if payload.target_id == ctx.user.id:
            raise ProblemError("BAD_REQUEST", "不能举报自己")
        target_user = session.get(AppUser, payload.target_id)
        if target_user is None or target_user.status != "active":
            raise ProblemError("NOT_FOUND", "举报目标不存在")
        profile = session.get(CommunityUserProfile, payload.target_id)
        target_preview = f"用户 {profile.nickname if profile else service.default_nickname(payload.target_id)}"
    else:  # application
        application = session.get(PostApplication, payload.target_id)
        if application is None or application.school_id != school_id:
            raise ProblemError("NOT_FOUND", "举报目标不存在")
        if application.applicant_id == ctx.user.id:
            raise ProblemError("BAD_REQUEST", "不能举报自己的报名申请")
        target_preview = f"报名申请（{application.message[:20]}）"

    duplicate = session.exec(
        select(CommunityReport).where(
            CommunityReport.reporter_id == ctx.user.id,
            CommunityReport.target_type == payload.target_type,
            CommunityReport.target_id == payload.target_id,
            CommunityReport.status.in_(["open", "accepted"]),
        )
    ).first()
    if duplicate is not None:
        raise ProblemError("CONFLICT", "你已举报过该目标，请等待处理结果")
    _enforce_report_rate_limit(session, ctx.user.id)

    risk_score, matched_rules = service.report_risk(
        session, payload.reason, payload.target_type, payload.target_id
    )
    now = utcnow()
    report = CommunityReport(
        school_id=school_id,
        reporter_id=ctx.user.id,
        target_type=payload.target_type,
        target_id=payload.target_id,
        reason=payload.reason,
        detail=payload.detail,
        status="open",
        created_at=now,
    )
    session.add(report)
    session.flush()
    preview = f"举报[{payload.reason}] {payload.detail or target_preview}"[:200]
    session.add(
        ModerationItem(
            school_id=school_id,
            target_type="report",
            target_id=report.id,
            risk_score=risk_score,
            matched_rules=matched_rules,
            status="pending",
            preview=preview,
            content={
                "reason": payload.reason,
                "detail": payload.detail,
                "reporterId": str(ctx.user.id),
                "targetType": payload.target_type,
                "targetId": str(payload.target_id),
                "targetPreview": target_preview,
            },
            created_at=now,
        )
    )
    session.commit()
    session.refresh(report)
    return service.serialize_report(report)


@router.get("/reports/mine", response_model=ReportListOut, response_model_exclude_none=True)
def list_my_reports(
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthContext = Depends(get_auth_context),
    school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> ReportListOut:
    rows = session.exec(
        select(CommunityReport)
        .where(
            CommunityReport.school_id == school_ctx.school.id,
            CommunityReport.reporter_id == ctx.user.id,
        )
        .order_by(CommunityReport.created_at.desc(), CommunityReport.id.desc())
    ).all()
    page_rows, page = service.page_by_time_cursor(rows, cursor, limit)
    return ReportListOut(
        items=[service.serialize_report(row) for row in page_rows],
        page=page,
    )


# ---------------------------------------------------------------------------
# 展示资料
# ---------------------------------------------------------------------------
@router.get("/me/profile", response_model=UserProfileOut, response_model_exclude_none=True)
def get_my_profile(
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> UserProfileOut:
    profile = service.get_profile(session, ctx.user.id)
    session.commit()
    return UserProfileOut(
        user_id=profile.user_id,
        nickname=profile.nickname,
        college=profile.college,
    )


@router.patch("/me/profile", response_model=UserProfileOut, response_model_exclude_none=True)
def update_my_profile(
    payload: UserProfileUpdate,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> UserProfileOut:
    if not payload.model_fields_set:
        raise ProblemError("VALIDATION_FAILED", "至少需要修改一个字段")
    profile = service.get_profile(session, ctx.user.id)
    if "nickname" in payload.model_fields_set:
        if payload.nickname is None:
            raise ProblemError("VALIDATION_FAILED", "昵称不能为空", details={"field": "nickname"})
        profile.nickname = payload.nickname
    if "college" in payload.model_fields_set:
        profile.college = payload.college
    profile.updated_at = utcnow()
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return UserProfileOut(
        user_id=profile.user_id,
        nickname=profile.nickname,
        college=profile.college,
    )


@router.get("/users/{user_id}", response_model=PublicUserProfileOut, response_model_exclude_none=True)
def get_public_user(
    user_id: uuid.UUID,
    _ctx: AuthContext = Depends(get_auth_context),
    _school_ctx: SchoolContext = Depends(get_school_context),
    session: Session = Depends(get_session),
) -> PublicUserProfileOut:
    user = session.get(AppUser, user_id)
    if user is None or user.status != "active":
        raise ProblemError("NOT_FOUND", "用户不存在")
    profile = service.get_profile(session, user_id)
    session.commit()
    return PublicUserProfileOut(id=user.id, nickname=profile.nickname, college=profile.college)
