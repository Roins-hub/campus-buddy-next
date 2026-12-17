"""P1-D 隐私中心：导出包/下载/过期/限流、账号注销立即匿名化与不可登录、到期清理 CLI。"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from helpers import (
    ADMIN_HEADERS,
    DeviceClient,
    admin_decide,
    approve_post,
    assert_problem,
    create_pending_post,
    extract_email_code,
    moderation_item_for_post,
)
from sqlmodel import Session, select

from app.core.config import settings
from app.core.db import engine
from app.domains.binding.schemas import binding_canonical_payload
from app.domains.community.models import (
    AuditLog,
    CommunityPost,
    CommunityReport,
    CommunityUserProfile,
    ModerationItem,
    Notification,
    PostApplication,
)
from app.domains.consent.models import ConsentRecord
from app.domains.identity.models import AppUser, AuthSession, Device, UserIdentity
from app.domains.privacy.models import PrivacyDeleteRequest, PrivacyExportRequest
from app.domains.privacy.service import purge_due
from app.privacy_purge import main as purge_main

VERIFIED_AT = "2026-12-17T10:00:00+08:00"
PRIVACY_PURPOSE = "privacy_summary"
PRIVACY_POLICY_VERSION = "2026-12-17"
FORBIDDEN_KEYS = {
    "password",
    "token",
    "accesstoken",
    "refreshtoken",
    "publickey",
    "registrationtokenhash",
    "refreshtokenhash",
    "devicesignature",
    "emailhash",
    "bankcard",
}


def _user_id(client: TestClient, device: DeviceClient) -> str:
    response = client.get("/v1/auth/me", headers=device.headers)
    assert response.status_code == 200, response.text
    return response.json()["userId"]


def _grant_summary_consent(device: DeviceClient) -> dict[str, Any]:
    response = device.api(
        "POST",
        "/v1/consents",
        json_body={
            "purpose": PRIVACY_PURPOSE,
            "policyVersion": PRIVACY_POLICY_VERSION,
            "granted": True,
        },
        idem=True,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _attest_binding(device: DeviceClient, school_id: str) -> dict[str, Any]:
    subject_ref = f"subj_{uuid.uuid4().hex}"
    canonical = binding_canonical_payload(
        school_id=school_id,
        adapter_id="example-univ-jwglxt",
        subject_ref=subject_ref,
        masked_subject="20****34",
        verified_at=VERIFIED_AT,
    )
    response = device.api(
        "POST",
        "/v1/bindings/attest",
        json_body={
            "schoolId": school_id,
            "adapterId": "example-univ-jwglxt",
            "subjectRef": subject_ref,
            "maskedSubject": "20****34",
            "verifiedAt": VERIFIED_AT,
            "deviceSignature": device.sign(canonical),
        },
        idem=True,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _keys_recursive(value: Any) -> set[str]:
    keys: set[str] = set()
    if isinstance(value, dict):
        for key, item in value.items():
            keys.add(key.lower())
            keys |= _keys_recursive(item)
    elif isinstance(value, list):
        for item in value:
            keys |= _keys_recursive(item)
    return keys


def _post_id(device: DeviceClient, school_id: str, **overrides: Any) -> str:
    post = create_pending_post(device, school_id, **overrides)
    return post["id"]


def test_privacy_export_bundle_contains_only_own_data(client: TestClient, make_device, demo_school) -> None:
    school_id = demo_school["id"]
    alice = make_device()
    bob = make_device()
    alice_id = _user_id(client, alice)
    bob_id = _user_id(client, bob)

    _grant_summary_consent(alice)
    binding = _attest_binding(alice, school_id)
    profile = alice.api(
        "PATCH",
        "/v1/community/me/profile",
        json_body={"nickname": "小明同学", "college": "计算机学院"},
    )
    assert profile.status_code == 200, profile.text

    # alice：一条待审帖 + 一条已发布帖（产生通知）
    pending_post_id = _post_id(alice, school_id, title="待审的帖子")
    published_post_id = _post_id(alice, school_id, title="已发布的帖子")
    approve_post(client, school_id, published_post_id)

    # bob：发布帖子；alice 申请并举报该帖；bob 也申请 alice 的帖子（他人申请不应出现在 alice 导出中）
    bob_post_id = _post_id(bob, school_id, title="Bob 的帖子")
    approve_post(client, school_id, bob_post_id)
    application = alice.api(
        "POST",
        f"/v1/community/posts/{bob_post_id}/applications",
        json_body={"message": "我想加入"},
        school_id=school_id,
        idem=True,
    )
    assert application.status_code == 201, application.text
    report = alice.api(
        "POST",
        "/v1/community/reports",
        json_body={
            "targetType": "post",
            "targetId": bob_post_id,
            "reason": "spam",
            "detail": "疑似广告",
        },
        school_id=school_id,
        idem=True,
    )
    assert report.status_code == 201, report.text
    bob_application = bob.api(
        "POST",
        f"/v1/community/posts/{published_post_id}/applications",
        json_body={"message": "Bob 想报名"},
        school_id=school_id,
        idem=True,
    )
    assert bob_application.status_code == 201, bob_application.text

    created = alice.api("POST", "/v1/privacy/export", idem=True)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["status"] == "ready"
    assert body["downloadUrl"] == f"/privacy/export/{body['requestId']}/download"
    expires_at = datetime.fromisoformat(body["expiresAt"])
    assert timedelta(hours=23, minutes=50) < expires_at - datetime.now(UTC) <= timedelta(hours=24, minutes=1)

    download = alice.api("GET", f"/v1{body['downloadUrl']}")
    assert download.status_code == 200, download.text
    bundle = download.json()
    assert bundle["requestId"] == body["requestId"]
    assert bundle["formatVersion"] == "1.0"
    assert bundle["account"]["userId"] == alice_id
    assert bundle["account"]["status"] == "active"
    assert [item["id"] for item in bundle["devices"]] == [alice.device_id]
    assert len(bundle["consents"]) == 1
    assert bundle["consents"][0]["purpose"] == PRIVACY_PURPOSE
    assert bundle["consents"][0]["granted"] is True
    assert [item["id"] for item in bundle["bindings"]] == [binding["id"]]
    assert bundle["bindings"][0]["subjectRef"] == binding["subjectRef"]
    assert bundle["profile"] == {"nickname": "小明同学", "college": "计算机学院"}
    assert sorted(item["id"] for item in bundle["posts"]) == sorted(
        [pending_post_id, published_post_id]
    )
    assert bob_post_id not in {item["id"] for item in bundle["posts"]}
    assert [item["postId"] for item in bundle["applications"]] == [bob_post_id]
    with Session(engine) as session:
        expected_notification_ids = {
            str(row.id)
            for row in session.exec(
                select(Notification).where(Notification.user_id == uuid.UUID(alice_id))
            ).all()
        }
        bob_notification_ids = {
            str(row.id)
            for row in session.exec(
                select(Notification).where(Notification.user_id == uuid.UUID(bob_id))
            ).all()
        }
    assert expected_notification_ids
    assert {item["id"] for item in bundle["notifications"]} == expected_notification_ids
    assert bob_notification_ids.isdisjoint(expected_notification_ids)
    assert "post_approved" in {item["type"] for item in bundle["notifications"]}
    assert len(bundle["reports"]) == 1
    assert bundle["reports"][0]["targetId"] == bob_post_id
    assert bundle["reports"][0]["detail"] == "疑似广告"

    # 脱敏：不含密码/令牌/哈希/设备公钥/签名/他人信息
    keys = _keys_recursive(bundle)
    assert not (keys & FORBIDDEN_KEYS), sorted(keys & FORBIDDEN_KEYS)
    serialized = json.dumps(bundle, ensure_ascii=False)
    for secret in (alice.access_token, alice.refresh_token, alice.public_key_b64, bob_id):
        assert secret not in serialized
    assert "author" not in serialized

    # 越权/不存在 404，未认证 401
    assert_problem(bob.api("GET", f"/v1{body['downloadUrl']}"), 404, "NOT_FOUND")
    assert_problem(alice.api("GET", f"/v1/privacy/export/{uuid.uuid4()}/download"), 404, "NOT_FOUND")
    assert_problem(client.get(f"/v1{body['downloadUrl']}"), 401, "UNAUTHORIZED")

    # 审计：记录导出动作与计数摘要，不含正文
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"action": "privacy.export", "actorType": "user", "actorId": alice_id},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    items = audit.json()["items"]
    assert len(items) == 1
    assert items[0]["actorType"] == "user"
    assert items[0]["target"] == f"privacy_export:{body['requestId']}"
    assert items[0]["detail"]["counts"]["posts"] == 2
    assert "已发布的帖子" not in json.dumps(items[0], ensure_ascii=False)


def test_privacy_export_expired_returns_410(client: TestClient, device: DeviceClient) -> None:
    created = device.api("POST", "/v1/privacy/export", idem=True)
    assert created.status_code == 201, created.text
    request_id = uuid.UUID(created.json()["requestId"])

    with Session(engine) as session:
        row = session.get(PrivacyExportRequest, request_id)
        assert row is not None
        row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        session.add(row)
        session.commit()

    expired = device.api("GET", f"/v1/privacy/export/{request_id}/download")
    assert_problem(expired, 410, "GONE")


def test_privacy_export_rate_limited(
    client: TestClient, device: DeviceClient, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "privacy_export_daily_limit", 2)
    first = device.api("POST", "/v1/privacy/export", idem=True)
    second = device.api("POST", "/v1/privacy/export", idem=True)
    assert first.status_code == 201 and second.status_code == 201

    third = device.api("POST", "/v1/privacy/export", idem=True)
    body = assert_problem(third, 429, "RATE_LIMITED_API")
    assert body["retryable"] is True
    assert int(third.headers["Retry-After"]) >= 1
    assert body["details"]["limit"] == 2


def test_delete_account_anonymizes_cloud_data_and_blocks_login(
    client: TestClient, make_device, demo_school, caplog
) -> None:
    school_id = demo_school["id"]
    alice = make_device()
    bob = make_device()
    alice_id = _user_id(client, alice)
    _grant_summary_consent(alice)
    _attest_binding(alice, school_id)
    profile = alice.api(
        "PATCH",
        "/v1/community/me/profile",
        json_body={"nickname": "要注销的同学", "college": "数学学院"},
    )
    assert profile.status_code == 200, profile.text

    pending_id = _post_id(alice, school_id, title="待审将删除")
    rejected_id = _post_id(alice, school_id, title="驳回将删除")
    item = moderation_item_for_post(client, school_id, rejected_id)
    rejected = admin_decide(client, item["id"], "reject", "内容不合适")
    assert rejected.status_code == 200, rejected.text
    published_id = _post_id(alice, school_id, title="已发布将关闭", contact="13900139000")
    approve_post(client, school_id, published_id)
    removed_id = _post_id(alice, school_id, title="已下架清联系方式", contact="13900139000")
    removed_item = moderation_item_for_post(client, school_id, removed_id)
    assert admin_decide(client, removed_item["id"], "takedown", "违规下架").status_code == 200

    # bob 的帖子：alice 申请并举报；bob 申请 alice 的已发布帖
    bob_post_id = _post_id(bob, school_id, title="Bob 正常帖子")
    approve_post(client, school_id, bob_post_id)
    alice_application = alice.api(
        "POST",
        f"/v1/community/posts/{bob_post_id}/applications",
        json_body={"message": "alice 的申请"},
        school_id=school_id,
        idem=True,
    )
    assert alice_application.status_code == 201, alice_application.text
    alice_application_id = uuid.UUID(alice_application.json()["id"])
    bob_application = bob.api(
        "POST",
        f"/v1/community/posts/{published_id}/applications",
        json_body={"message": "bob 的申请"},
        school_id=school_id,
        idem=True,
    )
    assert bob_application.status_code == 201, bob_application.text
    alice_report = alice.api(
        "POST",
        "/v1/community/reports",
        json_body={"targetType": "post", "targetId": bob_post_id, "reason": "spam"},
        school_id=school_id,
        idem=True,
    )
    assert alice_report.status_code == 201, alice_report.text
    report_id = uuid.UUID(alice_report.json()["id"])

    old_token = alice.access_token
    old_refresh = alice.refresh_token

    not_confirmed = alice.api(
        "POST", "/v1/privacy/delete", json_body={"confirm": False}, idem=True
    )
    assert_problem(not_confirmed, 400, "BAD_REQUEST")
    missing_body = alice.api("POST", "/v1/privacy/delete", idem=True)
    assert missing_body.status_code == 422
    assert client.get("/v1/auth/me", headers=alice.headers).status_code == 200

    deleted = alice.api(
        "POST",
        "/v1/privacy/delete",
        json_body={"confirm": True, "reason": "不再使用"},
        idem=True,
    )
    assert deleted.status_code == 202, deleted.text
    body = deleted.json()
    assert body["status"] == "processing"
    scheduled = datetime.fromisoformat(body["scheduledAt"])
    assert timedelta(days=29, hours=23) < scheduled - datetime.now(UTC) <= timedelta(days=30, minutes=1)

    # 旧令牌、设备、刷新令牌、挑战全部失效
    assert_problem(client.get("/v1/auth/me", headers={"Authorization": f"Bearer {old_token}"}), 401, "UNAUTHORIZED")
    assert_problem(
        client.post("/v1/auth/device/challenge", json={"deviceId": alice.device_id}), 404, "NOT_FOUND"
    )
    assert_problem(
        client.post(
            "/v1/auth/device/token",
            json={"deviceId": alice.device_id, "challenge": "x" * 16, "signature": "y" * 16},
        ),
        401,
        "UNAUTHORIZED",
    )
    canonical = f"refresh:{alice.device_id}:{old_refresh}"
    assert_problem(
        client.post(
            "/v1/auth/refresh",
            json={
                "deviceId": alice.device_id,
                "refreshToken": old_refresh,
                "signature": alice.sign(canonical),
            },
        ),
        401,
        "UNAUTHORIZED",
    )

    with Session(engine) as session:
        user = session.get(AppUser, uuid.UUID(alice_id))
        assert user is not None
        assert user.status == "deleted"
        assert user.deleted_at is not None
        assert user.email_hash is None and user.email_masked is None

        sessions = session.exec(select(AuthSession).where(AuthSession.user_id == user.id)).all()
        assert sessions and all(item.revoked_at is not None for item in sessions)
        devices = session.exec(select(Device).where(Device.user_id == user.id)).all()
        assert devices and all(item.status == "revoked" and item.revoked_at for item in devices)

        community_profile = session.get(CommunityUserProfile, user.id)
        assert community_profile is not None
        assert community_profile.nickname == "已注销用户"
        assert community_profile.college is None

        assert session.get(CommunityPost, uuid.UUID(pending_id)) is None
        assert session.get(CommunityPost, uuid.UUID(rejected_id)) is None
        pending_items = session.exec(
            select(ModerationItem).where(ModerationItem.target_id == uuid.UUID(pending_id))
        ).all()
        assert pending_items == []

        closed_post = session.get(CommunityPost, uuid.UUID(published_id))
        assert closed_post is not None and closed_post.status == "closed"
        assert closed_post.closed_at is not None and closed_post.contact == ""
        removed_post = session.get(CommunityPost, uuid.UUID(removed_id))
        assert removed_post is not None and removed_post.status == "removed"
        assert removed_post.contact == ""

        assert session.get(PostApplication, alice_application_id) is None
        bob_app_row = session.exec(
            select(PostApplication).where(
                PostApplication.post_id == uuid.UUID(published_id),
                PostApplication.applicant_id == uuid.UUID(_user_id(client, bob)),
            )
        ).first()
        assert bob_app_row is not None
        assert bob_app_row.status == "rejected"
        assert bob_app_row.note == "发起人已注销账号"

        assert session.exec(select(Notification).where(Notification.user_id == user.id)).all() == []
        assert session.get(CommunityReport, report_id) is None
        alice_report_rows = session.exec(
            select(CommunityReport).where(CommunityReport.reporter_id == user.id)
        ).all()
        assert alice_report_rows == []
        # 同意记录保留到到期硬删
        assert session.exec(select(ConsentRecord).where(ConsentRecord.user_id == user.id)).all()

        deletion = session.get(PrivacyDeleteRequest, uuid.UUID(body["requestId"]))
        assert deletion is not None
        assert deletion.status == "processing" and deletion.reason == "不再使用"
        assert deletion.completed_at is None
        audits = session.exec(
            select(AuditLog).where(
                AuditLog.action == "privacy.delete", AuditLog.actor_id == alice_id
            )
        ).all()
        assert len(audits) == 1
        assert "不再使用" not in json.dumps(audits[0].detail or {}, ensure_ascii=False)

        # bob 的帖子不受影响
        bob_post = session.get(CommunityPost, uuid.UUID(bob_post_id))
        assert bob_post is not None and bob_post.status == "published"

    # 广场上仍可见已关闭帖，但作者匿名化且不暴露联系方式
    detail = bob.api("GET", f"/v1/community/posts/{published_id}", school_id=school_id)
    assert detail.status_code == 200, detail.text
    post_body = detail.json()
    assert post_body["status"] == "closed"
    assert post_body["author"]["nickname"] == "已注销用户"
    assert "college" not in post_body["author"]
    assert "contact" not in post_body

    listing = bob.api("GET", "/v1/community/posts", school_id=school_id)
    assert listing.status_code == 200, listing.text
    listed = {item["id"]: item for item in listing.json()["items"]}
    assert listed[published_id]["author"]["nickname"] == "已注销用户"
    assert pending_id not in listed and rejected_id not in listed


def test_deleted_account_email_can_register_new_account(
    client: TestClient, make_device, caplog
) -> None:
    email = "leaver@example.com"
    alice = make_device()
    old_user_id = _user_id(client, alice)
    response = client.post(
        "/v1/auth/email/code",
        headers=alice.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    assert response.status_code == 202, response.text
    code = extract_email_code(caplog, email)
    verified = client.post(
        "/v1/auth/email/verify",
        headers=alice.headers,
        json={"email": email, "code": code, "purpose": "bind_email"},
    )
    assert verified.status_code == 200, verified.text

    deleted = alice.api(
        "POST", "/v1/privacy/delete", json_body={"confirm": True}, idem=True
    )
    assert deleted.status_code == 202, deleted.text
    with Session(engine) as session:
        old_user = session.get(AppUser, uuid.UUID(old_user_id))
        assert old_user is not None and old_user.status == "deleted"
        assert old_user.email_hash is None
        identities = session.exec(
            select(UserIdentity).where(UserIdentity.user_id == uuid.UUID(old_user_id))
        ).all()
        assert identities == []

    newcomer = make_device()
    code_response = client.post(
        "/v1/auth/email/code",
        headers=newcomer.headers,
        json={"email": email, "purpose": "login"},
    )
    assert code_response.status_code == 202, code_response.text
    login_code = extract_email_code(caplog, email)
    login = client.post(
        "/v1/auth/email/verify",
        headers=newcomer.headers,
        json={"email": email, "code": login_code, "purpose": "login"},
    )
    assert login.status_code == 200, login.text
    payload = login.json()
    assert payload["userId"] != old_user_id
    assert payload["emailMasked"] == "l***@example.com"
    assert payload["tokens"]["accessToken"]
    with Session(engine) as session:
        old_user = session.get(AppUser, uuid.UUID(old_user_id))
        assert old_user is not None and old_user.status == "deleted"


def test_purge_due_hard_deletes_residuals(
    client: TestClient, make_device, demo_school, capsys
) -> None:
    school_id = demo_school["id"]
    alice = make_device()
    alice_id = _user_id(client, alice)
    _grant_summary_consent(alice)
    _attest_binding(alice, school_id)
    post_id = _post_id(alice, school_id, title="注销后保留至到期的帖子", contact="13900139000")
    approve_post(client, school_id, post_id)
    _post_id(alice, school_id, title="待审立即删除")
    export = alice.api("POST", "/v1/privacy/export", idem=True)
    assert export.status_code == 201, export.text

    deleted = alice.api(
        "POST", "/v1/privacy/delete", json_body={"confirm": True}, idem=True
    )
    assert deleted.status_code == 202, deleted.text
    request_id = uuid.UUID(deleted.json()["requestId"])
    future_iso = (datetime.now(UTC) + timedelta(days=31)).isoformat()

    with Session(engine) as session:
        assert purge_due(session, now=datetime.now(UTC))["purged"] == 0
        dry = purge_due(session, now=datetime.now(UTC) + timedelta(days=31), dry_run=True)
        assert dry["due"] == 1 and dry["purged"] == 0
        row = session.get(PrivacyDeleteRequest, request_id)
        assert row is not None and row.status == "processing"
        assert session.get(Device, uuid.UUID(alice.device_id)) is not None

    # CLI --dry-run 仅预览
    assert purge_main(["--now", future_iso, "--dry-run"]) == 0
    printed = capsys.readouterr().out
    assert '"dryRun": true' in printed and '"due": 1' in printed

    with Session(engine) as session:
        summary = purge_due(session, now=datetime.now(UTC) + timedelta(days=31))
        assert summary["purged"] == 1
        row = session.get(PrivacyDeleteRequest, request_id)
        assert row is not None and row.status == "completed" and row.completed_at is not None
        user_id = uuid.UUID(alice_id)
        assert session.get(Device, uuid.UUID(alice.device_id)) is None
        assert session.exec(select(AuthSession).where(AuthSession.user_id == user_id)).all() == []
        assert session.exec(select(ConsentRecord).where(ConsentRecord.user_id == user_id)).all() == []
        assert session.get(CommunityUserProfile, user_id) is None
        assert session.exec(select(CommunityPost).where(CommunityPost.author_id == user_id)).all() == []
        assert session.exec(select(PrivacyExportRequest).where(PrivacyExportRequest.user_id == user_id)).all() == []
        tombstone = session.get(AppUser, user_id)
        assert tombstone is not None and tombstone.status == "deleted"
        assert tombstone.email_hash is None and tombstone.email_masked is None
        purge_audits = session.exec(
            select(AuditLog).where(AuditLog.action == "privacy.purge")
        ).all()
        assert len(purge_audits) == 1
        assert purge_audits[0].actor_type == "system"
        # 可重复执行（幂等）
        assert purge_due(session, now=datetime.now(UTC) + timedelta(days=32))["due"] == 0
