"""P1-C 社区领域共享服务：序列化、可见性、分页、机审落库、通知与审计。"""

from __future__ import annotations

import base64
import binascii
import uuid
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

from sqlmodel import Session, select

from app.core.config import settings
from app.core.errors import ProblemError
from app.core.schemas import ensure_utc
from app.core.security import sha256_hex, utcnow
from app.domains.community.models import (
    AuditLog,
    CommunityAppeal,
    CommunityPost,
    CommunityReport,
    CommunityUserProfile,
    EmailOutbox,
    ModerationItem,
    Notification,
    PostApplication,
)
from app.domains.community.moderation import moderate_post, score_report
from app.domains.community.policy import effective_review_mode, school_sensitive_words
from app.domains.community.schemas import (
    AppealOut,
    ApplicationOut,
    ApplicationWithApplicantOut,
    AuditLogOut,
    CommunityAuthorOut,
    CommunityPostOut,
    ModerationItemOut,
    NotificationOut,
    PageMeta,
    ReportOut,
)
from app.domains.identity.models import AppUser
from app.domains.school.models import Campus


# ---------------------------------------------------------------------------
# 展示资料与昵称
# ---------------------------------------------------------------------------
def default_nickname(user_id: uuid.UUID) -> str:
    """匿名昵称：同学-XXXX（由账号 ID 派生，稳定且不暴露任何个人信息）。"""
    return f"同学-{sha256_hex(str(user_id))[:4].upper()}"


def get_profile(session: Session, user_id: uuid.UUID) -> CommunityUserProfile:
    profile = session.get(CommunityUserProfile, user_id)
    if profile is not None:
        return profile
    now = utcnow()
    profile = CommunityUserProfile(
        user_id=user_id,
        nickname=default_nickname(user_id),
        college=None,
        created_at=now,
        updated_at=now,
    )
    session.add(profile)
    session.flush()
    return profile


def ensure_not_banned(user: AppUser) -> None:
    if user.banned_at is not None:
        raise ProblemError("FORBIDDEN", "账号已被封禁，暂时不能执行该操作")


def ensure_campus(session: Session, school_id: uuid.UUID, campus_id: str | None) -> None:
    if not campus_id:
        return
    campus = session.exec(
        select(Campus).where(Campus.school_id == school_id, Campus.id == campus_id)
    ).first()
    if campus is None:
        raise ProblemError("VALIDATION_FAILED", "校区不存在", details={"field": "campusId"})


# ---------------------------------------------------------------------------
# 分页与时间筛选
# ---------------------------------------------------------------------------
def encode_cursor(*parts: str) -> str:
    return base64.urlsafe_b64encode("|".join(parts).encode("utf-8")).decode("ascii")


def _decode_cursor_parts(cursor: str, expected: int) -> list[str]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode("ascii")).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
        raise ProblemError("BAD_REQUEST", "cursor 无效") from exc
    parts = raw.split("|")
    if len(parts) != expected:
        raise ProblemError("BAD_REQUEST", "cursor 无效")
    return parts


def decode_time_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    parts = _decode_cursor_parts(cursor, 2)
    try:
        return ensure_utc(datetime.fromisoformat(parts[0])), uuid.UUID(parts[1])
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", "cursor 无效") from exc


def time_key(row: Any) -> tuple[datetime, uuid.UUID]:
    return ensure_utc(row.created_at), row.id


def page_by_time_cursor[T](
    rows: Sequence[T],
    cursor: str | None,
    limit: int,
    *,
    key_of: Callable[[T], tuple[datetime, uuid.UUID]] = time_key,
) -> tuple[list[T], PageMeta]:
    """rows 已按 (created_at desc, id desc) 排序；返回当前页与 PageMeta。"""
    filtered = list(rows)
    if cursor:
        cursor_key = decode_time_cursor(cursor)
        filtered = [row for row in filtered if key_of(row) < cursor_key]
    page_rows = filtered[:limit]
    has_more = len(filtered) > limit
    next_cursor = None
    if has_more and page_rows:
        created_at, row_id = key_of(page_rows[-1])
        next_cursor = encode_cursor(ensure_utc(created_at).isoformat(), str(row_id))
    return page_rows, PageMeta(next_cursor=next_cursor, has_more=has_more)


