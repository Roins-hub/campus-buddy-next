"""P1-F 高风险操作双人复核（学校状态变更、桌面发布回滚）。"""

from __future__ import annotations

import base64
import uuid

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem, post_payload

SIGNATURE = base64.b64encode(b"s" * 64).decode("ascii")
SHA_A = "a" * 64


def _idem() -> dict[str, str]:
    return {"Idempotency-Key": f"p1f-key-{uuid.uuid4()}"}


def _admin_idem() -> dict[str, str]:
    return {**ADMIN_HEADERS, "Idempotency-Key": f"p1f-admin-{uuid.uuid4()}"}


def _bearer(token: str, *, idem: bool = False) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if idem:
        headers["Idempotency-Key"] = f"p1f-key-{uuid.uuid4()}"
    return headers


def _create_admin(client: TestClient, *, username: str, **extra: object) -> dict:
    payload: dict[str, object] = {
        "username": username,
        "password": "Passw0rd!123",
        "role": "platform_admin",
    }
    payload.update(extra)
    response = client.post(
        "/v1/admin/admin-users", json=payload, headers={**ADMIN_HEADERS, **_idem()}
    )
    assert response.status_code == 201, response.text
    return response.json()


def _login(client: TestClient, username: str) -> str:
    response = client.post(
        "/v1/admin/auth/login", json={"username": username, "password": "Passw0rd!123"}
    )
    assert response.status_code == 200, response.text
    return response.json()["token"]


def _publish(client: TestClient, *, version: str) -> dict:
    response = client.post(
        "/v1/admin/desktop-releases",
        json={
            "platform": "win32",
            "arch": "x64",
            "channel": "stable",
            "version": version,
            "downloadUrl": f"https://downloads.example.com/campus-buddy-{version}.exe",
            "sha256": SHA_A,
            "signature": SIGNATURE,
            "rolloutPercent": 100,
        },
        headers=_admin_idem(),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _demo_school_id(client: TestClient) -> str:
    response = client.get("/v1/admin/schools", headers=ADMIN_HEADERS)
    assert response.status_code == 200
    return response.json()["items"][0]["id"]


def _school_status(client: TestClient, school_id: str) -> str:
    response = client.get("/v1/admin/schools", headers=ADMIN_HEADERS)
    assert response.status_code == 200
    item = next(item for item in response.json()["items"] if item["id"] == school_id)
    return str(item["status"])


def _audit(client: TestClient, action: str) -> list[dict]:
    response = client.get(
        "/v1/admin/audit-logs",
        params={"action": action, "limit": 100},
        headers=ADMIN_HEADERS,
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_direct_high_risk_requires_approval_for_session_admins(
    client: TestClient, device: DeviceClient
) -> None:
    _create_admin(client, username="gate.a")
    token_a = _login(client, "gate.a")
    school_id = _demo_school_id(client)

    # 非状态字段修改仍可直接执行
    renamed = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={"name": "示例大学（会话改名）"},
        headers=_bearer(token_a, idem=True),
    )
    assert renamed.status_code == 200, renamed.text

    # 会话管理员变更学校状态 → 409 APPROVAL_REQUIRED（同请求其它字段不生效）
    blocked = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={"status": "suspended", "name": "不应生效的名称"},
        headers=_bearer(token_a, idem=True),
    )
    body = assert_problem(blocked, 409, "APPROVAL_REQUIRED")
    assert body["details"] == {
        "action": "school.status.change",
        "targetId": school_id,
        "targetStatus": "suspended",
    }
    assert _school_status(client, school_id) == "pilot"
    schools = client.get("/v1/admin/schools", headers=ADMIN_HEADERS).json()["items"]
    assert next(item for item in schools if item["id"] == school_id)["name"] == "示例大学（会话改名）"

    # 传入与当前相同的 status 不属于状态变更，可随其它字段一起保存
    same_status = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={"status": "pilot", "name": "示例大学（同状态更新）"},
        headers=_bearer(token_a, idem=True),
    )
    assert same_status.status_code == 200, same_status.text
    assert same_status.json()["name"] == "示例大学（同状态更新）"

    # school_admin 不能变更学校状态（403 而非 409）
    _create_admin(client, username="gate.school", role="school_admin", schoolId=school_id)
    school_token = _login(client, "gate.school")
    school_blocked = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={"status": "suspended"},
        headers=_bearer(school_token, idem=True),
    )
    assert_problem(school_blocked, 403, "FORBIDDEN")

    # 破窗令牌直通（保持既有行为与测试兼容）
    direct = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={"status": "suspended"},
        headers=_admin_idem(),
    )
    assert direct.status_code == 200, direct.text
    assert direct.json()["status"] == "suspended"
    re_enabled = client.patch(
        f"/v1/admin/schools/{school_id}",
        json={"status": "active"},
        headers=_admin_idem(),
    )
    assert re_enabled.status_code == 200 and re_enabled.json()["status"] == "active"

    # 发布回滚：DB 会话 409；破窗令牌直通
    release = _publish(client, version="0.2.0")
    blocked_rollback = client.post(
        f"/v1/admin/desktop-releases/{release['id']}/rollback",
        headers=_bearer(token_a, idem=True),
    )
    rollback_body = assert_problem(blocked_rollback, 409, "APPROVAL_REQUIRED")
    assert rollback_body["details"] == {
        "action": "release.desktop.rollback",
        "targetId": release["id"],
    }
    releases = client.get("/v1/admin/desktop-releases", headers=ADMIN_HEADERS).json()["items"]
    assert next(item for item in releases if item["id"] == release["id"])["status"] == "active"

    # school_admin 连发布列表也不可访问；破窗令牌直接回滚成功
    assert_problem(
        client.get("/v1/admin/desktop-releases", headers=_bearer(school_token)),
        403,
        "FORBIDDEN",
    )
    direct_rollback = client.post(
        f"/v1/admin/desktop-releases/{release['id']}/rollback", headers=_admin_idem()
    )
    assert direct_rollback.status_code == 200, direct_rollback.text
    assert direct_rollback.json()["status"] == "revoked"

    # 再次停用后租户接口立即 403（验证状态变更语义未受影响）
    assert (
        client.patch(
            f"/v1/admin/schools/{school_id}",
            json={"status": "suspended"},
            headers=_admin_idem(),
        ).status_code
        == 200
    )
    assert_problem(
        device.api("POST", "/v1/community/posts", json_body=post_payload(), school_id=school_id, idem=True),
        403,
        "FORBIDDEN",
    )


