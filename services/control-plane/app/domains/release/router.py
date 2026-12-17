"""桌面端更新检查接口（P1-E 发布硬化，见 ADR-0012）。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session

from app.api.v1.deps import AuthContext, get_auth_context
from app.core import metrics
from app.core.db import get_session
from app.core.errors import ProblemError
from app.domains.release.schemas import (
    Arch,
    DesktopUpdateCheckOut,
    Platform,
    ReleaseChannel,
    validate_semver,
)
from app.domains.release.service import select_release, serialize_update_release

router = APIRouter(prefix="/releases", tags=["Releases"])


@router.get(
    "/desktop",
    response_model=DesktopUpdateCheckOut,
    response_model_exclude_none=True,
)
def check_desktop_update(
    platform: Platform = Query(...),
    arch: Arch = Query(...),
    channel: ReleaseChannel = Query(default="stable"),
    current_version: str = Query(alias="currentVersion", min_length=5, max_length=32),
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> DesktopUpdateCheckOut:
    try:
        normalized = validate_semver(current_version)
    except ValueError as exc:
        raise ProblemError("VALIDATION_FAILED", "currentVersion 必须为 semver") from exc
    selected = select_release(
        session,
        platform=platform,
        arch=arch,
        channel=channel,
        current_version=normalized,
        device_id=ctx.device.id,
    )
    metrics.record_update_check("available" if selected is not None else "none")
    if selected is None:
        return DesktopUpdateCheckOut(
            available=False,
            current_version=normalized,
            channel=channel,
        )
    release, direction = selected
    return DesktopUpdateCheckOut(
        available=True,
        current_version=normalized,
        channel=channel,
        release=serialize_update_release(release, direction),
    )
