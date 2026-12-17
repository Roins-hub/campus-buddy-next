"""P1-E 发布硬化：桌面发布管理、更新检查（semver / 灰度 / 回滚）与审计。"""

from __future__ import annotations

import base64
import hashlib
import json
import uuid

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem

from app.domains.release.models import DesktopRelease
from app.domains.release.service import compare_versions, rollout_allows

SIGNATURE = base64.b64encode(b"s" * 64).decode("ascii")
SHA_A = "a" * 64
URL = "https://downloads.example.com/campus-buddy-{version}-win32-x64.exe"


def _admin_idem() -> dict[str, str]:
    return {**ADMIN_HEADERS, "Idempotency-Key": f"admin-key-{uuid.uuid4()}"}


def _release_payload(**overrides: object) -> dict[str, object]:
    version = str(overrides.get("version", "0.2.0"))
    payload: dict[str, object] = {
        "platform": "win32",
        "arch": "x64",
        "channel": "stable",
        "version": version,
        "downloadUrl": URL.format(version=version),
        "sha256": SHA_A,
        "signature": SIGNATURE,
        "sizeBytes": 123456789,
        "rolloutPercent": 100,
        "releaseNotes": "修复若干问题并优化性能",
    }
    payload.update(overrides)
    return payload


def _publish(client: TestClient, **overrides: object) -> dict:
    response = client.post(
        "/v1/admin/desktop-releases",
        json=_release_payload(**overrides),
        headers=_admin_idem(),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _check(
    client: TestClient,
    device: DeviceClient,
    *,
    current_version: str = "0.1.0",
    platform: str = "win32",
    arch: str = "x64",
    channel: str = "stable",
):
    return client.get(
        "/v1/releases/desktop",
        params={
            "platform": platform,
            "arch": arch,
            "channel": channel,
            "currentVersion": current_version,
        },
        headers=device.headers,
    )


def _audit(client: TestClient, action: str) -> list[dict]:
    response = client.get(
        "/v1/admin/audit-logs",
        params={"action": action, "limit": 100},
        headers=ADMIN_HEADERS,
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_release_auth_and_validation(client: TestClient, device: DeviceClient) -> None:
    # 更新检查需登录
    assert_problem(
        client.get(
            "/v1/releases/desktop",
            params={"platform": "win32", "arch": "x64", "currentVersion": "0.1.0"},
        ),
        401,
        "UNAUTHORIZED",
    )
    # 参数校验
    assert_problem(
        client.get(
            "/v1/releases/desktop",
            params={"platform": "android", "arch": "x64", "currentVersion": "0.1.0"},
            headers=device.headers,
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        client.get(
            "/v1/releases/desktop",
            params={"platform": "win32", "arch": "x64", "currentVersion": "1.0"},
            headers=device.headers,
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        client.get(
            "/v1/releases/desktop",
            params={"platform": "win32", "arch": "x64", "channel": "canary", "currentVersion": "0.1.0"},
            headers=device.headers,
        ),
        422,
        "VALIDATION_FAILED",
    )
    # 无发布时返回不可用
    none = _check(client, device)
    assert none.status_code == 200, none.text
    assert none.json() == {"available": False, "currentVersion": "0.1.0", "channel": "stable"}

    # 管理端鉴权与幂等键
    assert_problem(client.get("/v1/admin/desktop-releases"), 401, "UNAUTHORIZED")
    assert_problem(
        client.get("/v1/admin/desktop-releases", headers={"Authorization": "Bearer wrong"}),
        401,
        "UNAUTHORIZED",
    )
    assert_problem(
        client.get("/v1/admin/desktop-releases", headers=device.headers), 401, "UNAUTHORIZED"
    )
    assert_problem(
        client.post(
            "/v1/admin/desktop-releases",
            json=_release_payload(),
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        client.get(
            "/v1/admin/desktop-releases",
            params={"platform": "android"},
            headers=ADMIN_HEADERS,
        ),
        422,
        "VALIDATION_FAILED",
    )

    # 发布字段校验
    bad_payloads = [
        _release_payload(version="v1.2.3"),
        _release_payload(version="1.2"),
        _release_payload(sha256="A" * 64),
        _release_payload(sha256="abc"),
        _release_payload(downloadUrl="http://downloads.example.com/app.exe"),
        _release_payload(downloadUrl="https://downloads.example.com/"),
        _release_payload(signature="not-base64!!!"),
        _release_payload(signature=base64.b64encode(b"short").decode("ascii")),
        _release_payload(sizeBytes=0),
        _release_payload(rolloutPercent=101),
        _release_payload(platform="android"),
        _release_payload(channel="canary"),
    ]
    for payload in bad_payloads:
        response = client.post(
            "/v1/admin/desktop-releases", json=payload, headers=_admin_idem()
        )
        assert response.status_code == 422, f"{payload}: {response.text}"
        assert response.json()["kind"] == "VALIDATION_FAILED"

    # 不存在的发布更新/回滚 404
    missing = uuid.uuid4()
    assert_problem(
        client.patch(
            f"/v1/admin/desktop-releases/{missing}",
            json={"rolloutPercent": 50},
            headers=_admin_idem(),
        ),
        404,
        "NOT_FOUND",
    )
    assert_problem(
        client.post(f"/v1/admin/desktop-releases/{missing}/rollback", headers=_admin_idem()),
        404,
        "NOT_FOUND",
    )


def test_release_crud_audit_and_list(
    client: TestClient, device: DeviceClient
) -> None:
    created = _publish(client)
    assert created["id"]
    assert created["platform"] == "win32"
    assert created["arch"] == "x64"
    assert created["channel"] == "stable"
    assert created["version"] == "0.2.0"
    assert created["downloadUrl"] == URL.format(version="0.2.0")
    assert created["sha256"] == SHA_A
    assert created["signature"] == SIGNATURE
    assert created["sizeBytes"] == 123456789
    assert created["rolloutPercent"] == 100
    assert created["status"] == "active"
    assert created["releaseNotes"] == "修复若干问题并优化性能"
    assert created["publishedBy"] == "admin"
    assert created["publishedAt"] and created["createdAt"] and created["updatedAt"]

    # 同平台/架构/渠道/版本重复发布 → 409
    duplicate = client.post(
        "/v1/admin/desktop-releases",
        json=_release_payload(),
        headers=_admin_idem(),
    )
    assert_problem(duplicate, 409, "CONFLICT")
    # 不同渠道或平台可发布同版本
    beta = _publish(client, channel="beta")
    darwin = _publish(client, platform="darwin", arch="arm64", version="0.2.0")
    assert beta["channel"] == "beta" and darwin["platform"] == "darwin"

    # 列表筛选与分页
    listing = client.get("/v1/admin/desktop-releases", headers=ADMIN_HEADERS)
    assert listing.status_code == 200, listing.text
    assert len(listing.json()["items"]) == 3
    stable_only = client.get(
        "/v1/admin/desktop-releases", params={"channel": "stable", "platform": "win32"}, headers=ADMIN_HEADERS
    ).json()
    assert [item["id"] for item in stable_only["items"]] == [created["id"]]
    beta_only = client.get(
        "/v1/admin/desktop-releases", params={"channel": "beta"}, headers=ADMIN_HEADERS
    ).json()
    assert [item["id"] for item in beta_only["items"]] == [beta["id"]]
    page1 = client.get(
        "/v1/admin/desktop-releases", params={"limit": 1}, headers=ADMIN_HEADERS
    ).json()
    assert len(page1["items"]) == 1 and page1["page"]["hasMore"] is True
    assert page1["page"]["nextCursor"]
    page2 = client.get(
        "/v1/admin/desktop-releases",
        params={"limit": 1, "cursor": page1["page"]["nextCursor"]},
        headers=ADMIN_HEADERS,
    ).json()
    assert page2["items"][0]["id"] != page1["items"][0]["id"]
    assert_problem(
        client.get(
            "/v1/admin/desktop-releases", params={"cursor": "!!bad!!"}, headers=ADMIN_HEADERS
        ),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        client.patch(
            f"/v1/admin/desktop-releases/{created['id']}",
            json={},
            headers=_admin_idem(),
        ),
        422,
        "VALIDATION_FAILED",
    )

    # 调整灰度/状态/说明
    patched = client.patch(
        f"/v1/admin/desktop-releases/{created['id']}",
        json={"rolloutPercent": 25, "status": "revoked", "releaseNotes": "灰度暂停"},
        headers=_admin_idem(),
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["rolloutPercent"] == 25
    assert body["status"] == "revoked"
    assert body["releaseNotes"] == "灰度暂停"
    # releaseNotes 传 null 清除
    cleared = client.patch(
        f"/v1/admin/desktop-releases/{created['id']}",
        json={"releaseNotes": None},
        headers=_admin_idem(),
    )
    assert cleared.status_code == 200, cleared.text
    assert "releaseNotes" not in cleared.json()
    assert client.get(
        "/v1/admin/desktop-releases", params={"status": "revoked"}, headers=ADMIN_HEADERS
    ).json()["items"]

    # 回滚：置为 revoked；审计记录不含签名
    rollback = client.post(
        f"/v1/admin/desktop-releases/{beta['id']}/rollback", headers=_admin_idem()
    )
    assert rollback.status_code == 200, rollback.text
    assert rollback.json()["status"] == "revoked"

    publish_logs = _audit(client, "release.desktop.publish")
    assert len(publish_logs) == 3
    assert publish_logs[0]["actorType"] == "admin" and publish_logs[0]["actorId"] == "admin"
    assert publish_logs[0]["detail"]["version"] == "0.2.0"
    assert "signature" not in json.dumps(publish_logs[0]["detail"])
    assert SIGNATURE not in json.dumps(publish_logs, ensure_ascii=False)
    update_logs = _audit(client, "release.desktop.update")
    assert len(update_logs) == 2
    assert set(update_logs[-1]["detail"]["changed"]) == {
        "rolloutPercent",
        "status",
        "releaseNotes",
    }
    rollback_logs = _audit(client, "release.desktop.rollback")
    assert len(rollback_logs) == 1
    assert rollback_logs[0]["detail"]["version"] == "0.2.0"
    assert rollback_logs[0]["detail"]["previousStatus"] == "active"
    assert rollback_logs[0]["target"] == f"desktop_release:{beta['id']}"


def test_update_check_semver_rollout_and_rollback(
    client: TestClient, device: DeviceClient
) -> None:
    # semver 比较规则
    assert compare_versions("0.2.0", "0.1.9") == 1
    assert compare_versions("0.2.0", "0.2.0") == 0
    assert compare_versions("0.2.0-beta.1", "0.2.0") == -1
    assert compare_versions("0.2.0-beta.2", "0.2.0-beta.1") == 1
    assert compare_versions("0.2.0-beta.10", "0.2.0-beta.2") == 1

    # 灰度分桶确定性
    sample = DesktopRelease(
        platform="win32",
        arch="x64",
        channel="stable",
        version="0.9.0",
        download_url="https://downloads.example.com/sample.exe",
        sha256=SHA_A,
        signature=SIGNATURE,
        rollout_percent=50,
    )
    bucket = int(
        hashlib.sha256(f"device-x:{sample.id}".encode()).hexdigest()[:8], 16
    ) % 100
    assert rollout_allows(sample, "device-x") is (bucket < 50)
    assert rollout_allows(sample, "device-x") == rollout_allows(sample, "device-x")
    sample.rollout_percent = 0
    assert rollout_allows(sample, "device-x") is False
    sample.rollout_percent = 100
    assert rollout_allows(sample, "device-x") is True

    # 发布 0.2.0（灰度 0）：不可见；调到 100：可见 upgrade
    release = _publish(client, rolloutPercent=0, releaseNotes="首个正式版")
    hidden = _check(client, device, current_version="0.1.0")
    assert hidden.json()["available"] is False
    assert client.patch(
        f"/v1/admin/desktop-releases/{release['id']}",
        json={"rolloutPercent": 100},
        headers=_admin_idem(),
    ).status_code == 200
    upgrade = _check(client, device, current_version="0.1.0")
    assert upgrade.status_code == 200, upgrade.text
    body = upgrade.json()
    assert body["available"] is True
    assert body["currentVersion"] == "0.1.0"
    assert body["channel"] == "stable"
    target = body["release"]
    assert target["releaseId"] == release["id"]
    assert target["version"] == "0.2.0"
    assert target["channel"] == "stable"
    assert target["platform"] == "win32"
    assert target["arch"] == "x64"
    assert target["downloadUrl"] == URL.format(version="0.2.0")
    assert target["sha256"] == SHA_A
    assert target["signature"] == SIGNATURE
    assert target["direction"] == "upgrade"
    assert target["rolloutPercent"] == 100
    assert target["releaseNotes"] == "首个正式版"
    assert target["publishedAt"]

    # 当前版本已是最新 → 不可用
    latest = _check(client, device, current_version="0.2.0")
    assert latest.json()["available"] is False

    # 发布 0.3.0，再回滚 0.3.0：当前 0.3.0 收到 rollback 到 0.2.0
    newer = _publish(client, version="0.3.0")
    assert _check(client, device, current_version="0.2.0").json()["release"]["version"] == "0.3.0"
    rollback = client.post(
        f"/v1/admin/desktop-releases/{newer['id']}/rollback", headers=_admin_idem()
    )
    assert rollback.status_code == 200, rollback.text
    downgrade = _check(client, device, current_version="0.3.0")
    assert downgrade.status_code == 200, downgrade.text
    downgrade_body = downgrade.json()
    assert downgrade_body["available"] is True
    assert downgrade_body["release"]["version"] == "0.2.0"
    assert downgrade_body["release"]["direction"] == "rollback"
    # 旧版本仍收到 0.2.0 upgrade
    still = _check(client, device, current_version="0.1.0").json()
    assert still["release"]["version"] == "0.2.0"
    assert still["release"]["direction"] == "upgrade"

    # beta 渠道独立：stable 不受 beta 影响
    beta1 = _publish(client, channel="beta", version="0.4.0-beta.1")
    stable_check = _check(client, device, current_version="0.2.0", channel="stable").json()
    assert stable_check["available"] is False
    beta_check = _check(client, device, current_version="0.2.0", channel="beta").json()
    assert beta_check["available"] is True
    assert beta_check["release"]["version"] == "0.4.0-beta.1"
    assert beta_check["release"]["channel"] == "beta"
    _publish(client, channel="beta", version="0.4.0-beta.2")
    beta_up = _check(client, device, current_version="0.4.0-beta.1", channel="beta").json()
    assert beta_up["release"]["version"] == "0.4.0-beta.2"
    assert beta_up["release"]["direction"] == "upgrade"
    beta_latest = _check(client, device, current_version="0.4.0-beta.2", channel="beta").json()
    assert beta_latest["available"] is False
    assert beta1["id"] != beta_up["release"]["releaseId"]
