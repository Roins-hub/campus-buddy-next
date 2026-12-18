"""P1-G 用户自建学校与自助适配器配置（见 ADR-0014）。"""

from __future__ import annotations

import base64
import re
import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem
from sqlmodel import Session, select

from app.core.config import settings
from app.core.db import engine
from app.domains.admin.models import SchoolCalendar
from app.domains.community.models import AuditLog
from app.domains.identity.models import AppUser
from app.domains.school.models import School, SchoolProfile

VERSION_RE = re.compile(r"^\d{4}\.\d{2}\.\d+$")
VALID_ADAPTER = {
    "authMode": "cas",
    "authEntryUrl": "https://ids.self-univ.edu.cn/authserver",
    "academicBaseUrl": "https://jw.self-univ.edu.cn",
    "captchaType": "slider",
    "schedulePath": "/jwglxt/kbcx/xskbcx_cxXsKb.html",
    "gradesPath": "/jwglxt/cjcx/cjcx_cxDgXscj.html",
    "examsPath": "/jwglxt/kwgl/kscx_cxXsksxxIndex.html",
}
ACADEMIC_CAPS = [
    "academic.calendar",
    "academic.schedule",
    "academic.grades",
    "academic.exams",
]


def _idem() -> dict[str, str]:
    return {"Idempotency-Key": f"p1g-key-{uuid.uuid4()}"}


def _create_school(device: DeviceClient, payload: dict):
    return device.api("POST", "/v1/schools", json_body=payload, idem=True)


def _admin_headers(token: str, *, idem: bool = False) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if idem:
        headers["Idempotency-Key"] = f"p1g-admin-{uuid.uuid4()}"
    return headers


def _login_console(client: TestClient, username: str, password: str) -> dict:
    response = client.post(
        "/v1/admin/auth/login", json={"username": username, "password": password}
    )
    assert response.status_code == 200, response.text
    return response.json()


def _put_adapter(device: DeviceClient, slug: str, payload: dict):
    return device.api(
        "PUT", f"/v1/schools/{slug}/adapter", json_body=payload, idem=True
    )


