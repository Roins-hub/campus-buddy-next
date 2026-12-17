"""学校目录：搜索过滤、分页、详情、profile 摘要与适配器版本列表。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem
from sqlmodel import Session

from app.core.db import engine
from app.core.security import utcnow
from app.domains.school.models import School


def test_schools_require_auth(client: TestClient) -> None:
    assert_problem(client.get("/v1/schools"), 401, "UNAUTHORIZED")


def test_school_search_filters(client: TestClient, device: DeviceClient) -> None:
    def fetch(**params):
        response = client.get("/v1/schools", headers=device.headers, params=params)
        assert response.status_code == 200, response.text
        return response.json()

    by_name = fetch(q="示例")
    assert [item["slug"] for item in by_name["items"]] == ["example-univ"]
    assert by_name["page"]["hasMore"] is False
    # q 同时覆盖城市与域名（产品 01-A1）
    assert [item["slug"] for item in fetch(q="示例市")["items"]] == ["example-univ"]
    assert [item["slug"] for item in fetch(q="example.edu.cn")["items"]] == ["example-univ"]

    assert fetch(city="示例市")["items"][0]["slug"] == "example-univ"
    assert fetch(domain="example.edu.cn")["items"][0]["slug"] == "example-univ"
    assert fetch(q="不存在的学校")["items"] == []
    assert fetch(city="北京市")["items"] == []
    assert fetch(domain="other.edu.cn")["items"] == []


def test_school_list_pagination(client: TestClient, device: DeviceClient) -> None:
    now = utcnow()
    with Session(engine) as session:
        session.add(
            School(
                slug="zeta-univ",
                name="另一大学",
                short_name="另一",
                city="另一市",
                domains=["zeta.edu.cn"],
                status="active",
                policy={},
                created_at=now,
                updated_at=now,
            )
        )
        session.commit()

    first = client.get("/v1/schools", headers=device.headers, params={"limit": 1}).json()
    assert len(first["items"]) == 1
    assert first["page"]["hasMore"] is True
    assert first["page"]["nextCursor"]

    second = client.get(
        "/v1/schools",
        headers=device.headers,
        params={"limit": 1, "cursor": first["page"]["nextCursor"]},
    ).json()
    assert len(second["items"]) == 1
    assert second["items"][0]["slug"] != first["items"][0]["slug"]
    assert second["page"]["hasMore"] is False


def test_school_detail_profile_and_connectors(client: TestClient, device: DeviceClient) -> None:
    listing = client.get("/v1/schools", headers=device.headers).json()
    school_id = listing["items"][0]["id"]

    detail = client.get("/v1/schools/example-univ", headers=device.headers)
    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["id"] == school_id
    assert detail_body["campuses"] == [{"id": "main", "name": "主校区", "code": "01"}]

    profile = client.get("/v1/schools/example-univ/profile", headers=device.headers)
    assert profile.status_code == 200
    profile_body = profile.json()
    assert profile_body["schoolId"] == school_id
    assert profile_body["profileVersion"] == "2026.12.1"
    assert profile_body["minClient"] == "1.0.0"
    assert "academic.schedule" in profile_body["capabilities"]
    assert profile_body["signatureRequired"] is False

    connectors = client.get(
        "/v1/schools/example-univ/connectors",
        headers=device.headers,
        params={"platform": "win32", "arch": "x64"},
    )
    assert connectors.status_code == 200
    assert connectors.json() == {"items": []}

    assert_problem(
        client.get("/v1/schools/not-exist", headers=device.headers), 404, "NOT_FOUND"
    )
    assert_problem(
        client.get(
            "/v1/schools/example-univ/connectors",
            headers=device.headers,
            params={"platform": "win32"},
        ),
        422,
        "VALIDATION_FAILED",
    )
