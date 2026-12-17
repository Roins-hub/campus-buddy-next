"""同意记录接口：按用途/策略版本记录授权与撤回。"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from app.api.v1.deps import AuthContext, get_auth_context, require_idempotency_key
from app.core.db import get_session
from app.core.security import utcnow
from app.domains.consent.models import ConsentRecord
from app.domains.consent.schemas import ConsentListResponse, ConsentOut, ConsentUpsert

router = APIRouter(prefix="/consents", tags=["Consents"])


def _to_consent_out(record: ConsentRecord) -> ConsentOut:
    return ConsentOut(
        id=record.id,
        purpose=record.purpose,
        policy_version=record.policy_version,
        granted=record.granted,
        granted_at=record.granted_at,
        revoked_at=record.revoked_at,
    )


@router.get("", response_model=ConsentListResponse, response_model_exclude_none=True)
def list_consents(
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> ConsentListResponse:
    records = session.exec(
        select(ConsentRecord)
        .where(ConsentRecord.user_id == ctx.user.id)
        .order_by(ConsentRecord.created_at)
    ).all()
    return ConsentListResponse(items=[_to_consent_out(record) for record in records])


@router.post("", status_code=201, response_model=ConsentOut, response_model_exclude_none=True)
def upsert_consent(
    payload: ConsentUpsert,
    ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> ConsentOut:
    now = utcnow()
    record = session.exec(
        select(ConsentRecord).where(
            ConsentRecord.user_id == ctx.user.id,
            ConsentRecord.purpose == payload.purpose,
            ConsentRecord.policy_version == payload.policy_version,
        )
    ).first()
    if record is None:
        record = ConsentRecord(
            user_id=ctx.user.id,
            purpose=payload.purpose,
            policy_version=payload.policy_version,
            granted=payload.granted,
            granted_at=now if payload.granted else None,
            revoked_at=None if payload.granted else now,
            created_at=now,
            updated_at=now,
        )
    else:
        record.granted = payload.granted
        if payload.granted:
            record.granted_at = now
            record.revoked_at = None
        else:
            record.revoked_at = now
        record.updated_at = now
    session.add(record)
    session.commit()
    session.refresh(record)
    return _to_consent_out(record)
