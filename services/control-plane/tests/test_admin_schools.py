"""P1-D 管理台：学校/profile 管理（列表/新建/编辑/停用启用）与审计检索/CSV 导出。"""

from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem, create_pending_post, post_payload
from sqlmodel import Session, select

from app.core.db import engine
from app.domains.community.models import AuditLog
from app.domains.school.models import SchoolProfile


def _admin_idem() -> dict[str, str]:
    return {**ADMIN_HEADERS, "Idempotency-Key": f"admin-key-{uuid.uuid4()}"}


def _admin_list(client: TestClient, **params) -> dict:
    response = client.get("/v1/admin/schools", params=params, headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def _create_school(client: TestClient, **overrides) -> dict:
    payload = {
        "slug": "north-tech",
        "name": "北方理工大学",
        "shortName": "北理工",
        "city": "北方市",
        "domains": ["North.EDU.cn"],
        "campuses": [
            {"id": "main", "name": "主校区", "code": "01"},
            {"id": "east", "name": "东校区"},
        ],
        "policy": {
            "allowCloudOrchestration": True,
            "allowTelemetry": False,
            "contentRetentionDays": 60,
        },
        "status": "pilot",
        "profileVersion": "2027.1.0",
        "minClient": "1.2.0",
        "capabilities": ["auth.cas", "academic.schedule"],
        "signatureRequired": True,
    }
    payload.update(overrides)
    return client.post("/v1/admin/schools", json=payload, headers=_admin_idem())


def test_admin_endpoints_require_admin_token(client: TestClient, device: DeviceClient) -> None:
    assert_problem(client.get("/v1/admin/schools"), 401, "UNAUTHORIZED")
    assert_problem(
        client.get("/v1/admin/schools", headers={"Authorization": "Bearer wrong-token"}),
        401,
        "UNAUTHORIZED",
    )
    # 普通用户令牌不能访问管理端
    assert_problem(client.get("/v1/admin/schools", headers=device.headers), 401, "UNAUTHORIZED")
    assert_problem(client.get("/v1/admin/audit-logs/export"), 401, "UNAUTHORIZED")
    assert_problem(
        client.post(
            "/v1/admin/schools",
            json={"slug": "no-auth", "name": "无权限学校", "shortName": "无权限"},
            headers={"Idempotency-Key": "admin-key-12345678"},
        ),
        401,
        "UNAUTHORIZED",
    )
    assert_problem(
        client.patch(
            f"/v1/admin/schools/{uuid.uuid4()}",
            json={"status": "suspended"},
            headers={"Idempotency-Key": "admin-key-12345678"},
        ),
        401,
        "UNAUTHORIZED",
    )


def test_list_schools_admin_view_and_filters(client: TestClient) -> None:
    listing = _admin_list(client)
    assert len(listing["items"]) == 1
    school = listing["items"][0]
    assert school["slug"] == "example-univ"
    assert school["profileVersion"] == "2026.12.1"
    assert school["minClient"] == "1.0.0"
    assert school["signatureRequired"] is False
    assert "auth.cas" in school["capabilities"]
    assert school["policy"]["allowCloudOrchestration"] is True
    assert school["campuses"] == [{"id": "main", "name": "主校区", "code": "01"}]
    assert school["createdAt"] and school["updatedAt"] and school["profilePublishedAt"]

    assert [item["slug"] for item in _admin_list(client, q="示例")["items"]] == ["example-univ"]
    assert [item["slug"] for item in _admin_list(client, city="示例市")["items"]] == ["example-univ"]
    assert [item["slug"] for item in _admin_list(client, q="example.edu.cn")["items"]] == [
        "example-univ"
    ]
    assert _admin_list(client, status="pilot")["items"]
    assert _admin_list(client, status="suspended")["items"] == []
    assert _admin_list(client, q="不存在的学校")["items"] == []
    assert _admin_list(client, limit=1)["page"]["hasMore"] is False

    bad_cursor = client.get(
        "/v1/admin/schools", params={"cursor": "!!!not-base64!!!"}, headers=ADMIN_HEADERS
    )
    assert_problem(bad_cursor, 400, "BAD_REQUEST")
    bad_status = client.get(
        "/v1/admin/schools", params={"status": "deleted"}, headers=ADMIN_HEADERS
    )
    assert bad_status.status_code == 422


def test_create_school_validation_and_success(client: TestClient, device: DeviceClient) -> None:
    # 缺少 Idempotency-Key
    assert_problem(
        client.post(
            "/v1/admin/schools",
            json={"slug": "abc-school", "name": "测试学校", "shortName": "测试"},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )
    # slug 重复 → 409
    duplicate = _create_school(client, slug="example-univ")
    assert_problem(duplicate, 409, "CONFLICT")
    # 校验失败场景 → 422
    assert _create_school(client, slug="Bad Slug!").status_code == 422
    assert _create_school(client, domains=["https://bad.example.com"]).status_code == 422
    assert _create_school(client, domains=["=evil.com"]).status_code == 422
    assert _create_school(client, capabilities=["Auth CAS"]).status_code == 422
    assert _create_school(client, campuses=[{"id": "main", "name": "A"}, {"id": "main", "name": "B"}]).status_code == 422
    assert _create_school(client, campuses=[{"id": "Main Campus", "name": "A"}]).status_code == 422
    assert _create_school(client, status="deleted").status_code == 422
    assert _create_school(client, downloadUrl="ftp://example.com/x").status_code == 422

    created = _create_school(client)
    assert created.status_code == 201, created.text
    school = created.json()
    assert school["slug"] == "north-tech"
    assert school["name"] == "北方理工大学"
    assert school["shortName"] == "北理工"
    assert school["city"] == "北方市"
    assert school["domains"] == ["north.edu.cn"]
    assert school["status"] == "pilot"
    assert school["policy"] == {
        "allowCloudOrchestration": True,
        "allowTelemetry": False,
        "contentRetentionDays": 60,
    }
    assert school["profileVersion"] == "2027.1.0"
    assert school["minClient"] == "1.2.0"
    assert school["capabilities"] == ["auth.cas", "academic.schedule"]
    assert school["signatureRequired"] is True
    assert [c["id"] for c in school["campuses"]] == ["east", "main"]
    assert school["createdAt"] and school["updatedAt"] and school["profilePublishedAt"]

    # 公开目录 / profile 接口可读到新学校
    public = client.get("/v1/schools", params={"q": "北方"}, headers=device.headers)
    assert public.status_code == 200, public.text
    assert [item["slug"] for item in public.json()["items"]] == ["north-tech"]
    profile = client.get("/v1/schools/north-tech/profile", headers=device.headers)
    assert profile.status_code == 200, profile.text
    assert profile.json()["profileVersion"] == "2027.1.0"
    assert profile.json()["capabilities"] == ["auth.cas", "academic.schedule"]

    # 默认值：不传 status/profile 字段时 draft + 0.1.0/1.0.0
    minimal = client.post(
        "/v1/admin/schools",
        json={"slug": "minimal-school", "name": "最小学校", "shortName": "最小"},
        headers=_admin_idem(),
    )
    assert minimal.status_code == 201, minimal.text
    minimal_body = minimal.json()
    assert minimal_body["status"] == "draft"
    assert minimal_body["profileVersion"] == "0.1.0"
    assert minimal_body["minClient"] == "1.0.0"
    assert minimal_body["capabilities"] == []
    assert minimal_body["campuses"] == []
    assert minimal_body["domains"] == []

    # 写审计：school.create 带学校 ID、操作人 admin、profile 版本
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"action": "school.create", "schoolId": school["id"]},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    items = audit.json()["items"]
    assert len(items) == 1
    assert items[0]["schoolId"] == school["id"]
    assert items[0]["actorType"] == "admin" and items[0]["actorId"] == "admin"
    assert items[0]["detail"]["profileVersion"] == "2027.1.0"
    assert items[0]["detail"]["slug"] == "north-tech"


def test_update_school_suspend_enable_and_profile_versions(
    client: TestClient, device: DeviceClient
) -> None:
    school_id = _admin_list(client)["items"][0]["id"]

    empty = client.patch(f"/v1/admin/schools/{school_id}", json={}, headers=_admin_idem())
    assert empty.status_code == 422

    updated = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={
            "name": "示例大学（更新）",
            "shortName": "示例大",
            "city": "",
            "domains": ["new.example.edu.cn"],
            "campuses": [
                {"id": "main", "name": "主校区", "code": "01"},
                {"id": "west", "name": "西校区", "code": "02"},
            ],
            "policy": {"allowTelemetry": True, "modelAllowlist": ["campus-mock-1"]},
            "status": "suspended",
            "profileVersion": "2026.12.2",
            "minClient": "1.5.0",
            "capabilities": ["auth.cas", "academic.grades"],
            "signatureRequired": True,
        },
        headers=_admin_idem(),
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["name"] == "示例大学（更新）"
    assert "city" not in body
    assert body["domains"] == ["new.example.edu.cn"]
    assert [c["id"] for c in body["campuses"]] == ["main", "west"]
    # policy 合并：保留原有字段
    assert body["policy"]["allowCloudOrchestration"] is True
    assert body["policy"]["allowTelemetry"] is True
    assert body["policy"]["contentRetentionDays"] == 30
    assert body["policy"]["modelAllowlist"] == ["campus-mock-1"]
    assert body["status"] == "suspended"
    assert body["profileVersion"] == "2026.12.2"
    assert body["minClient"] == "1.5.0"
    assert body["capabilities"] == ["auth.cas", "academic.grades"]
    assert body["signatureRequired"] is True

    with Session(engine) as session:
        profiles = session.exec(
            select(SchoolProfile)
            .where(SchoolProfile.school_id == uuid.UUID(school_id))
            .order_by(SchoolProfile.version)
        ).all()
        assert [p.version for p in profiles] == ["2026.12.1", "2026.12.2"]

    # 停用后社区租户上下文返回 403
    blocked = device.api(
        "POST", "/v1/community/posts", json_body=post_payload(), school_id=school_id, idem=True
    )
    assert_problem(blocked, 403, "FORBIDDEN")
    assert "停用" in blocked.json()["message"]

    # 启用（status=active）后可发帖；不改 profile 版本时能力列表原地更新
    enabled = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={
            "status": "active",
            "capabilities": ["auth.cas", "academic.schedule", "academic.grades"],
            "downloadUrl": "",
        },
        headers=_admin_idem(),
    )
    assert enabled.status_code == 200, enabled.text
    enabled_body = enabled.json()
    assert enabled_body["status"] == "active"
    assert enabled_body["profileVersion"] == "2026.12.2"
    assert enabled_body["capabilities"] == [
        "auth.cas",
        "academic.schedule",
        "academic.grades",
    ]
    with Session(engine) as session:
        count = len(
            session.exec(
                select(SchoolProfile).where(SchoolProfile.school_id == uuid.UUID(school_id))
            ).all()
        )
        assert count == 2

    # 启用后发帖恢复
    post = create_pending_post(device, school_id, title="启用后的帖子")
    assert post["status"] == "pending_review"

    # 校验与 404
    assert_problem(
        client.patch(
            f"/v1/admin/schools/{uuid.uuid4()}", json={"status": "active"}, headers=_admin_idem()
        ),
        404,
        "NOT_FOUND",
    )
    assert (
        client.patch(
            f"/v1/admin/schools/{school_id}", json={"status": "deleted"}, headers=_admin_idem()
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/v1/admin/schools/{school_id}",
            json={"domains": ["bad domain"]},
            headers=_admin_idem(),
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/v1/admin/schools/{school_id}",
            json={"campuses": [{"id": "x", "name": "A"}, {"id": "x", "name": "B"}]},
            headers=_admin_idem(),
        ).status_code
        == 422
    )

    # 审计：school.update 记录变更字段与操作人
    audit = client.get(
        "/v1/admin/audit-logs",
        params={
            "schoolId": school_id,
            "actorType": "admin",
            "actorId": "admin",
            "action": "school.update",
        },
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    items = audit.json()["items"]
    assert len(items) == 2
    status_updates = [item for item in items if "status" in item["detail"]["changed"]]
    assert len(status_updates) == 2
    assert {item["detail"]["status"] for item in status_updates} == {"suspended", "active"}
    assert all(item["schoolId"] == school_id for item in items)


def test_audit_filters_and_csv_export(client: TestClient, make_device) -> None:
    created = _create_school(client)
    assert created.status_code == 201, created.text
    school = created.json()
    updated = client.patch(
        f"/v1/admin/schools/{school['id']}",
        json={"status": "suspended"},
        headers=_admin_idem(),
    )
    assert updated.status_code == 200

    leaver = make_device()
    leaver_id = client.get("/v1/auth/me", headers=leaver.headers).json()["userId"]
    deleted = leaver.api(
        "POST", "/v1/privacy/delete", json_body={"confirm": True}, idem=True
    )
    assert deleted.status_code == 202, deleted.text

    exporter = make_device()
    exporter_id = client.get("/v1/auth/me", headers=exporter.headers).json()["userId"]
    exported = exporter.api("POST", "/v1/privacy/export", idem=True)
    assert exported.status_code == 201

    # 注入一条带 CSV 公式注入风险的审计行（actorId 以 = 开头）
    with Session(engine) as session:
        session.add(
            AuditLog(
                school_id=None,
                actor_type="system",
                actor_id="=cmd|calc",
                action="audit.test",
                target="@evil",
                detail={"note": "公式注入测试"},
                created_at=datetime.now(UTC),
            )
        )
        session.commit()

    # 按操作人类型/操作人/动作/学校筛选
    user_rows = client.get(
        "/v1/admin/audit-logs", params={"actorType": "user"}, headers=ADMIN_HEADERS
    )
    assert user_rows.status_code == 200, user_rows.text
    user_items = user_rows.json()["items"]
    assert len(user_items) == 2
    assert all(item["actorType"] == "user" for item in user_items)
    assert {item["actorId"] for item in user_items} == {leaver_id, exporter_id}
    assert all("schoolId" not in item for item in user_items)

    delete_rows = client.get(
        "/v1/admin/audit-logs",
        params={"actorId": leaver_id, "action": "privacy.delete"},
        headers=ADMIN_HEADERS,
    ).json()["items"]
    assert len(delete_rows) == 1

    school_rows = client.get(
        "/v1/admin/audit-logs",
        params={"schoolId": school["id"]},
        headers=ADMIN_HEADERS,
    ).json()["items"]
    assert {item["action"] for item in school_rows} == {"school.create", "school.update"}
    assert all(item["schoolId"] == school["id"] for item in school_rows)

    async_rows = client.get(
        "/v1/admin/audit-logs",
        params={"actorType": "admin", "actorId": "admin", "action": "school.create"},
        headers=ADMIN_HEADERS,
    ).json()["items"]
    assert len(async_rows) == 1 and async_rows[0]["target"] == f"school:{school['slug']}"

    future = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    past = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    assert (
        client.get(
            "/v1/admin/audit-logs", params={"from": future}, headers=ADMIN_HEADERS
        ).json()["items"]
        == []
    )
    assert (
        client.get("/v1/admin/audit-logs", params={"to": past}, headers=ADMIN_HEADERS).json()[
            "items"
        ]
        == []
    )
    assert (
        client.get(
            "/v1/admin/audit-logs", params={"actorType": "root"}, headers=ADMIN_HEADERS
        ).status_code
        == 422
    )
    assert_problem(
        client.get(
            "/v1/admin/audit-logs", params={"schoolId": "not-a-uuid"}, headers=ADMIN_HEADERS
        ),
        400,
        "BAD_REQUEST",
    )

    # 分页：limit=1 返回 nextCursor
    page1 = client.get(
        "/v1/admin/audit-logs",
        params={"actorType": "user", "limit": 1},
        headers=ADMIN_HEADERS,
    ).json()
    assert len(page1["items"]) == 1 and page1["page"]["hasMore"] is True
    assert page1["page"]["nextCursor"]

    # CSV 导出：筛选、UTF-8 BOM、Content-Disposition、列与转义
    csv_response = client.get(
        "/v1/admin/audit-logs/export", params={"actorType": "user"}, headers=ADMIN_HEADERS
    )
    assert csv_response.status_code == 200, csv_response.text
    assert csv_response.headers["content-type"].startswith("text/csv")
    disposition = csv_response.headers["content-disposition"]
    assert disposition.startswith("attachment;") and ".csv" in disposition
    raw_bytes = csv_response.content
    assert raw_bytes.startswith(b"\xef\xbb\xbf")
    text = raw_bytes.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert rows[0] == [
        "id",
        "createdAt",
        "schoolId",
        "actorType",
        "actorId",
        "action",
        "target",
        "detail",
    ]
    data_rows = rows[1:]
    assert len(data_rows) == 2
    assert {row[3] for row in data_rows} == {"user"}
    for row in data_rows:
        assert len(row) == 8
        assert json.loads(row[7])

    # 导出 CSV 中的公式注入防护（system 行）
    system_csv = client.get(
        "/v1/admin/audit-logs/export",
        params={"actorType": "system", "action": "audit.test"},
        headers=ADMIN_HEADERS,
    )
    assert system_csv.status_code == 200
    system_rows = list(csv.reader(io.StringIO(system_csv.content.decode("utf-8-sig"))))[1:]
    assert len(system_rows) == 1
    assert system_rows[0][4] == "'=cmd|calc"
    assert system_rows[0][6] == "'@evil"

    # 导出筛选：按学校导出只含该校审计
    school_csv = client.get(
        "/v1/admin/audit-logs/export",
        params={"schoolId": school["id"]},
        headers=ADMIN_HEADERS,
    )
    school_rows = list(csv.reader(io.StringIO(school_csv.content.decode("utf-8-sig"))))[1:]
    assert len(school_rows) == 2
    assert {row[5] for row in school_rows} == {"school.create", "school.update"}
    assert all(row[2] == school["id"] for row in school_rows)

    assert_problem(
        client.get("/v1/admin/audit-logs/export", headers={"Authorization": "Bearer nope"}),
        401,
        "UNAUTHORIZED",
    )


def test_audit_keyword_q_search_and_export(client: TestClient) -> None:
    created = _create_school(client)
    assert created.status_code == 201, created.text
    school = created.json()
    updated = client.patch(
        f"/v1/admin/schools/{school['id']}",
        json={"status": "suspended"},
        headers=_admin_idem(),
    )
    assert updated.status_code == 200

    with Session(engine) as session:
        session.add(
            AuditLog(
                school_id=None,
                actor_type="system",
                actor_id="worker-Keyword-Probe",
                action="audit.scan.complete",
                target="export:Job-42",
                detail={"note": "深度检索 Needle-XYZ", "nested": {"owner": "OpsTeam"}},
                created_at=datetime.now(UTC),
            )
        )
        session.commit()

    def _q(**params):
        response = client.get("/v1/admin/audit-logs", params=params, headers=ADMIN_HEADERS)
        assert response.status_code == 200, response.text
        return response.json()["items"]

    # 匹配 actorId（不区分大小写）、action、target、detail JSON（含中文与嵌套字段）
    probe = _q(q="keyword-probe")
    assert len(probe) == 1 and probe[0]["action"] == "audit.scan.complete"
    assert len(_q(q="AUDIT.SCAN")) == 1
    assert len(_q(q="job-42")) == 1
    assert len(_q(q="needle-xyz")) == 1
    assert len(_q(q="opsteam")) == 1
    assert len(_q(q="深度检索")) == 1
    assert _q(q="no-such-keyword") == []
    assert _q(q="  NEEDLE-xyz  ")[0]["actorId"] == "worker-Keyword-Probe"

    # 与其它筛选叠加
    combined = _q(q="school.update", schoolId=school["id"])
    assert len(combined) == 1 and combined[0]["action"] == "school.update"
    assert _q(q="needle-xyz", schoolId=school["id"]) == []

    # q 超长 422（列表与导出）
    assert (
        client.get(
            "/v1/admin/audit-logs", params={"q": "x" * 81}, headers=ADMIN_HEADERS
        ).status_code
        == 422
    )
    assert (
        client.get(
            "/v1/admin/audit-logs/export", params={"q": "x" * 81}, headers=ADMIN_HEADERS
        ).status_code
        == 422
    )

    # CSV 导出同样应用 q
    csv_response = client.get(
        "/v1/admin/audit-logs/export", params={"q": "needle-xyz"}, headers=ADMIN_HEADERS
    )
    assert csv_response.status_code == 200
    rows = list(csv.reader(io.StringIO(csv_response.content.decode("utf-8-sig"))))
    assert rows[0][0] == "id" and len(rows) == 2
    assert rows[1][4] == "worker-Keyword-Probe"
    assert rows[1][5] == "audit.scan.complete"
    assert rows[1][6] == "export:Job-42"
    assert json.loads(rows[1][7])["note"] == "深度检索 Needle-XYZ"

    empty_csv = client.get(
        "/v1/admin/audit-logs/export", params={"q": "no-such-keyword"}, headers=ADMIN_HEADERS
    )
    assert empty_csv.status_code == 200
    assert len(list(csv.reader(io.StringIO(empty_csv.content.decode("utf-8-sig"))))) == 1
