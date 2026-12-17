"""绑定证明：设备签名验证、仅存随机 subject_ref 与掩码账号、跨用户 404 隔离。"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from helpers import DeviceClient, assert_problem

from app.domains.binding.schemas import binding_canonical_payload

VERIFIED_AT = "2026-12-17T10:00:00+08:00"


def _attest_payload(device: DeviceClient, school_id: str, *, subject_ref: str | None = None, masked: str = "20****34", adapter_id: str = "example-univ-jwglxt") -> dict:
    subject_ref = subject_ref or f"subj_{uuid.uuid4().hex}"
    canonical = binding_canonical_payload(
        school_id=school_id,
        adapter_id=adapter_id,
        subject_ref=subject_ref,
        masked_subject=masked,
        verified_at=VERIFIED_AT,
    )
    return {
        "schoolId": school_id,
        "adapterId": adapter_id,
        "subjectRef": subject_ref,
        "maskedSubject": masked,
        "verifiedAt": VERIFIED_AT,
        "deviceSignature": device.sign(canonical),
    }


def _school_id(client: TestClient, device: DeviceClient) -> str:
    return client.get("/v1/schools", headers=device.headers).json()["items"][0]["id"]


def _idem(key: str = "idem-key-0001") -> dict[str, str]:
    return {"Idempotency-Key": key}


def test_attest_list_and_revoke_binding(client: TestClient, device: DeviceClient) -> None:
    school_id = _school_id(client, device)
    payload = _attest_payload(device, school_id)

    created = client.post(
        "/v1/bindings/attest",
        headers={**device.headers, **_idem()},
        json=payload,
    )
    assert created.status_code == 201, created.text
    binding = created.json()
    assert binding["schoolId"] == school_id
    assert binding["maskedSubject"] == "20****34"
    assert binding["status"] == "active"
    binding_id = binding["id"]

    # 同一设备同校重复绑定 → 409
    duplicate = client.post(
        "/v1/bindings/attest",
        headers={**device.headers, **_idem("idem-key-0002")},
        json=_attest_payload(device, school_id),
    )
    assert_problem(duplicate, 409, "CONFLICT")

    listing = client.get("/v1/bindings", headers=device.headers)
    assert listing.status_code == 200
    items = listing.json()["items"]
    assert [item["id"] for item in items] == [binding_id]

    revoked = client.delete(f"/v1/bindings/{binding_id}", headers=device.headers)
    assert revoked.status_code == 204
    after = client.get("/v1/bindings", headers=device.headers).json()["items"]
    assert after[0]["status"] == "revoked"

    # 解绑后可重新绑定
    reattested = client.post(
        "/v1/bindings/attest",
        headers={**device.headers, **_idem("idem-key-0003")},
        json=_attest_payload(device, school_id),
    )
    assert reattested.status_code == 201, reattested.text


def test_attest_rejects_tampered_signature(client: TestClient, device: DeviceClient) -> None:
    school_id = _school_id(client, device)
    payload = _attest_payload(device, school_id)
    payload["maskedSubject"] = "99****99"
    response = client.post(
        "/v1/bindings/attest",
        headers={**device.headers, **_idem()},
        json=payload,
    )
    assert_problem(response, 400, "BAD_REQUEST")
    assert client.get("/v1/bindings", headers=device.headers).json()["items"] == []


def test_attest_unknown_school_returns_404(client: TestClient, device: DeviceClient) -> None:
    response = client.post(
        "/v1/bindings/attest",
        headers={**device.headers, **_idem()},
        json=_attest_payload(device, str(uuid.uuid4())),
    )
    assert_problem(response, 404, "NOT_FOUND")


def test_attest_requires_idempotency_key(client: TestClient, device: DeviceClient) -> None:
    school_id = _school_id(client, device)
    missing = client.post(
        "/v1/bindings/attest",
        headers=device.headers,
        json=_attest_payload(device, school_id),
    )
    assert_problem(missing, 400, "BAD_REQUEST")

    too_short = client.post(
        "/v1/bindings/attest",
        headers={**device.headers, "Idempotency-Key": "short"},
        json=_attest_payload(device, school_id),
    )
    assert_problem(too_short, 400, "BAD_REQUEST")


def test_cross_user_binding_access_returns_404(client: TestClient, make_device) -> None:
    owner = make_device()
    school_id = _school_id(client, owner)
    created = client.post(
        "/v1/bindings/attest",
        headers={**owner.headers, **_idem()},
        json=_attest_payload(owner, school_id),
    )
    assert created.status_code == 201
    binding_id = created.json()["id"]

    other = make_device()
    assert client.get("/v1/bindings", headers=other.headers).json()["items"] == []
    assert_problem(
        client.delete(f"/v1/bindings/{binding_id}", headers=other.headers), 404, "NOT_FOUND"
    )
    # 原主人的绑定未被影响
    items = client.get("/v1/bindings", headers=owner.headers).json()["items"]
    assert items[0]["id"] == binding_id and items[0]["status"] == "active"
