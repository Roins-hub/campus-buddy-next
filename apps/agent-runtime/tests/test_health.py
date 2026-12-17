from fastapi.testclient import TestClient

from campus_buddy_agent_runtime.main import app


def test_healthz() -> None:
    with TestClient(app) as client:
        response = client.get("/healthz")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "agent-runtime"


def test_runtime_info() -> None:
    with TestClient(app) as client:
        response = client.get("/v1/runtime")
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "campus-buddy-agent-runtime"
    assert body["engine"] == "single-agent"
    assert body["agents"] == ["campus-assistant"]