def test_self_create_takes_effect_and_maintainer_manages_console(
    client: TestClient, device: DeviceClient, make_device
) -> None:
    assert_problem(
        client.post(
            "/v1/schools",
            json={"name": "未登录大学", "shortName": "未登录"},
            headers=_idem(),
        ),
        401,
        "UNAUTHORIZED",
    )
    payload = {
        "name": "用户自建大学",
        "shortName": "自建大",
        "city": "测试市",
        "domains": ["self.edu.cn"],
        "campuses": [
            {"id": "main", "name": "主校区", "code": "01"},
            {"id": "east", "name": "东校区"},
        ],
    }
    response = _create_school(device, payload)
    assert response.status_code == 201, response.text
    body = response.json()
    school = body["school"]
    slug = school["slug"]
    assert slug and re.fullmatch(r"[a-z0-9][a-z0-9-]{1,62}", slug)
    assert school["source"] == "user"
    assert school["status"] == "active"
    assert school["city"] == "测试市"
    assert school["domains"] == ["self.edu.cn"]
    assert sorted(campus["id"] for campus in school["campuses"]) == ["east", "main"]
    assert school["policy"] == {}

    maintainer = body["maintainer"]
    assert maintainer["role"] == "owner"
    assert uuid.UUID(maintainer["userId"])
    assert maintainer["consoleUsername"].startswith("owner-")
    assert len(maintainer["consolePassword"]) >= 12
    assert "displayName" in maintainer

    # 提交即生效：公共目录/详情可立即搜索可见，source=user
    listing = client.get("/v1/schools", headers=device.headers, params={"q": "用户自建"})
    assert listing.status_code == 200
    matched = [item for item in listing.json()["items"] if item["slug"] == slug]
    assert len(matched) == 1 and matched[0]["source"] == "user"
    assert [
        item["slug"]
        for item in client.get(
            "/v1/schools", headers=device.headers, params={"q": "self.edu.cn"}
        ).json()["items"]
    ] == [slug]
    detail = client.get(f"/v1/schools/{slug}", headers=device.headers)
    assert detail.status_code == 200
    assert detail.json()["source"] == "user"
    # 平台预置学校来源为 platform
    example = client.get("/v1/schools/example-univ", headers=device.headers)
    assert example.json()["source"] == "platform"
    example_school_id = example.json()["id"]

    profile = client.get(f"/v1/schools/{slug}/profile", headers=device.headers)
    assert profile.status_code == 200
    profile_body = profile.json()
    assert VERSION_RE.fullmatch(profile_body["profileVersion"])
    assert profile_body["capabilities"] == []
    assert profile_body["signatureRequired"] is False

    adapter = client.get(f"/v1/schools/{slug}/adapter", headers=device.headers)
    assert adapter.status_code == 200
    assert adapter.json() == {"available": False, "capabilities": []}

    # 我维护的学校（仅创建者可见）
    mine = client.get("/v1/schools/mine", headers=device.headers)
    assert mine.status_code == 200
    assert [item["slug"] for item in mine.json()["items"]] == [slug]
    other = make_device()
    assert client.get("/v1/schools/mine", headers=other.headers).json()["items"] == []

    # 自动创建的 school_admin 控制台账号可登录并维护本校内容
    session_body = _login_console(
        client, maintainer["consoleUsername"], maintainer["consolePassword"]
    )
    assert session_body["admin"]["role"] == "school_admin"
    assert session_body["admin"]["schoolId"] == school["id"]
    token = session_body["token"]
    admin_schools = client.get(
        "/v1/admin/schools", headers=_admin_headers(token)
    ).json()["items"]
    assert [item["slug"] for item in admin_schools] == [slug]
    assert admin_schools[0]["source"] == "user"

    # 校历维护（并同步到公共校历接口）
    terms = [
        {
            "name": "2026-2027 学年第一学期",
            "startDate": "2026-09-07",
            "endDate": "2027-01-15",
            "firstWeekMonday": "2026-09-07",
        }
    ]
    put_calendar = client.put(
        f"/v1/admin/schools/{school['id']}/calendar",
        json={"calendarNote": "自建校历", "terms": terms, "holidays": ["2026-10-01"]},
        headers=_admin_headers(token, idem=True),
    )
    assert put_calendar.status_code == 200, put_calendar.text
    public_calendar = client.get(f"/v1/schools/{slug}/calendar", headers=device.headers)
    assert public_calendar.status_code == 200
    assert public_calendar.json()["terms"][0]["firstWeekMonday"] == "2026-09-07"

    # 知识库上传与助手检索
    doc_content = "自建大学图书馆开放时间为每日 7:00 至 22:30，考试周延长至 23:30。"
    upload = client.post(
        f"/v1/admin/schools/{school['id']}/knowledge/docs",
        json={
            "title": "图书馆开放时间",
            "filename": "library.txt",
            "contentBase64": base64.b64encode(doc_content.encode("utf-8")).decode("ascii"),
        },
        headers=_admin_headers(token, idem=True),
    )
    assert upload.status_code in (200, 201), upload.text
    search = client.post(
        "/v1/knowledge/search",
        json={"schoolId": school["id"], "query": "图书馆开放时间", "topK": 3},
        headers=device.headers,
    )
    assert search.status_code == 200
    assert len(search.json()["chunks"]) >= 1

    # 审核策略维护
    policy = client.put(
        f"/v1/admin/schools/{school['id']}/moderation-policy",
        json={"reviewMode": "post", "sensitiveWords": ["代课"], "postDailyLimit": 8},
        headers=_admin_headers(token, idem=True),
    )
    assert policy.status_code == 200, policy.text
    policy_get = client.get(
        f"/v1/admin/schools/{school['id']}/moderation-policy",
        headers=_admin_headers(token),
    )
    assert policy_get.json()["reviewMode"] == "post"
    # 本校审核队列（school_admin 自动限定本校）
    queue = client.get(
        "/v1/admin/moderation/queue", headers=_admin_headers(token)
    )
    assert queue.status_code == 200
    assert queue.json()["items"] == []

    # school_admin 越权边界沿用 ADR-0013
    assert_problem(
        client.patch(
            f"/v1/admin/schools/{school['id']}",
            json={"status": "suspended"},
            headers=_admin_headers(token, idem=True),
        ),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.get("/v1/admin/admin-users", headers=_admin_headers(token)),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        client.get(
            "/v1/admin/audit-logs",
            params={"schoolId": example_school_id},
            headers=_admin_headers(token),
        ),
        403,
        "FORBIDDEN",
    )

    # 审计可查（按本校范围）且不含控制台初始密码
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"q": "self_create"},
        headers=_admin_headers(token),
    )
    assert audit.status_code == 200
    items = audit.json()["items"]
    assert len(items) >= 1 and items[0]["action"] == "school.self_create"
    assert items[0]["schoolId"] == school["id"]
    assert "consolePassword" not in audit.text

    # 数据库只保存密码哈希，不保存明文初始密码
    with Session(engine) as session:
        assert maintainer["consolePassword"] not in str(
            session.exec(select(AuditLog)).all()
        )


