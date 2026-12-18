"""管理台学校知识库文档管理接口（P1-E1，10-A3；见 ADR-0011）。

- GET 列表（按学校隔离，q 搜索标题/文件名，cursor/limit 分页，返回切片数）；
- POST 上传 JSON Base64（txt/md/csv/pdf），解码校验、提取文本、切片入库并立即可检索；
- DELETE 删除文档与全部切片（跨校 404）。
审计：knowledge.doc.upload / knowledge.doc.delete（不记录正文）。
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import re
import uuid

from fastapi import APIRouter, Depends, Query, Response
from sqlmodel import Session, select

from app.api.v1.deps import (
    AdminContext,
    ensure_school_access,
    get_admin_context,
    require_idempotency_key,
)
from app.core.config import settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.security import utcnow
from app.domains.admin.content_schemas import (
    KnowledgeDocListOut,
    KnowledgeDocSummaryOut,
    KnowledgeDocUploadIn,
)
from app.domains.community import service as community_service
from app.domains.knowledge.extract import (
    ALLOWED_EXTENSIONS,
    content_type_for,
    extension_of,
    extract_pages,
)
from app.domains.knowledge.ingest import split_chunks
from app.domains.knowledge.models import KnowledgeChunk, KnowledgeDoc
from app.domains.school.models import School

router = APIRouter(prefix="/admin", tags=["Admin"])


def _chunk_count(session: Session, doc_id: uuid.UUID) -> int:
    rows = session.exec(select(KnowledgeChunk).where(KnowledgeChunk.doc_id == doc_id)).all()
    return len(rows)


def _serialize_doc(session: Session, doc: KnowledgeDoc) -> KnowledgeDocSummaryOut:
    return KnowledgeDocSummaryOut(
        id=doc.id,
        title=doc.title,
        source_url=doc.source_url,
        filename=doc.filename,
        content_type=doc.content_type,
        status=doc.status,
        chunk_count=_chunk_count(session, doc.id),
        created_at=doc.created_at,
    )


def _decode_base64(raw: str) -> bytes:
    cleaned = re.sub(r"\s+", "", raw)
    try:
        return base64.b64decode(cleaned, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ProblemError("VALIDATION_FAILED", "contentBase64 不是有效的 Base64") from exc


@router.get(
    "/schools/{school_id}/knowledge/docs",
    response_model=KnowledgeDocListOut,
    response_model_exclude_none=True,
)
def admin_list_knowledge_docs(
    school_id: uuid.UUID,
    q: str | None = Query(default=None, max_length=80),
    cursor: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=20, ge=1, le=100),
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> KnowledgeDocListOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)
    rows = session.exec(
        select(KnowledgeDoc)
        .where(KnowledgeDoc.school_id == school.id)
        .order_by(KnowledgeDoc.created_at.desc(), KnowledgeDoc.id.desc())
    ).all()
    needle = q.strip().lower() if q else ""
    filtered: list[KnowledgeDoc] = []
    for doc in rows:
        if needle:
            haystack = [doc.title.lower(), (doc.filename or "").lower()]
            if not any(needle in item for item in haystack):
                continue
        filtered.append(doc)
    page_rows, page = community_service.page_by_time_cursor(filtered, cursor, limit)
    return KnowledgeDocListOut(
        items=[_serialize_doc(session, doc) for doc in page_rows],
        page=page,
    )


@router.post(
    "/schools/{school_id}/knowledge/docs",
    status_code=201,
    response_model=KnowledgeDocSummaryOut,
    response_model_exclude_none=True,
)
def admin_upload_knowledge_doc(
    school_id: uuid.UUID,
    payload: KnowledgeDocUploadIn,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
    _idempotency_key: str = Depends(require_idempotency_key),
) -> KnowledgeDocSummaryOut:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)

    ext = extension_of(payload.filename)
    if ext not in ALLOWED_EXTENSIONS:
        raise ProblemError("VALIDATION_FAILED", "仅支持 .txt/.md/.csv/.pdf 文件")
    data = _decode_base64(payload.content_base64)
    if not data:
        raise ProblemError("VALIDATION_FAILED", "文件内容为空")
    if len(data) > settings.knowledge_upload_max_bytes:
        raise ProblemError(
            "VALIDATION_FAILED",
            f"文件大小超过上限（{settings.knowledge_upload_max_bytes} 字节）",
            details={"limitBytes": settings.knowledge_upload_max_bytes},
        )
    try:
        pages = extract_pages(ext, data)
    except ValueError as exc:
        raise ProblemError("VALIDATION_FAILED", str(exc)) from exc

    # 先切片并校验总切片数上限，避免超限文档部分入库
    planned: list[tuple[int | None, str]] = []
    for page, content in pages:
        for piece in split_chunks(content, 500):
            planned.append((page, piece))
    if not planned:
        raise ProblemError("VALIDATION_FAILED", "文档未提取到可用文本")
    if len(planned) > settings.knowledge_upload_max_chunks:
        raise ProblemError(
            "VALIDATION_FAILED",
            f"文档切片数量超过上限（{settings.knowledge_upload_max_chunks}）",
            details={"limitChunks": settings.knowledge_upload_max_chunks},
        )

    digest = hashlib.sha256(data).hexdigest()
    existing = session.exec(
        select(KnowledgeDoc).where(
            KnowledgeDoc.school_id == school.id,
            KnowledgeDoc.sha256 == digest,
        )
    ).first()
    if existing is not None:
        raise ProblemError("CONFLICT", "该学校已存在相同内容的文档")

    content_type = content_type_for(ext)
    source_url = payload.source_url or f"upload://{payload.filename}"
    now = utcnow()
    doc = KnowledgeDoc(
        school_id=school.id,
        title=payload.title,
        source_url=source_url,
        license=payload.license or "",
        sha256=digest,
        status="active",
        source_type="upload",
        filename=payload.filename,
        content_type=content_type,
        uploaded_by=admin.actor_id,
        created_at=now,
    )
    session.add(doc)
    session.flush()
    for index, (page, piece) in enumerate(planned):
        session.add(
            KnowledgeChunk(
                doc_id=doc.id,
                school_id=school.id,
                chunk_index=index,
                page=page,
                section=None,
                content=piece,
                created_at=now,
            )
        )
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="knowledge.doc.upload",
        target=f"knowledge_doc:{doc.id}",
        detail={
            "docId": str(doc.id),
            "title": doc.title,
            "filename": payload.filename,
            "contentType": content_type,
            "bytes": len(data),
            "chunkCount": len(planned),
        },
    )
    session.commit()
    session.refresh(doc)
    return _serialize_doc(session, doc)


@router.delete("/schools/{school_id}/knowledge/docs/{doc_id}", status_code=204)
def admin_delete_knowledge_doc(
    school_id: uuid.UUID,
    doc_id: uuid.UUID,
    admin: AdminContext = Depends(get_admin_context),
    session: Session = Depends(get_session),
) -> Response:
    school = session.get(School, school_id)
    if school is None:
        raise ProblemError("NOT_FOUND", "学校不存在")
    ensure_school_access(admin, school.id)
    doc = session.get(KnowledgeDoc, doc_id)
    if doc is None or doc.school_id != school.id:
        raise ProblemError("NOT_FOUND", "文档不存在")
    chunks = session.exec(
        select(KnowledgeChunk).where(KnowledgeChunk.doc_id == doc.id)
    ).all()
    chunk_count = len(chunks)
    for chunk in chunks:
        session.delete(chunk)
    session.flush()
    session.delete(doc)
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="admin",
        actor_id=admin.actor_id,
        action="knowledge.doc.delete",
        target=f"knowledge_doc:{doc_id}",
        detail={
            "docId": str(doc_id),
            "title": doc.title,
            "filename": doc.filename,
            "chunkCount": chunk_count,
        },
    )
    session.commit()
    return Response(status_code=204)
