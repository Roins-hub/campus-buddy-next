"""测试辅助：设备注册/签名/换令牌、邮箱验证码提取、Problem 信封断言。"""

from __future__ import annotations

import base64
import re
import uuid
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

ADMIN_TOKEN = "test-admin-token-0123456789"
ADMIN_HEADERS = {"Authorization": f"Bearer {ADMIN_TOKEN}"}

_EMAIL_CODE_RE = re.compile(r"email_code email=\S+ purpose=\w+ code=(\d{6})")


class DeviceClient:
    """一个持有 Ed25519 私钥并完成设备注册 + 签挑战换令牌的测试设备。"""

    def __init__(self, client: TestClient, *, register: bool = True) -> None:
        self.client = client
        self.private_key = Ed25519PrivateKey.generate()
        public_raw = self.private_key.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
        self.public_key_b64 = base64.b64encode(public_raw).decode("ascii")
        self.device_id: str = ""
        self.access_token: str = ""
        self.refresh_token: str = ""
        if register:
            self.register()

    def sign(self, message: str) -> str:
        return base64.b64encode(self.private_key.sign(message.encode("utf-8"))).decode("ascii")

    def register(self) -> None:
        response = self.client.post(
            "/v1/auth/device/register",
            json={
                "publicKey": self.public_key_b64,
                "platform": "win32",
                "arch": "x64",
                "appVersion": "0.1.0",
                "deviceName": "pytest-device",
            },
        )
        assert response.status_code == 201, response.text
        self.device_id = response.json()["deviceId"]
        assert self.login_with_challenge() == 200

    def login_with_challenge(self) -> int:
        challenge_response = self.client.post(
            "/v1/auth/device/challenge", json={"deviceId": self.device_id}
        )
        assert challenge_response.status_code == 200, challenge_response.text
        challenge = challenge_response.json()["challenge"]
        token_response = self.client.post(
            "/v1/auth/device/token",
            json={
                "deviceId": self.device_id,
                "challenge": challenge,
                "signature": self.sign(challenge),
            },
        )
        if token_response.status_code == 200:
            body = token_response.json()
            self.access_token = body["accessToken"]
            self.refresh_token = body["refreshToken"]
        return token_response.status_code

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.access_token}"}

    def api(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        school_id: str | None = None,
        idem: bool = False,
        headers: dict[str, str] | None = None,
    ) -> Any:
        """带认证（可选 X-School-Id 与自动 Idempotency-Key）调用控制面接口。"""
        merged = dict(self.headers)
        if school_id is not None:
            merged["X-School-Id"] = school_id
        if idem:
            merged["Idempotency-Key"] = f"test-key-{uuid.uuid4()}"
        if headers:
            merged.update(headers)
        return self.client.request(method, path, json=json_body, headers=merged)


def extract_email_code(caplog: Any, email: str) -> str:
    matches = _EMAIL_CODE_RE.findall(caplog.text)
    assert matches, f"未在日志中捕获到 {email} 的验证码"
    return matches[-1]


def assert_problem(response: Any, status_code: int, kind: str) -> dict[str, Any]:
    assert response.status_code == status_code, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["kind"] == kind
    assert body["code"] == kind
    assert isinstance(body["message"], str) and body["message"]
    assert isinstance(body["retryable"], bool)
    assert isinstance(body["traceId"], str) and body["traceId"]
    return body


# ---------------------------------------------------------------------------
# P1-C 社区测试辅助
# ---------------------------------------------------------------------------
def future_iso(hours: int = 24) -> str:
    from datetime import UTC, datetime, timedelta

    return (datetime.now(UTC) + timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def post_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "type": "study",
        "title": "图书馆复习搭子",
        "body": "周五晚上在图书馆三楼一起复习高数，欢迎同学加入。",
        "tags": ["高数", "复习"],
        "startsAt": future_iso(24),
        "location": "主校区图书馆 3 楼",
        "campusId": "main",
        "capacity": 3,
        "contact": "13800138000",
        "contactPolicy": "on_accept",
    }
    payload.update(overrides)
    return payload


def create_pending_post(
    device: DeviceClient, school_id: str, **overrides: Any
) -> dict[str, Any]:
    response = device.api(
        "POST",
        "/v1/community/posts",
        json_body=post_payload(**overrides),
        school_id=school_id,
        idem=True,
    )
    assert response.status_code == 201, response.text
    return response.json()


def admin_decide(
    client: Any,
    item_id: str,
    decision: str,
    reason: str = "处理",
    note: str | None = None,
) -> Any:
    payload: dict[str, Any] = {"decision": decision, "reason": reason}
    if note is not None:
        payload["note"] = note
    return client.post(
        f"/v1/admin/moderation/{item_id}/decision",
        json=payload,
        headers={**ADMIN_HEADERS, "Idempotency-Key": f"admin-key-{uuid.uuid4()}"},
    )


def moderation_item_for(
    client: Any,
    *,
    target_type: str,
    target_id: str,
    school_id: str | None = None,
    status: str = "pending",
) -> dict[str, Any]:
    params: dict[str, Any] = {"targetType": target_type, "status": status, "limit": 100}
    if school_id:
        params["schoolId"] = school_id
    response = client.get("/v1/admin/moderation/queue", params=params, headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    for item in response.json()["items"]:
        if item["targetId"] == target_id:
            return item
    raise AssertionError(f"未找到 {target_type}:{target_id}（status={status}）的审核项")


def moderation_item_for_post(
    client: Any, school_id: str, post_id: str, status: str = "pending"
) -> dict[str, Any]:
    return moderation_item_for(
        client, target_type="post", target_id=post_id, school_id=school_id, status=status
    )


def approve_post(client: Any, school_id: str, post_id: str, reason: str = "内容符合规范") -> dict[str, Any]:
    item = moderation_item_for_post(client, school_id, post_id)
    response = admin_decide(client, item["id"], "approve", reason)
    assert response.status_code == 200, response.text
    return response.json()