def test_adapter_generation_update_calendar_sync_and_validation(
    client: TestClient, device: DeviceClient, make_device
) -> None:
    created = _create_school(
        device,
        {
            "slug": "self-tech-univ",
            "name": "自助理工大学",
            "shortName": "自助理工",
            "domains": ["self-tech.edu.cn"],
            "adapter": VALID_ADAPTER,
        },
    )
    assert created.status_code == 201, created.text
    school = created.json()["school"]
    school_id = school["id"]
    slug = "self-tech-univ"
    assert school["source"] == "user"

    profile = client.get(f"/v1/schools/{slug}/profile", headers=device.headers).json()
    assert profile["capabilities"] == ["auth.cas", *ACADEMIC_CAPS]
    first_version = profile["profileVersion"]
    assert re.fullmatch(r"\d{4}\.\d{2}\.1", first_version)

    adapter = client.get(f"/v1/schools/{slug}/adapter", headers=device.headers)
    assert adapter.status_code == 200, adapter.text
    out = adapter.json()
    assert out["available"] is True
    assert out["profileVersion"] == first_version
    assert out["capabilities"] == ["auth.cas", *ACADEMIC_CAPS]
    assert out["config"]["authMode"] == "cas"
    assert out["config"]["captchaType"] == "slider"
    assert out["config"]["schedulePath"] == VALID_ADAPTER["schedulePath"]

    gen = out["profile"]
    assert gen["schemaVersion"] == 1
    assert gen["profileVersion"] == first_version
    assert gen["school"]["id"] == slug
    assert gen["school"]["name"] == "自助理工大学"
    assert gen["school"]["campuses"] == [{"id": "main", "name": "主校区"}]
    assert gen["adapter"]["kit"] == "jwglxt_v9"
    assert gen["adapter"]["capabilities"] == ["auth.cas", *ACADEMIC_CAPS]
    assert gen["auth"]["primary"] == "cas"
    assert gen["auth"]["methods"] == ["cas"]
    assert gen["auth"]["entryUrl"] == VALID_ADAPTER["authEntryUrl"]
    assert gen["auth"]["captcha"]["type"] == "slider"
    assert gen["systems"]["academic"]["baseUrl"] == VALID_ADAPTER["academicBaseUrl"]
    assert gen["systems"]["academic"]["protocol"] == "jwglxt_v9"
    assert gen["systems"]["academic"]["paths"]["schedule"] == VALID_ADAPTER["schedulePath"]
    assert gen["systems"]["academic"]["fieldMap"]["courseName"] == "kcmc"
    assert gen["systems"]["academic"]["termEncoding"]["2"] == "12"
    assert set(gen["egressAllowlist"]) == {"ids.self-univ.edu.cn", "jw.self-univ.edu.cn"}
    assert gen["rateLimit"]["loginFailureLimit"] == 1
    assert gen["legal"]["readOnly"] is True
    assert gen["legal"]["authorizationRef"] == "USER-SELF-DECLARED"
    assert gen["legal"]["dataProcessing"]["region"] == "CN"
    assert gen["calendar"]["terms"] == []
    assert gen["calendar"]["holidays"] == []
    today = datetime.now(UTC).date().isoformat()
    assert gen["calendar"]["teachingWeekAnchor"] == {"date": today, "week": 1}
    for key in (
        "schemaVersion",
        "profileVersion",
        "school",
        "adapter",
        "auth",
        "systems",
        "calendar",
        "egressAllowlist",
        "rateLimit",
        "legal",
    ):
        assert key in gen

    # 维护者配置校历后，生成的 profile 同步校历（不编造学期）
    with Session(engine) as session:
        session.add(
            SchoolCalendar(
                school_id=uuid.UUID(school_id),
                calendar_note="维护者校历",
                terms=[
                    {
                        "name": "2026-2027 学年第一学期",
                        "startDate": "2026-09-07",
                        "endDate": "2027-01-15",
                        "firstWeekMonday": "2026-09-07",
                    }
                ],
                holidays=["2026-10-01", "2026-10-01", "2026-10-02"],
                updated_at=datetime.now(UTC),
                updated_by="test",
            )
        )
        session.commit()
    synced = client.get(f"/v1/schools/{slug}/adapter", headers=device.headers).json()
    calendar = synced["profile"]["calendar"]
    assert calendar["terms"] == [
        {
            "name": "2026-2027 学年第一学期",
            "startDate": "2026-09-07",
            "endDate": "2027-01-15",
            "teachingWeekStart": 1,
        }
    ]
    assert calendar["teachingWeekAnchor"] == {"date": "2026-09-07", "week": 1}
    assert calendar["holidays"] == ["2026-10-01", "2026-10-02"]
    assert calendar["notes"] == "维护者校历"

    # 非维护者不可更新适配器
    other = make_device()
    updated_config = {
        "authMode": "jw_password",
        "authEntryUrl": "https://cas2.self-tech.edu.cn/login",
        "academicBaseUrl": "https://jw2.self-tech.edu.cn",
        "captchaType": "image",
    }
    denied = _put_adapter(other, slug, updated_config)
    assert_problem(denied, 403, "FORBIDDEN")

    # 维护者更新：能力、egress 白名单与版本补丁号递增
    updated = _put_adapter(device, slug, updated_config)
    assert updated.status_code == 200, updated.text
    updated_body = updated.json()
    assert updated_body["available"] is True
    assert updated_body["profileVersion"] != first_version
    assert updated_body["profileVersion"].startswith(first_version.rsplit(".", 1)[0] + ".")
    assert int(updated_body["profileVersion"].rsplit(".", 1)[1]) == (
        int(first_version.rsplit(".", 1)[1]) + 1
    )
    assert updated_body["capabilities"] == ["auth.jw_password", *ACADEMIC_CAPS]
    assert updated_body["config"]["authMode"] == "jw_password"
    assert updated_body["config"]["captchaType"] == "image"
    generated = updated_body["profile"]
    assert generated["auth"]["primary"] == "jw_password"
    assert set(generated["egressAllowlist"]) == {
        "cas2.self-tech.edu.cn",
        "jw2.self-tech.edu.cn",
    }
    assert (
        generated["systems"]["academic"]["paths"]["grades"]
        == "/jwglxt/cjcx/cjcx_cxDgXscj.html"
    )
    public_profile = client.get(
        f"/v1/schools/{slug}/profile", headers=device.headers
    ).json()
    assert public_profile["profileVersion"] == updated_body["profileVersion"]
    assert public_profile["capabilities"] == ["auth.jw_password", *ACADEMIC_CAPS]

    with Session(engine) as session:
        stored = session.exec(
            select(SchoolProfile).where(SchoolProfile.school_id == uuid.UUID(school_id))
        ).all()
        assert len(stored) == 1
        assert stored[0].adapter_config is not None
        logs = session.exec(select(AuditLog)).all()
        actions = [row.action for row in logs]
        assert "school.self_create" in actions
        assert "school.adapter.update" in actions
        adapter_log = next(row for row in logs if row.action == "school.adapter.update")
        assert adapter_log.detail.get("profileVersion") == updated_body["profileVersion"]
        assert "consolePassword" not in str(adapter_log.detail)

    # 非法配置校验（422）：非 https、IP、localhost、内网域、非 443 端口、危险路径
    invalid_cases = [
        {**VALID_ADAPTER, "authEntryUrl": "http://ids.self-tech.edu.cn/auth"},
        {**VALID_ADAPTER, "authEntryUrl": "https://127.0.0.1/auth"},
        {**VALID_ADAPTER, "academicBaseUrl": "https://10.0.0.5/jw"},
        {**VALID_ADAPTER, "authEntryUrl": "https://localhost/auth"},
        {**VALID_ADAPTER, "authEntryUrl": "https://jw.local/auth"},
        {**VALID_ADAPTER, "academicBaseUrl": "https://jw.internal/jw"},
        {**VALID_ADAPTER, "academicBaseUrl": "https://jw.self-tech.edu.cn:8443"},
        {**VALID_ADAPTER, "schedulePath": "jwglxt/kbcx.html"},
        {**VALID_ADAPTER, "schedulePath": "/jwglxt/../etc/passwd"},
        {**VALID_ADAPTER, "academicBaseUrl": "https://singlelabel/jw"},
    ]
    for case in invalid_cases:
        failed = _put_adapter(device, slug, case)
        assert_problem(failed, 422, "VALIDATION_FAILED")
        created_invalid = _create_school(
            device,
            {"name": f"非法适配器{uuid.uuid4().hex[:6]}", "shortName": "非法", "adapter": case},
        )
        assert_problem(created_invalid, 422, "VALIDATION_FAILED")


