"""管理台自建学校适配器配置接口（P1-J，见 ADR-0019）。

- GET  /admin/schools/{school_id}/adapter：读取当前维护者可见学校的自助适配器配置与生成 profile；
- PUT  /admin/schools/{school_id}/adapter：校验并更新适配器配置（platform_admin 任意学校，school_admin 仅本校），
  写审计 school.adapter.update（actor_type=admin），版本补丁号递增，能力与 egressAllowlist 自动重算。
"""

from __future__ import annotations

import uuid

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
from app.domains.school import self_service
from app.domains.school.models import School
from app.domains.school.schemas import SchoolAdapterOut, SchoolSelfAdapterConfig

router = APIRouter(prefix="/admin", tags=["Admin"])


def _load_school(session: Session, school_id: uuid.UUID, admin: AdminContext) -> School:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)
    return school


@router.get(
    "/schools/{school_id}/adapter",
    response_model=SchoolAdapterOut,
    response_model_exclude_none=True,
)
def admin_get_school_adapter(
    school_id: uuid.UUID,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> SchoolAdapterOut:
    school = _load_school(session, school_id, admin)
    return self_service.build_adapter_out(session, school)


@router.put(
    "/schools/{school_id}/adapter",
    response_model=SchoolAdapterOut,
    response_model_exclude_none=True,
)
def admin_put_school_adapter(
    school_id: uuid.UUID,
    payload: SchoolSelfAdapterConfig,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> SchoolAdapterOut:
    school = _load_school(session, school_id, admin)
    self_service.update_adapter_by_admin(session, school, admin.actor_id, payload)
    return self_service.build_adapter_out(session, school)
