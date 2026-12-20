"""P1-F 管理员账号、会话认证、角色范围隔离与管理端安全边界。"""

from __future__ import annotations

import base64
import csv
import io
import json
import uuid

from fastapi.testclient import TestClient
from helpers import (
    ADMIN_HEADERS,
    DeviceClient,
    admin_decide,
    assert_problem,
    create_pending_post,
    moderation_item_for_post,
)
from sqlmodel import Session, select

from app.admin_bootstrap import main as bootstrap_main
from app.core.db import engine
from app.core.security import sha256_hex, verify_password
from app.domains.admin.models import AdminSession, AdminUser


def _idem() -> dict[str, str]:
    return {"Idempotency-Key": f"p1f-key-{uuid.uuid4()}"}


def _bearer(token: str, *, idem: bool = False) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if idem:
        headers["Idempotency-Key"] = f"p1f-key-{uuid.uuid4()}"
    return headers


def _create_admin(
    client: TestClient,
    *,
    username: str,
    password: str = "Passw0rd!123",
    role: str = "platform_admin",
    school_id: str | None = None,
    display_name: str | None = None,
):
    payload: dict[str, object] = {"username": username, "password": password, "role": role}
    if school_id:
        payload["schoolId"] = school_id
    if display_name:
        payload["displayName"] = display_name
    return client.post(
        "/v1/admin/admin-users", json=payload, headers={**ADMIN_HEADERS, **_idem()}
    )


def _login(client: TestClient, username: str, password: str = "Passw0rd!123"):
    return client.post(
        "/v1/admin/auth/login", json={"username": username, "password": password}
    )