def decode_moderation_cursor(cursor: str) -> tuple[float, datetime, uuid.UUID]:
    parts = _decode_cursor_parts(cursor, 3)
    try:
        return float(parts[0]), ensure_utc(datetime.fromisoformat(parts[1])), uuid.UUID(parts[2])
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", "cursor 无效") from exc


def moderation_key(item: ModerationItem) -> tuple[float, datetime, uuid.UUID]:
    return float(item.risk_score), ensure_utc(item.created_at), item.id


def page_moderation_rows(
    rows: Sequence[ModerationItem],
    cursor: str | None,
    limit: int,
) -> tuple[list[ModerationItem], PageMeta]:
    filtered = list(rows)
    if cursor:
        cursor_key = decode_moderation_cursor(cursor)
        filtered = [row for row in filtered if moderation_key(row) < cursor_key]
    page_rows = filtered[:limit]
    has_more = len(filtered) > limit
    next_cursor = None
    if has_more and page_rows:
        risk, created_at, row_id = moderation_key(page_rows[-1])
        next_cursor = encode_cursor(f"{risk:.4f}", ensure_utc(created_at).isoformat(), str(row_id))
    return page_rows, PageMeta(next_cursor=next_cursor, has_more=has_more)


def _community_tz() -> timezone | Any:
    name = settings.community_timezone
    try:
        from zoneinfo import ZoneInfo

        return ZoneInfo(name)
    except Exception:  # noqa: BLE001 - Windows 缺少 tzdata 时回退固定偏移
        if name in {"Asia/Shanghai", "Asia/Chongqing", "PRC"}:
            return timezone(timedelta(hours=8))
        return UTC


def starts_window(time_filter: str) -> tuple[datetime, datetime] | None:
    """today=服务器时区今天；this_week=本周一 00:00 至下周一 00:00；all=不限。"""
    if time_filter == "all":
        return None
    tz = _community_tz()
    now_local = utcnow().astimezone(tz)
    day_start = datetime(now_local.year, now_local.month, now_local.day, tzinfo=tz)
    if time_filter == "today":
        start = day_start
        end = day_start + timedelta(days=1)
    else:
        start = day_start - timedelta(days=day_start.weekday())
        end = start + timedelta(days=7)
    return start.astimezone(UTC), end.astimezone(UTC)


# ---------------------------------------------------------------------------
# 序列化与可见性
# ---------------------------------------------------------------------------
def count_applications(session: Session, post_id: uuid.UUID) -> tuple[int, int]:
    accepted = session.exec(
        select(PostApplication).where(
            PostApplication.post_id == post_id,
            PostApplication.status == "accepted",
        )
    ).all()
    total = session.exec(select(PostApplication).where(PostApplication.post_id == post_id)).all()
    return len(accepted), len(total)


