"""P1-C 审核台与举报处置测试（08-A1～A5、F-ADMIN-02 后端）。"""

from __future__ import annotations

import json
import uuid

from fastapi.testclient import TestClient
from helpers import (
    ADMIN_HEADERS,
    DeviceClient,
    admin_decide,
    approve_post,
    assert_problem,
    create_pending_post,
    moderation_item_for_post,
    post_payload,
)
from sqlmodel import Session

from app.core.config import settings
from app.core.db import engine
from app.domains.school.models import Campus, School


def _create_other_school() -> str:
    with Session(engine) as session:
        school = School(
            slug="other-univ",
            name="另一所大学",
            short_name="另一大",
            status="pilot",
            policy={},
        )
        session.add(school)
        session.flush()
        session.add(Campus(school_id=school.id, id="main", name="主校区"))
        session.commit()
        return str(school.id)


def _queue(client: TestClient, **params: object) -> dict:
    response = client.get("/v1/admin/moderation/queue", params=params, headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def test_admin_auth_checks(client: TestClient, device: DeviceClient, monkeypatch) -> None:
    assert_problem(client.get("/v1/admin/moderation/queue"), 401, "UNAUTHORIZED")
    assert_problem(
        client.get("/v1/admin/moderation/queue", headers={"Authorization": "Bearer wrong-token"}),
        401,
        "UNAUTHORIZED",
    )
    # 普通用户 token 不能访问管理端
    assert_problem(
        client.get("/v1/admin/moderation/queue", headers=device.headers),
        401,
        "UNAUTHORIZED",
    )
    assert_problem(client.get("/v1/admin/audit-logs"), 401, "UNAUTHORIZED")
    # 未配置管理员令牌时管理端禁用（403）
    monkeypatch.setattr(settings, "admin_token", "")
    assert_problem(
        client.get("/v1/admin/moderation/queue", headers=ADMIN_HEADERS),
        403,
        "FORBIDDEN",
    )


def test_moderation_queue_filters_and_ordering(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    other = make_device()
    risky = create_pending_post(
        device,
        school_id,
        title="代考高数",
        body="可以帮你代考，安全靠谱。",
        tags=["代考"],
    )
    clean_study = create_pending_post(device, school_id, title="自习搭子", body="图书馆一起自习吧")
    clean_sport = create_pending_post(
        device, school_id, type="sport", title="跑步搭子", body="操场夜跑五公里"
    )

    # 待审队列按风险分优先排序
    queue = _queue(client, schoolId=school_id, targetType="post")
    ids = [item["targetId"] for item in queue["items"]]
    assert ids[0] == risky["id"]
    assert set(ids) == {risky["id"], clean_study["id"], clean_sport["id"]}
    assert queue["items"][0]["riskScore"] >= 0.9
    assert "sensitive_word:代考" in queue["items"][0]["matchedRules"]
    assert queue["items"][0]["content"]["contact"] == "13800138000"

    # 按帖子类型筛选
    sport_queue = _queue(client, schoolId=school_id, targetType="post", type="sport")
    assert [item["targetId"] for item in sport_queue["items"]] == [clean_sport["id"]]

    # 按最低风险分筛选
    high_risk = _queue(client, schoolId=school_id, targetType="post", minRisk=0.5)
    assert [item["targetId"] for item in high_risk["items"]] == [risky["id"]]

    # 时间筛选
    assert _queue(client, schoolId=school_id, **{"from": "2099-01-01T00:00:00Z"})["items"] == []
    assert len(_queue(client, schoolId=school_id, to="2099-01-01T00:00:00Z")["items"]) == 3

    # 分页 limit=1
    page1 = _queue(client, schoolId=school_id, limit=1)
    assert len(page1["items"]) == 1
    assert page1["page"]["hasMore"] is True
    page2 = _queue(client, schoolId=school_id, limit=1, cursor=page1["page"]["nextCursor"])
    assert len(page2["items"]) == 1
    assert page2["items"][0]["id"] != page1["items"][0]["id"]

    # 其他学校不可见
    other_school_id = _create_other_school()
    assert _queue(client, schoolId=other_school_id)["items"] == []
    assert_problem(
        client.get(
            "/v1/admin/moderation/queue",
            params={"schoolId": "bad-uuid"},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        client.get(
            "/v1/admin/moderation/queue",
            params={"cursor": "bad-cursor"},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )

    # 处置后按状态筛选
    approved_item = approve_post(client, school_id, clean_study["id"])
    assert approved_item["id"] == moderation_item_for_post(
        client, school_id, clean_study["id"], status="approved"
    )["id"]
    approved_queue = _queue(client, schoolId=school_id, status="approved")
    assert [item["targetId"] for item in approved_queue["items"]] == [clean_study["id"]]
    # 已处置项不可重复处置
    assert_problem(admin_decide(client, approved_item["id"], "reject", "改判"), 409, "CONFLICT")

    # 举报也进入同一队列（targetType=report），且不同学校帖子不可被跨校举报
    report = other.api(
        "POST",
        "/v1/community/reports",
        json_body={
            "targetType": "post",
            "targetId": clean_sport["id"],
            "reason": "abuse",
            "detail": "言语不当",
        },
        school_id=school_id,
        idem=True,
    )
    assert report.status_code == 201
    report_items = _queue(client, schoolId=school_id, targetType="report")["items"]
    assert len(report_items) == 1
    assert report_items[0]["targetId"] == report.json()["id"]
    assert report_items[0]["matchedRules"] == ["report.reason:abuse"]
    assert report_items[0]["riskScore"] == 0.7
    assert report_items[0]["content"]["targetPreview"] == "帖子《跑步搭子》"


def test_batch_decision_audit_and_ban(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    other = make_device()
    p1 = create_pending_post(device, school_id, title="批量一", body="内容正常的帖子一")
    p2 = create_pending_post(device, school_id, title="批量二", body="内容正常的帖子二")
    p3 = create_pending_post(device, school_id, title="批量三", body="内容正常的帖子三")
    approve_post(client, school_id, p1["id"])

    # 校验：理由必填、ids 数量上限
    assert_problem(
        client.post(
            "/v1/admin/moderation/batch-decision",
            json={"ids": [p2["id"]], "decision": "approve", "reason": "   "},
            headers={**ADMIN_HEADERS, "Idempotency-Key": "batch-key-invalid-0001"},
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        client.post(
            "/v1/admin/moderation/batch-decision",
            json={
                "ids": [str(uuid.uuid4()) for _ in range(51)],
                "decision": "approve",
                "reason": "过多",
            },
            headers={**ADMIN_HEADERS, "Idempotency-Key": "batch-key-invalid-0002"},
        ),
        422,
        "VALIDATION_FAILED",
    )

    item2 = moderation_item_for_post(client, school_id, p2["id"])
    item3 = moderation_item_for_post(client, school_id, p3["id"])
    item1 = moderation_item_for_post(client, school_id, p1["id"], status="approved")
    missing = str(uuid.uuid4())
    batch = client.post(
        "/v1/admin/moderation/batch-decision",
        json={
            "ids": [item2["id"], item3["id"], item1["id"], missing],
            "decision": "approve",
            "reason": "批量通过",
            "note": "人工复核无误",
        },
        headers={**ADMIN_HEADERS, "Idempotency-Key": "batch-key-valid-0001"},
    )
    assert batch.status_code == 200, batch.text
    result = batch.json()
    assert {item["id"] for item in result["items"]} == {item2["id"], item3["id"]}
    assert all(item["status"] == "approved" for item in result["items"])
    error_ids = {error["id"] for error in result["errors"]}
    assert error_ids == {item1["id"], missing}
    kinds = {error["id"]: error["kind"] for error in result["errors"]}
    assert kinds[item1["id"]] == "CONFLICT"
    assert kinds[missing] == "NOT_FOUND"

    # 批量通过后作者收到 post_approved 通知
    author_notes = device.api("GET", "/v1/notifications").json()["items"]
    approved_notes = [item for item in author_notes if item["type"] == "post_approved"]
    assert len(approved_notes) >= 3

    # 08-A5 审计日志：动作/理由/操作人可查，但不含正文全文与联系方式
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"schoolId": school_id, "action": "moderation.approve", "limit": 100},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    logs = audit.json()["items"]
    assert len(logs) >= 3
    first = logs[0]
    assert first["actorType"] == "admin"
    assert first["actorId"] == "admin"
    assert first["action"] == "moderation.approve"
    assert first["detail"]["reason"] in {"内容符合规范", "批量通过"}
    dumped = json.dumps(logs, ensure_ascii=False)
    assert "13800138000" not in dumped
    assert "内容正常的帖子" not in dumped
    assert "body" not in json.dumps(first["detail"])
    assert "contact" not in json.dumps(first["detail"])

    # 审计时间筛选与非法参数
    assert (
        client.get(
            "/v1/admin/audit-logs",
            params={"from": "2099-01-01T00:00:00Z"},
            headers=ADMIN_HEADERS,
        ).json()["items"]
        == []
    )
    assert_problem(
        client.get(
            "/v1/admin/audit-logs",
            params={"schoolId": "bad"},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )

    # 举报 → 封禁作者；被封禁账号不能再发帖/申请/举报
    p4 = create_pending_post(device, school_id, title="待举报帖子", body="这条帖子将被举报违规内容")
    approve_post(client, school_id, p4["id"])
    report = other.api(
        "POST",
        "/v1/community/reports",
        json_body={
            "targetType": "post",
            "targetId": p4["id"],
            "reason": "fraud",
            "detail": "疑似诈骗",
        },
        school_id=school_id,
        idem=True,
    )
    assert report.status_code == 201
    report_item = _queue(client, schoolId=school_id, targetType="report")["items"][0]
    banned = admin_decide(client, report_item["id"], "ban", "确认诈骗，封禁账号")
    assert banned.status_code == 200, banned.text
    assert banned.json()["decision"] == "ban"

    # 原帖下架，作者收到 post_takedown，举报人收到 report_decided
    author_post = device.api("GET", f"/v1/community/posts/{p4['id']}", school_id=school_id).json()
    assert author_post["status"] == "removed"
    reporter_notes = other.api("GET", "/v1/notifications").json()["items"]
    assert any(item["type"] == "report_decided" for item in reporter_notes)
    assert "13800138000" not in json.dumps(reporter_notes, ensure_ascii=False)
    # 举报回执
    my_reports = other.api("GET", "/v1/community/reports/mine", school_id=school_id).json()["items"]
    assert my_reports[0]["status"] == "accepted"
    assert "封禁" in my_reports[0]["resolution"]

    assert_problem(
        device.api(
            "POST",
            "/v1/community/posts",
            json_body=post_payload(title="封禁后发帖"),
            school_id=school_id,
            idem=True,
        ),
        403,
        "FORBIDDEN",
    )
    assert_problem(
        device.api(
            "POST",
            "/v1/community/reports",
            json_body={"targetType": "post", "targetId": p1["id"], "reason": "spam"},
            school_id=school_id,
            idem=True,
        ),
        403,
        "FORBIDDEN",
    )


def test_report_validation_and_repeat_scoring(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    reporter = make_device()
    reporter2 = make_device()
    post = create_pending_post(author, school_id, title="被举报帖子", body="一条普通内容帖子")
    approve_post(client, school_id, post["id"])

    # 不能举报自己 / 目标不存在 / 跨校不可举报
    assert_problem(
        author.api(
            "POST",
            "/v1/community/reports",
            json_body={"targetType": "post", "targetId": post["id"], "reason": "spam"},
            school_id=school_id,
            idem=True,
        ),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        reporter.api(
            "POST",
            "/v1/community/reports",
            json_body={"targetType": "post", "targetId": str(uuid.uuid4()), "reason": "spam"},
            school_id=school_id,
            idem=True,
        ),
        404,
        "NOT_FOUND",
    )
    other_school_id = _create_other_school()
    assert_problem(
        reporter.api(
            "POST",
            "/v1/community/reports",
            json_body={"targetType": "post", "targetId": post["id"], "reason": "spam"},
            school_id=other_school_id,
            idem=True,
        ),
        404,
        "NOT_FOUND",
    )

    first = reporter.api(
        "POST",
        "/v1/community/reports",
        json_body={
            "targetType": "post",
            "targetId": post["id"],
            "reason": "fraud",
            "detail": "要求先转账",
        },
        school_id=school_id,
        idem=True,
    )
    assert first.status_code == 201, first.text
    assert first.json()["status"] == "open"
    # 同一举报人对同一目标重复举报被拒
    assert_problem(
        reporter.api(
            "POST",
            "/v1/community/reports",
            json_body={"targetType": "post", "targetId": post["id"], "reason": "spam"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    # 第二名举报人：同目标已有待处理举报 → 风险分加成并记录 report.repeat
    second = reporter2.api(
        "POST",
        "/v1/community/reports",
        json_body={"targetType": "post", "targetId": post["id"], "reason": "abuse"},
        school_id=school_id,
        idem=True,
    )
    assert second.status_code == 201
    queue = _queue(client, schoolId=school_id, targetType="report")["items"]
    by_target = {item["targetId"]: item for item in queue}
    first_item = by_target[first.json()["id"]]
    second_item = by_target[second.json()["id"]]
    assert first_item["riskScore"] == 0.8
    assert first_item["matchedRules"] == ["report.reason:fraud"]
    assert second_item["riskScore"] == 0.75
    assert second_item["matchedRules"] == ["report.reason:abuse", "report.repeat:1"]

    # 驳回举报：回执举报人并保留内容
    rejected = admin_decide(client, first_item["id"], "reject", "证据不足", note="补充凭证后可再次举报")
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    my_reports = reporter.api("GET", "/v1/community/reports/mine", school_id=school_id).json()["items"]
    assert my_reports[0]["status"] == "rejected"
    assert "证据不足" in my_reports[0]["resolution"]
    assert (
        reporter.api("GET", f"/v1/community/posts/{post['id']}", school_id=school_id).json()["status"]
        == "published"
    )
    # 举报被驳回后同一举报人可再次举报（不再有 open/accepted 记录）
    again = reporter.api(
        "POST",
        "/v1/community/reports",
        json_body={"targetType": "post", "targetId": post["id"], "reason": "privacy"},
        school_id=school_id,
        idem=True,
    )
    assert again.status_code == 201

    # 举报用户并封禁：目标用户不能再发布
    user_report = reporter.api(
        "POST",
        "/v1/community/reports",
        json_body={"targetType": "user", "targetId": post["author"]["id"], "reason": "abuse"},
        school_id=school_id,
        idem=True,
    )
    assert user_report.status_code == 201, user_report.text
    user_item = next(
        item
        for item in _queue(client, schoolId=school_id, targetType="report")["items"]
        if item["targetId"] == user_report.json()["id"]
    )
    assert user_item["content"]["targetPreview"].startswith("用户 同学-")
    banned = admin_decide(client, user_item["id"], "ban", "多次违规")
    assert banned.status_code == 200
    assert_problem(
        author.api(
            "POST",
            "/v1/community/posts",
            json_body=post_payload(title="封禁后不能再发"),
            school_id=school_id,
            idem=True,
        ),
        403,
        "FORBIDDEN",
    )
    # 被封禁用户的帖子仍在广场可见（封禁用户不自动下架历史帖子），但账号无法再互动
    assert (
        reporter.api("GET", f"/v1/community/posts/{post['id']}", school_id=school_id).json()["status"]
        == "published"
    )