def test_duplicate_checks_quota_and_banned_user(
    client: TestClient, device: DeviceClient, make_device, monkeypatch
) -> None:
    first = _create_school(
        device,
        {
            "slug": "dup-first",
            "name": "重复检测大学",
            "shortName": "重复大",
            "domains": ["Dup.edu.cn"],
        },
    )
    assert first.status_code == 201, first.text
    assert first.json()["school"]["domains"] == ["dup.edu.cn"]

    # 名称重复（去空白、不区分大小写）
    same_name = _create_school(
        device,
        {
            "slug": "dup-second",
            "name": "  重复检测大学  ",
            "shortName": "重复二",
        },
    )
    assert_problem(same_name, 409, "CONFLICT")

    ascii_first = _create_school(
        device,
        {"name": "Alpha University", "shortName": "Alpha", "domains": ["alpha.edu.cn"]},
    )
    assert ascii_first.status_code == 201, ascii_first.text
    ascii_dup = _create_school(
        device, {"name": "alpha university", "shortName": "alpha2"}
    )
    assert_problem(ascii_dup, 409, "CONFLICT")

    # 域名交集重复
    domain_overlap = _create_school(
        device,
        {
            "name": "另一所大学",
            "shortName": "另一所",
            "domains": ["dup.edu.cn", "other.edu.cn"],
        },
    )
    assert_problem(domain_overlap, 409, "CONFLICT")

    # 显式 slug 重复
    slug_dup = _create_school(
        device, {"slug": "dup-first", "name": "第三所大学", "shortName": "第三所"}
    )
    assert_problem(slug_dup, 409, "CONFLICT")

    # 每用户维护学校数上限（默认 5，测试收紧为 2）
    monkeypatch.setattr(settings, "user_school_limit", 2)
    # 当前 device 已有 2 所（dup-first 与 alpha-university 自动 slug）
    over_quota = _create_school(
        device, {"name": "超额大学", "shortName": "超额"}
    )
    assert_problem(over_quota, 409, "CONFLICT")
    # 其他用户不受影响
    other = make_device()
    others_ok = _create_school(
        other, {"name": "其他用户大学", "shortName": "其他"}
    )
    assert others_ok.status_code == 201, others_ok.text

    # 被封禁账号不可提交学校
    banned = make_device()
    me = client.get("/v1/auth/me", headers=banned.headers)
    assert me.status_code == 200
    user_id = me.json()["userId"]
    with Session(engine) as session:
        user = session.get(AppUser, uuid.UUID(user_id))
        assert user is not None
        user.banned_at = datetime.now(UTC)
        session.add(user)
        session.commit()
    blocked = _create_school(banned, {"name": "封禁用户大学", "shortName": "封禁"})
    assert_problem(blocked, 403, "FORBIDDEN")