def serialize_post(session: Session, post: CommunityPost, viewer_id: uuid.UUID) -> CommunityPostOut:
    profile = get_profile(session, post.author_id)
    accepted_count, application_count = count_applications(session, post.id)

    my_application: PostApplication | None = None
    my_status = "none"
    if viewer_id != post.author_id:
        my_application = session.exec(
            select(PostApplication).where(
                PostApplication.post_id == post.id,
                PostApplication.applicant_id == viewer_id,
            )
        ).first()
        if my_application is not None:
            my_status = (
                my_application.status
                if my_application.status in {"pending", "accepted", "rejected", "removed"}
                else "none"
            )

    contact_visible = viewer_id == post.author_id
    if not contact_visible and post.contact_policy == "public" and post.status in {
        "published",
        "closed",
    }:
        contact_visible = True
    if (
        not contact_visible
        and my_application is not None
        and my_application.status == "accepted"
        and post.status in {"published", "closed"}
    ):
        contact_visible = True

    rejection_reason = None
    if viewer_id == post.author_id and post.status == "rejected":
        rejection_reason = post.rejection_reason

    appeal_status = None
    if viewer_id == post.author_id:
        appeal = session.exec(
            select(CommunityAppeal)
            .where(CommunityAppeal.post_id == post.id)
            .order_by(CommunityAppeal.created_at.desc(), CommunityAppeal.id.desc())
        ).first()
        if appeal is not None:
            appeal_status = appeal.status

    return CommunityPostOut(
        id=post.id,
        school_id=str(post.school_id),
        author=CommunityAuthorOut(
            id=post.author_id,
            nickname=profile.nickname,
            college=profile.college,
        ),
        type=post.type,
        title=post.title,
        body=post.body,
        tags=list(post.tags or []),
        starts_at=post.starts_at,
        location=post.location,
        campus_id=post.campus_id,
        capacity=post.capacity,
        accepted_count=accepted_count,
        application_count=application_count,
        contact_policy=post.contact_policy,
        contact=post.contact if contact_visible else None,
        status=post.status,
        rejection_reason=rejection_reason,
        appeal_status=appeal_status,
        my_application_status=my_status,
        created_at=post.created_at,
        updated_at=post.updated_at,
    )


def serialize_application(application: PostApplication) -> ApplicationOut:
    return ApplicationOut(
        id=application.id,
        post_id=application.post_id,
        applicant_id=application.applicant_id,
        message=application.message,
        status=application.status,
        note=application.note,
        created_at=application.created_at,
        decided_at=application.decided_at,
    )


def serialize_application_with_applicant(
    session: Session, application: PostApplication
) -> ApplicationWithApplicantOut:
    profile = get_profile(session, application.applicant_id)
    return ApplicationWithApplicantOut(
        id=application.id,
        post_id=application.post_id,
        applicant_id=application.applicant_id,
        applicant_nickname=profile.nickname,
        applicant_college=profile.college,
        message=application.message,
        status=application.status,
        note=application.note,
        created_at=application.created_at,
        decided_at=application.decided_at,
    )


def serialize_report(report: CommunityReport) -> ReportOut:
    return ReportOut(
        id=report.id,
        target_type=report.target_type,
        target_id=report.target_id,
        reason=report.reason,
        status=report.status,
        resolution=report.resolution,
        created_at=report.created_at,
        decided_at=report.decided_at,
    )


def serialize_appeal(appeal: CommunityAppeal, post: CommunityPost) -> AppealOut:
    return AppealOut(
        id=appeal.id,
        post_id=appeal.post_id,
        school_id=str(appeal.school_id),
        user_id=appeal.user_id,
        reason=appeal.reason,
        status=appeal.status,
        post_title=post.title,
        post_status=post.status,
        note=appeal.note,
        created_at=appeal.created_at,
        decided_at=appeal.decided_at,
    )


def serialize_notification(notification: Notification) -> NotificationOut:
    return NotificationOut(
        id=notification.id,
        type=notification.type,
        title=notification.title,
        body=notification.body,
        read=notification.read,
        link=notification.link,
        created_at=notification.created_at,
    )


def serialize_moderation_item(item: ModerationItem) -> ModerationItemOut:
    return ModerationItemOut(
        id=item.id,
        target_type=item.target_type,
        target_id=item.target_id,
        school_id=str(item.school_id),
        risk_score=item.risk_score,
        matched_rules=list(item.matched_rules or []),
        status=item.status,
        preview=item.preview,
        content=dict(item.content or {}),
        decision=item.decision,
        decision_reason=item.decision_reason,
        decision_note=item.decision_note,
        decided_by=item.decided_by,
        decided_at=item.decided_at,
        created_at=item.created_at,
    )


