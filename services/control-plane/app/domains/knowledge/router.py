"""知识库检索接口（只读；按学校隔离）。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlmodel import Session

from app.api.v1.deps import AuthContext, get_auth_context
from app.core.db import get_session
from app.core.errors import ProblemError
from app.core.schemas import CamelModel
from app.domains.knowledge.search import search_chunks
from app.domains.school.models import School

router = APIRouter(prefix="/knowledge", tags=["Knowledge"])


class KnowledgeSearchRequest(CamelModel):
    school_id: str = Field(min_length=1, max_length=64)
    query: str = Field(min_length=1, max_length=500)
    top_k: int = Field(default=5, ge=1, le=10)
    filters: dict[str, str] | None = None


class KnowledgeChunkOut(CamelModel):
    doc_id: str
    doc_title: str
    page: int | None = None
    snippet: str
    source_url: str
    score: float


class KnowledgeSearchResponse(CamelModel):
    chunks: list[KnowledgeChunkOut]
    took_ms: int


@router.post("/search", response_model=KnowledgeSearchResponse, response_model_exclude_none=True)
def search_knowledge(
    payload: KnowledgeSearchRequest,
    _ctx: AuthContext = Depends(get_auth_context),
    session: Session = Depends(get_session),
) -> KnowledgeSearchResponse:
    try:
        school_id = uuid.UUID(payload.school_id)
    except ValueError as exc:
        raise ProblemError("BAD_REQUEST", "schoolId 必须是有效的 UUID") from exc
    school = session.get(School, school_id)
    if school is None or school.status == "draft":
        raise ProblemError("FORBIDDEN", "当前学校未开通知识库检索")
    chunks, took_ms = search_chunks(session, school_id, payload.query, payload.top_k)
    return KnowledgeSearchResponse(
        chunks=[
            KnowledgeChunkOut(
                doc_id=str(chunk["docId"]),
                doc_title=str(chunk["docTitle"]),
                page=int(chunk["page"]) if "page" in chunk else None,
                snippet=str(chunk["snippet"]),
                source_url=str(chunk["sourceUrl"]),
                score=float(chunk["score"]),
            )
            for chunk in chunks
        ],
        took_ms=took_ms,
    )
