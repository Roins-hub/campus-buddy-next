"""校内知识库检索（第一版：中文字符 bigram + BM25，按学校隔离）。

后续可接入 embedding/向量检索（knowledge_chunk.embedding 字段已预留），
但当前实现零外部依赖、可在 SQLite/离线环境测试。
"""

from __future__ import annotations

import math
import re
import time
import uuid

from sqlalchemy import select
from sqlmodel import Session

from app.domains.knowledge.models import KnowledgeChunk, KnowledgeDoc

_CJK_RE = re.compile(r"[\u4e00-\u9fff]+")
_WORD_RE = re.compile(r"[a-z0-9]+")


def tokenize(text: str) -> list[str]:
    lowered = text.lower()
    tokens = _WORD_RE.findall(lowered)
    for run in _CJK_RE.findall(lowered):
        if len(run) == 1:
            tokens.append(run)
        else:
            tokens.extend(run[i : i + 2] for i in range(len(run) - 1))
    return tokens


def make_snippet(content: str, max_length: int = 240) -> str:
    compact = " ".join(content.split())
    if len(compact) <= max_length:
        return compact
    return f"{compact[:max_length]}…"


def search_chunks(
    session: Session,
    school_id: uuid.UUID,
    query: str,
    top_k: int = 5,
) -> tuple[list[dict[str, object]], int]:
    started = time.perf_counter()
    query_tokens = tokenize(query)
    if not query_tokens:
        return [], int((time.perf_counter() - started) * 1000)

    rows = session.execute(
        select(KnowledgeChunk, KnowledgeDoc)
        .join(KnowledgeDoc, KnowledgeChunk.doc_id == KnowledgeDoc.id)
        .where(
            KnowledgeChunk.school_id == school_id,
            KnowledgeDoc.school_id == school_id,
            KnowledgeDoc.status == "active",
        )
    ).all()
    if not rows:
        return [], int((time.perf_counter() - started) * 1000)

    documents: list[tuple[KnowledgeChunk, KnowledgeDoc, dict[str, int]]] = []
    df: dict[str, int] = {}
    total_length = 0
    for chunk, doc in rows:
        # 标题重复一次以提升标题命中的权重
        tokens = tokenize(f"{doc.title} {doc.title} {chunk.content}")
        tf: dict[str, int] = {}
        for token in tokens:
            tf[token] = tf.get(token, 0) + 1
        for token in tf:
            if token in set(query_tokens):
                df[token] = df.get(token, 0) + 1
        total_length += len(tokens)
        documents.append((chunk, doc, tf))

    count = len(documents)
    avg_length = total_length / count if count else 0.0
    k1, b = 1.5, 0.75
    unique_terms = sorted(set(query_tokens))
    scored: list[tuple[float, KnowledgeChunk, KnowledgeDoc]] = []
    for chunk, doc, tf in documents:
        doc_length = sum(tf.values())
        score = 0.0
        for term in unique_terms:
            freq = tf.get(term, 0)
            if freq == 0:
                continue
            doc_freq = df.get(term, 0)
            idf = math.log(1 + (count - doc_freq + 0.5) / (doc_freq + 0.5))
            denominator = freq + k1 * (1 - b + b * (doc_length / avg_length if avg_length else 1))
            score += idf * (freq * (k1 + 1)) / denominator
        if score > 0:
            scored.append((score, chunk, doc))

    scored.sort(key=lambda item: (-item[0], str(item[1].id)))
    top = scored[:top_k]
    max_score = top[0][0] if top else 0.0
    results: list[dict[str, object]] = []
    for score, chunk, doc in top:
        item: dict[str, object] = {
            "docId": str(doc.id),
            "docTitle": doc.title,
            "snippet": make_snippet(chunk.content),
            "sourceUrl": doc.source_url,
            "score": round(score / max_score, 4) if max_score else 0.0,
        }
        if chunk.page is not None:
            item["page"] = chunk.page
        results.append(item)
    return results, int((time.perf_counter() - started) * 1000)
