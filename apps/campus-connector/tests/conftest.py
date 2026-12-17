from __future__ import annotations

import os
from collections.abc import Callable, Generator

import pytest
from support import RuntimeBundle, bind_direct, make_bundle

from campus_connector.runtime import reset_runtime


@pytest.fixture(autouse=True)
def isolate_connector_env(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    for key in (
        "CAMPUS_CONNECTOR_PROFILE",
        "CAMPUS_CONNECTOR_FIXTURE_DIR",
        "CAMPUS_CONNECTOR_SECRET_BACKEND",
        "CAMPUS_CONNECTOR_BIND_WAIT_SECONDS",
    ):
        if key in os.environ:
            monkeypatch.delenv(key, raising=False)
    reset_runtime()
    yield
    reset_runtime()


@pytest.fixture
def runtime_factory() -> Callable[..., RuntimeBundle]:
    def _make(routes=None) -> RuntimeBundle:
        return make_bundle(routes)

    return _make


@pytest.fixture
def bound_runtime(runtime_factory: Callable[..., RuntimeBundle]) -> RuntimeBundle:
    bundle = runtime_factory()
    bind_direct(bundle.runtime)
    return bundle
