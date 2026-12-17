"""隐私中心接口：数据导出与下载、账号注销（立即匿名化）。

同意记录复用 /consents（consent 领域）；本路由只负责导出与删除，见 ADR-0010。
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from sqlmodel import Session

from app.api.v1.deps import AuthContext, get_auth_context, require_idempotency_key
from app.core.db import get_session
from app.core.errors import ProblemError
from app.domains.privacy import service
from app.domains.privacy.schemas import (
    PrivacyDeleteRequestIn,
    PrivacyDeleteResponseOut,
    PrivacyExportBundleOut,
    PrivacyExportResponseOut,
)

router = APIRouter(prefix="/privacy", tags=["Privacy"])


@router.post(
    "/export",
    status_code=201,
    response_model=PrivacyExportResponseOut,
    response_model_exclude_none=True,
)
def create_privacy_export(
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> PrivacyExportResponseOut:
    return service.request_export(session, ctx.user)


@router.get(
    "/export/{request_id}/download",
    response_model=PrivacyExportBundleOut,
    response_model_exclude_none=True,
)
def download_privacy_export(
    request_id: uuid.UUID,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> Any:
    return service.get_export_payload(session, ctx.user, request_id)


@router.post(
    "/delete",
    status_code=202,
    response_model=PrivacyDeleteResponseOut,
    response_model_exclude_none=True,
)
def delete_privacy_account(
    payload: PrivacyDeleteRequestIn,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> PrivacyDeleteResponseOut:
    if payload.confirm is not True:
        raise ProblemError("BAD_REQUEST", "必须确认删除账号（confirm=true）")
    return service.delete_account(session, ctx.user, reason=payload.reason)
