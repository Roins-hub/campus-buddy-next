"""设备优先账号、挑战签名、令牌轮换与撤销。"""

from __future__ import annotations

import base64

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem


def _new_public_key() -> tuple[Ed25519PrivateKey, str]:
    private_key = Ed25519PrivateKey.generate()
    raw = private_key.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )
    return private_key, base64.b64encode(raw).decode("ascii")


def test_register_rejects_invalid_public_key(client: TestClient) -> None:
    response = client.post(
        "/v1/auth/device/register",
        json={
            "publicKey": "!" * 40,
            "platform": "win32",
            "arch": "x64",
            "appVersion": "0.1.0",
        },
    )
    assert_problem(response, 400, "BAD_REQUEST")


def test_register_duplicate_public_key_conflict(client: TestClient) -> None:
    _, public_key = _new_public_key()
    payload = {
        "publicKey": public_key,
        "platform": "win32",
        "arch": "x64",
        "appVersion": "0.1.0",
    }
    first = client.post("/v1/auth/device/register", json=payload)
    assert first.status_code == 201
    second = client.post("/v1/auth/device/register", json=payload)
    assert_problem(second, 409, "CONFLICT")


def test_register_validation_error_uses_problem_envelope(client: TestClient) -> None:
    response = client.post("/v1/auth/device/register", json={"platform": "win32"})
    body = assert_problem(response, 422, "VALIDATION_FAILED")
    assert body["details"]["errors"]


def test_device_token_requires_valid_signature_and_single_use_challenge(client: TestClient) -> None:
    private_key, public_key = _new_public_key()
    registered = client.post(
        "/v1/auth/device/register",
        json={"publicKey": public_key, "platform": "win32", "arch": "x64", "appVersion": "0.1.0"},
    )
    assert registered.status_code == 201
    device_id = registered.json()["deviceId"]

    challenge = client.post("/v1/auth/device/challenge", json={"deviceId": device_id}).json()["challenge"]

    wrong_signature = base64.b64encode(private_key.sign(b"other-message")).decode()
    failed = client.post(
        "/v1/auth/device/token",
        json={"deviceId": device_id, "challenge": challenge, "signature": wrong_signature},
    )
    # 错误签名不应消耗挑战
    assert_problem(failed, 401, "UNAUTHORIZED")

    signature = base64.b64encode(private_key.sign(challenge.encode("utf-8"))).decode()
    ok = client.post(
        "/v1/auth/device/token",
        json={"deviceId": device_id, "challenge": challenge, "signature": signature},
    )
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["tokenType"] == "Bearer"
    assert body["expiresIn"] > 0

    reused = client.post(
        "/v1/auth/device/token",
        json={"deviceId": device_id, "challenge": challenge, "signature": signature},
    )
    assert_problem(reused, 401, "UNAUTHORIZED")


def test_challenge_unknown_device_returns_404(client: TestClient) -> None:
    response = client.post(
        "/v1/auth/device/challenge", json={"deviceId": "00000000-0000-0000-0000-000000000000"}
    )
    assert_problem(response, 404, "NOT_FOUND")


def test_me_requires_auth_and_returns_device_account(client: TestClient) -> None:
    no_auth = client.get("/v1/auth/me")
    assert_problem(no_auth, 401, "UNAUTHORIZED")

    device = DeviceClient(client)
    me = client.get("/v1/auth/me", headers=device.headers)
    assert me.status_code == 200
    assert me.json()["userId"]


def test_refresh_rotates_token_and_invalidates_old_one(client: TestClient) -> None:
    device = DeviceClient(client)
    canonical = f"refresh:{device.device_id}:{device.refresh_token}"
    refreshed = client.post(
        "/v1/auth/refresh",
        json={
            "deviceId": device.device_id,
            "refreshToken": device.refresh_token,
            "signature": device.sign(canonical),
        },
    )
    assert refreshed.status_code == 200, refreshed.text
    new_tokens = refreshed.json()
    assert new_tokens["refreshToken"] != device.refresh_token
    assert client.get("/v1/auth/me", headers={"Authorization": f"Bearer {new_tokens['accessToken']}"}).status_code == 200

    old_refresh = client.post(
        "/v1/auth/refresh",
        json={
            "deviceId": device.device_id,
            "refreshToken": device.refresh_token,
            "signature": device.sign(canonical),
        },
    )
    assert_problem(old_refresh, 401, "UNAUTHORIZED")


def test_refresh_rejects_bad_device_signature(client: TestClient) -> None:
    device = DeviceClient(client)
    bad = client.post(
        "/v1/auth/refresh",
        json={
            "deviceId": device.device_id,
            "refreshToken": device.refresh_token,
            "signature": base64.b64encode(b"x" * 64).decode(),
        },
    )
    assert_problem(bad, 401, "UNAUTHORIZED")


def test_logout_revokes_session_immediately(client: TestClient) -> None:
    device = DeviceClient(client)
    logout = client.post("/v1/auth/logout", headers=device.headers)
    assert logout.status_code == 204
    assert_problem(client.get("/v1/auth/me", headers=device.headers), 401, "UNAUTHORIZED")
    canonical = f"refresh:{device.device_id}:{device.refresh_token}"
    assert_problem(
        client.post(
            "/v1/auth/refresh",
            json={
                "deviceId": device.device_id,
                "refreshToken": device.refresh_token,
                "signature": device.sign(canonical),
            },
        ),
        401,
        "UNAUTHORIZED",
    )
