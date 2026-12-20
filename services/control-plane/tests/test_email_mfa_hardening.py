"""P1-N：SMTP 邮件通道、通知邮件 outbox、管理员密码找回/TOTP 两步验证与登录限流。"""

from __future__ import annotations

import re
import uuid
from typing import ClassVar

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem
from sqlmodel import Session, select

from app.admin_bootstrap import main as bootstrap_main
from app.core.config import settings
from app.core.crypto import decrypt_sensitive
from app.core.db import engine
from app.core.totp import totp_code, verify_totp
from app.domains.community import service as community_service
from app.domains.community.email_outbox import process_email_outbox_once
from app.domains.community.models import EmailOutbox
from app.domains.identity import email as email_module
from app.domains.identity.models import AppUser

_RESET_CODE_RE = re.compile(r"email_admin_reset email=\S+ code=(\d{6})")


class FakeSMTP:
    instances: ClassVar[list[FakeSMTP]] = []
    fail = False

    def __init__(self, host: str, port: int, timeout: float | None = None, context=None) -> None:
        self.host = host
        self.port = port
        self.timeout = timeout
        self.calls: list[object] = []
        self.messages: list[object] = []
        FakeSMTP.instances.append(self)

    def ehlo(self) -> None:
        self.calls.append("ehlo")

    def starttls(self, context=None) -> None:
        self.calls.append("starttls")

    def login(self, username: str, password: str) -> None:
        self.calls.append(("login", username, password))

    def send_message(self, message) -> None:
        if FakeSMTP.fail:
            raise RuntimeError("smtp down")
        self.calls.append("send_message")
        self.messages.append(message)

    def quit(self) -> None:
        self.calls.append("quit")

    def close(self) -> None:
        pass


def _idem() -> dict[str, str]:
    return {"Idempotency-Key": f"p1n-key-{uuid.uuid4()}"}


def _create_admin(
    client: TestClient,
    *,
    username: str,
    password: str = "Passw0rd!123",
    email: str | None = None,
) -> dict:
    payload: dict[str, object] = {
        "username": username,
        "password": password,
        "role": "platform_admin",
    }
    if email:
        payload["email"] = email
    response = client.post(
        "/v1/admin/admin-users", json=payload, headers={**ADMIN_HEADERS, **_idem()}
    )
    assert response.status_code == 201, response.text
    return response.json()


def _login(client: TestClient, username: str, password: str = "Passw0rd!123", **extra):
    return client.post(
        "/v1/admin/auth/login", json={"username": username, "password": password, **extra}
    )


def _extract_reset_code(caplog) -> str:
    matches = _RESET_CODE_RE.findall(caplog.text)
    assert matches, "未在日志中捕获到管理员密码重置验证码"
    return matches[-1]