def serialize_audit_log(log: AuditLog) -> AuditLogOut:
    return AuditLogOut(
        id=log.id,
        school_id=str(log.school_id) if log.school_id else None,
        actor_type=log.actor_type,
        actor_id=log.actor_id,
        action=log.action,
        target=log.target,
        detail=dict(log.detail or {}),
        created_at=log.created_at,
    )


# ---------------------------------------------------------------------------
# 通知与审计
# ---------------------------------------------------------------------------
def notify(
    session: Session,
    *,
    user_id: uuid.UUID,
    type_: str,
    title: str,
    body: str = "",
    link: str | None = None,
) -> Notification:
    notification = Notification(
        user_id=user_id,
        type=type_,
        title=title[:80],
        body=body[:300],
        link=link[:200] if link else None,
        read=False,
        created_at=utcnow(),
    )
    session.add(notification)
    # 通知邮件：仅在 SMTP 已配置时写入 outbox（与站内通知同事务）；未绑定邮箱的用户由后台任务标记 canceled
    if (
        settings.email_notifications_enabled
        and settings.email_mode.strip().lower() == "smtp"
        and settings.smtp_host.strip()
    ):
        mail_body = (body or title)[:900] + (
            "\n\n请打开校园搭子桌面端查看详情。此邮件由系统自动发送，请勿直接回复。"
        )
        session.add(
            EmailOutbox(
                user_id=user_id,
                subject=f"【校园搭子】{title[:80]}",
                body=mail_body[:1000],
                status="pending",
                created_at=notification.created_at,
            )
        )
    return notification


def write_audit(
    session: Session,
    *,
    school_id: uuid.UUID | None,
    actor_type: str,
    actor_id: str,
    action: str,
    target: str,
    detail: dict[str, Any] | None = None,
) -> AuditLog:
    log = AuditLog(
        school_id=school_id,
        actor_type=actor_type,
        actor_id=actor_id[:64],
        action=action[:80],
        target=target[:120],
        detail=detail or {},
        created_at=utcnow(),
    )
    session.add(log)
    return log


# ---------------------------------------------------------------------------
# 机审落库（帖子）
# ---------------------------------------------------------------------------
def post_snapshot(
    session: Session, post: CommunityPost, *, review_mode: str = "pre"
) -> dict[str, Any]:
    profile = get_profile(session, post.author_id)
    return {
        "type": post.type,
        "title": post.title,
        "body": post.body,
        "tags": list(post.tags or []),
        "startsAt": ensure_utc(post.starts_at).isoformat(),
        "location": post.location,
        "campusId": post.campus_id,
        "capacity": post.capacity,
        "contact": post.contact,
        "contactPolicy": post.contact_policy,
        "authorId": str(post.author_id),
        "authorNickname": profile.nickname,
        "authorCollege": profile.college,
        "postStatus": post.status,
        "reviewMode": review_mode,
    }


def submit_post_for_moderation(session: Session, post: CommunityPost) -> ModerationItem:
    """对帖子执行机审并创建/刷新待审队列项。

    审核模式由学校策略决定（P1-E1，见 ADR-0011）：
    - pre（默认）：打码落库后进入 pending_review，人工通过后发布；
    - post（先发后审）：打码后立即 published，但仍进入待复核队列（content.reviewMode="post"）。
    """
    review_mode = effective_review_mode(session, post.school_id)
    extra_words = school_sensitive_words(session, post.school_id)
    result = moderate_post(
        title=post.title,
        body=post.body,
        tags=list(post.tags or []),
        contact=post.contact,
        extra_words=extra_words,
    )
    post.title = result.title
    post.body = result.body
    post.tags = result.tags
    post.contact = result.contact
    now = utcnow()
    if review_mode == "post":
        post.status = "published"
        post.published_at = now
    else:
        post.status = "pending_review"
        post.published_at = None
    post.rejection_reason = None
    post.closed_at = None
    post.updated_at = now
    session.add(post)
    session.flush()

    content = post_snapshot(session, post, review_mode=review_mode)
    item = session.exec(
        select(ModerationItem).where(
            ModerationItem.target_type == "post",
            ModerationItem.target_id == post.id,
            ModerationItem.status == "pending",
        )
    ).first()
    if item is None:
        item = ModerationItem(
            school_id=post.school_id,
            target_type="post",
            target_id=post.id,
            risk_score=result.risk_score,
            matched_rules=result.matched_rules,
            status="pending",
            preview=result.preview,
            content=content,
            created_at=now,
        )
    else:
        item.school_id = post.school_id
        item.risk_score = result.risk_score
        item.matched_rules = result.matched_rules
        item.preview = result.preview
        item.content = content
        item.created_at = now
    session.add(item)
    session.flush()
    return item


