"""P1-E1 管理台审核策略（10-A4）：先发后审、学校敏感词、发布上限与复核处置。"""

from __future__ import annotations

import json
import uuid

from fastapi.testclient import TestClient
from helpers import (
    ADMIN_HEADERS,
    DeviceClient,
    admin_decide,
    assert_problem,
    create_pending_post,
    moderation_item_for_post,
    post_payload,
)

from app.core.config import settings


def _admin_idem() -> dict[str, str]:
    return {**ADMIN_HEADERS, "Idempotency-Key": f"admin-key-{uuid.uuid4()}"}


def _create_school(client: TestClient, slug: str, name: str) -> dict:
    response = client.post(
        "/v1/admin/schools",
        json={
            "slug": slug,
            "name": name,
            "shortName": name[:4],
            "city": "测试市",
            "status": "pilot",
            "campuses": [{"id": "main", "name": "主校区", "code": "01"}],
        },
        headers=_admin_idem(),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _put_policy(
    client: TestClient,
    school_id: str,
    *,
    review_mode: str,
    sensitive_words: list[str],
    post_daily_limit: int | None = None,
    include_limit: bool = True,
):
    payload: dict[str, object] = {
        "reviewMode": review_mode,
        "sensitiveWords": sensitive_words,
    }
    if include_limit:
        payload["postDailyLimit"] = post_daily_limit
    return client.put(
        f"/v1/admin/schools/{school_id}/moderation-policy",
        json=payload,
        headers=_admin_idem(),
    )


def test_moderation_policy_auth_defaults_and_validation(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    url = f"/v1/admin/schools/{school_id}/moderation-policy"
    assert_problem(client.get(url), 401, "UNAUTHORIZED")
    assert_problem(
        client.get(url, headers={"Authorization": "Bearer wrong-token"}), 401, "UNAUTHORIZED"
    )
    assert_problem(client.get(url, headers=device.headers), 401, "UNAUTHORIZED")

    # 缺少 Idempotency-Key → 400
    assert_problem(
        client.put(
            url,
            json={"reviewMode": "pre", "sensitiveWords": []},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )
    missing = uuid.uuid4()
    assert_problem(
        client.get(f"/v1/admin/schools/{missing}/moderation-policy", headers=ADMIN_HEADERS),
        404,
        "NOT_FOUND",
    )
    assert_problem(
        _put_policy(client, str(missing), review_mode="pre", sensitive_words=[]),
        404,
        "NOT_FOUND",
    )

    # 未配置：默认先审后发 + 跟随全局上限
    default = client.get(url, headers=ADMIN_HEADERS)
    assert default.status_code == 200, default.text
    body = default.json()
    assert body == {
        "schoolId": school_id,
        "reviewMode": "pre",
        "sensitiveWords": [],
        "effectivePostDailyLimit": settings.post_daily_limit,
    }

    # 新学校同样默认
    created = _create_school(client, "north-tech", "北方理工大学")
    new_default = client.get(
        f"/v1/admin/schools/{created['id']}/moderation-policy", headers=ADMIN_HEADERS
    ).json()
    assert new_default["reviewMode"] == "pre"
    assert new_default["effectivePostDailyLimit"] == settings.post_daily_limit

    # 校验失败 → 422
    bad_cases = [
        {"reviewMode": "auto", "sensitiveWords": []},
        {"reviewMode": "pre"},
        {"reviewMode": "pre", "sensitiveWords": ["   "]},
        {"reviewMode": "pre", "sensitiveWords": ["超长" * 13]},
        {"reviewMode": "pre", "sensitiveWords": [f"词{index}" for index in range(201)]},
        {"reviewMode": "pre", "sensitiveWords": [], "postDailyLimit": -1},
        {"reviewMode": "pre", "sensitiveWords": [], "postDailyLimit": 101},
        {"reviewMode": "pre", "sensitiveWords": [], "postDailyLimit": "many"},
    ]
    for payload in bad_cases:
        response = client.put(url, json=payload, headers=_admin_idem())
        assert response.status_code == 422, f"{payload}: {response.text}"
        assert response.json()["kind"] == "VALIDATION_FAILED"


def test_moderation_policy_put_get_clear_and_audit(
    client: TestClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    url = f"/v1/admin/schools/{school_id}/moderation-policy"

    saved = _put_policy(
        client,
        school_id,
        review_mode="post",
        sensitive_words=[" 校园贷 ", "代写", "代写"],
        post_daily_limit=2,
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["schoolId"] == school_id
    assert body["reviewMode"] == "post"
    assert body["sensitiveWords"] == ["校园贷", "代写"]
    assert body["postDailyLimit"] == 2
    assert body["effectivePostDailyLimit"] == 2
    assert body["updatedAt"] and body["updatedBy"] == "admin"

    fetched = client.get(url, headers=ADMIN_HEADERS).json()
    assert fetched == body

    # 审计：记录模式/词数量/覆盖值，不记录词表全文
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"schoolId": school_id, "action": "school.moderation_policy.update"},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    logs = audit.json()["items"]
    assert len(logs) == 1
    assert logs[0]["actorType"] == "admin" and logs[0]["actorId"] == "admin"
    assert logs[0]["detail"] == {
        "reviewMode": "post",
        "sensitiveWordCount": 2,
        "postDailyLimit": 2,
    }
    dumped = json.dumps(logs, ensure_ascii=False)
    assert "校园贷" not in dumped and "代写" not in dumped

    # 显式 null 清除覆盖 → 跟随全局
    cleared = _put_policy(
        client, school_id, review_mode="pre", sensitive_words=[], post_daily_limit=None
    )
    assert cleared.status_code == 200, cleared.text
    cleared_body = cleared.json()
    assert cleared_body["reviewMode"] == "pre"
    assert cleared_body["sensitiveWords"] == []
    assert "postDailyLimit" not in cleared_body
    assert cleared_body["effectivePostDailyLimit"] == settings.post_daily_limit

    # 省略 postDailyLimit 同样清除覆盖；0 表示不限
    unlimited = _put_policy(
        client, school_id, review_mode="pre", sensitive_words=[], post_daily_limit=0
    )
    assert unlimited.status_code == 200, unlimited.text
    assert unlimited.json()["postDailyLimit"] == 0
    assert unlimited.json()["effectivePostDailyLimit"] == 0

    omitted = _put_policy(
        client,
        school_id,
        review_mode="pre",
        sensitive_words=[],
        include_limit=False,
    )
    assert omitted.status_code == 200, omitted.text
    assert "postDailyLimit" not in omitted.json()
    assert omitted.json()["effectivePostDailyLimit"] == settings.post_daily_limit


def test_post_mode_publish_review_and_moderation_flow(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    other = make_device()

    saved = _put_policy(
        client,
        school_id,
        review_mode="post",
        sensitive_words=["校园贷"],
        post_daily_limit=None,
    )
    assert saved.status_code == 200, saved.text
    # 敏感词仅管理端可见，不通过公开 /schools 暴露
    public_schools = client.get("/v1/schools", headers=other.headers)
    assert public_schools.status_code == 200
    assert "校园贷" not in public_schools.text

    # 先发后审：新帖机审打码后立即 published，但仍进入待复核队列
    first = create_pending_post(
        device,
        school_id,
        title="校园贷求助",
        body="遇到校园贷怎么办，手机 13800138000，详情面谈。",
        tags=["求助"],
    )
    assert first["status"] == "published"
    assert "[已打码:手机号]" in first["body"]
    assert "13800138000" not in first["body"]

    # 其他用户立即可见
    listing = other.api("GET", "/v1/community/posts", school_id=school_id).json()
    assert [item["id"] for item in listing["items"]] == [first["id"]]
    visible = other.api("GET", f"/v1/community/posts/{first['id']}", school_id=school_id)
    assert visible.status_code == 200 and visible.json()["status"] == "published"

    item = moderation_item_for_post(client, school_id, first["id"])
    assert item["content"]["reviewMode"] == "post"
    assert item["content"]["postStatus"] == "published"
    assert "sensitive_word:校园贷" in item["matchedRules"]
    assert item["riskScore"] >= 0.7
    assert "13800138000" not in item["preview"]

    # 管理台复核通过：关闭队列项、保持 published、通知复核通过
    approved = admin_decide(client, item["id"], "approve", "复核无误")
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert approved.json()["decision"] == "approve"
    still_published = other.api("GET", f"/v1/community/posts/{first['id']}", school_id=school_id)
    assert still_published.json()["status"] == "published"
    notes = device.api("GET", "/v1/notifications").json()["items"]
    approved_notes = [note for note in notes if note["type"] == "post_approved"]
    assert approved_notes and "复核通过" in approved_notes[0]["title"]
    assert moderation_item_for_post(client, school_id, first["id"], status="approved")

    # 复核驳回：已发布帖转 rejected，通知作者，可修改重提
    second = create_pending_post(
        device, school_id, title="先发后审第二条", body="这是一条普通的学习互助帖子。"
    )
    assert second["status"] == "published"
    second_item = moderation_item_for_post(client, school_id, second["id"])
    assert second_item["content"]["reviewMode"] == "post"
    rejected = admin_decide(client, second_item["id"], "reject", "内容与学习无关，请修改")
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "rejected"
    author_view = device.api(
        "GET", f"/v1/community/posts/{second['id']}", school_id=school_id
    ).json()
    assert author_view["status"] == "rejected"
    assert author_view["rejectionReason"] == "内容与学习无关，请修改"
    assert other.api("GET", "/v1/community/posts", school_id=school_id).json()["items"][0][
        "id"
    ] == first["id"]
    notes = device.api("GET", "/v1/notifications").json()["items"]
    rejected_notes = [note for note in notes if note["type"] == "post_rejected"]
    assert rejected_notes and "复核" in rejected_notes[0]["title"]
    assert "内容与学习无关，请修改" in rejected_notes[0]["body"]

    # 修改重提：先发后审下再次直接发布并生成新的待复核项
    resubmit = device.api(
        "PATCH",
        f"/v1/community/posts/{second['id']}",
        json_body={"title": "修改后的学习互助", "body": "周五晚图书馆一起复习高数，欢迎同学。"},
        school_id=school_id,
        idem=True,
    )
    assert resubmit.status_code == 200, resubmit.text
    assert resubmit.json()["status"] == "published"
    assert "rejectionReason" not in resubmit.json()
    new_item = moderation_item_for_post(client, school_id, second["id"])
    assert new_item["id"] != second_item["id"]
    assert new_item["content"]["title"] == "修改后的学习互助"
    assert new_item["content"]["reviewMode"] == "post"

    # 下架沿用既有语义
    third = create_pending_post(
        device, school_id, title="将被下架的帖子", body="这条帖子将在复核时被下架处理。"
    )
    assert third["status"] == "published"
    third_item = moderation_item_for_post(client, school_id, third["id"])
    takedown = admin_decide(client, third_item["id"], "takedown", "经复核需下架")
    assert takedown.status_code == 200, takedown.text
    assert takedown.json()["status"] == "takedown"
    removed = device.api("GET", f"/v1/community/posts/{third['id']}", school_id=school_id).json()
    assert removed["status"] == "removed"
    notes = device.api("GET", "/v1/notifications").json()["items"]
    assert any(note["type"] == "post_takedown" for note in notes)

    # 切回先审后发：恢复默认，学校敏感词不再生效，内置词库仍生效
    restored = _put_policy(
        client, school_id, review_mode="pre", sensitive_words=[], post_daily_limit=None
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["reviewMode"] == "pre"

    pre_post = create_pending_post(
        device, school_id, title="切回先审后发", body="校园贷这个词清理后不应再命中学校词库。"
    )
    assert pre_post["status"] == "pending_review"
    pre_item = moderation_item_for_post(client, school_id, pre_post["id"])
    assert pre_item["content"]["reviewMode"] == "pre"
    assert "sensitive_word:校园贷" not in pre_item["matchedRules"]
    assert pre_item["riskScore"] == 0

    risky = create_pending_post(
        device, school_id, title="内置词仍生效", body="这里提供代考服务，欢迎咨询。"
    )
    risky_item = moderation_item_for_post(client, school_id, risky["id"])
    assert "sensitive_word:代考" in risky_item["matchedRules"]
    assert risky_item["riskScore"] >= 0.9


def test_school_sensitive_words_in_pre_mode_and_daily_limit(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    example_school_id = demo_school["id"]
    other_school = _create_school(client, "south-tech", "南方理工大学")
    other_school_id = other_school["id"]
    other = make_device()

    saved = _put_policy(
        client,
        other_school_id,
        review_mode="pre",
        sensitive_words=["夜不归宿"],
        post_daily_limit=1,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["effectivePostDailyLimit"] == 1

    # 先审后发 + 学校敏感词加入词库（权重 0.7）
    post = create_pending_post(
        device,
        other_school_id,
        title="夜不归宿怎么办",
        body="周末夜不归宿会不会被辅导员找？求经验。",
    )
    assert post["status"] == "pending_review"
    item = moderation_item_for_post(client, other_school_id, post["id"])
    assert "sensitive_word:夜不归宿" in item["matchedRules"]
    assert item["riskScore"] >= 0.7
    assert item["content"]["reviewMode"] == "pre"

    # 学校覆盖上限 1：该用户在该校第二条 429；其他用户不受影响
    blocked = device.api(
        "POST",
        "/v1/community/posts",
        json_body=post_payload(title="第二条超限"),
        school_id=other_school_id,
        idem=True,
    )
    body = assert_problem(blocked, 429, "RATE_LIMITED_API")
    assert body["details"]["limit"] == 1
    assert int(blocked.headers["Retry-After"]) >= 1
    assert create_pending_post(other, other_school_id, title="其他用户的帖子")[
        "status"
    ] == "pending_review"

    # 学校隔离：device 在另一所学校发帖不受该校上限影响
    example_post = create_pending_post(device, example_school_id, title="示例学校发帖")
    assert example_post["status"] == "pending_review"

    # 覆盖值 0 = 不限
    unlimited = _put_policy(
        client,
        other_school_id,
        review_mode="pre",
        sensitive_words=["夜不归宿"],
        post_daily_limit=0,
    )
    assert unlimited.status_code == 200, unlimited.text
    assert unlimited.json()["effectivePostDailyLimit"] == 0
    assert create_pending_post(device, other_school_id, title="不限后第二条")[
        "status"
    ] == "pending_review"
    assert create_pending_post(device, other_school_id, title="不限后第三条")[
        "status"
    ] == "pending_review"

    # 清除覆盖：恢复全局上限
    cleared = _put_policy(
        client,
        other_school_id,
        review_mode="pre",
        sensitive_words=[],
        post_daily_limit=None,
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["effectivePostDailyLimit"] == settings.post_daily_limit

    # 统计按学校隔离：示例学校也设上限 1，device 在该校已有 1 条 → 第二条 429
    example_policy = _put_policy(
        client,
        example_school_id,
        review_mode="pre",
        sensitive_words=[],
        post_daily_limit=1,
    )
    assert example_policy.status_code == 200, example_policy.text
    example_blocked = device.api(
        "POST",
        "/v1/community/posts",
        json_body=post_payload(title="示例学校第二条"),
        school_id=example_school_id,
        idem=True,
    )
    blocked_body = assert_problem(example_blocked, 429, "RATE_LIMITED_API")
    assert blocked_body["details"]["limit"] == 1
    # 另一用户在该校第一条可发
    assert create_pending_post(other, example_school_id, title="示例学校另一用户")[
        "status"
    ] == "pending_review"
