"""同意记录：按用途/策略版本授权与撤回。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem

IDEM = {"Idempotency-Key": "consent-key-0001"}


def test_consent_upsert_and_list(client: TestClient, device: DeviceClient) -> None:
    assert client.get("/v1/consents", headers=device.headers).json() == {"items": []}

    granted = client.post(
        "/v1/consents",
        headers={**device.headers, **IDEM},
        json={"purpose": "campus_binding", "policyVersion": "2026.12", "granted": True},
    )
    assert granted.status_code == 201, granted.text
    record = granted.json()
    assert record["granted"] is True
    assert record["grantedAt"]

    revoked = client.post(
        "/v1/consents",
        headers={**device.headers, "Idempotency-Key": "consent-key-0002"},
        json={"purpose": "campus_binding", "policyVersion": "2026.12", "granted": False},
    )
    assert revoked.status_code == 201
    assert revoked.json()["id"] == record["id"]
    assert revoked.json()["granted"] is False
    assert revoked.json()["revokedAt"]

    listing = client.get("/v1/consents", headers=device.headers)
    assert listing.status_code == 200
    items = listing.json()["items"]
    assert len(items) == 1
    assert items[0]["granted"] is False


def test_consent_requires_idempotency_key(client: TestClient, device: DeviceClient) -> None:
    response = client.post(
        "/v1/consents",
        headers=device.headers,
        json={"purpose": "campus_binding", "policyVersion": "2026.12", "granted": True},
    )
    assert_problem(response, 400, "BAD_REQUEST")
