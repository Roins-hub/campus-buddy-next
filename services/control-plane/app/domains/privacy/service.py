"""隐私中心核心逻辑：导出包构建/下载、账号立即匿名化注销、到期硬删清理。

口径见 ADR-0010：
- 导出仅包含当前账号本人数据，不含密码/令牌/哈希/设备公钥与他人信息；24 小时有效；
- 注销立即撤销全部会话/设备并匿名化云端数据，记录 30 天后硬删时间；
- 清理 CLI 扫描到期工单，硬删残留并将工单置 completed（可重复执行）。
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlmodel import Session, select

from app.core.config import settings
from app.core.errors import ProblemError
from app.core.schemas import ensure_utc
from app.core.security import utcnow
from app.domains.binding.models import CampusBinding
from app.domains.binding.schemas import BindingOut
from app.domains.community import service as community_service
from app.domains.community.models import (
    CommunityAppeal,
    CommunityPost,
    CommunityReport,
    CommunityUserProfile,
    EmailOutbox,
    ModerationItem,
    Notification,
    PostApplication,
)
from app.domains.consent.models import ConsentRecord
from app.domains.consent.schemas import ConsentOut
from app.domains.identity.models import (
    AppUser,
    AuthSession,
    Device,
    DeviceChallenge,
    EmailCode,
    UserIdentity,
)
from app.domains.privacy.models import PrivacyDeleteRequest, PrivacyExportRequest
from app.domains.privacy.schemas import (
    PrivacyDeleteResponseOut,
    PrivacyExportAccountOut,
    PrivacyExportApplicationOut,
    PrivacyExportBundleOut,
    PrivacyExportDeviceOut,
    PrivacyExportNotificationOut,
    PrivacyExportPostOut,
    PrivacyExportProfileOut,
    PrivacyExportReportOut,
    PrivacyExportResponseOut,
)

DELETED_NICKNAME = "已注销用户"


def _iso(value: datetime) -> str:
    return ensure_utc(value).isoformat()


# ---------------------------------------------------------------------------
# 数据导出
# ---------------------------------------------------------------------------
def build_export_bundle(
    session: Session,
    user: AppUser,
    *,
    request_id: uuid.UUID,
    now: datetime,
    expires_at: datetime,
) -> PrivacyExportBundleOut:
    devices = session.exec(
        select(Device).where(Device.user_id == user.id).order_by(Device.created_at, Device.id)
    ).all()
    consents = session.exec(
        select(ConsentRecord)
        .where(ConsentRecord.user_id == user.id)
        .order_by(ConsentRecord.created_at, ConsentRecord.id)
    ).all()
    bindings = session.exec(
        select(CampusBinding)
        .where(CampusBinding.user_id == user.id)
        .order_by(CampusBinding.created_at, CampusBinding.id)
    ).all()
    profile = session.get(CommunityUserProfile, user.id)
    posts = session.exec(
        select(CommunityPost)
        .where(CommunityPost.author_id == user.id)
        .order_by(CommunityPost.created_at, CommunityPost.id)
    ).all()
    applications = session.exec(
        select(PostApplication)
        .where(PostApplication.applicant_id == user.id)
        .order_by(PostApplication.created_at, PostApplication.id)
    ).all()
    notifications = session.exec(
        select(Notification)
        .where(Notification.user_id == user.id)
        .order_by(Notification.created_at, Notification.id)
    ).all()
    reports = session.exec(
        select(CommunityReport)
        .where(CommunityReport.reporter_id == user.id)
        .order_by(CommunityReport.created_at, CommunityReport.id)
    ).all()

    return PrivacyExportBundleOut(
        request_id=request_id,
        format_version="1.0",
        generated_at=now,
        expires_at=expires_at,
        account=PrivacyExportAccountOut(
            user_id=user.id,
            status=user.status,
            email_masked=user.email_masked,
            created_at=user.created_at,
        ),
        devices=[
            PrivacyExportDeviceOut(
                id=device.id,
                name=device.name,
                platform=device.platform,
                arch=device.arch,
                app_version=device.app_version,
                status=device.status,
                created_at=device.created_at,
                last_seen_at=device.last_seen_at,
            )
            for device in devices
        ],
        consents=[
            ConsentOut(
                id=record.id,
                purpose=record.purpose,
                policy_version=record.policy_version,
                granted=record.granted,
                granted_at=record.granted_at,
                revoked_at=record.revoked_at,
            )
            for record in consents
        ],
        bindings=[
            BindingOut(
                id=binding.id,
                school_id=binding.school_id,
                adapter_id=binding.adapter_id,
                subject_ref=binding.subject_ref,
                masked_subject=binding.masked_subject,
                verified_at=binding.verified_at,
                expires_at=binding.expires_at,
                status=binding.status,
            )
            for binding in bindings
        ],
        profile=(
            PrivacyExportProfileOut(nickname=profile.nickname, college=profile.college)
            if profile is not None
            else None
        ),
        posts=[
            PrivacyExportPostOut(
                id=post.id,
                school_id=str(post.school_id),
                type=post.type,
                title=post.title,
                body=post.body,
                tags=list(post.tags or []),
                starts_at=post.starts_at,
                location=post.location,
                campus_id=post.campus_id,
                capacity=post.capacity,
                contact_policy=post.contact_policy,
                contact=post.contact,
                status=post.status,
                created_at=post.created_at,
                updated_at=post.updated_at,
            )
            for post in posts
        ],
        applications=[
            PrivacyExportApplicationOut(
                id=application.id,
                post_id=application.post_id,
                message=application.message,
                status=application.status,
                note=application.note,
                created_at=application.created_at,
                decided_at=application.decided_at,
            )
            for application in applications
        ],
        notifications=[
            PrivacyExportNotificationOut(
                id=notification.id,
                type=notification.type,
                title=notification.title,
                body=notification.body,
                link=notification.link,
                read=notification.read,
                created_at=notification.created_at,
            )
            for notification in notifications
        ],
        reports=[
            PrivacyExportReportOut(
                id=report.id,
                target_type=report.target_type,
                target_id=report.target_id,
                reason=report.reason,
                detail=report.detail,
                status=report.status,
                resolution=report.resolution,
                created_at=report.created_at,
                decided_at=report.decided_at,
            )
            for report in reports
        ],
    )


def request_export(session: Session, user: AppUser) -> PrivacyExportResponseOut:
    """同步生成导出工单与导出包；单账号 24 小时导出次数受限。"""
    now = utcnow()
    window_start = now - timedelta(hours=24)
    recent = session.exec(
        select(PrivacyExportRequest).where(PrivacyExportRequest.user_id == user.id)
    ).all()
    recent_rows = [
        row for row in recent if ensure_utc(row.created_at) >= window_start
    ]
    limit = max(1, settings.privacy_export_daily_limit)
    if len(recent_rows) >= limit:
        oldest = min(recent_rows, key=lambda row: ensure_utc(row.created_at))
        retry_after = max(
            1, int((ensure_utc(oldest.created_at) + timedelta(hours=24) - now).total_seconds())
        )
        raise ProblemError(
            "RATE_LIMITED_API",
            "数据导出过于频繁，请稍后再试",
            headers={"Retry-After": str(retry_after)},
            details={"limit": limit, "windowHours": 24},
        )

    request_id = uuid.uuid4()
    expires_at = now + timedelta(hours=settings.privacy_export_ttl_hours)
    bundle = build_export_bundle(
        session, user, request_id=request_id, now=now, expires_at=expires_at
    )
    payload = bundle.model_dump(mode="json", by_alias=True, exclude_none=True)
    row = PrivacyExportRequest(
        id=request_id,
        user_id=user.id,
        status="ready",
        format_version="1.0",
        payload=payload,
        created_at=now,
        expires_at=expires_at,
    )
    session.add(row)
    community_service.write_audit(
        session,
        school_id=None,
        actor_type="user",
        actor_id=str(user.id),
        action="privacy.export",
        target=f"privacy_export:{request_id}",
        detail={
            "expiresAt": _iso(expires_at),
            "counts": {
                "devices": len(bundle.devices),
                "consents": len(bundle.consents),
                "bindings": len(bundle.bindings),
                "posts": len(bundle.posts),
                "applications": len(bundle.applications),
                "notifications": len(bundle.notifications),
                "reports": len(bundle.reports),
            },
        },
    )
    session.commit()
    return PrivacyExportResponseOut(
        request_id=request_id,
        status="ready",
        download_url=f"/privacy/export/{request_id}/download",
        expires_at=expires_at,
    )


def get_export_payload(
    session: Session, user: AppUser, request_id: uuid.UUID
) -> dict[str, Any]:
    """仅导出工单所属账号可下载；不存在/非本人 404，过期 410。"""
    row = session.get(PrivacyExportRequest, request_id)
    if row is None or row.user_id != user.id:
        raise ProblemError("NOT_FOUND", "导出包不存在")
    if ensure_utc(row.expires_at) <= utcnow():
        raise ProblemError("GONE", "导出包已过期，请重新申请导出")
    return dict(row.payload or {})


# ---------------------------------------------------------------------------
# 账号注销（立即匿名化）
# ---------------------------------------------------------------------------
def _delete_moderation_items_for(
    session: Session, target_type: str, target_id: uuid.UUID
) -> None:
    items = session.exec(
        select(ModerationItem).where(
            ModerationItem.target_type == target_type,
            ModerationItem.target_id == target_id,
        )
    ).all()
    for item in items:
        session.delete(item)


def _delete_report_cascade(session: Session, report: CommunityReport) -> None:
    _delete_moderation_items_for(session, "report", report.id)
    session.delete(report)


def _delete_reports_against(session: Session, target_type: str, target_id: uuid.UUID) -> None:
    reports = session.exec(
        select(CommunityReport).where(
            CommunityReport.target_type == target_type,
            CommunityReport.target_id == target_id,
        )
    ).all()
    for report in reports:
        _delete_report_cascade(session, report)


def _delete_application_cascade(session: Session, application: PostApplication) -> None:
    _delete_moderation_items_for(session, "application", application.id)
    _delete_reports_against(session, "application", application.id)
    session.delete(application)


def _delete_post_cascade(session: Session, post: CommunityPost) -> None:
    applications = session.exec(
        select(PostApplication).where(PostApplication.post_id == post.id)
    ).all()
    for application in applications:
        _delete_moderation_items_for(session, "application", application.id)
        _delete_reports_against(session, "application", application.id)
        session.delete(application)
    appeals = session.exec(
        select(CommunityAppeal).where(CommunityAppeal.post_id == post.id)
    ).all()
    for appeal in appeals:
        session.delete(appeal)
    _delete_moderation_items_for(session, "post", post.id)
    _delete_reports_against(session, "post", post.id)
    session.delete(post)


def delete_account(
    session: Session, user: AppUser, *, reason: str | None = None
) -> PrivacyDeleteResponseOut:
    """立即匿名化账号云端数据并撤销全部会话/设备，记录 30 天后硬删时间。"""
    now = utcnow()
    scheduled_at = now + timedelta(days=settings.privacy_delete_grace_days)
    request_id = uuid.uuid4()
    user_id = user.id
    old_email_hash = user.email_hash

    # 1. 撤销全部会话与设备（含未使用的一次性挑战）
    sessions = session.exec(select(AuthSession).where(AuthSession.user_id == user_id)).all()
    for auth_session in sessions:
        if auth_session.revoked_at is None:
            auth_session.revoked_at = now
            session.add(auth_session)
    devices = session.exec(select(Device).where(Device.user_id == user_id)).all()
    for device in devices:
        device.status = "revoked"
        if device.revoked_at is None:
            device.revoked_at = now
        session.add(device)
        challenges = session.exec(
            select(DeviceChallenge).where(
                DeviceChallenge.device_id == device.id,
                DeviceChallenge.used_at.is_(None),
            )
        ).all()
        for challenge in challenges:
            challenge.used_at = now
            session.add(challenge)

    # 2. 账号不可登录 + 清空邮箱哈希/密文与身份绑定（原邮箱可重新注册新账号）
    user.status = "deleted"
    user.deleted_at = now
    user.email_hash = None
    user.email_masked = None
    user.email_encrypted = None
    session.add(user)
    outbox_rows = session.exec(
        select(EmailOutbox).where(EmailOutbox.user_id == user_id)
    ).all()
    for mail in outbox_rows:
        session.delete(mail)
    identities = session.exec(
        select(UserIdentity).where(UserIdentity.user_id == user_id)
    ).all()
    for identity in identities:
        session.delete(identity)
    if old_email_hash:
        codes = session.exec(
            select(EmailCode).where(
                EmailCode.email_hash == old_email_hash,
                EmailCode.consumed_at.is_(None),
            )
        ).all()
        for code in codes:
            code.consumed_at = now
            session.add(code)

    # 3. 撤销校园绑定，匿名化社区资料
    bindings = session.exec(
        select(CampusBinding).where(CampusBinding.user_id == user_id)
    ).all()
    for binding in bindings:
        if binding.status != "revoked":
            binding.status = "revoked"
        if binding.revoked_at is None:
            binding.revoked_at = now
        session.add(binding)

    profile = session.get(CommunityUserProfile, user_id)
    if profile is None:
        profile = CommunityUserProfile(
            user_id=user_id,
            nickname=DELETED_NICKNAME,
            college=None,
            created_at=now,
            updated_at=now,
        )
    else:
        profile.nickname = DELETED_NICKNAME
        profile.college = None
        profile.updated_at = now
    session.add(profile)

    # 4. 删除本人提交的报名申请（含相关举报与审核项）
    own_applications = session.exec(
        select(PostApplication).where(PostApplication.applicant_id == user_id)
    ).all()
    for application in own_applications:
        _delete_application_cascade(session, application)

    # 5. 删除本人提交的举报、通知与未处理申诉
    own_reports = session.exec(
        select(CommunityReport).where(CommunityReport.reporter_id == user_id)
    ).all()
    for report in own_reports:
        _delete_report_cascade(session, report)

    notifications = session.exec(
        select(Notification).where(Notification.user_id == user_id)
    ).all()
    for notification in notifications:
        session.delete(notification)

    own_appeals = session.exec(
        select(CommunityAppeal).where(CommunityAppeal.user_id == user_id)
    ).all()
    for appeal in own_appeals:
        if appeal.status == "pending":
            appeal.status = "rejected"
            appeal.note = "账号已注销"
            appeal.decided_at = now
            session.add(appeal)
        else:
            session.add(appeal)

    # 6. 本人帖子：待审/驳回直接删除；已发布/已关闭关闭并清空联系方式；下架帖清空联系方式
    posts = session.exec(
        select(CommunityPost).where(CommunityPost.author_id == user_id)
    ).all()
    for post in posts:
        if post.status in {"pending_review", "rejected"}:
            _delete_post_cascade(session, post)
            continue
        if post.status in {"published", "closed"}:
            post.status = "closed"
            if post.closed_at is None:
                post.closed_at = now
            pending_applications = session.exec(
                select(PostApplication).where(
                    PostApplication.post_id == post.id,
                    PostApplication.status == "pending",
                )
            ).all()
            for application in pending_applications:
                application.status = "rejected"
                application.note = "发起人已注销账号"
                application.decided_at = now
                session.add(application)
        post.contact = ""
        post.updated_at = now
        session.add(post)

    # 7. 针对该用户/其申请的待处理举报与审核项收口
    target_reports = session.exec(
        select(CommunityReport).where(
            CommunityReport.target_type == "user",
            CommunityReport.target_id == user_id,
        )
    ).all()
    for report in target_reports:
        if report.status == "open":
            report.status = "closed"
            report.resolution = "账号已注销"
            report.decided_at = now
            session.add(report)

    pending_items = session.exec(
        select(ModerationItem).where(
            ModerationItem.target_type == "user",
            ModerationItem.target_id == user_id,
            ModerationItem.status == "pending",
        )
    ).all()
    for item in pending_items:
        item.status = "rejected"
        item.decision = "reject"
        item.decision_reason = "账号已注销"
        item.decided_by = "system"
        item.decided_at = now
        session.add(item)

    # 8. 注销工单与审计
    delete_row = PrivacyDeleteRequest(
        id=request_id,
        user_id=user_id,
        status="processing",
        reason=reason,
        scheduled_at=scheduled_at,
        completed_at=None,
        created_at=now,
    )
    session.add(delete_row)
    community_service.write_audit(
        session,
        school_id=None,
        actor_type="user",
        actor_id=str(user_id),
        action="privacy.delete",
        target=f"privacy_delete:{request_id}",
        detail={"scheduledAt": _iso(scheduled_at)},
    )
    session.commit()
    return PrivacyDeleteResponseOut(
        request_id=request_id,
        status="processing",
        scheduled_at=scheduled_at,
    )


# ---------------------------------------------------------------------------
# 到期硬删清理（CLI：python -m app.privacy_purge）
# ---------------------------------------------------------------------------
def _purge_user(session: Session, user_id: uuid.UUID, row: PrivacyDeleteRequest, now: datetime) -> None:
    # 兜底清理可能残留的个人数据（注销时已处理大部分）
    own_applications = session.exec(
        select(PostApplication).where(PostApplication.applicant_id == user_id)
    ).all()
    for application in own_applications:
        _delete_application_cascade(session, application)

    own_reports = session.exec(
        select(CommunityReport).where(CommunityReport.reporter_id == user_id)
    ).all()
    for report in own_reports:
        _delete_report_cascade(session, report)

    target_reports = session.exec(
        select(CommunityReport).where(
            CommunityReport.target_type == "user",
            CommunityReport.target_id == user_id,
        )
    ).all()
    for report in target_reports:
        _delete_report_cascade(session, report)

    notifications = session.exec(
        select(Notification).where(Notification.user_id == user_id)
    ).all()
    for notification in notifications:
        session.delete(notification)

    posts = session.exec(
        select(CommunityPost).where(CommunityPost.author_id == user_id)
    ).all()
    for post in posts:
        _delete_post_cascade(session, post)

    _delete_moderation_items_for(session, "user", user_id)

    for model, column in (
        (CommunityAppeal, CommunityAppeal.user_id),
        (ConsentRecord, ConsentRecord.user_id),
        (CampusBinding, CampusBinding.user_id),
        (CommunityUserProfile, CommunityUserProfile.user_id),
        (PrivacyExportRequest, PrivacyExportRequest.user_id),
        (EmailOutbox, EmailOutbox.user_id),
        (AuthSession, AuthSession.user_id),
        (UserIdentity, UserIdentity.user_id),
    ):
        rows = session.exec(select(model).where(column == user_id)).all()
        for item in rows:
            session.delete(item)

    devices = session.exec(select(Device).where(Device.user_id == user_id)).all()
    for device in devices:
        challenges = session.exec(
            select(DeviceChallenge).where(DeviceChallenge.device_id == device.id)
        ).all()
        for challenge in challenges:
            session.delete(challenge)
        session.delete(device)

    user = session.get(AppUser, user_id)
    if user is not None:
        # 保留最小墓碑行（id/status/deleted_at/created_at），不保留邮箱等任何个人信息
        user.email_hash = None
        user.email_masked = None
        user.email_encrypted = None
        user.status = "deleted"
        session.add(user)

    row.status = "completed"
    row.completed_at = now
    session.add(row)
    community_service.write_audit(
        session,
        school_id=None,
        actor_type="system",
        actor_id="privacy_purge",
        action="privacy.purge",
        target=f"privacy_delete:{row.id}",
        detail={"userId": str(user_id)},
    )


def purge_due(
    session: Session, *, now: datetime | None = None, dry_run: bool = False
) -> dict[str, Any]:
    """硬删所有 scheduled_at <= now 且未完成的注销工单残留；返回汇总。"""
    effective_now = ensure_utc(now) if now is not None else utcnow()
    rows = session.exec(
        select(PrivacyDeleteRequest).where(PrivacyDeleteRequest.completed_at.is_(None))
    ).all()
    due = [
        row
        for row in rows
        if ensure_utc(row.scheduled_at) <= effective_now
    ]
    due.sort(key=lambda row: (ensure_utc(row.scheduled_at), str(row.id)))
    summary: dict[str, Any] = {
        "now": _iso(effective_now),
        "dryRun": dry_run,
        "due": len(due),
        "purged": 0,
        "requestIds": [str(row.id) for row in due],
    }
    if dry_run:
        return summary
    for row in due:
        _purge_user(session, row.user_id, row, effective_now)
        summary["purged"] += 1
    if due:
        session.commit()
    return summary