def test_maker_checker_school_status_change_flow(client: TestClient, device: DeviceClient) -> None:
    admin_a = _create_admin(client, username="maker.a")
    admin_b = _create_admin(client, username="checker.b")
    token_a = _login(client, "maker.a")
    token_b = _login(client, "checker.b")
    school_id = _demo_school_id(client)

    created = client.post(
        "/v1/admin/approvals",
        json={
            "action": "school.status.change",
            "targetId": school_id,
            "targetStatus": "suspended",
            "reason": "多次违规内容",
        },
        headers=_bearer(token_a, idem=True),
    )
    assert created.status_code == 201, created.text
    approval = created.json()
    assert approval["status"] == "pending"
    assert approval["action"] == "school.status.change"
    assert approval["targetId"] == school_id
    assert approval["schoolId"] == school_id
    assert approval["targetStatus"] == "suspended"
    assert approval["reason"] == "多次违规内容"
    assert approval["requestedBy"] == admin_a["id"]
    assert approval["requestedByRole"] == "platform_admin"
    assert approval["requestedAt"] and approval["createdAt"]
    assert "decidedBy" not in approval and "executedAt" not in approval

    # 同目标已有 pending → 409
    duplicate = client.post(
        "/v1/admin/approvals",
        json={
            "action": "school.status.change",
            "targetId": school_id,
            "targetStatus": "active",
            "reason": "重复申请",
        },
        headers=_bearer(token_a, idem=True),
    )
    assert_problem(duplicate, 409, "CONFLICT")

    # 校验：缺 targetStatus / 同状态 / 不存在目标 / 动作与字段不匹配 / 非法动作 / 空原因
    assert (
        client.post(
            "/v1/admin/approvals",
            json={"action": "school.status.change", "targetId": school_id, "reason": "缺状态"},
            headers=_bearer(token_a, idem=True),
        ).status_code
        == 422
    )
    assert_problem(
        client.post(
            "/v1/admin/approvals",
            json={
                "action": "school.status.change",
                "targetId": school_id,
                "targetStatus": "pilot",
                "reason": "与当前状态一致",
            },
            headers=_bearer(token_a, idem=True),
        ),
        409,
        "CONFLICT",
    )
    assert_problem(
        client.post(
            "/v1/admin/approvals",
            json={
                "action": "school.status.change",
                "targetId": str(uuid.uuid4()),
                "targetStatus": "active",
                "reason": "学校不存在",
            },
            headers=_bearer(token_a, idem=True),
        ),
        404,
        "NOT_FOUND",
    )
    assert (
        client.post(
            "/v1/admin/approvals",
            json={
                "action": "release.desktop.rollback",
                "targetId": str(uuid.uuid4()),
                "targetStatus": "active",
                "reason": "字段不匹配",
            },
            headers=_bearer(token_a, idem=True),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/admin/approvals",
            json={"action": "bad.action", "targetId": school_id, "reason": "非法动作"},
            headers=_bearer(token_a, idem=True),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/admin/approvals",
            json={
                "action": "school.status.change",
                "targetId": school_id,
                "targetStatus": "suspended",
                "reason": "   ",
            },
            headers=_bearer(token_a, idem=True),
        ).status_code
        == 422
    )

    # 列表筛选与 school_admin 越权
    listing = client.get(
        "/v1/admin/approvals",
        params={"status": "pending", "action": "school.status.change"},
        headers=_bearer(token_b),
    )
    assert listing.status_code == 200, listing.text
    assert [item["id"] for item in listing.json()["items"]] == [approval["id"]]
    assert (
        client.get(
            "/v1/admin/approvals", params={"status": "bogus"}, headers=_bearer(token_b)
        ).status_code
        == 422
    )
    _create_admin(client, username="appr.school", role="school_admin", schoolId=school_id)
    school_token = _login(client, "appr.school")
    assert_problem(
        client.get("/v1/admin/approvals", headers=_bearer(school_token)), 403, "FORBIDDEN"
    )
    assert_problem(
        client.post(
            f"/v1/admin/approvals/{approval['id']}/approve",
            json={},
            headers=_bearer(school_token, idem=True),
        ),
        403,
        "FORBIDDEN",
    )

    # 申请人不得复核自己（通过或驳回均 403）
    assert_problem(
        client.post(
            f"/v1/admin/approvals/{approval['id']}/approve",
            json={},
            headers=_bearer(token_a, idem=True),
        ),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.post(
            f"/v1/admin/approvals/{approval['id']}/reject",
            json={"note": "自驳"},
            headers=_bearer(token_a, idem=True),
        ),
        403,
        "FORBIDDEN",
    )
    assert _school_status(client, school_id) == "pilot"

    # 另一名 platform_admin 通过 → 立即执行
    approved = client.post(
        f"/v1/admin/approvals/{approval['id']}/approve",
        json={"note": "同意停用"},
        headers=_bearer(token_b, idem=True),
    )
    assert approved.status_code == 200, approved.text
    decided = approved.json()
    assert decided["status"] == "executed"
    assert decided["decidedBy"] == admin_b["id"]
    assert decided["decidedNote"] == "同意停用"
    assert decided["decidedAt"] and decided["executedAt"]
    assert _school_status(client, school_id) == "suspended"
    # 停用后学校租户接口 403
    assert_problem(
        device.api("POST", "/v1/community/posts", json_body=post_payload(), school_id=school_id, idem=True),
        403,
        "FORBIDDEN",
    )
    # 已执行后重复通过/驳回 → 409
    assert_problem(
        client.post(
            f"/v1/admin/approvals/{approval['id']}/approve",
            json={},
            headers=_bearer(token_b, idem=True),
        ),
        409,
        "CONFLICT",
    )
    assert_problem(
        client.post(
            f"/v1/admin/approvals/{approval['id']}/reject",
            json={},
            headers=_bearer(token_b, idem=True),
        ),
        409,
        "CONFLICT",
    )

    # 审计：admin.approval.request / approve + school.update(viaApproval)
    request_audits = _audit(client, "admin.approval.request")
    assert len(request_audits) == 1
    assert request_audits[0]["actorId"] == admin_a["id"]
    assert request_audits[0]["schoolId"] == school_id
    assert request_audits[0]["detail"]["action"] == "school.status.change"
    approve_audits = _audit(client, "admin.approval.approve")
    assert len(approve_audits) == 1
    assert approve_audits[0]["actorId"] == admin_b["id"]
    assert approve_audits[0]["target"] == f"approval:{approval['id']}"
    assert approve_audits[0]["schoolId"] == school_id
    assert approve_audits[0]["detail"]["requestedBy"] == admin_a["id"]
    assert approve_audits[0]["detail"]["note"] == "同意停用"
    school_updates = [item for item in _audit(client, "school.update") if item["schoolId"] == school_id]
    latest = school_updates[0]
    assert latest["actorId"] == admin_b["id"]
    assert latest["detail"] == {
        "changed": ["status"],
        "status": "suspended",
        "viaApproval": approval["id"],
    }

    # 通过复核恢复启用
    reactivate = client.post(
        "/v1/admin/approvals",
        json={
            "action": "school.status.change",
            "targetId": school_id,
            "targetStatus": "active",
            "reason": "整改完成恢复",
        },
        headers=_bearer(token_a, idem=True),
    )
    assert reactivate.status_code == 201, reactivate.text
    reactivate_id = reactivate.json()["id"]
    reactivated = client.post(
        f"/v1/admin/approvals/{reactivate_id}/approve", headers=_bearer(token_b, idem=True)
    )
    assert reactivated.status_code == 200, reactivated.text
    assert _school_status(client, school_id) == "active"

    # 驳回流程：不执行动作、可重新提交
    second = client.post(
        "/v1/admin/approvals",
        json={
            "action": "school.status.change",
            "targetId": school_id,
            "targetStatus": "suspended",
            "reason": "待驳回申请",
        },
        headers=_bearer(token_a, idem=True),
    )
    assert second.status_code == 201, second.text
    second_id = second.json()["id"]
    assert_problem(
        client.post(
            f"/v1/admin/approvals/{second_id}/reject",
            json={"note": "不能自驳"},
            headers=_bearer(token_a, idem=True),
        ),
        403,
        "FORBIDDEN",
    )
    rejected = client.post(
        f"/v1/admin/approvals/{second_id}/reject",
        json={"note": "证据不足，驳回"},
        headers=_bearer(token_b, idem=True),
    )
    assert rejected.status_code == 200, rejected.text
    rejected_body = rejected.json()
    assert rejected_body["status"] == "rejected"
    assert rejected_body["decidedBy"] == admin_b["id"]
    assert rejected_body["decidedNote"] == "证据不足，驳回"
    assert rejected_body["decidedAt"]
    assert "executedAt" not in rejected_body
    assert _school_status(client, school_id) == "active"
    reject_audits = _audit(client, "admin.approval.reject")
    assert len(reject_audits) == 1
    assert reject_audits[0]["detail"]["note"] == "证据不足，驳回"
    # 驳回后可重新提交（无 pending 冲突）
    retry = client.post(
        "/v1/admin/approvals",
        json={
            "action": "school.status.change",
            "targetId": school_id,
            "targetStatus": "suspended",
            "reason": "补充证据后重提",
        },
        headers=_bearer(token_a, idem=True),
    )
    assert retry.status_code == 201, retry.text

    # 列表状态筛选与分页
    executed = client.get(
        "/v1/admin/approvals", params={"status": "executed"}, headers=_bearer(token_a)
    ).json()
    assert {item["id"] for item in executed["items"]} == {approval["id"], reactivate_id}
    rejected_list = client.get(
        "/v1/admin/approvals", params={"status": "rejected"}, headers=_bearer(token_a)
    ).json()
    assert [item["id"] for item in rejected_list["items"]] == [second_id]
    page1 = client.get(
        "/v1/admin/approvals", params={"limit": 1}, headers=_bearer(token_a)
    ).json()
    assert len(page1["items"]) == 1 and page1["page"]["hasMore"] is True
    assert page1["page"]["nextCursor"]
    page2 = client.get(
        "/v1/admin/approvals",
        params={"limit": 1, "cursor": page1["page"]["nextCursor"]},
        headers=_bearer(token_a),
    ).json()
    assert len(page2["items"]) == 1
    assert_problem(
        client.get(
            "/v1/admin/approvals", params={"cursor": "!!bad!!"}, headers=_bearer(token_a)
        ),
        400,
        "BAD_REQUEST",
    )
    # 破窗令牌同样可查看与处理复核（actor_id=admin 与申请人不同）
    pending_list = client.get(
        "/v1/admin/approvals",
        params={"status": "pending", "limit": 100},
        headers=ADMIN_HEADERS,
    ).json()["items"]
    assert any(item["id"] == retry.json()["id"] for item in pending_list)
    legacy_approve = client.post(
        f"/v1/admin/approvals/{retry.json()['id']}/approve", headers=_admin_idem()
    )
    assert legacy_approve.status_code == 200, legacy_approve.text
    assert legacy_approve.json()["decidedBy"] == "admin"
    assert _school_status(client, school_id) == "suspended"


