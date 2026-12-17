"""校内知识库检索（BM25）与按校隔离。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem
from sqlmodel import Session

from app.core.db import engine
from app.core.security import utcnow
from app.domains.knowledge.ingest import ingest_plain_text, split_chunks
from app.domains.knowledge.search import tokenize
from app.domains.school.models import School


def _example_school_id(client: TestClient, device: DeviceClient) -> str:
    return client.get("/v1/schools", headers=device.headers).json()["items"][0]["id"]


def test_tokenize_chinese_bigrams_and_words() -> None:
    tokens = tokenize("补考申请 Guide 2026")
    assert "补考" in tokens and "考申" in tokens and "申请" in tokens
    assert "guide" in tokens and "2026" in tokens
    assert split_chunks("第一段\n\n第二段") == ["第一段\n第二段"]


def test_knowledge_search_requires_auth(client: TestClient) -> None:
    response = client.post(
        "/v1/knowledge/search",
        json={"schoolId": "00000000-0000-0000-0000-000000000000", "query": "补考"},
    )
    assert_problem(response, 401, "UNAUTHORIZED")


def test_knowledge_search_returns_citation_fields(client: TestClient, device: DeviceClient) -> None:
    school_id = _example_school_id(client, device)
    response = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": school_id, "query": "补考怎么申请", "topK": 5},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["tookMs"] >= 0
    chunks = body["chunks"]
    assert chunks, "应命中《补考申请指南》"
    top = chunks[0]
    assert top["docTitle"] == "补考申请指南"
    assert top["page"] in (1, 2)
    assert any(chunk.get("page") == 1 for chunk in chunks)
    assert top["sourceUrl"] == "https://www.example.edu.cn/rules/makeup-exam"
    assert "补考" in top["snippet"]
    assert 0 < top["score"] <= 1


def test_knowledge_search_no_result_returns_empty(client: TestClient, device: DeviceClient) -> None:
    school_id = _example_school_id(client, device)
    response = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": school_id, "query": "火星移民", "topK": 5},
    )
    assert response.status_code == 200
    assert response.json()["chunks"] == []


def test_knowledge_search_is_isolated_by_school(client: TestClient, device: DeviceClient) -> None:
    school_id = _example_school_id(client, device)
    now = utcnow()
    with Session(engine) as session:
        other = School(
            slug="other-univ",
            name="另一大学",
            short_name="另一",
            status="active",
            policy={"allowCloudOrchestration": False},
            created_at=now,
            updated_at=now,
        )
        session.add(other)
        session.commit()
        session.refresh(other)
        other_id = str(other.id)
        ingest_plain_text(
            session,
            other,
            title="另一大学图书馆规则",
            content="图书馆闭馆时间为 22:00，可借阅 30 册。",
            source_url="https://www.other.example.edu/rules/library",
        )

    own = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": other_id, "query": "图书馆闭馆", "topK": 5},
    )
    assert own.status_code == 200
    assert own.json()["chunks"][0]["docTitle"] == "另一大学图书馆规则"

    # 另一学校搜不到 example-univ 的补考文档
    cross = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": other_id, "query": "补考", "topK": 5},
    )
    assert cross.status_code == 200
    assert cross.json()["chunks"] == []

    # 示例学校也搜不到另一学校的图书馆文档
    example_library = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": school_id, "query": "图书馆闭馆", "topK": 5},
    )
    assert example_library.status_code == 200
    assert example_library.json()["chunks"] == []


def test_knowledge_search_rejects_invalid_or_unknown_school(
    client: TestClient, device: DeviceClient
) -> None:
    bad = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": "not-a-uuid", "query": "补考"},
    )
    assert_problem(bad, 400, "BAD_REQUEST")
    missing = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": "00000000-0000-0000-0000-000000000000", "query": "补考"},
    )
    assert_problem(missing, 403, "FORBIDDEN")
