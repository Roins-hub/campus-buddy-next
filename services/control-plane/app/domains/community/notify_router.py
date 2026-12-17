"""站内通知接口：列表（含未读数）、单条已读、全部已读。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Response
from sqlmodel import Session, select

from app.api.v1.deps import AuthContext, get_auth_context
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow
from app.domains.community import service
from app.domains.community.models import Notification
from app.domains.community.schemas import NotificationListOut, ReadAllOut

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get("", response_model=NotificationListOut, response_model_exclude_none=True)
def list_notifications(
    unread_only: bool = Query(default=False, alias="unreadOnly"),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> NotificationListOut:
    stmt = select(Notification).where(Notification.user_id == ctx.user.id)
    if unread_only:
        stmt = stmt.where(Notification.read.is_(False))
    rows = session.exec(stmt.order_by(Notification.created_at.desc(), Notification.id.desc())).all()
    unread_rows = session.exec(
        select(Notification).where(
            Notification.user_id == ctx.user.id,
            Notification.read.is_(False),
        )
    ).all()
    page_rows, page = service.page_by_time_cursor(rows, cursor, limit)
    return NotificationListOut(
        items=[service.serialize_notification(row) for row in page_rows],
        unread=len(unread_rows),
        page=page,
    )


@router.post("/read-all", response_model=ReadAllOut)
def mark_all_read(
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> ReadAllOut:
    rows = session.exec(
        select(Notification).where(
            Notification.user_id == ctx.user.id,
            Notification.read.is_(False),
        )
    ).all()
    now = utcnow()
    for row in rows:
        row.read = True
        row.read_at = now
        session.add(row)
    session.commit()
    return ReadAllOut(updated=len(rows))


@router.post("/{notification_id}/read", status_code=204)
def mark_notification_read(
    notification_id: uuid.UUID,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> Response:
    notification = session.exec(
        select(Notification).where(
            Notification.id == notification_id, Notification.user_id == ctx.user.id
        )
    ).first()
    if notification is None:
        raise ProblemError("NOT_FOUND", "通知不存在")
    if not notification.read:
        notification.read = True
        notification.read_at = utcnow()
        session.add(notification)
        session.commit()
    return Response(status_code=204)
