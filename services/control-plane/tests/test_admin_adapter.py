"""管理台自建学校适配器配置编辑接口（P1-J）：读取/更新/权限/校验/审计。"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem
from sqlmodel import Session, select

from app.core.db import engine
from app.domains.community.models import AuditLog

ADAPTER = {
    "authMode": "cas",
    "authEntryUrl": "https://ids.portal-univ.edu.cn/authserver",
    "academicBaseUrl": "https://jw.portal-univ.edu.cn",
    "captchaType": "image",
    "kit": "jwglxt_v9",
    "schedulePath": "/jwglxt/kbcx/xskbcx_cxXsKb.html",
    "gradesPath": "/jwglxt/cjcx/cjcx_cxDgXscj.html",
    "examsPath": "/jwglxt/kwgl/kscx_cxXsksxxIndex.html",
}


def _idem() -> dict[str, str]:
    return {"Idempotency-Key": f"p1j-{uuid.uuid4()}"}


def _create_school(device: DeviceClient, name: str, slug: str, adapter: dict | None = None):
    payload: dict = {"name": name, "shortName": name[:4], "slug": slug}
    if adapter is not None:
        payload["adapter"] = adapter
    response = device.api("POST", "/v1/schools", json_body=payload, idem=True)
    assert response.status_code == 201, response.text
    return response.json()


def test_admin_platform_reads_and_updates_adapter_with_audit(
    client: TestClient, device: DeviceClient
) -> None:
    created = _create_school(device, "管理台适配器大学", "admin-adapter-univ", ADAPTER)
    school_id = created["school"]["id"]

    got = client.get(
        f"/v1/admin/schools/{school_id}/adapter", headers=ADMIN_HEADERS
    )
    assert got.status_code == 200, got.text
    body = got.json()
    assert body["available"] is True
    assert body["config"]["authEntryUrl"] == ADAPTER["authEntryUrl"]
    assert body["profile"]["egressAllowlist"] == [
        "ids.portal-univ.edu.cn",
        "jw.portal-univ.edu.cn",
    ]
    first_version = body["profileVersion"]

    updated_payload = {
        **ADAPTER,
        "authMode": "jw_password",
        "authEntryUrl": "https://jw.portal-univ.edu.cn/jwglxt/xtgl/login_slogin.html",
        "kit": "jwglxt_v9_json",
        "fieldMap": {"courseName": "kc_mc", "teacher": "js_xm"},
        "termEncoding": {"1": "3", "2": "2", "3": "16"},
    }
    updated = client.put(
        f"/v1/admin/schools/{school_id}/adapter",
        headers={**ADMIN_HEADERS, **_idem()},
        json=updated_payload,
    )
    assert updated.status_code == 200, updated.text
    saved = updated.json()
    assert saved["config"]["authMode"] == "jw_password"
    assert saved["config"]["kit"] == "jwglxt_v9_json"
    assert saved["config"]["fieldMap"] == {"courseName": "kc_mc", "teacher": "js_xm"}
    assert "auth.jw_password" in saved["capabilities"]
    assert saved["profileVersion"] != first_version
    generated = saved["profile"]
    assert generated["adapter"]["kit"] == "jwglxt_v9_json"
    assert generated["systems"]["academic"]["fieldMap"] == {
        "courseName": "kc_mc",
        "teacher": "js_xm",
        "weekday": "xqj",
        "periods": "jcs",
        "weeks": "zcd",
        "location": "cdmc",
    }
    assert generated["systems"]["academic"]["termEncoding"] == {
        "1": "3",
        "2": "2",
        "3": "16",
    }
    assert generated["egressAllowlist"] == ["jw.portal-univ.edu.cn"]

    with Session(engine) as session:
        logs = session.exec(
            select(AuditLog).where(AuditLog.action == "school.adapter.update")
        ).all()
    assert any(
        log.actor_type == "admin"
        and log.target == "school:admin-adapter-univ"
        and (log.detail or {}).get("profileVersion") == saved["profileVersion"]
        for log in logs
    )

    # 未配置适配器的预置学校：available=false
    preset = client.get("/v1/schools/example-univ", headers=device.headers).json()
    preset_adapter = client.get(
        f"/v1/admin/schools/{preset['id']}/adapter", headers=ADMIN_HEADERS
    )
    assert preset_adapter.status_code == 200
    assert preset_adapter.json()["available"] is False


def test_school_admin_can_edit_own_adapter_but_not_other_school(
    client: TestClient, device: DeviceClient, make_device
) -> None:
    created = _create_school(device, "本校适配器大学", "own-adapter-univ", ADAPTER)
    school_id = created["school"]["id"]
    maintainer = created["maintainer"]
    login = client.post(
        "/v1/admin/auth/login",
        json={
            "username": maintainer["consoleUsername"],
            "password": maintainer["consolePassword"],
        },
    )
    assert login.status_code == 200, login.text
    token = login.json()["token"]
    auth = {"Authorization": f"Bearer {token}"}

    own = client.get(f"/v1/admin/schools/{school_id}/adapter", headers=auth)
    assert own.status_code == 200, own.text
    assert own.json()["available"] is True

    own_updated = client.put(
        f"/v1/admin/schools/{school_id}/adapter",
        headers={**auth, **_idem()},
        json={**ADAPTER, "captchaType": "slider", "kit": "jwglxt_v9_json"},
    )
    assert own_updated.status_code == 200, own_updated.text
    assert own_updated.json()["config"]["kit"] == "jwglxt_v9_json"

    # 另一用户自建学校：本校 school_admin 无权读取/修改
    other = _create_school(make_device(), "他校适配器大学", "other-adapter-univ", ADAPTER)
    other_id = other["school"]["id"]
    forbidden_get = client.get(f"/v1/admin/schools/{other_id}/adapter", headers=auth)
    assert_problem(forbidden_get, 403, "FORBIDDEN")
    forbidden_put = client.put(
        f"/v1/admin/schools/{other_id}/adapter",
        headers={**auth, **_idem()},
        json={**ADAPTER, "captchaType": "none"},
    )
    assert_problem(forbidden_put, 403, "FORBIDDEN")

    # 未登录 / 缺少幂等键 / 非法配置
    assert_problem(
        client.get(f"/v1/admin/schools/{school_id}/adapter"), 401, "UNAUTHORIZED"
    )
    no_idem = client.put(
        f"/v1/admin/schools/{school_id}/adapter", headers=auth, json=ADAPTER
    )
    assert no_idem.status_code in {400, 422}
    invalid_url = client.put(
        f"/v1/admin/schools/{school_id}/adapter",
        headers={**ADMIN_HEADERS, **_idem()},
        json={**ADAPTER, "authEntryUrl": "http://ids.portal-univ.edu.cn/authserver"},
    )
    assert invalid_url.status_code == 422
    invalid_field = client.put(
        f"/v1/admin/schools/{school_id}/adapter",
        headers={**ADMIN_HEADERS, **_idem()},
        json={**ADAPTER, "fieldMap": {"courseName": "1bad"}},
    )
    assert invalid_field.status_code == 422
    missing = client.get(
        f"/v1/admin/schools/{uuid.uuid4()}/adapter", headers=ADMIN_HEADERS
    )
    assert_problem(missing, 404, "NOT_FOUND")