def _create_school(client: TestClient, *, slug: str, name: str, short_name: str) -> dict:
    response = client.post(
        "/v1/admin/schools",
        json={
            "slug": slug,
            "name": name,
            "shortName": short_name,
            "status": "pilot",
            "campuses": [{"id": "main", "name": "主校区"}],
        },
        headers={**ADMIN_HEADERS, **_idem()},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_admin_account_login_me_logout_and_audit(client: TestClient) -> None:
    # ---- 创建校验 ----
    created = _create_admin(
        client, username="Platform.One", display_name="平台管理员一号"
    )
    assert created.status_code == 201, created.text
    admin = created.json()
    assert admin["username"] == "platform.one"
    assert admin["role"] == "platform_admin"
    assert admin["status"] == "active"
    assert admin["displayName"] == "平台管理员一号"
    assert "schoolId" not in admin
    assert "passwordHash" not in admin and "password" not in admin
    assert admin["createdAt"] and admin["updatedAt"]

    assert _create_admin(client, username="platform.one").status_code == 409
    assert _create_admin(client, username="ab").status_code == 422
    assert _create_admin(client, username="Bad Name").status_code == 422
    assert _create_admin(client, username="short-pwd", password="1234567").status_code == 422
    assert _create_admin(client, username="blank-pwd", password="        ").status_code == 422
    assert (
        _create_admin(
            client, username="plat-with-school", school_id=str(uuid.uuid4())
        ).status_code
        == 422
    )
    assert _create_admin(client, username="school-no-bind", role="school_admin").status_code == 422
    assert_problem(
        _create_admin(
            client,
            username="school-missing",
            role="school_admin",
            school_id=str(uuid.uuid4()),
        ),
        404,
        "NOT_FOUND",
    )

    # 缺少/非法幂等键
    assert_problem(
        client.post(
            "/v1/admin/admin-users",
            json={"username": "no-idem", "password": "Passw0rd!123", "role": "platform_admin"},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )

    # 密码与令牌只存哈希
    with Session(engine) as session:
        row = session.exec(select(AdminUser).where(AdminUser.username == "platform.one")).one()
        assert row.password_hash != "Passw0rd!123"
        assert row.password_hash.startswith("pbkdf2_sha256$")
        assert verify_password("Passw0rd!123", row.password_hash) is True
        assert verify_password("wrong-password", row.password_hash) is False

    # ---- 登录 / 会话 ----
    assert_problem(_login(client, "platform.one", "wrong-password"), 401, "UNAUTHORIZED")
    assert_problem(_login(client, "no-such-admin", "Passw0rd!123"), 401, "UNAUTHORIZED")
    assert _login(client, "platform.one", "").status_code == 422

    login = _login(client, "PLATFORM.ONE", "Passw0rd!123")
    assert login.status_code == 200, login.text
    session_body = login.json()
    token = session_body["token"]
    assert len(token) >= 32
    assert session_body["expiresAt"]
    assert session_body["admin"]["id"] == admin["id"]
    assert session_body["admin"]["lastLoginAt"]
    assert "passwordHash" not in json.dumps(session_body)

    with Session(engine) as session:
        admin_sessions = session.exec(
            select(AdminSession).where(AdminSession.admin_id == uuid.UUID(admin["id"]))
        ).all()
        assert len(admin_sessions) == 1
        assert admin_sessions[0].token_hash == sha256_hex(token)
        assert admin_sessions[0].token_hash != token
        assert admin_sessions[0].revoked_at is None

    me = client.get("/v1/admin/auth/me", headers=_bearer(token))
    assert me.status_code == 200, me.text
    assert me.json() == {
        "actorId": admin["id"],
        "actorType": "admin",
        "role": "platform_admin",
        "authKind": "session",
        "displayName": "平台管理员一号",
        "username": "platform.one",
        "mfaEnabled": False,
    }

    legacy_me = client.get("/v1/admin/auth/me", headers=ADMIN_HEADERS)
    assert legacy_me.status_code == 200, legacy_me.text
    assert legacy_me.json()["role"] == "platform_admin"
    assert legacy_me.json()["authKind"] == "token"
    assert legacy_me.json()["actorId"] == "admin"

    assert_problem(client.get("/v1/admin/auth/me"), 401, "UNAUTHORIZED")
    assert_problem(
        client.get("/v1/admin/auth/me", headers=_bearer("not-a-token")), 401, "UNAUTHORIZED"
    )

    logins = client.get(
        "/v1/admin/audit-logs",
        params={"action": "admin.login", "actorId": admin["id"]},
        headers=ADMIN_HEADERS,
    )
    assert logins.status_code == 200, logins.text
    login_items = logins.json()["items"]
    assert len(login_items) == 1
    assert login_items[0]["detail"] == {"role": "platform_admin", "mfa": False}
    assert login_items[0]["target"] == "admin_user:platform.one"

    # ---- 退出登录：撤销会话 ----
    logout = client.post("/v1/admin/auth/logout", headers=_bearer(token))
    assert logout.status_code == 204
    assert_problem(client.get("/v1/admin/auth/me", headers=_bearer(token)), 401, "UNAUTHORIZED")
    # 破窗令牌 logout 无会话状态，按成功处理且不失效
    assert client.post("/v1/admin/auth/logout", headers=ADMIN_HEADERS).status_code == 204
    assert client.get("/v1/admin/auth/me", headers=ADMIN_HEADERS).status_code == 200

    # ---- 停用 / 启用 / 重置密码 ----
    login2 = _login(client, "platform.one", "Passw0rd!123").json()
    token2 = login2["token"]

    disabled = client.patch(
        f"/v1/admin/admin-users/{admin['id']}",
        json={"status": "disabled"},
        headers={**ADMIN_HEADERS, **_idem()},
    )
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["status"] == "disabled"
    # 停用后旧会话失效；密码正确返回 403，密码错误返回 401（不泄露账号状态）
    assert_problem(client.get("/v1/admin/auth/me", headers=_bearer(token2)), 401, "UNAUTHORIZED")
    assert_problem(_login(client, "platform.one", "Passw0rd!123"), 403, "FORBIDDEN")
    assert_problem(_login(client, "platform.one", "wrong-password"), 401, "UNAUTHORIZED")

    enabled = client.patch(
        f"/v1/admin/admin-users/{admin['id']}",
        json={"status": "active"},
        headers={**ADMIN_HEADERS, **_idem()},
    )
    assert enabled.status_code == 200 and enabled.json()["status"] == "active"
    login3 = _login(client, "platform.one", "Passw0rd!123")
    assert login3.status_code == 200
    token3 = login3.json()["token"]

    # 重置密码：旧会话立即失效，旧密码失效、新密码可登录
    reset = client.patch(
        f"/v1/admin/admin-users/{admin['id']}",
        json={"password": "NewPassw0rd!456", "displayName": "新显示名"},
        headers={**ADMIN_HEADERS, **_idem()},
    )
    assert reset.status_code == 200, reset.text
    assert reset.json()["displayName"] == "新显示名"
    assert_problem(client.get("/v1/admin/auth/me", headers=_bearer(token3)), 401, "UNAUTHORIZED")
    assert_problem(_login(client, "platform.one", "Passw0rd!123"), 401, "UNAUTHORIZED")
    assert _login(client, "platform.one", "NewPassw0rd!456").status_code == 200

    update_audits = client.get(
        "/v1/admin/audit-logs",
        params={"action": "admin.user.update", "limit": 100},
        headers=ADMIN_HEADERS,
    ).json()["items"]
    assert len(update_audits) == 3
    changed_sets = [tuple(item["detail"]["changed"]) for item in update_audits]
    assert changed_sets.count(("status",)) == 2
    assert ("password", "displayName") in changed_sets
    for item in update_audits:
        text = json.dumps(item, ensure_ascii=False)
        assert "NewPassw0rd!456" not in text and "Passw0rd!123" not in text

    # 不能停用当前登录账号；空 PATCH 422；不存在 404
    self_login = _login(client, "platform.one", "NewPassw0rd!456").json()
    self_token = self_login["token"]
    assert_problem(
        client.patch(
            f"/v1/admin/admin-users/{admin['id']}",
            json={"status": "disabled"},
            headers=_bearer(self_token, idem=True),
        ),
        409,
        "CONFLICT",
    )
    assert (
        client.patch(
            f"/v1/admin/admin-users/{admin['id']}",
            json={},
            headers=_bearer(self_token, idem=True),
        ).status_code
        == 422
    )
    assert_problem(
        client.patch(
            f"/v1/admin/admin-users/{uuid.uuid4()}",
            json={"status": "disabled"},
            headers=_bearer(self_token, idem=True),
        ),
        404,
        "NOT_FOUND",
    )

    # ---- 列表与分页；非 platform_admin 403 ----
    for index in range(2):
        created = _create_admin(client, username=f"platform.list{index}")
        assert created.status_code == 201, created.text
    page1 = client.get(
        "/v1/admin/admin-users", params={"limit": 2}, headers=ADMIN_HEADERS
    )
    assert page1.status_code == 200, page1.text
    body1 = page1.json()
    assert len(body1["items"]) == 2 and body1["page"]["hasMore"] is True
    assert body1["page"]["nextCursor"]
    page2 = client.get(
        "/v1/admin/admin-users",
        params={"limit": 2, "cursor": body1["page"]["nextCursor"]},
        headers=ADMIN_HEADERS,
    )
    assert page2.status_code == 200
    assert len(page2.json()["items"]) == 1 and page2.json()["page"]["hasMore"] is False
    assert_problem(
        client.get("/v1/admin/admin-users", params={"cursor": "!!bad!!"}, headers=ADMIN_HEADERS),
        400,
        "BAD_REQUEST",
    )

    school_admin_resp = _create_admin(
        client, username="plain.school", role="school_admin", school_id=_demo_school_id(client)
    )
    assert school_admin_resp.status_code == 201, school_admin_resp.text
    school_token = _login(client, "plain.school").json()["token"]
    assert_problem(
        client.get("/v1/admin/admin-users", headers=_bearer(school_token)), 403, "FORBIDDEN"
    )
    assert_problem(
        client.post(
            "/v1/admin/admin-users",
            json={"username": "by-school", "password": "Passw0rd!123", "role": "platform_admin"},
            headers=_bearer(school_token, idem=True),
        ),
        403,
        "FORBIDDEN",
    )


def _demo_school_id(client: TestClient) -> str:
    response = client.get("/v1/admin/schools", headers=ADMIN_HEADERS)
    assert response.status_code == 200
    return response.json()["items"][0]["id"]


def test_school_admin_scope_and_platform_boundaries(
    client: TestClient, device: DeviceClient
) -> None:
    school_a_id = _demo_school_id(client)
    school_b = _create_school(
        client, slug="scope-school-b", name="范围测试乙大学", short_name="乙大"
    )
    school_b_id = school_b["id"]

    admin_resp = _create_admin(
        client,
        username="school.b.admin",
        role="school_admin",
        school_id=school_b_id,
        display_name="乙大管理员",
    )
    assert admin_resp.status_code == 201, admin_resp.text
    login = _login(client, "school.b.admin")
    assert login.status_code == 200, login.text
    school_token = login.json()["token"]
    school_headers = _bearer(school_token, idem=True)

    me = client.get("/v1/admin/auth/me", headers=_bearer(school_token))
    assert me.status_code == 200
    assert me.json()["role"] == "school_admin"
    assert me.json()["schoolId"] == school_b_id
    assert me.json()["displayName"] == "乙大管理员"

    # ---- 学校列表与新建/编辑 ----
    listing = client.get("/v1/admin/schools", headers=_bearer(school_token))
    assert listing.status_code == 200, listing.text
    assert [item["id"] for item in listing.json()["items"]] == [school_b_id]
    assert (
        client.get(
            "/v1/admin/schools", params={"q": "示例"}, headers=_bearer(school_token)
        ).json()["items"]
        == []
    )
    assert [
        item["id"]
        for item in client.get(
            "/v1/admin/schools", params={"q": "乙大学"}, headers=_bearer(school_token)
        ).json()["items"]
    ] == [school_b_id]
    assert_problem(
        client.post(
            "/v1/admin/schools",
            json={"slug": "school-admin-new", "name": "越权学校", "shortName": "越权"},
            headers=school_headers,
        ),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.patch(
            f"/v1/admin/schools/{school_a_id}",
            json={"name": "越权修改"},
            headers=school_headers,
        ),
        403,
        "FORBIDDEN",
    )
    renamed = client.patch(
        f"/v1/admin/schools/{school_b_id}",
        json={"name": "乙大（管理员改）"},
        headers=school_headers,
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["name"] == "乙大（管理员改）"
    assert_problem(
        client.patch(
            f"/v1/admin/schools/{school_b_id}",
            json={"status": "suspended"},
            headers=school_headers,
        ),
        403,
        "FORBIDDEN",
    )
    # 状态未被修改
    assert [
        item["status"]
        for item in client.get("/v1/admin/schools", headers=ADMIN_HEADERS).json()["items"]
        if item["id"] == school_b_id
    ] == ["pilot"]

    # ---- 校历 / 知识库 / 审核策略：仅本校 ----
    calendar_b = client.get(
        f"/v1/admin/schools/{school_b_id}/calendar", headers=_bearer(school_token)
    )
    assert calendar_b.status_code == 200, calendar_b.text
    calendar_a = client.get(
        f"/v1/admin/schools/{school_a_id}/calendar", headers=_bearer(school_token)
    )
    assert_problem(calendar_a, 403, "FORBIDDEN")
    assert (
        client.put(
            f"/v1/admin/schools/{school_a_id}/calendar",
            json={"terms": [], "holidays": []},
            headers=school_headers,
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/v1/admin/schools/{school_b_id}/calendar",
            json={"terms": [], "holidays": []},
            headers=school_headers,
        ).status_code
        == 200
    )

    assert (
        client.get(
            f"/v1/admin/schools/{school_b_id}/knowledge/docs", headers=_bearer(school_token)
        ).status_code
        == 200
    )
    assert_problem(
        client.get(
            f"/v1/admin/schools/{school_a_id}/knowledge/docs", headers=_bearer(school_token)
        ),
        403,
        "FORBIDDEN",
    )
    upload_payload = {
        "title": "越权上传",
        "filename": "a.txt",
        "contentBase64": base64.b64encode("测试文本".encode()).decode("ascii"),
    }
    assert_problem(
        client.post(
            f"/v1/admin/schools/{school_a_id}/knowledge/docs",
            json=upload_payload,
            headers=school_headers,
        ),
        403,
        "FORBIDDEN",
    )

    assert (
        client.get(
            f"/v1/admin/schools/{school_b_id}/moderation-policy",
            headers=_bearer(school_token),
        ).status_code
        == 200
    )
    assert_problem(
        client.get(
            f"/v1/admin/schools/{school_a_id}/moderation-policy",
            headers=_bearer(school_token),
        ),
        403,
        "FORBIDDEN",
    )
    assert (
        client.put(
            f"/v1/admin/schools/{school_a_id}/moderation-policy",
            json={"reviewMode": "pre", "sensitiveWords": []},
            headers=school_headers,
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/v1/admin/schools/{school_b_id}/moderation-policy",
            json={"reviewMode": "pre", "sensitiveWords": []},
            headers=school_headers,
        ).status_code
        == 200
    )

    # ---- 审核队列 / 处置 / 举报 / 申诉：仅本校 ----
    post_a = create_pending_post(device, school_a_id, title="甲校待审帖")
    post_b = create_pending_post(device, school_b_id, title="乙校待审帖")
    item_a = moderation_item_for_post(client, school_a_id, post_a["id"])
    item_b = moderation_item_for_post(client, school_b_id, post_b["id"])

    queue_all = client.get("/v1/admin/moderation/queue", headers=_bearer(school_token))
    assert queue_all.status_code == 200, queue_all.text
    queue_ids = {item["targetId"] for item in queue_all.json()["items"]}
    assert post_b["id"] in queue_ids and post_a["id"] not in queue_ids
    assert_problem(
        client.get(
            "/v1/admin/moderation/queue",
            params={"schoolId": school_a_id},
            headers=_bearer(school_token),
        ),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.post(
            f"/v1/admin/moderation/{item_a['id']}/decision",
            json={"decision": "approve", "reason": "越权处置"},
            headers=school_headers,
        ),
        403,
        "FORBIDDEN",
    )

    approved_b = client.post(
        f"/v1/admin/moderation/{item_b['id']}/decision",
        json={"decision": "approve", "reason": "本校通过"},
        headers=school_headers,
    )
    assert approved_b.status_code == 200, approved_b.text
    assert approved_b.json()["status"] == "approved"

    post_a2 = create_pending_post(device, school_a_id, title="甲校批量待审帖")
    post_b2 = create_pending_post(device, school_b_id, title="乙校批量待审帖")
    item_a2 = moderation_item_for_post(client, school_a_id, post_a2["id"])
    item_b2 = moderation_item_for_post(client, school_b_id, post_b2["id"])
    batch = client.post(
        "/v1/admin/moderation/batch-decision",
        json={
            "ids": [item_a2["id"], item_b2["id"]],
            "decision": "approve",
            "reason": "批量通过",
        },
        headers=school_headers,
    )
    assert batch.status_code == 200, batch.text
    batch_body = batch.json()
    assert [item["id"] for item in batch_body["items"]] == [item_b2["id"]]
    assert len(batch_body["errors"]) == 1
    assert batch_body["errors"][0]["id"] == item_a2["id"]
    assert batch_body["errors"][0]["kind"] == "FORBIDDEN"
    # 甲校审核项仍为 pending
    assert (
        moderation_item_for_post(client, school_a_id, post_a2["id"])["status"] == "pending"
    )

    # 申诉：甲校被驳回帖的申诉对乙大管理员不可见、不可处置
    post_a_reject = create_pending_post(device, school_a_id, title="甲校将被驳回帖")
    item_a_reject = moderation_item_for_post(client, school_a_id, post_a_reject["id"])
    rejected = admin_decide(client, item_a_reject["id"], "reject", reason="甲校驳回测试")
    assert rejected.status_code == 200, rejected.text
    appeal_resp = client.post(
        f"/v1/community/posts/{post_a_reject['id']}/appeal",
        json={"reason": "请求人工复核"},
        headers={
            **device.headers,
            "X-School-Id": school_a_id,
            "Idempotency-Key": f"appeal-key-{uuid.uuid4()}",
        },
    )
    assert appeal_resp.status_code == 201, appeal_resp.text
    appeal_id = appeal_resp.json()["id"]

    appeals_for_school = client.get("/v1/admin/appeals", headers=_bearer(school_token))
    assert appeals_for_school.status_code == 200, appeals_for_school.text
    assert appeals_for_school.json()["items"] == []
    assert_problem(
        client.get(
            "/v1/admin/appeals",
            params={"schoolId": school_a_id},
            headers=_bearer(school_token),
        ),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.post(
            f"/v1/admin/appeals/{appeal_id}/decision",
            json={"decision": "accept"},
            headers=school_headers,
        ),
        403,
        "FORBIDDEN",
    )
    legacy_appeals = client.get(
        "/v1/admin/appeals",
        params={"schoolId": school_a_id, "limit": 100},
        headers=ADMIN_HEADERS,
    ).json()["items"]
    assert any(item["id"] == appeal_id for item in legacy_appeals)

    # ---- 审计、发布、双人复核：角色边界 ----
    audit_all = client.get(
        "/v1/admin/audit-logs", params={"limit": 100}, headers=_bearer(school_token)
    )
    assert audit_all.status_code == 200, audit_all.text
    audit_items = audit_all.json()["items"]
    assert audit_items, "学校管理员至少应看到自己的登录与本校操作审计"
    assert all(item.get("schoolId") == school_b_id for item in audit_items)
    assert_problem(
        client.get(
            "/v1/admin/audit-logs",
            params={"schoolId": school_a_id},
            headers=_bearer(school_token),
        ),
        403,
        "FORBIDDEN",
    )
    export = client.get("/v1/admin/audit-logs/export", headers=_bearer(school_token))
    assert export.status_code == 200, export.text
    rows = list(csv.reader(io.StringIO(export.content.decode("utf-8-sig"))))[1:]
    assert rows and all(row[2] == school_b_id for row in rows)
    assert_problem(
        client.get(
            "/v1/admin/audit-logs/export",
            params={"schoolId": school_a_id},
            headers=_bearer(school_token),
        ),
        403,
        "FORBIDDEN",
    )

    for method, path, body in [
        ("GET", "/v1/admin/desktop-releases", None),
        ("POST", "/v1/admin/desktop-releases", {}),
        ("GET", "/v1/admin/approvals", None),
        (
            "POST",
            "/v1/admin/approvals",
            {
                "action": "school.status.change",
                "targetId": school_b_id,
                "targetStatus": "suspended",
                "reason": "越权申请",
            },
        ),
    ]:
        response = client.request(
            method,
            path,
            json=body,
            headers=school_headers if body is not None else _bearer(school_token),
        )
        assert_problem(response, 403, "FORBIDDEN")

    # 破窗令牌保持 platform_admin 全权（跨校读取与状态变更仍可用）
    legacy_school = client.get(
        f"/v1/admin/schools/{school_a_id}/calendar", headers=ADMIN_HEADERS
    )
    assert legacy_school.status_code == 200


def test_admin_bootstrap_cli_creates_and_updates(capsys) -> None:
    assert bootstrap_main(
        [
            "--username",
            "bootstrap.admin",
            "--password",
            "Bootstrap!123",
            "--display-name",
            "引导管理员",
        ]
    ) == 0
    first = json.loads(capsys.readouterr().out)
    assert first["status"] == "created" and first["role"] == "platform_admin"
    assert "Bootstrap!123" not in json.dumps(first)

    with Session(engine) as session:
        row = session.exec(
            select(AdminUser).where(AdminUser.username == "bootstrap.admin")
        ).one()
        assert row.role == "platform_admin"
        assert row.display_name == "引导管理员"
        assert verify_password("Bootstrap!123", row.password_hash)
        first_id = str(row.id)

    assert bootstrap_main(
        [
            "--username",
            "bootstrap.admin",
            "--password",
            "Bootstrap!456",
            "--role",
            "school_admin",
            "--school-slug",
            "example-univ",
        ]
    ) == 0
    second = json.loads(capsys.readouterr().out)
    assert second["status"] == "updated" and second["userId"] == first_id
    with Session(engine) as session:
        row = session.exec(
            select(AdminUser).where(AdminUser.username == "bootstrap.admin")
        ).one()
        # 已存在时只重置密码/启用，不覆盖角色与绑定学校
        assert row.role == "platform_admin"
        assert row.school_id is None
        assert verify_password("Bootstrap!456", row.password_hash)
        assert not verify_password("Bootstrap!123", row.password_hash)

    assert bootstrap_main(
        [
            "--username",
            "bootstrap.school",
            "--password",
            "Bootstrap!789",
            "--role",
            "school_admin",
            "--school-slug",
            "example-univ",
        ]
    ) == 0
    third = json.loads(capsys.readouterr().out)
    assert third["status"] == "created" and third["schoolId"]