def test_adapter_kit_field_map_and_term_encoding_overrides(
    client: TestClient, device: DeviceClient
) -> None:
    """P1-I：自助适配器可选择协议族 kit，并按默认值合并字段映射/学期编码覆盖。"""

    def put_adapter(device_client: DeviceClient, slug: str, payload: dict):
        return device_client.api(
            "PUT", f"/v1/schools/{slug}/adapter", json_body=payload, idem=True
        )

    custom = {
        **VALID_ADAPTER,
        "kit": "jwglxt_v9_json",
        "fieldMap": {"courseName": "kc_mc", "location": "cd_mc"},
        "termEncoding": {"2": "2"},
    }
    created = _create_school(
        device,
        {
            "slug": "self-json-univ",
            "name": "自研 JSON 大学",
            "shortName": "JSON大",
            "adapter": custom,
        },
    )
    assert created.status_code == 201, created.text
    out = client.get("/v1/schools/self-json-univ/adapter", headers=device.headers)
    assert out.status_code == 200, out.text
    body = out.json()
    assert body["config"]["kit"] == "jwglxt_v9_json"
    assert body["config"]["fieldMap"] == {"courseName": "kc_mc", "location": "cd_mc"}
    assert body["config"]["termEncoding"] == {"2": "2"}
    generated = body["profile"]
    assert generated["adapter"]["kit"] == "jwglxt_v9_json"
    assert generated["systems"]["academic"]["protocol"] == "jwglxt_v9_json"
    assert generated["systems"]["academic"]["fieldMap"] == {
        "courseName": "kc_mc",
        "teacher": "xm",
        "weekday": "xqj",
        "periods": "jcs",
        "weeks": "zcd",
        "location": "cd_mc",
    }
    assert generated["systems"]["academic"]["termEncoding"] == {
        "1": "3",
        "2": "2",
        "3": "16",
    }

    # 维护者更新为默认 HTML 模式并清空覆盖：kit/映射/编码回到默认值，版本补丁号递增
    first_version = body["profileVersion"]
    updated = put_adapter(
        device,
        "self-json-univ",
        {**VALID_ADAPTER, "kit": "jwglxt_v9"},
    )
    assert updated.status_code == 200, updated.text
    updated_body = updated.json()
    assert updated_body["profileVersion"] != first_version
    assert updated_body["config"]["kit"] == "jwglxt_v9"
    assert "fieldMap" not in updated_body["config"]
    assert updated_body["profile"]["adapter"]["kit"] == "jwglxt_v9"
    assert updated_body["profile"]["systems"]["academic"]["protocol"] == "jwglxt_v9"
    assert updated_body["profile"]["systems"]["academic"]["fieldMap"]["courseName"] == "kcmc"
    assert updated_body["profile"]["systems"]["academic"]["termEncoding"] == {
        "1": "3",
        "2": "12",
        "3": "16",
    }
    with Session(engine) as session:
        logs = session.exec(select(AuditLog)).all()
        adapter_logs = [row for row in logs if row.action == "school.adapter.update"]
        assert adapter_logs, "缺少 adapter 更新审计"
        assert "fieldMap" in adapter_logs[-1].detail.get("changed", [])

    # 预览接口同样合并 kit 与覆盖项，且不落库
    preview = client.post(
        "/v1/schools/adapter/preview",
        json={"config": custom},
        headers=device.headers,
    )
    assert preview.status_code == 200, preview.text
    preview_body = preview.json()
    assert preview_body["profile"]["adapter"]["kit"] == "jwglxt_v9_json"
    assert preview_body["profile"]["systems"]["academic"]["protocol"] == "jwglxt_v9_json"
    assert preview_body["profile"]["systems"]["academic"]["fieldMap"]["courseName"] == "kc_mc"
    assert preview_body["profile"]["systems"]["academic"]["termEncoding"]["2"] == "2"
    assert (
        client.get("/v1/schools", headers=device.headers, params={"q": "预览"}).json()["items"]
        == []
    )

    # 非法 kit / 字段映射键值 / 学期编码键值均 422（创建、更新、预览一致）
    invalid_cases = [
        {**VALID_ADAPTER, "kit": "qz"},
        {**VALID_ADAPTER, "fieldMap": {"unknown": "x"}},
        {**VALID_ADAPTER, "fieldMap": {"courseName": "1bad"}},
        {**VALID_ADAPTER, "fieldMap": {"courseName": "bad key"}},
        {**VALID_ADAPTER, "fieldMap": {"courseName": ""}},
        {**VALID_ADAPTER, "termEncoding": {"4": "3"}},
        {**VALID_ADAPTER, "termEncoding": {"2": "abc"}},
        {**VALID_ADAPTER, "termEncoding": {"2": "1234"}},
    ]
    for case in invalid_cases:
        assert_problem(put_adapter(device, "self-json-univ", case), 422, "VALIDATION_FAILED")
        assert_problem(
            _create_school(
                device,
                {
                    "name": f"非法覆盖{uuid.uuid4().hex[:6]}",
                    "shortName": "非法",
                    "adapter": case,
                },
            ),
            422,
            "VALIDATION_FAILED",
        )
        assert_problem(
            client.post(
                "/v1/schools/adapter/preview", json={"config": case}, headers=device.headers
            ),
            422,
            "VALIDATION_FAILED",
        )