def report_target_preview(session: Session, target_type: str, target_id: uuid.UUID) -> str:
    if target_type == "post":
        post = session.get(CommunityPost, target_id)
        return f"帖子《{post.title}》" if post is not None else "帖子"
    if target_type == "user":
        profile = session.get(CommunityUserProfile, target_id)
        return f"用户 {profile.nickname}" if profile is not None else "用户"
    if target_type == "application":
        application = session.get(PostApplication, target_id)
        return f"报名申请（{application.message[:20]}）" if application is not None else "报名申请"
    return target_type


def _report_target_label(report: CommunityReport) -> str:
    return {"post": "帖子", "user": "用户", "application": "报名申请"}.get(report.target_type, "内容")


def _ban_user(session: Session, user_id: uuid.UUID, now: datetime) -> None:
    user = session.get(AppUser, user_id)
    if user is not None and user.banned_at is None:
        user.banned_at = now
        session.add(user)


def _apply_report_target_action(
    session: Session,
    report: CommunityReport,
    *,
    ban: bool,
    reason: str,
    now: datetime,
) -> None:
    """执行举报成立后的内容/账号处置：下架帖子、移除申请、封禁账号，并通知受影响用户。"""
    if report.target_type == "post":
        post = session.get(CommunityPost, report.target_id)
        if post is None:
            return
        if ban:
            _ban_user(session, post.author_id, now)
            body = f"《{post.title}》已被下架，账号已被封禁（{reason}）"
        else:
            body = f"《{post.title}》因「{reason}」已被下架，如有异议可提交申诉"
        post.status = "removed"
        post.updated_at = now
        session.add(post)
        notify(
            session,
            user_id=post.author_id,
            type_="post_takedown",
            title="帖子已被下架",
            body=body,
            link=f"/community/posts/{post.id}",
        )
    elif report.target_type == "user":
        if ban:
            _ban_user(session, report.target_id, now)
    elif report.target_type == "application":
        application = session.get(PostApplication, report.target_id)
        if application is None:
            return
        if ban:
            _ban_user(session, application.applicant_id, now)
        post = session.get(CommunityPost, application.post_id)
        post_title = post.title if post is not None else "搭子帖"
        if application.status in {"pending", "accepted"}:
            application.status = "removed"
            application.decided_at = now
            session.add(application)
        notify(
            session,
            user_id=application.applicant_id,
            type_="application_removed",
            title="报名已被取消",
            body=f"你对《{post_title}》的报名因违规处理已被取消",
            link=f"/community/posts/{application.post_id}",
        )


