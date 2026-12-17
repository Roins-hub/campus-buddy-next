"""测试辅助：设备注册/签名/换令牌、邮箱验证码提取、Problem 信封断言。"""

from __future__ import annotations

import base64
import re
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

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