def test_maker_checker_release_rollback_flow(client: TestClient) -> None:
    admin_a = _create_admin(client, username="rel.a")
    admin_b = _create_admin(client, username="rel.b")
    token_a = _login(client, "rel.a")
    token_b = _login(client, "rel.b")

    release = _publish(client, version="0.3.0")
    blocked = client.post(
        f"/v1/admin/desktop-releases/{release['id']}/rollback",
        headers=_bearer(token_a, idem=True),
    )
    blocked_body = assert_problem(blocked, 409, "APPROVAL_REQUIRED")
    assert blocked_body["details"] == {
        "action": "release.desktop.rollback",
        "targetId": release["id"],
    }

    # 目标不存在 404；不支持 targetStatus 422
    assert_problem(
        client.post(
            "/v1/admin/approvals",
            json={
                "action": "release.desktop.rollback",
                "targetId": str(uuid.uuid4()),
                "reason": "发布不存在",
            },
            headers=_bearer(token_a, idem=True),
        ),
        404,
        "NOT_FOUND",
    )
    assert (
        client.post(
            "/v1/admin/approvals",
            json={
                "action": "release.desktop.rollback",
                "targetId": release["id"],
                "targetStatus": "active",
                "reason": "非法字段",
            },
            headers=_bearer(token_a, idem=True),
        ).status_code
        == 422
    )

    created = client.post(
        "/v1/admin/approvals",
        json={
            "action": "release.desktop.rollback",
            "targetId": release["id"],
            "reason": "新版本崩溃率偏高",
        },
        headers=_bearer(token_a, idem=True),
    )
    assert created.status_code == 201, created.text
    approval = created.json()
    assert "schoolId" not in approval
    assert "targetStatus" not in approval
    assert approval["requestedBy"] == admin_a["id"]

    assert_problem(
        client.post(
            f"/v1/admin/approvals/{approval['id']}/approve",
            headers=_bearer(token_a, idem=True),
        ),
        403,
        "FORBIDDEN",
    )
    approved = client.post(
        f"/v1/admin/approvals/{approval['id']}/approve",
        json={},
        headers=_bearer(token_b, idem=True),
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "executed"
    assert approved.json()["decidedBy"] == admin_b["id"]

    releases = client.get("/v1/admin/desktop-releases", headers=ADMIN_HEADERS).json()["items"]
    assert next(item for item in releases if item["id"] == release["id"])["status"] == "revoked"
    rollback_audits = _audit(client, "release.desktop.rollback")
    assert len(rollback_audits) == 1
    assert rollback_audits[0]["actorId"] == admin_b["id"]
    detail = rollback_audits[0]["detail"]
    assert detail["releaseId"] == release["id"]
    assert detail["previousStatus"] == "active"
    assert detail["viaApproval"] == approval["id"]
    assert not detail.get("signature")
    approve_audits = _audit(client, "admin.approval.approve")
    assert len(approve_audits) == 1
    assert approve_audits[0]["detail"]["action"] == "release.desktop.rollback"

    # 破窗令牌仍可直接回滚与查看复核
    release2 = _publish(client, version="0.3.1")
    direct = client.post(
        f"/v1/admin/desktop-releases/{release2['id']}/rollback", headers=_admin_idem()
    )
    assert direct.status_code == 200, direct.text
    assert direct.json()["status"] == "revoked"
    assert client.get("/v1/admin/approvals", headers=ADMIN_HEADERS).status_code == 200