def apply_moderation_decision(
    session: Session,
    item: ModerationItem,
    *,
    decision: str,
    reason: str,
    note: str | None,
    admin_id: str,
) -> ModerationItem:
    """管理台处置审核项（帖子审核或举报审核），写通知与审计；不记录正文全文。"""
    if item.status != "pending":
        raise ProblemError("CONFLICT", "该审核项已处置")
    now = utcnow()
    if item.target_type == "post":
        post = session.get(CommunityPost, item.target_id)
        if post is None:
            raise ProblemError("NOT_FOUND", "审核目标不存在")
        school_id = post.school_id
        link = f"/community/posts/{post.id}"
        # 先发后审模式下帖子已发布但仍待复核（见 ADR-0011）
        post_mode_pending = (item.content or {}).get("reviewMode") == "post"
        if decision == "approve":
            if post.status == "pending_review":
                post.status = "published"
                post.published_at = now
                post.rejection_reason = None
                item.status = "approved"
                notify(
                    session,
                    user_id=post.author_id,
                    type_="post_approved",
                    title="帖子审核通过",
                    body=f"《{post.title}》已发布到搭子广场",
                    link=link,
                )
            elif post.status == "published" and post_mode_pending:
                # 已发布帖复核通过：保持发布状态，仅关闭队列项并通知
                item.status = "approved"
                notify(
                    session,
                    user_id=post.author_id,
                    type_="post_approved",
                    title="帖子复核通过",
                    body=f"《{post.title}》已通过复核",
                    link=link,
                )
            else:
                raise ProblemError("CONFLICT", "帖子当前状态不可通过")
            action = "moderation.approve"
        elif decision == "reject":
            if post.status == "pending_review":
                post.status = "rejected"
                post.rejection_reason = reason.strip()[:300]
                item.status = "rejected"
                notify(
                    session,
                    user_id=post.author_id,
                    type_="post_rejected",
                    title="帖子未通过审核",
                    body=f"《{post.title}》：{post.rejection_reason}",
                    link=link,
                )
            elif post.status == "published" and post_mode_pending:
                # 先发后审复核驳回：转为 rejected，作者可修改重提
                post.status = "rejected"
                post.rejection_reason = reason.strip()[:300]
                item.status = "rejected"
                notify(
                    session,
                    user_id=post.author_id,
                    type_="post_rejected",
                    title="帖子未通过复核",
                    body=f"《{post.title}》：{post.rejection_reason}",
                    link=link,
                )
            else:
                raise ProblemError("CONFLICT", "帖子当前状态不可驳回")
            action = "moderation.reject"
        elif decision == "takedown":
            post.status = "removed"
            item.status = "takedown"
            notify(
                session,
                user_id=post.author_id,
                type_="post_takedown",
                title="帖子已被下架",
                body=f"《{post.title}》因「{reason}」已被下架，如有异议可提交申诉",
                link=link,
            )
            action = "moderation.takedown"
        else:  # ban
            _ban_user(session, post.author_id, now)
            post.status = "removed"
            item.status = "takedown"
            notify(
                session,
                user_id=post.author_id,
                type_="post_takedown",
                title="帖子已被下架",
                body=f"《{post.title}》已被下架，账号已被封禁（{reason}）",
                link=link,
            )
            action = "moderation.ban"
        post.updated_at = now
        session.add(post)
        target = f"post:{post.id}"
        detail: dict[str, Any] = {
            "moderationItemId": str(item.id),
            "targetType": "post",
            "targetId": str(post.id),
            "reason": reason,
            "note": note,
            "matchedRules": list(item.matched_rules or []),
            "riskScore": item.risk_score,
            "decision": decision,
        }
    elif item.target_type == "report":
        report = session.get(CommunityReport, item.target_id)
        if report is None:
            raise ProblemError("NOT_FOUND", "审核目标不存在")
        if report.status != "open":
            raise ProblemError("CONFLICT", "该举报已处置")
        school_id = report.school_id
        label = _report_target_label(report)
        reporter_link = "/community/reports"
        if decision == "approve":
            report.status = "accepted"
            report.resolution = f"举报已受理：{reason}"[:200]
            item.status = "approved"
            notify(
                session,
                user_id=report.reporter_id,
                type_="report_decided",
                title="举报处理结果",
                body=f"你对{label}的举报已受理：{reason}",
                link=reporter_link,
            )
        elif decision == "reject":
            report.status = "rejected"
            suffix = f"（{note}）" if note else ""
            report.resolution = f"经复核，举报未成立：{reason}{suffix}"[:200]
            item.status = "rejected"
            notify(
                session,
                user_id=report.reporter_id,
                type_="report_decided",
                title="举报处理结果",
                body=f"你对{label}的举报经复核未成立",
                link=reporter_link,
            )
        elif decision == "takedown":
            report.status = "accepted"
            report.resolution = "举报成立，相关内容已下架"[:200]
            item.status = "takedown"
            _apply_report_target_action(session, report, ban=False, reason=reason, now=now)
            notify(
                session,
                user_id=report.reporter_id,
                type_="report_decided",
                title="举报处理结果",
                body=f"你对{label}的举报成立，相关内容已下架",
                link=reporter_link,
            )
        else:  # ban
            report.status = "accepted"
            report.resolution = "举报成立，已封禁相关账号"[:200]
            item.status = "takedown"
            _apply_report_target_action(session, report, ban=True, reason=reason, now=now)
            notify(
                session,
                user_id=report.reporter_id,
                type_="report_decided",
                title="举报处理结果",
                body=f"你对{label}的举报成立，相关账号已被封禁",
                link=reporter_link,
            )
        report.decided_at = now
        session.add(report)
        target = f"report:{report.id}"
        detail = {
            "moderationItemId": str(item.id),
            "reportId": str(report.id),
            "targetType": report.target_type,
            "targetId": str(report.target_id),
            "reason": reason,
            "note": note,
            "matchedRules": list(item.matched_rules or []),
            "riskScore": item.risk_score,
            "decision": decision,
        }
        action = f"moderation.{decision}"
    else:
        raise ProblemError("CONFLICT", "不支持的审核目标类型")

    item.decision = decision
    item.decision_reason = reason.strip()[:200]
    item.decision_note = note.strip()[:300] if note else None
    item.decided_by = admin_id[:64]
    item.decided_at = now
    session.add(item)
    write_audit(
        session,
        school_id=school_id,
        actor_type="admin",
        actor_id=admin_id,
        action=action,
        target=target,
        detail=detail,
    )
    session.flush()
    return item


