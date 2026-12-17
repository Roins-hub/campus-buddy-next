"""P1-E 发布硬化：/readyz 就绪探针与 /metrics Prometheus 指标。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem

from app.api import health
from app.core import metrics
from app.core.config import settings


def test_readyz_ok_and_degraded(client: TestClient, monkeypatch) -> None:
    ok = client.get("/readyz")
    assert ok.status_code == 200, ok.text
    assert ok.json() == {"status": "ok", "checks": {"database": "ok"}}

    class BrokenEngine:
        def connect(self):
            raise RuntimeError("database down: secret-host internal details")

    monkeypatch.setattr(health, "engine", BrokenEngine())
    failed = client.get("/readyz")
    assert failed.status_code == 503, failed.text
    assert failed.json() == {"status": "degraded", "checks": {"database": "error"}}
    assert "secret-host" not in failed.text


def test_metrics_exposes_http_and_update_counters(
    client: TestClient, device: DeviceClient, monkeypatch
) -> None:
    metrics.reset_metrics()
    # 触发一次健康检查与一次更新检查（无发布）
    assert client.get("/healthz").status_code == 200
    check = client.get(
        "/v1/releases/desktop",
        params={"platform": "win32", "arch": "x64", "currentVersion": "0.1.0"},
        headers=device.headers,
    )
    assert check.status_code == 200

    response = client.get("/metrics")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/plain")
    text = response.text
    assert "campus_cp_build_info{" in text
    assert 'campus_cp_http_requests_total{method="GET",route="/healthz",status="200"}' in text
    assert "campus_cp_http_request_duration_seconds_sum{" in text
    assert 'campus_cp_update_checks_total{result="none"}' in text
    assert "campus_cp_http_requests_total{method=\"GET\",route=\"/metrics\"" not in text


def test_metrics_token_and_environment_gate(client: TestClient, monkeypatch) -> None:
    # 配置令牌后必须 Bearer 匹配
    monkeypatch.setattr(settings, "metrics_token", "metrics-secret-token")
    assert_problem(client.get("/metrics"), 401, "UNAUTHORIZED")
    assert_problem(
        client.get("/metrics", headers={"Authorization": "Bearer wrong-token"}),
        401,
        "UNAUTHORIZED",
    )
    ok = client.get("/metrics", headers={"Authorization": "Bearer metrics-secret-token"})
    assert ok.status_code == 200, ok.text
    assert "campus_cp_build_info" in ok.text

    # 未配置令牌时生产环境禁止访问（403）
    monkeypatch.setattr(settings, "metrics_token", "")
    monkeypatch.setattr(settings, "environment", "prod")
    assert_problem(client.get("/metrics"), 403, "FORBIDDEN")
    # /readyz 不受监控令牌限制
    assert client.get("/readyz").status_code == 200
