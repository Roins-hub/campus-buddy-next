"""知识库入库（P1-B 使用 CLI/seed；管理台 HTTP 入库在 P1-D 补契约）。

只入库已获授权的制度/办事指南文档；按 school_id 隔离；同一学校 + source_url + 内容 sha256 幂等。
"""

from __future__ import annotations

import hashlib
import re

from sqlmodel import Session, select

from app.domains.knowledge.models import KnowledgeChunk, KnowledgeDoc
from app.domains.school.models import School


def split_chunks(content: str, max_chars: int = 500) -> list[str]:
    paragraphs = [part.strip() for part in re.split(r"\n\s*\n", content.strip()) if part.strip()]
    chunks: list[str] = []
    current = ""
    for paragraph in paragraphs:
        if len(paragraph) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            chunks.extend(paragraph[i : i + max_chars] for i in range(0, len(paragraph), max_chars))
            continue
        candidate = f"{current}\n{paragraph}".strip() if current else paragraph
        if len(candidate) > max_chars:
            if current:
                chunks.append(current)
            current = paragraph
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def ingest_doc(
    session: Session,
    school: School,
    *,
    title: str,
    source_url: str,
    pages: list[tuple[int | None, str]],
    license: str = "",
    section: str | None = None,
    chunk_max_chars: int = 500,
) -> KnowledgeDoc:
    raw_text = "\n\n".join(content for _, content in pages)
    digest = hashlib.sha256(raw_text.encode("utf-8")).hexdigest()
    existing = session.exec(
        select(KnowledgeDoc).where(
            KnowledgeDoc.school_id == school.id,
            KnowledgeDoc.source_url == source_url,
            KnowledgeDoc.sha256 == digest,
        )
    ).first()
    if existing is not None:
        return existing

    doc = KnowledgeDoc(
        school_id=school.id,
        title=title,
        source_url=source_url,
        license=license,
        sha256=digest,
        status="active",
    )
    session.add(doc)
    session.flush()
    chunk_index = 0
    for page, content in pages:
        for piece in split_chunks(content, chunk_max_chars):
            session.add(
                KnowledgeChunk(
                    doc_id=doc.id,
                    school_id=school.id,
                    chunk_index=chunk_index,
                    page=page,
                    section=section,
                    content=piece,
                )
            )
            chunk_index += 1
    session.commit()
    session.refresh(doc)
    return doc


def ingest_plain_text(
    session: Session,
    school: School,
    *,
    title: str,
    content: str,
    source_url: str,
    page: int | None = None,
    license: str = "",
) -> KnowledgeDoc:
    return ingest_doc(
        session,
        school,
        title=title,
        source_url=source_url,
        pages=[(page, content)],
        license=license,
    )
