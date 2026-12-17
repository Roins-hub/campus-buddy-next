from __future__ import annotations

import logging
import os
import tempfile
from collections.abc import Generator

# 必须在导入 app 之前设置测试环境（settings 在导入时读取环境变量）
_TMP_DIR = tempfile.mkdtemp(prefix="campus-cp-tests-")
os.environ["CAMPUS_CP_DATABASE_URL"] = f"sqlite:///{_TMP_DIR}/test.db"
os.environ["CAMPUS_CP_ENVIRONMENT"] = "test"
os.environ["CAMPUS_CP_EMAIL_MODE"] = "console"
os.environ["CAMPUS_CP_EMAIL_CODE_COOLDOWN_SECONDS"] = "0"
os.environ["CAMPUS_CP_JWT_SECRET"] = "test-jwt-secret-0123456789-0123456789"
os.environ["CAMPUS_CP_EMAIL_HMAC_SECRET"] = "test-email-hmac-secret-0123456789-0123456789"
os.environ["CAMPUS_CP_ADMIN_TOKEN"] = "test-admin-token-0123456789"

import pytest
from fastapi.testclient import TestClient
from helpers import DeviceClient
from sqlmodel import Session, SQLModel

from app.core.db import engine
from app.domains.ai.ratelimit import reset_limiter
from app.domains.knowledge.sample_docs import seed_example_knowledge
from app.main import app
from app.seed import seed_demo_school


@pytest.fixture(autouse=True)
def reset_database() -> Generator[None, None, None]:
    SQLModel.metadata.drop_all(engine)
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        seed_demo_school(session)
        seed_example_knowledge(session)
    reset_limiter()
    yield


@pytest.fixture(autouse=True)
def capture_email_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="campus.email")


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def device(client: TestClient) -> DeviceClient:
    return DeviceClient(client)


@pytest.fixture
def make_device(client: TestClient):
    def _make() -> DeviceClient:
        return DeviceClient(client)

    return _make


@pytest.fixture
def demo_school(client: TestClient, device: DeviceClient) -> dict:
    response = client.get("/v1/schools", headers=device.headers)
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    return next(item for item in items if item["slug"] == "example-univ")