def apply_appeal_decision(
    session: Session,
    appeal: CommunityAppeal,
    *,
    decision: str,
    note: str | None,
    admin_id: str,
) -> CommunityAppeal:
    if appeal.status != "pending":
        raise ProblemError("CONFLICT", "该申诉已处理")
    post = session.get(CommunityPost, appeal.post_id)
    if post is None:
        raise ProblemError("NOT_FOUND", "帖子不存在")
    now = utcnow()
    link = f"/community/posts/{post.id}"
    if decision == "accept":
        appeal.status = "accepted"
        post.status = "published"
        post.rejection_reason = None
        post.updated_at = now
        notify(
            session,
            user_id=appeal.user_id,
            type_="appeal_decided",
            title="申诉通过",
            body=f"你对《{post.title}》的申诉已通过，帖子已恢复发布",
            link=link,
        )
        action = "appeal.accept"
    else:
        appeal.status = "rejected"
        body = f"你对《{post.title}》的申诉未通过" + (f"：{note}" if note else "")
        notify(
            session,
            user_id=appeal.user_id,
            type_="appeal_decided",
            title="申诉未通过",
            body=body,
            link=link,
        )
        action = "appeal.reject"
    appeal.note = note.strip()[:300] if note else None
    appeal.decided_at = now
    session.add(appeal)
    session.add(post)
    write_audit(
        session,
        school_id=appeal.school_id,
        actor_type="admin",
        actor_id=admin_id,
        action=action,
        target=f"appeal:{appeal.id}",
        detail={
            "appealId": str(appeal.id),
            "postId": str(post.id),
            "decision": decision,
            "note": appeal.note,
        },
    )
    session.flush()
    return appeal


def report_risk(session: Session, reason: str, target_type: str, target_id: uuid.UUID) -> tuple[float, list[str]]:
    prior = session.exec(
        select(CommunityReport).where(
            CommunityReport.target_type == target_type,
            CommunityReport.target_id == target_id,
            CommunityReport.status == "open",
        )
    ).all()
    return score_report(reason, len(prior))
