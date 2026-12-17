"""校园绑定证明接口：设备签名验证 + 仅保存随机 subject_ref 与掩码账号。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Response
from sqlmodel import Session, select

from app.api.v1.deps import AuthContext, get_auth_context, require_idempotency_key
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow, verify_ed25519
from app.domains.binding.models import CampusBinding
from app.domains.binding.schemas import (
    BindingAttestRequest,
    BindingListResponse,
    BindingOut,
    binding_canonical_payload,
    parse_verified_at,
)
from app.domains.school.models import School

router = APIRouter(prefix="/bindings", tags=["Bindings"])


def _to_binding_out(binding: CampusBinding) -> BindingOut:
    return BindingOut(
        id=binding.id,
        school_id=binding.school_id,
        adapter_id=binding.adapter_id,
        subject_ref=binding.subject_ref,
        masked_subject=binding.masked_subject,
        verified_at=binding.verified_at,
        expires_at=binding.expires_at,
        status=binding.status,
    )


@router.post("/attest", status_code=201, response_model=BindingOut, response_model_exclude_none=True)
def attest_binding(
    payload: BindingAttestRequest,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> BindingOut:
    try:
        school_id = uuid.UUID(payload.school_id)
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", "schoolId 必须是有效的 UUID") from exc
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")

    verified_at = parse_verified_at(payload.verified_at)
    canonical = binding_canonical_payload(
        school_id=payload.school_id,
        adapter_id=payload.adapter_id,
        subject_ref=payload.subject_ref,
        masked_subject=payload.masked_subject,
        verified_at=payload.verified_at,
    )
    if not verify_ed25519(ctx.device.public_key, canonical, payload.device_signature):
        raise ProblemError("BAD_REQUEST", "绑定证明签名校验失败")

    existing = session.exec(
        select(CampusBinding).where(
            CampusBinding.device_id == ctx.device.id,
            CampusBinding.school_id == school_id,
            CampusBinding.status == "active",
        )
    ).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "该设备在此学校已有有效绑定")

    binding = CampusBinding(
        user_id=ctx.user.id,
        device_id=ctx.device.id,
        school_id=school_id,
        adapter_id=payload.adapter_id,
        subject_ref=payload.subject_ref,
        masked_subject=payload.masked_subject,
        verified_at=verified_at,
        status="active",
        created_at=utcnow(),
    )
    session.add(binding)
    session.commit()
    session.refresh(binding)
    return _to_binding_out(binding)


@router.get("", response_model=BindingListResponse, response_model_exclude_none=True)
def list_bindings(
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> BindingListResponse:
    bindings = session.exec(
        select(CampusBinding)
        .where(CampusBinding.user_id == ctx.user.id)
        .order_by(CampusBinding.created_at.desc())
    ).all()
    return BindingListResponse(items=[_to_binding_out(binding) for binding in bindings])


@router.delete("/{id}", status_code=204)
def delete_binding(
    id: uuid.UUID,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> Response:
    binding = session.exec(
        select(CampusBinding).where(CampusBinding.id == id, CampusBinding.user_id == ctx.user.id)
    ).first()
    if binding is None:
        # 不属于当前用户的绑定也返回 404，避免泄露存在性
        raise ProblemError("NOT_FOUND", "绑定不存在")
    if binding.status != "revoked":
        binding.status = "revoked"
        binding.revoked_at = utcnow()
        session.add(binding)
        session.commit()
    return Response(status_code=204)