# ---------------------------------------------------------------------------
# SMTP 邮件通道
# ---------------------------------------------------------------------------
def test_smtp_sends_email_code_and_stores_encrypted_email(
    client: TestClient, device: DeviceClient, monkeypatch, caplog
) -> None:
    FakeSMTP.instances = []
    FakeSMTP.fail = False
    monkeypatch.setattr(email_module.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(settings, "email_mode", "smtp")
    monkeypatch.setattr(settings, "smtp_host", "smtp.test.example")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(settings, "smtp_security", "starttls")
    monkeypatch.setattr(settings, "smtp_username", "mailer")
    monkeypatch.setattr(settings, "smtp_password", "mail-secret")
    monkeypatch.setattr(settings, "smtp_from", "noreply@test.example")

    email = "smtp-user@example.com"
    response = client.post(
        "/v1/auth/email/code",
        headers=device.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    assert response.status_code == 202, response.text
    # 响应不回传验证码，也不泄露邮件服务细节
    assert "code" not in response.json()
    assert len(FakeSMTP.instances) == 1
    smtp = FakeSMTP.instances[0]
    assert smtp.host == "smtp.test.example" and smtp.port == 587
    assert "starttls" in smtp.calls
    assert ("login", "mailer", "mail-secret") in smtp.calls
    assert len(smtp.messages) == 1
    message = smtp.messages[0]
    assert message["To"] == email
    assert message["From"] == "noreply@test.example"
    assert "绑定邮箱验证码" in message["Subject"]
    body = message.get_content()
    match = re.search(r"(\d{6})", body)
    assert match, body
    code = match.group(1)

    verified = client.post(
        "/v1/auth/email/verify",
        headers=device.headers,
        json={"email": email, "code": code, "purpose": "bind_email"},
    )
    assert verified.status_code == 200, verified.text

    # 绑定后邮箱密文可解密回原邮箱，且数据库不存明文
    with Session(engine) as session:
        user = session.exec(select(AppUser).where(AppUser.email_masked == "s***@example.com")).first()
        assert user is not None
        assert user.email_encrypted and user.email_encrypted.startswith("v1:")
        assert email not in user.email_encrypted
        assert decrypt_sensitive(user.email_encrypted) == email


def test_smtp_failure_returns_503_and_rolls_back_code(
    client: TestClient, device: DeviceClient, monkeypatch
) -> None:
    FakeSMTP.instances = []
    FakeSMTP.fail = True
    monkeypatch.setattr(email_module.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(settings, "email_mode", "smtp")
    monkeypatch.setattr(settings, "smtp_host", "smtp.test.example")
    monkeypatch.setattr(settings, "smtp_username", "")

    response = client.post(
        "/v1/auth/email/code",
        headers=device.headers,
        json={"email": "fail-user@example.com", "purpose": "login"},
    )
    assert_problem(response, 503, "UPSTREAM_DOWN")
    from app.domains.identity.models import EmailCode

    with Session(engine) as session:
        assert session.exec(select(EmailCode)).all() == []


def test_console_email_in_prod_is_rejected(client: TestClient, device: DeviceClient, monkeypatch) -> None:
    monkeypatch.setattr(settings, "email_mode", "console")
    monkeypatch.setattr(settings, "environment", "prod")
    response = client.post(
        "/v1/auth/email/code",
        headers=device.headers,
        json={"email": "prod-console@example.com", "purpose": "bind_email"},
    )
    assert_problem(response, 500, "INTERNAL")


# ---------------------------------------------------------------------------
# 通知邮件 outbox
# ---------------------------------------------------------------------------
def test_notification_email_outbox_delivery_retry_and_cancel(
    client: TestClient, make_device, monkeypatch
) -> None:
    receiver = make_device()
    receiver_user_id = client.get("/v1/auth/me", headers=receiver.headers).json()["userId"]
    unbound = make_device()
    unbound_user_id = client.get("/v1/auth/me", headers=unbound.headers).json()["userId"]

    monkeypatch.setattr(settings, "email_mode", "smtp")
    monkeypatch.setattr(settings, "smtp_host", "smtp.test.example")
    monkeypatch.setattr(settings, "email_notifications_enabled", True)
    monkeypatch.setattr(settings, "email_outbox_max_attempts", 2)

    # 未绑定邮箱用户：outbox 行最终标记 canceled
    with Session(engine) as session:
        community_service.notify(
            session,
            user_id=uuid.UUID(unbound_user_id),
            type_="test",
            title="未绑定邮箱通知",
            body="仅站内可见",
        )
        session.commit()

    # 绑定邮箱用户（写入密文）
    with Session(engine) as session:
        user = session.get(AppUser, uuid.UUID(receiver_user_id))
        assert user is not None
        from app.core.crypto import encrypt_sensitive

        user.email_hash = "h" * 64
        user.email_masked = "r***@example.com"
        user.email_encrypted = encrypt_sensitive("receiver@example.com")
        session.add(user)
        community_service.notify(
            session,
            user_id=user.id,
            type_="application",
            title="有人报名了你的搭子帖",
            body="请打开应用查看报名详情",
            link="/community/posts/abc",
        )
        session.commit()

    sent_calls: list[dict[str, str]] = []

    def fake_sender(*, to: str, subject: str, body: str) -> None:
        sent_calls.append({"to": to, "subject": subject, "body": body})

    with Session(engine) as session:
        summary = process_email_outbox_once(session, sender=fake_sender)
    assert summary == {"processed": 2, "sent": 1, "failed": 0, "canceled": 1, "retrying": 0}
    assert len(sent_calls) == 1
    assert sent_calls[0]["to"] == "receiver@example.com"
    assert "有人报名了你的搭子帖" in sent_calls[0]["subject"]
    assert "此邮件由系统自动发送" in sent_calls[0]["body"]

    # 发送失败重试：第一次 pending，第二次达到上限置 failed
    with Session(engine) as session:
        community_service.notify(
            session,
            user_id=uuid.UUID(receiver_user_id),
            type_="application",
            title="重试通知",
            body="重试内容",
        )
        session.commit()

    def failing_sender(*, to: str, subject: str, body: str) -> None:
        raise RuntimeError("smtp down")

    with Session(engine) as session:
        first = process_email_outbox_once(session, sender=failing_sender)
    assert first["retrying"] == 1 and first["failed"] == 0
    with Session(engine) as session:
        second = process_email_outbox_once(session, sender=failing_sender)
    assert second["failed"] == 1 and second["retrying"] == 0
    with Session(engine) as session:
        row = session.exec(
            select(EmailOutbox).where(EmailOutbox.subject.like("%重试通知%"))
        ).first()
        assert row is not None and row.status == "failed" and row.attempts == 2


def test_account_delete_clears_encrypted_email_and_outbox(
    client: TestClient, device: DeviceClient, caplog
) -> None:
    email = "delete-me@example.com"
    client.post(
        "/v1/auth/email/code",
        headers=device.headers,
        json={"email": email, "purpose": "bind_email"},
    )
    code = re.findall(r"email_code email=\S+ purpose=\w+ code=(\d{6})", caplog.text)[-1]
    assert (
        client.post(
            "/v1/auth/email/verify",
            headers=device.headers,
            json={"email": email, "code": code, "purpose": "bind_email"},
        ).status_code
        == 200
    )
    user_id = client.get("/v1/auth/me", headers=device.headers).json()["userId"]
    with Session(engine) as session:
        session.add(
            EmailOutbox(
                user_id=uuid.UUID(user_id),
                subject="待发通知",
                body="内容",
                status="pending",
            )
        )
        session.commit()

    deleted = device.api(
        "POST", "/v1/privacy/delete", json_body={"confirm": True}, idem=True
    )
    assert deleted.status_code == 202, deleted.text
    with Session(engine) as session:
        user = session.get(AppUser, uuid.UUID(user_id))
        assert user is not None
        assert user.email_encrypted is None and user.email_hash is None
        assert session.exec(select(EmailOutbox).where(EmailOutbox.user_id == user.id)).all() == []


# ---------------------------------------------------------------------------
# 管理员登录限流与密码找回
# ---------------------------------------------------------------------------
def test_admin_login_rate_limit_locks_username(client: TestClient) -> None:
    _create_admin(client, username="lockme")
    for _ in range(settings.admin_login_max_failures):
        assert _login(client, "lockme", "wrong-password").status_code == 401
    locked = _login(client, "lockme", "Passw0rd!123")
    assert_problem(locked, 429, "RATE_LIMITED_API")
    assert int(locked.headers["Retry-After"]) >= 1


def test_admin_password_forgot_and_reset(client: TestClient, caplog) -> None:
    _create_admin(client, username="resetme", email="resetme@example.com")
    token = _login(client, "resetme").json()["token"]

    # 未知账号也返回同一提示（防枚举）
    unknown = client.post("/v1/admin/auth/password/forgot", json={"username": "nobody"})
    assert unknown.status_code == 202
    forgot = client.post("/v1/admin/auth/password/forgot", json={"username": "resetme"})
    assert forgot.status_code == 202
    assert forgot.json()["message"] == unknown.json()["message"]
    code = _extract_reset_code(caplog)

    # 同账号 60 秒冷却
    again = client.post("/v1/admin/auth/password/forgot", json={"username": "resetme"})
    assert_problem(again, 429, "RATE_LIMITED_API")

    wrong = client.post(
        "/v1/admin/auth/password/reset",
        json={"username": "resetme", "code": "000000" if code != "000000" else "111111", "newPassword": "NewPassw0rd!456"},
    )
    assert_problem(wrong, 400, "BAD_REQUEST")

    reset = client.post(
        "/v1/admin/auth/password/reset",
        json={"username": "resetme", "code": code, "newPassword": "NewPassw0rd!456"},
    )
    assert reset.status_code == 200, reset.text
    # 旧密码失效、旧会话被撤销、新密码可登录
    assert _login(client, "resetme").status_code == 401
    assert_problem(
        client.get("/v1/admin/auth/me", headers={"Authorization": f"Bearer {token}"}),
        401,
        "UNAUTHORIZED",
    )
    assert _login(client, "resetme", "NewPassw0rd!456").status_code == 200


# ---------------------------------------------------------------------------
# 管理员 TOTP 两步验证
# ---------------------------------------------------------------------------
def test_totp_rfc6238_vector() -> None:
    # RFC 6238 附录 B：密钥 "12345678901234567890"（base32），T=59 时 8 位 94287082 → 6 位 287082
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    assert totp_code(secret, for_time=59) == "287082"
    assert verify_totp(secret, "287082", for_time=59)
    assert not verify_totp(secret, "000000", for_time=59)


def test_admin_mfa_setup_login_disable_and_cli_reset(client: TestClient) -> None:
    created = _create_admin(client, username="mfauser", email="mfa@example.com")
    assert created["mfaEnabled"] is False
    assert created["emailMasked"] == "m***@example.com"
    assert "email" not in created
    token = _login(client, "mfauser").json()["token"]
    bearer = {"Authorization": f"Bearer {token}"}

    # 破窗令牌不可管理 MFA
    assert_problem(
        client.post("/v1/admin/auth/mfa/setup", json={"password": "Passw0rd!123"}, headers=ADMIN_HEADERS),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.post("/v1/admin/auth/mfa/setup", json={"password": "bad"}, headers=bearer),
        401,
        "UNAUTHORIZED",
    )
    setup = client.post("/v1/admin/auth/mfa/setup", json={"password": "Passw0rd!123"}, headers=bearer)
    assert setup.status_code == 200, setup.text
    setup_body = setup.json()
    secret = setup_body["secret"]
    assert setup_body["otpauthUri"].startswith("otpauth://totp/")
    assert "secret=" in setup_body["otpauthUri"]

    # 未启用前仍可用密码登录
    assert _login(client, "mfauser").status_code == 200

    assert_problem(
        client.post("/v1/admin/auth/mfa/enable", json={"code": "000000"}, headers=bearer),
        400,
        "BAD_REQUEST",
    )
    enable = client.post(
        "/v1/admin/auth/mfa/enable", json={"code": totp_code(secret)}, headers=bearer
    )
    assert enable.status_code == 200 and enable.json() == {"enabled": True}
    assert client.get("/v1/admin/auth/me", headers=bearer).json()["mfaEnabled"] is True

    # 启用后登录：缺动态码返回 401 + details.mfaRequired；错误动态码 401；正确动态码 200
    missing = _login(client, "mfauser")
    assert_problem(missing, 401, "UNAUTHORIZED")
    assert missing.json()["details"]["mfaRequired"] is True
    assert_problem(_login(client, "mfauser", totp_code="000000"), 401, "UNAUTHORIZED")
    ok_login = _login(client, "mfauser", totp_code=totp_code(secret))
    assert ok_login.status_code == 200, ok_login.text
    assert ok_login.json()["admin"]["mfaEnabled"] is True

    # 关闭 MFA：需密码 + 动态码
    assert_problem(
        client.post(
            "/v1/admin/auth/mfa/disable",
            json={"password": "bad", "code": totp_code(secret)},
            headers=bearer,
        ),
        401,
        "UNAUTHORIZED",
    )
    disable = client.post(
        "/v1/admin/auth/mfa/disable",
        json={"password": "Passw0rd!123", "code": totp_code(secret)},
        headers=bearer,
    )
    assert disable.status_code == 200 and disable.json() == {"enabled": False}
    assert _login(client, "mfauser").status_code == 200

    # 重新启用后，用运维 CLI --disable-mfa 强制关闭（丢失认证器场景）
    setup2 = client.post("/v1/admin/auth/mfa/setup", json={"password": "Passw0rd!123"}, headers=bearer)
    secret2 = setup2.json()["secret"]
    assert (
        client.post(
            "/v1/admin/auth/mfa/enable", json={"code": totp_code(secret2)}, headers=bearer
        ).status_code
        == 200
    )
    assert _login(client, "mfauser").status_code == 401
    bootstrap_main(["--username", "mfauser", "--disable-mfa"])
    assert _login(client, "mfauser").status_code == 200


# ---------------------------------------------------------------------------
# 邮箱验证码 / 设备注册限流
# ---------------------------------------------------------------------------
def test_email_code_hourly_limit_per_email(
    client: TestClient, make_device, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "email_code_hourly_limit_per_email", 2)
    device = make_device()
    payload = {"email": "limit@example.com", "purpose": "bind_email"}
    assert client.post("/v1/auth/email/code", headers=device.headers, json=payload).status_code == 202
    assert client.post("/v1/auth/email/code", headers=device.headers, json=payload).status_code == 202
    third = client.post("/v1/auth/email/code", headers=device.headers, json=payload)
    assert_problem(third, 429, "RATE_LIMITED_API")


def test_email_verify_failures_lock(
    client: TestClient, device: DeviceClient, monkeypatch, caplog
) -> None:
    monkeypatch.setattr(settings, "email_verify_max_failures", 2)
    email = "lock-verify@example.com"
    assert (
        client.post(
            "/v1/auth/email/code",
            headers=device.headers,
            json={"email": email, "purpose": "bind_email"},
        ).status_code
        == 202
    )
    code = re.findall(r"email_code email=\S+ purpose=\w+ code=(\d{6})", caplog.text)[-1]
    wrong_code = "000000" if code != "000000" else "111111"
    for _ in range(2):
        wrong = client.post(
            "/v1/auth/email/verify",
            headers=device.headers,
            json={"email": email, "code": wrong_code, "purpose": "bind_email"},
        )
        assert_problem(wrong, 400, "BAD_REQUEST")
    locked = client.post(
        "/v1/auth/email/verify",
        headers=device.headers,
        json={"email": email, "code": code, "purpose": "bind_email"},
    )
    assert_problem(locked, 429, "RATE_LIMITED_API")


def test_device_register_rate_limit_per_ip(
    client: TestClient, device: DeviceClient, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "device_register_hourly_limit_per_ip", 1)
    newcomer = DeviceClient(client, register=False)
    response = client.post(
        "/v1/auth/device/register",
        json={
            "publicKey": newcomer.public_key_b64,
            "platform": "win32",
            "arch": "x64",
            "appVersion": "0.1.0",
            "deviceName": "second-device",
        },
    )
    assert_problem(response, 429, "RATE_LIMITED_API")