def test_adapter_preview_generates_profile_without_persisting(
    client: TestClient, device: DeviceClient
) -> None:
    with Session(engine) as session:
        before_schools = len(session.exec(select(School)).all())
        before_profiles = len(session.exec(select(SchoolProfile)).all())
    payload = {
        "name": "预览自建大学",
        "shortName": "预览大",
        "config": VALID_ADAPTER,
    }
    assert_problem(
        client.post("/v1/schools/adapter/preview", json=payload),
        401,
        "UNAUTHORIZED",
    )
    response = client.post(
        "/v1/schools/adapter/preview", json=payload, headers=device.headers
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["available"] is True
    assert re.fullmatch(r"\d{4}\.\d{2}\.0", body["profileVersion"])
    assert body["capabilities"] == ["auth.cas", *ACADEMIC_CAPS]
    assert body["config"]["authMode"] == "cas"
    assert body["config"]["schedulePath"] == VALID_ADAPTER["schedulePath"]
    profile = body["profile"]
    assert profile["profileVersion"] == body["profileVersion"]
    assert profile["school"]["id"] == "preview-school"
    assert profile["school"]["name"] == "预览自建大学"
    assert profile["school"]["shortName"] == "预览大"
    assert profile["adapter"]["kit"] == "jwglxt_v9"
    assert set(profile["egressAllowlist"]) == {
        "ids.self-univ.edu.cn",
        "jw.self-univ.edu.cn",
    }
    assert profile["legal"]["readOnly"] is True
    assert profile["calendar"]["terms"] == []
    assert profile["calendar"]["teachingWeekAnchor"]["week"] == 1

    # 预览不落库：公共目录、我的学校均无新增学校及 profile
    listed = client.get(
        "/v1/schools", headers=device.headers, params={"q": "预览自建大学"}
    )
    assert listed.json()["items"] == []
    assert client.get("/v1/schools/mine", headers=device.headers).json()["items"] == []
    with Session(engine) as session:
        assert len(session.exec(select(School)).all()) == before_schools
        assert len(session.exec(select(SchoolProfile)).all()) == before_profiles

    # 缺省名称与简称使用占位值
    minimal = client.post(
        "/v1/schools/adapter/preview",
        json={"config": {**VALID_ADAPTER, "authMode": "jw_password", "captchaType": "none"}},
        headers=device.headers,
    )
    assert minimal.status_code == 200, minimal.text
    minimal_body = minimal.json()
    assert minimal_body["capabilities"] == ["auth.jw_password", *ACADEMIC_CAPS]
    assert minimal_body["profile"]["school"]["name"] == "配置预览学校"
    assert minimal_body["profile"]["school"]["shortName"] == "配置预览"
    assert minimal_body["profile"]["auth"]["primary"] == "jw_password"

    # 校验规则与创建/更新一致
    for bad in (
        {**VALID_ADAPTER, "authEntryUrl": "http://ids.self-univ.edu.cn/auth"},
        {**VALID_ADAPTER, "academicBaseUrl": "https://127.0.0.1"},
        {**VALID_ADAPTER, "schedulePath": "/a/../b"},
        {"authMode": "cas"},
    ):
        failed = client.post(
            "/v1/schools/adapter/preview",
            json={"config": bad},
            headers=device.headers,
        )
        assert_problem(failed, 422, "VALIDATION_FAILED")
    short_name = client.post(
        "/v1/schools/adapter/preview",
        json={"name": " 甲 ", "config": VALID_ADAPTER},
        headers=device.headers,
    )
    assert_problem(short_name, 422, "VALIDATION_FAILED")


def test_self_school_profile_endpoint_and_schools_mine_pagination_consistency(
    client: TestClient, device: DeviceClient
) -> None:
    # 自动 slug：中文名称生成 school 前缀且全局唯一
    one = _create_school(device, {"name": "中文名称甲", "shortName": "名称甲"})
    two = _create_school(device, {"name": "中文名称乙", "shortName": "名称乙"})
    assert one.status_code == 201 and two.status_code == 201
    slug_one = one.json()["school"]["slug"]
    slug_two = two.json()["school"]["slug"]
    assert slug_one.startswith("school") and slug_two.startswith("school")
    assert slug_one != slug_two
    mine = client.get("/v1/schools/mine", headers=device.headers).json()["items"]
    assert sorted(item["slug"] for item in mine) == sorted([slug_one, slug_two])
    assert all(item["source"] == "user" for item in mine)
    # 管理端也可看到与筛选
    admin_list = client.get(
        "/v1/admin/schools", params={"q": "中文名称"}, headers=ADMIN_HEADERS
    )
    assert admin_list.status_code == 200
    slugs = {item["slug"] for item in admin_list.json()["items"]}
    assert {slug_one, slug_two} <= slugs
    assert all(item["source"] == "user" for item in admin_list.json()["items"])
