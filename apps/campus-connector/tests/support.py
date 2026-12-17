"""M2 测试辅助：匿名化 fixture 运行时、绑定流程与断言。"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from pathlib import Path

from campus_connector.audit import AuditLog
from campus_connector.http_client import FixtureRoute, FixtureTransport, load_fixture_routes
from campus_connector.profile import SchoolProfile, load_profile
from campus_connector.ratelimit import RateLimiter
from campus_connector.runtime import ConnectorRuntime
from campus_connector.vault import InMemorySecretStore

REPO_ROOT = Path(__file__).resolve().parents[3]
PROFILE_PATH = REPO_ROOT / "packages/contracts/school-profile/examples/example-univ.profile.yaml"
FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures" / "example-univ"
FIXED_TODAY = date(2026, 12, 17)

TEST_USERNAME = "20230134"
TEST_PASSWORD = "MyPassw0rd!Fixture"
TEST_CAPTCHA = "7+3"
MASKED_ACCOUNT = "20****34"
SECRET_KEY = "example-univ:example-univ-jwglxt_v9:credentials"
FIXTURE_COOKIE_VALUE = "fixture-session-value"


@dataclass
class RuntimeBundle:
    runtime: ConnectorRuntime
    transport: FixtureTransport
    store: InMemorySecretStore
    audit: AuditLog


def load_test_profile() -> SchoolProfile:
    return load_profile(PROFILE_PATH)


def load_test_routes() -> list[FixtureRoute]:
    return load_fixture_routes(FIXTURE_DIR)


def make_bundle(routes: list[FixtureRoute] | None = None) -> RuntimeBundle:
    transport = FixtureTransport(list(routes) if routes is not None else load_test_routes())
    store = InMemorySecretStore()
    audit = AuditLog()
    runtime = ConnectorRuntime(
        profile=load_test_profile(),
        transport=transport,
        secret_store=store,
        audit=audit,
        rate_limiter=RateLimiter(10_000),
        today_provider=lambda: FIXED_TODAY,
    )
    return RuntimeBundle(runtime=runtime, transport=transport, store=store, audit=audit)


def bind_direct(runtime: ConnectorRuntime) -> dict[str, object]:
    session = runtime.begin_binding()
    try:
        return runtime.complete_binding(
            session,
            username=TEST_USERNAME,
            password=TEST_PASSWORD,
            captcha=TEST_CAPTCHA,
        )
    finally:
        session.stop()


def route_for(routes: list[FixtureRoute], url_suffix: str) -> FixtureRoute:
    for route in routes:
        if route.method.upper() == "GET" and route.url.endswith(url_suffix):
            return route
    raise AssertionError(f"未找到路由: {url_suffix}")
