"""本机回环一次性绑定页：令牌、CSP、同源校验、凭据不回显、成功后关闭监听。"""

from __future__ import annotations

import time

import httpx
from support import (
    FIXTURE_COOKIE_VALUE,
    MASKED_ACCOUNT,
    SECRET_KEY,
    TEST_CAPTCHA,
    TEST_PASSWORD,
    TEST_USERNAME,
)


def test_binding_page_flow_and_security(runtime_factory) -> None:
    bundle = runtime_factory()
    runtime = bundle.runtime
    session = runtime.begin_binding()
    try:
        assert session.url.startswith(f"http://127.0.0.1:{session.port}/bind?t=")
        with httpx.Client(trust_env=False, timeout=5.0) as client:
            invalid = client.get(f"{session.origin}/bind?t=invalid-token")
            assert invalid.status_code == 403

            page = client.get(session.url)
            assert page.status_code == 200
            csp = page.headers.get("content-security-policy", "")
            assert "default-src 'self'" in csp
            # Chromium/Electron 在 no-referrer 下提交表单会发 Origin: null，导致同源校验误拒；必须保持 same-origin
            assert page.headers.get("referrer-policy") == "same-origin"
            assert "http://" not in page.text and "https://" not in page.text
            assert 'name="password"' in page.text and 'type="password"' in page.text
            assert 'href="/bind/bind.css"' in page.text
            bind_css = client.get(f"{session.origin}/bind/bind.css")
            assert bind_css.status_code == 200
            assert bind_css.headers.get("content-type", "").startswith("text/css")
            assert "--accent" in bind_css.text and "@media (prefers-color-scheme: dark)" in bind_css.text

            cross_origin = client.post(
                f"{session.origin}/bind/login",
                data={
                    "t": session.token,
                    "username": TEST_USERNAME,
                    "password": TEST_PASSWORD,
                    "captcha": TEST_CAPTCHA,
                },
                headers={"Origin": "http://evil.example.com"},
            )
            assert cross_origin.status_code == 403
            assert runtime.bound is False

            opaque_origin = client.post(
                f"{session.origin}/bind/login",
                data={
                    "t": session.token,
                    "username": TEST_USERNAME,
                    "password": TEST_PASSWORD,
                    "captcha": TEST_CAPTCHA,
                },
                headers={"Origin": "null"},
            )
            assert opaque_origin.status_code == 403
            assert runtime.bound is False

            missing_captcha = client.post(
                f"{session.origin}/bind/login",
                data={"t": session.token, "username": TEST_USERNAME, "password": TEST_PASSWORD},
                headers={"Origin": session.origin},
            )
            assert missing_captcha.status_code == 200
            assert "验证码" in missing_captcha.text
            assert session.token_valid()

            wrong = client.post(
                f"{session.origin}/bind/login",
                data={
                    "t": session.token,
                    "username": TEST_USERNAME,
                    "password": "wrong-password",
                    "captcha": TEST_CAPTCHA,
                },
                headers={"Origin": session.origin},
            )
            assert wrong.status_code == 200
            assert "学号或密码错误" in wrong.text
            assert "wrong-password" not in wrong.text
            assert TEST_PASSWORD not in wrong.text
            assert not session.token_valid()
            assert runtime.bound is False
            assert bundle.store.get_secret(SECRET_KEY) is None
            assert client.get(session.url).status_code == 403
    finally:
        session.stop()

    success = runtime.begin_binding()
    with httpx.Client(trust_env=False, timeout=5.0) as client:
        response = client.post(
            f"{success.origin}/bind/login",
            data={
                "t": success.token,
                "username": TEST_USERNAME,
                "password": TEST_PASSWORD,
                "captcha": TEST_CAPTCHA,
            },
            headers={"Origin": success.origin},
        )
        assert response.status_code == 200
        assert "绑定成功" in response.text
        assert MASKED_ACCOUNT in response.text
        body = response.text
        assert TEST_PASSWORD not in body
        assert TEST_USERNAME not in body
        assert FIXTURE_COOKIE_VALUE not in body
        assert success.completed.wait(2.0)
        assert runtime.bound is True
        assert runtime.masked_account == MASKED_ACCOUNT
        assert runtime.subject_ref and runtime.subject_ref.startswith("subj_")
        assert TEST_USERNAME not in runtime.subject_ref
        assert bundle.store.get_secret(SECRET_KEY) is not None
        assert len(runtime.cookie_jar) > 0

        # 绑定完成后监听应关闭（一次性）
        closed = False
        deadline = time.time() + 3.0
        while time.time() < deadline:
            try:
                client.get(success.url)
            except httpx.HTTPError:
                closed = True
                break
            time.sleep(0.05)
        assert closed
    success.stop()
