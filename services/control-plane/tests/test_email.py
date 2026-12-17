"""邮箱可选绑定与跨设备登录（设备优先 + 邮箱验证码）。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem, extract_email_code


def test_bind_email_flow(client: TestClient, device: DeviceClient, caplog) -> None:
    email = "alice@example.com"
    response = client.post(
        "/v1/auth/email/code",
        headers=device.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    assert response.status_code == 202, response.text
    assert response.json()["expiresIn"] > 0
    code = extract_email_code(caplog, email)

    wrong = client.post(
        "/v1/auth/email/verify",
        headers=device.headers,
        json={"email": email, "code": "000000" if code != "000000" else "111111", "purpose": "bind_email"},
    )
    assert_problem(wrong, 400, "BAD_REQUEST")

    verified = client.post(
        "/v1/auth/email/verify",
        headers=device.headers,
        json={"email": email, "code": code, "purpose": "bind_email"},
    )
    assert verified.status_code == 200, verified.text
    body = verified.json()
    assert body["emailMasked"] == "a***@example.com"
    assert "tokens" not in body

    me = client.get("/v1/auth/me", headers=device.headers)
    assert me.json()["emailMasked"] == "a***@example.com"


def test_bind_email_conflict_when_bound_by_another_user(
    client: TestClient, make_device, caplog
) -> None:
    email = "bob@example.com"
    first = make_device()
    client.post(
        "/v1/auth/email/code",
        headers=first.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    code = extract_email_code(caplog, email)
    assert (
        client.post(
            "/v1/auth/email/verify",
            headers=first.headers,
            json={"email": email, "code": code, "purpose": "bind_email"},
        ).status_code
        == 200
    )

    second = make_device()
    conflict = client.post(
        "/v1/auth/email/code",
        headers=second.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    assert_problem(conflict, 409, "CONFLICT")


def test_email_login_switches_device_to_existing_account(
    client: TestClient, make_device, caplog
) -> None:
    email = "carol@example.com"
    owner = make_device()
    client.post(
        "/v1/auth/email/code",
        headers=owner.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    code = extract_email_code(caplog, email)
    bound = client.post(
        "/v1/auth/email/verify",
        headers=owner.headers,
        json={"email": email, "code": code, "purpose": "bind_email"},
    )
    assert bound.status_code == 200
    owner_user_id = bound.json()["userId"]

    # 新设备：匿名注册后通过邮箱登录切换到已有账号
    newcomer = make_device()
    newcomer_user_id = client.get("/v1/auth/me", headers=newcomer.headers).json()["userId"]
    assert newcomer_user_id != owner_user_id

    code_response = client.post(
        "/v1/auth/email/code",
        headers=newcomer.headers,
        json={"email": email, "purpose": "login"},
    )
    assert code_response.status_code == 202, code_response.text
    login_code = extract_email_code(caplog, email)

    verified = client.post(
        "/v1/auth/email/verify",
        headers=newcomer.headers,
        json={"email": email, "code": login_code, "purpose": "login"},
    )
    assert verified.status_code == 200, verified.text
    payload = verified.json()
    assert payload["userId"] == owner_user_id
    tokens = payload["tokens"]
    assert tokens["accessToken"] and tokens["refreshToken"]

    me = client.get("/v1/auth/me", headers={"Authorization": f"Bearer {tokens['accessToken']}"})
    assert me.status_code == 200
    assert me.json()["userId"] == owner_user_id
    assert me.json()["emailMasked"] == "c***@example.com"

    # 登录前的匿名会话立即失效
    assert_problem(client.get("/v1/auth/me", headers=newcomer.headers), 401, "UNAUTHORIZED")

    # 验证码一次性使用
    reused = client.post(
        "/v1/auth/email/verify",
        headers={"Authorization": f"Bearer {tokens['accessToken']}"},
        json={"email": email, "code": login_code, "purpose": "login"},
    )
    assert_problem(reused, 400, "BAD_REQUEST")


def test_email_code_requires_auth(client: TestClient) -> None:
    response = client.post(
        "/v1/auth/email/code", json={"email": "nobody@example.com", "purpose": "bind_email"}
    )
    assert_problem(response, 401, "UNAUTHORIZED")
