"""P1-E1 管理台校历与学期（10-A2）：读写、校验、公共读取与审计。"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem

VALID_TERMS = [
    {
        "name": "2026-2027 学年第一学期",
        "startDate": "2026-09-07",
        "endDate": "2027-01-15",
        "firstWeekMonday": "2026-09-07",
    },
    {
        "name": "2026-2027 学年第二学期",
        "startDate": "2027-03-01",
        "endDate": "2027-07-09",
        "firstWeekMonday": "2027-03-01",
    },
]


def _admin_idem() -> dict[str, str]:
    return {**ADMIN_HEADERS, "Idempotency-Key": f"admin-key-{uuid.uuid4()}"}


def _create_school(client: TestClient, slug: str = "north-tech") -> dict:
    response = client.post(
        "/v1/admin/schools",
        json={
            "slug": slug,
            "name": "北方理工大学",
            "shortName": "北理工",
            "city": "北方市",
            "status": "pilot",
        },
        headers=_admin_idem(),
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_calendar_requires_admin_and_school_exists(
    client: TestClient, device: DeviceClient
) -> None:
    school_id = _create_school(client)["id"]
    assert_problem(client.get(f"/v1/admin/schools/{school_id}/calendar"), 401, "UNAUTHORIZED")
    assert_problem(
        client.get(
            f"/v1/admin/schools/{school_id}/calendar",
            headers={"Authorization": "Bearer wrong-token"},
        ),
        401,
        "UNAUTHORIZED",
    )
    # 普通用户令牌不能访问管理端
    assert_problem(
        client.get(f"/v1/admin/schools/{school_id}/calendar", headers=device.headers),
        401,
        "UNAUTHORIZED",
    )
    payload = {"terms": [], "holidays": []}
    assert_problem(
        client.put(
            f"/v1/admin/schools/{school_id}/calendar", json=payload, headers=ADMIN_HEADERS
        ),
        400,
        "BAD_REQUEST",
    )
    missing = uuid.uuid4()
    assert_problem(
        client.get(f"/v1/admin/schools/{missing}/calendar", headers=ADMIN_HEADERS),
        404,
        "NOT_FOUND",
    )
    assert_problem(
        client.put(
            f"/v1/admin/schools/{missing}/calendar",
            json=payload,
            headers=_admin_idem(),
        ),
        404,
        "NOT_FOUND",
    )


def test_seed_calendar_admin_and_public_read(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    admin = client.get(f"/v1/admin/schools/{school_id}/calendar", headers=ADMIN_HEADERS)
    assert admin.status_code == 200, admin.text
    body = admin.json()
    assert body["schoolId"] == school_id
    assert body["calendarNote"] == "校历以学校官网公布为准；节假日仅用于课表推算。"
    assert [term["name"] for term in body["terms"]] == [
        "2026-2027 学年第一学期",
        "2026-2027 学年第二学期",
    ]
    assert body["terms"][0] == {
        "name": "2026-2027 学年第一学期",
        "startDate": "2026-09-07",
        "endDate": "2027-01-15",
        "firstWeekMonday": "2026-09-07",
    }
    assert body["terms"][1]["firstWeekMonday"] == "2027-03-01"
    assert body["holidays"] == ["2026-10-01", "2026-10-02", "2026-10-03"]
    assert body["updatedAt"] and body["updatedBy"] == "seed"

    # 公共读取需要登录；示例学校已 seed 校历
    assert_problem(client.get("/v1/schools/example-univ/calendar"), 401, "UNAUTHORIZED")
    public = client.get("/v1/schools/example-univ/calendar", headers=device.headers)
    assert public.status_code == 200, public.text
    assert public.json()["terms"] == body["terms"]
    assert public.json()["holidays"] == body["holidays"]
    assert public.json()["calendarNote"] == body["calendarNote"]

    assert_problem(
        client.get("/v1/schools/no-such-school/calendar", headers=device.headers),
        404,
        "NOT_FOUND",
    )


def test_empty_calendar_and_put_roundtrip_audit(
    client: TestClient, device: DeviceClient
) -> None:
    school = _create_school(client)
    school_id = school["id"]

    # 未配置：管理端返回空配置（省略 updatedAt/updatedBy）；公共接口 404
    empty = client.get(f"/v1/admin/schools/{school_id}/calendar", headers=ADMIN_HEADERS)
    assert empty.status_code == 200, empty.text
    assert empty.json() == {
        "schoolId": school_id,
        "calendarNote": "",
        "terms": [],
        "holidays": [],
    }
    assert_problem(
        client.get("/v1/schools/north-tech/calendar", headers=device.headers),
        404,
        "NOT_FOUND",
    )

    # 保存：假期去重排序、备注去空白、写审计
    saved = client.put(
        f"/v1/admin/schools/{school_id}/calendar",
        json={
            "calendarNote": "  以北理工官网为准  ",
            "terms": VALID_TERMS,
            "holidays": ["2026-10-03", "2026-10-01", "2026-10-01", "2026-10-02"],
        },
        headers=_admin_idem(),
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["schoolId"] == school_id
    assert body["calendarNote"] == "以北理工官网为准"
    assert body["terms"] == VALID_TERMS
    assert body["holidays"] == ["2026-10-01", "2026-10-02", "2026-10-03"]
    assert body["updatedAt"] and body["updatedBy"] == "admin"

    public = client.get("/v1/schools/north-tech/calendar", headers=device.headers)
    assert public.status_code == 200, public.text
    assert public.json()["terms"] == VALID_TERMS
    assert public.json()["holidays"] == ["2026-10-01", "2026-10-02", "2026-10-03"]

    # 审计：只记录数量与备注长度，不落校历全文
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"schoolId": school_id, "action": "school.calendar.update"},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    logs = audit.json()["items"]
    assert len(logs) == 1
    assert logs[0]["actorType"] == "admin" and logs[0]["actorId"] == "admin"
    assert logs[0]["detail"] == {
        "termCount": 2,
        "holidayCount": 3,
        "calendarNoteLength": len("以北理工官网为准"),
    }
    assert "以北理工官网为准" not in str(logs[0]["detail"])

    # 整体替换：清空学期/假期与备注
    replaced = client.put(
        f"/v1/admin/schools/{school_id}/calendar",
        json={"terms": [], "holidays": []},
        headers=_admin_idem(),
    )
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["calendarNote"] == ""
    assert replaced.json()["terms"] == []
    assert replaced.json()["holidays"] == []
    assert (
        client.get("/v1/schools/north-tech/calendar", headers=device.headers).status_code == 200
    )


def test_put_calendar_validation(client: TestClient) -> None:
    school_id = _create_school(client)["id"]
    url = f"/v1/admin/schools/{school_id}/calendar"

    def _invalid(payload: dict) -> None:
        response = client.put(url, json=payload, headers=_admin_idem())
        assert response.status_code == 422, response.text
        assert response.json()["kind"] == "VALIDATION_FAILED"

    # 缺少必填字段 / 日期格式非法
    _invalid({"holidays": []})
    _invalid({"terms": [], "holidays": ["2026-13-01"]})
    _invalid({"terms": [{"name": "A", "startDate": "2026-09-07", "endDate": "2027-01-15"}]})
    # 学期名称重复
    _invalid(
        {
            "terms": [
                VALID_TERMS[0],
                {**VALID_TERMS[1], "name": VALID_TERMS[0]["name"]},
            ],
            "holidays": [],
        }
    )
    # startDate > endDate
    _invalid(
        {
            "terms": [
                {
                    "name": "倒置学期",
                    "startDate": "2027-02-01",
                    "endDate": "2027-01-01",
                    "firstWeekMonday": "2027-01-01",
                }
            ],
            "holidays": [],
        }
    )
    # firstWeekMonday > endDate
    _invalid(
        {
            "terms": [
                {
                    "name": "周一越界",
                    "startDate": "2026-09-07",
                    "endDate": "2027-01-15",
                    "firstWeekMonday": "2027-01-18",
                }
            ],
            "holidays": [],
        }
    )
    # 学期区间重叠
    _invalid(
        {
            "terms": [
                VALID_TERMS[0],
                {
                    "name": "重叠学期",
                    "startDate": "2027-01-15",
                    "endDate": "2027-02-01",
                    "firstWeekMonday": "2027-01-15",
                },
            ],
            "holidays": [],
        }
    )
    # 数量上限
    _invalid(
        {
            "terms": [
                {
                    "name": f"第 {index} 学期",
                    "startDate": "2026-09-07",
                    "endDate": "2026-09-08",
                    "firstWeekMonday": "2026-09-07",
                }
                for index in range(31)
            ],
            "holidays": [],
        }
    )
    _invalid({"terms": [], "holidays": ["2026-10-01"] * 201})
    # 备注超长
    _invalid({"calendarNote": "x" * 301, "terms": [], "holidays": []})
    # 失败不落库
    current = client.get(url, headers=ADMIN_HEADERS).json()
    assert current["terms"] == [] and current["holidays"] == []
