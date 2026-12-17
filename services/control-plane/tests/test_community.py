"""P1-C 搭子广场验收测试（覆盖 06-A1～A10）。"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

from fastapi.testclient import TestClient
from helpers import (
    ADMIN_HEADERS,
    DeviceClient,
    admin_decide,
    approve_post,
    assert_problem,
    create_pending_post,
    moderation_item_for,
    moderation_item_for_post,
    post_payload,
)
from sqlmodel import Session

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


def _today_noon_utc(offset_days: int = 0) -> str:
    tz = timezone(timedelta(hours=8))
    now_local = datetime.now(tz)
    target = now_local.replace(hour=12, minute=0, second=0, microsecond=0) + timedelta(
        days=offset_days
    )
    return target.astimezone(UTC).isoformat()


def test_create_post_validation_visibility_and_school_isolation(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]

    # 06-A1 必填项缺失/非法枚举/空白内容不可提交
    missing = post_payload()
    missing.pop("contact")
    assert_problem(
        device.api(
            "POST", "/v1/community/posts", json_body=missing, school_id=school_id, idem=True
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        device.api(
            "POST",
            "/v1/community/posts",
            json_body=post_payload(type="meal"),
            school_id=school_id,
            idem=True,
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        device.api(
            "POST",
            "/v1/community/posts",
            json_body=post_payload(title="   "),
            school_id=school_id,
            idem=True,
        ),
        422,
        "VALIDATION_FAILED",
    )
    campus_bad = assert_problem(
        device.api(
            "POST",
            "/v1/community/posts",
            json_body=post_payload(campusId="not-exist"),
            school_id=school_id,
            idem=True,
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert campus_bad["details"]["field"] == "campusId"

    # 缺少/非法/未知学校上下文
    assert_problem(
        device.api("GET", "/v1/community/posts"), 400, "BAD_REQUEST"
    )
    assert_problem(
        device.api(
            "GET", "/v1/community/posts", headers={"X-School-Id": "not-a-uuid"}
        ),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        device.api("GET", "/v1/community/posts", school_id="00000000-0000-4000-8000-000000000000"),
        404,
        "NOT_FOUND",
    )

    # 06-A10 新帖 pending_review，仅作者可见
    post = create_pending_post(device, school_id)
    post_id = post["id"]
    assert post["status"] == "pending_review"
    assert post["author"]["nickname"].startswith("同学-")
    assert post["contact"] == "13800138000"
    assert post["capacity"] == 3
    assert post["acceptedCount"] == 0
    assert post["applicationCount"] == 0
    assert post["myApplicationStatus"] == "none"
    assert post["campusId"] == "main"

    assert device.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).status_code == 200
    mine = device.api("GET", "/v1/community/posts/mine", school_id=school_id)
    assert mine.status_code == 200
    assert [item["id"] for item in mine.json()["items"]] == [post_id]

    other = make_device()
    assert_problem(
        other.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id),
        404,
        "NOT_FOUND",
    )
    public_list = other.api("GET", "/v1/community/posts", school_id=school_id)
    assert public_list.status_code == 200
    assert public_list.json()["items"] == []

    # 06-A7 学校隔离：另一所学校看不到 example-univ 的帖子
    other_school_id = _create_other_school()
    assert other.api("GET", "/v1/community/posts", school_id=other_school_id).json()["items"] == []
    assert_problem(
        other.api("GET", f"/v1/community/posts/{post_id}", school_id=other_school_id),
        404,
        "NOT_FOUND",
    )
    other_post = create_pending_post(other, other_school_id, title="另一校的搭子帖")
    assert_problem(
        device.api("GET", f"/v1/community/posts/{other_post['id']}", school_id=school_id),
        404,
        "NOT_FOUND",
    )


def test_publish_contact_visibility_and_application_capacity(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    applicant1 = make_device()
    applicant2 = make_device()
    applicant3 = make_device()
    applicant4 = make_device()
    applicant5 = make_device()

    post = create_pending_post(author, school_id, capacity=2, contactPolicy="on_accept")
    post_id = post["id"]
    approve_post(client, school_id, post_id)

    detail = applicant1.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id)
    assert detail.status_code == 200
    body = detail.json()
    assert body["status"] == "published"
    assert "contact" not in body  # 默认不公开联系方式
    assert body["author"]["nickname"].startswith("同学-")

    # 06-A3 发起人展示昵称与学院（可空），不含学号
    profile = author.api("PATCH", "/v1/community/me/profile", json_body={"college": "计算机学院"})
    assert profile.status_code == 200
    body = applicant1.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()
    assert body["author"]["college"] == "计算机学院"
    assert "studentId" not in body["author"]

    # 06-A4 报名与重复申请保护
    apply1 = applicant1.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "我想一起复习高数"},
        school_id=school_id,
        idem=True,
    )
    assert apply1.status_code == 201, apply1.text
    app1 = apply1.json()
    assert app1["status"] == "pending"
    assert_problem(
        applicant1.api(
            "POST",
            f"/v1/community/posts/{post_id}/applications",
            json_body={"message": "再申请一次"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    assert_problem(
        author.api(
            "POST",
            f"/v1/community/posts/{post_id}/applications",
            json_body={"message": "自己申请自己"},
            school_id=school_id,
            idem=True,
        ),
        400,
        "BAD_REQUEST",
    )
    apply2 = applicant2.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "我也来"},
        school_id=school_id,
        idem=True,
    )
    assert apply2.status_code == 201
    app2 = apply2.json()

    # 仅作者可查看报名列表；非作者 403
    assert_problem(
        applicant1.api("GET", f"/v1/community/posts/{post_id}/applications", school_id=school_id),
        403,
        "FORBIDDEN",
    )
    author_list = author.api("GET", f"/v1/community/posts/{post_id}/applications", school_id=school_id)
    assert author_list.status_code == 200
    listed = author_list.json()["items"]
    assert {item["id"] for item in listed} == {app1["id"], app2["id"]}
    assert all(item["applicantNickname"].startswith("同学-") for item in listed)

    # 仅作者可决定
    assert_problem(
        applicant1.api(
            "POST",
            f"/v1/community/applications/{app1['id']}/decision",
            json_body={"decision": "accept"},
            idem=True,
        ),
        403,
        "FORBIDDEN",
    )
    decide1 = author.api(
        "POST",
        f"/v1/community/applications/{app1['id']}/decision",
        json_body={"decision": "accept", "note": "欢迎加入"},
        idem=True,
    )
    assert decide1.status_code == 200, decide1.text
    assert decide1.json()["status"] == "accepted"
    assert decide1.json()["note"] == "欢迎加入"
    # 已处理不可重复决定
    assert_problem(
        author.api(
            "POST",
            f"/v1/community/applications/{app1['id']}/decision",
            json_body={"decision": "reject"},
            idem=True,
        ),
        409,
        "CONFLICT",
    )

    # 报名通过后申请人可见联系方式；未通过/其他人不可见
    accepted_detail = applicant1.api(
        "GET", f"/v1/community/posts/{post_id}", school_id=school_id
    ).json()
    assert accepted_detail["contact"] == "13800138000"
    assert accepted_detail["myApplicationStatus"] == "accepted"
    pending_detail = applicant2.api(
        "GET", f"/v1/community/posts/{post_id}", school_id=school_id
    ).json()
    assert "contact" not in pending_detail
    assert pending_detail["myApplicationStatus"] == "pending"
    assert "contact" not in applicant3.api(
        "GET", f"/v1/community/posts/{post_id}", school_id=school_id
    ).json()

    reject2 = author.api(
        "POST",
        f"/v1/community/applications/{app2['id']}/decision",
        json_body={"decision": "reject", "note": "人数有限"},
        idem=True,
    )
    assert reject2.status_code == 200
    assert reject2.json()["status"] == "rejected"
    rejected_detail = applicant2.api(
        "GET", f"/v1/community/posts/{post_id}", school_id=school_id
    ).json()
    assert rejected_detail["myApplicationStatus"] == "rejected"
    assert "contact" not in rejected_detail

    # 名额上限：capacity=2，再通过 1 人满员，第 4 人不可再通过/申请
    apply3 = applicant3.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "我也想去"},
        school_id=school_id,
        idem=True,
    )
    assert apply3.status_code == 201
    apply4 = applicant4.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "还有名额吗"},
        school_id=school_id,
        idem=True,
    )
    assert apply4.status_code == 201
    accept3 = author.api(
        "POST",
        f"/v1/community/applications/{apply3.json()['id']}/decision",
        json_body={"decision": "accept"},
        idem=True,
    )
    assert accept3.status_code == 200
    assert_problem(
        author.api(
            "POST",
            f"/v1/community/applications/{apply4.json()['id']}/decision",
            json_body={"decision": "accept"},
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    assert_problem(
        applicant5.api(
            "POST",
            f"/v1/community/posts/{post_id}/applications",
            json_body={"message": "满了吗"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )

    # 06-A6 我的申请：查看状态与关联帖子
    my_apps = applicant1.api("GET", "/v1/community/applications/mine", school_id=school_id)
    assert my_apps.status_code == 200
    items = my_apps.json()["items"]
    assert len(items) == 1
    assert items[0]["status"] == "accepted"
    assert items[0]["post"]["id"] == post_id
    assert items[0]["post"]["contact"] == "13800138000"
    rejected_apps = applicant2.api("GET", "/v1/community/applications/mine", school_id=school_id)
    assert rejected_apps.json()["items"][0]["status"] == "rejected"
    assert rejected_apps.json()["items"][0]["note"] == "人数有限"
    assert "contact" not in rejected_apps.json()["items"][0]["post"]


def test_remove_applicant_close_post_and_notifications(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    applicant = make_device()
    pending_applicant = make_device()
    late = make_device()

    post = create_pending_post(author, school_id, capacity=2)
    post_id = post["id"]
    approve_post(client, school_id, post_id)

    app = applicant.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "我来"},
        school_id=school_id,
        idem=True,
    ).json()
    assert (
        author.api(
            "POST",
            f"/v1/community/applications/{app['id']}/decision",
            json_body={"decision": "accept"},
            idem=True,
        ).status_code
        == 200
    )

    # 06-A5 发起人移除报名者：仅作者可移除，重复移除幂等，申请人收到通知
    assert_problem(
        applicant.api(
            "DELETE",
            f"/v1/community/posts/{post_id}/applications/{app['id']}",
            school_id=school_id,
        ),
        403,
        "FORBIDDEN",
    )
    removed = author.api(
        "DELETE", f"/v1/community/posts/{post_id}/applications/{app['id']}", school_id=school_id
    )
    assert removed.status_code == 204
    removed_again = author.api(
        "DELETE", f"/v1/community/posts/{post_id}/applications/{app['id']}", school_id=school_id
    )
    assert removed_again.status_code == 204
    my_apps = applicant.api("GET", "/v1/community/applications/mine", school_id=school_id).json()
    assert my_apps["items"][0]["status"] == "removed"
    assert "contact" not in my_apps["items"][0]["post"]

    notes = applicant.api("GET", "/v1/notifications").json()
    assert any(item["type"] == "application_removed" for item in notes["items"])
    assert all("13800138000" not in item.get("body", "") for item in notes["items"])

    # 关闭帖子：pending 自动拒绝并通知，closed 在列表可见且不可再报名
    pending = pending_applicant.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "还在吗"},
        school_id=school_id,
        idem=True,
    ).json()
    closed = author.api(
        "POST", f"/v1/community/posts/{post_id}/close", school_id=school_id, idem=True
    )
    assert closed.status_code == 200, closed.text
    assert closed.json()["status"] == "closed"
    assert_problem(
        author.api("POST", f"/v1/community/posts/{post_id}/close", school_id=school_id, idem=True),
        409,
        "CONFLICT",
    )

    public = late.api("GET", "/v1/community/posts", school_id=school_id).json()["items"]
    assert [item["id"] for item in public] == [post_id]
    assert public[0]["status"] == "closed"
    assert_problem(
        late.api(
            "POST",
            f"/v1/community/posts/{post_id}/applications",
            json_body={"message": "来晚了"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    assert_problem(
        author.api(
            "POST",
            f"/v1/community/applications/{pending['id']}/decision",
            json_body={"decision": "accept"},
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    pending_notes = pending_applicant.api("GET", "/v1/notifications").json()
    assert any(item["type"] == "application_decided" for item in pending_notes["items"])
    pending_apps = pending_applicant.api(
        "GET", "/v1/community/applications/mine", school_id=school_id
    ).json()
    assert pending_apps["items"][0]["status"] == "rejected"


def test_contact_policy_can_toggle_public_and_back(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    viewer = make_device()
    post = create_pending_post(author, school_id)
    post_id = post["id"]
    approve_post(client, school_id, post_id)
    assert "contact" not in viewer.api(
        "GET", f"/v1/community/posts/{post_id}", school_id=school_id
    ).json()

    # 06-A9 用户选择公开才展示，并可随时改回仅报名后可见
    to_public = author.api(
        "PATCH",
        f"/v1/community/posts/{post_id}/contact-policy",
        json_body={"contactPolicy": "public"},
        school_id=school_id,
    )
    assert to_public.status_code == 200
    assert to_public.json()["contactPolicy"] == "public"
    assert (
        viewer.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()["contact"]
        == "13800138000"
    )
    listed = viewer.api("GET", "/v1/community/posts", school_id=school_id).json()["items"]
    assert listed[0]["contact"] == "13800138000"

    back = author.api(
        "PATCH",
        f"/v1/community/posts/{post_id}/contact-policy",
        json_body={"contactPolicy": "on_accept"},
        school_id=school_id,
    )
    assert back.status_code == 200
    assert "contact" not in viewer.api(
        "GET", f"/v1/community/posts/{post_id}", school_id=school_id
    ).json()
    assert (
        author.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()["contact"]
        == "13800138000"
    )

    assert_problem(
        viewer.api(
            "PATCH",
            f"/v1/community/posts/{post_id}/contact-policy",
            json_body={"contactPolicy": "public"},
            school_id=school_id,
        ),
        403,
        "FORBIDDEN",
    )


def test_rejected_post_resubmit_and_appeal_flows(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    other = make_device()

    post = create_pending_post(author, school_id)
    post_id = post["id"]
    item = moderation_item_for_post(client, school_id, post_id)
    rejected = admin_decide(client, item["id"], "reject", "说明不够清楚，请补充具体时间地点")
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["decision"] == "reject"
    assert rejected.json()["decisionReason"] == "说明不够清楚，请补充具体时间地点"

    # 作者可见驳回理由；其他人 404
    author_view = author.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()
    assert author_view["status"] == "rejected"
    assert author_view["rejectionReason"] == "说明不够清楚，请补充具体时间地点"
    assert_problem(
        other.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id),
        404,
        "NOT_FOUND",
    )

    # 修改重提：状态回 pending_review，驳回理由清除
    resubmit = author.api(
        "PATCH",
        f"/v1/community/posts/{post_id}",
        json_body={"title": "周五晚图书馆高数复习搭子", "body": "周五 19:00 图书馆 3 楼，一起复习高数。"},
        school_id=school_id,
        idem=True,
    )
    assert resubmit.status_code == 200, resubmit.text
    assert resubmit.json()["status"] == "pending_review"
    assert "rejectionReason" not in resubmit.json()
    # 重提会生成新的待审队列项（旧的驳回项保留在历史中）
    new_item = moderation_item_for_post(client, school_id, post_id)
    assert new_item["id"] != item["id"]
    assert new_item["content"]["title"] == "周五晚图书馆高数复习搭子"

    # 申诉：驳回/下架可申诉，重复申诉 409
    appeal = author.api(
        "POST",
        f"/v1/community/posts/{post_id}/appeal",
        json_body={"reason": "已按要求补充了时间地点，请重新审核"},
        school_id=school_id,
        idem=True,
    )
    # 该帖已重提为 pending_review，不可申诉
    assert_problem(appeal, 409, "CONFLICT")

    approve_post(client, school_id, post_id)
    # 已发布帖子不可再修改内容
    assert_problem(
        author.api(
            "PATCH",
            f"/v1/community/posts/{post_id}",
            json_body={"title": "违规修改"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )

    # 下架后作者可申诉；管理台受理后恢复发布
    takedown_item = moderation_item_for_post(client, school_id, post_id, status="approved")
    takedown = admin_decide(client, takedown_item["id"], "takedown", "经复查需下架")
    assert takedown.status_code == 409  # 已通过项不可重复处置，需走举报或新审核
    # 通过举报处置下架
    report = other.api(
        "POST",
        "/v1/community/reports",
        json_body={"targetType": "post", "targetId": post_id, "reason": "spam", "detail": "疑似广告"},
        school_id=school_id,
        idem=True,
    )
    assert report.status_code == 201, report.text
    assert_problem(
        other.api(
            "POST",
            "/v1/community/reports",
            json_body={"targetType": "post", "targetId": post_id, "reason": "spam"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    report_item = moderation_item_for(
        client,
        target_type="report",
        target_id=report.json()["id"],
        school_id=school_id,
    )
    assert report_item["content"]["reason"] == "spam"
    assert report_item["content"]["targetPreview"] == "帖子《周五晚图书馆高数复习搭子》"
    decided = admin_decide(client, report_item["id"], "takedown", "举报成立")
    assert decided.status_code == 200, decided.text
    assert decided.json()["status"] == "takedown"

    removed_view = author.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()
    assert removed_view["status"] == "removed"
    assert other.api("GET", "/v1/community/posts", school_id=school_id).json()["items"] == []

    # 08-A4 被处置内容有申诉入口
    appeal = author.api(
        "POST",
        f"/v1/community/posts/{post_id}/appeal",
        json_body={"reason": "帖子内容为正常学习约伴，申请复核"},
        school_id=school_id,
        idem=True,
    )
    assert appeal.status_code == 201, appeal.text
    appeal_id = appeal.json()["id"]
    assert appeal.json()["status"] == "pending"
    assert_problem(
        author.api(
            "POST",
            f"/v1/community/posts/{post_id}/appeal",
            json_body={"reason": "重复提交申诉"},
            school_id=school_id,
            idem=True,
        ),
        409,
        "CONFLICT",
    )
    assert (
        author.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()[
            "appealStatus"
        ]
        == "pending"
    )

    appeals = client.get(
        "/v1/admin/appeals",
        params={"schoolId": school_id},
        headers=ADMIN_HEADERS,
    )
    assert appeals.status_code == 200
    assert [item["id"] for item in appeals.json()["items"]] == [appeal_id]
    accepted = client.post(
        f"/v1/admin/appeals/{appeal_id}/decision",
        json={"decision": "accept", "note": "复核通过"},
        headers={**ADMIN_HEADERS, "Idempotency-Key": "appeal-decision-key-0001"},
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["status"] == "accepted"
    restored = author.api("GET", f"/v1/community/posts/{post_id}", school_id=school_id).json()
    assert restored["status"] == "published"
    assert [item["id"] for item in other.api(
        "GET", "/v1/community/posts", school_id=school_id
    ).json()["items"]] == [post_id]

    notes = author.api("GET", "/v1/notifications").json()
    types = {item["type"] for item in notes["items"]}
    assert {"post_rejected", "post_approved", "post_takedown", "appeal_decided"} <= types


def test_post_daily_rate_limit(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    for index in range(5):
        create_pending_post(device, school_id, title=f"第 {index + 1} 条搭子帖")
    sixth = device.api(
        "POST",
        "/v1/community/posts",
        json_body=post_payload(title="第六条超限"),
        school_id=school_id,
        idem=True,
    )
    body = assert_problem(sixth, 429, "RATE_LIMITED_API")
    assert body["details"]["limit"] == 5
    assert int(sixth.headers["Retry-After"]) >= 1
    other = make_device()
    assert create_pending_post(other, school_id)["status"] == "pending_review"


def test_machine_moderation_masks_pii_and_explains_rules(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    post = create_pending_post(
        device,
        school_id,
        title="求助 13800138000",
        body="可代考高数，学号 2023010203，身份证 110101199003071234，详情面谈。",
        tags=["代考", "13800138000"],
        contact="微信 wx123456，电话 13900139000",
    )
    post_id = post["id"]
    assert "[已打码:手机号]" in post["title"]
    assert "13800138000" not in post["title"]
    assert "[已打码:学号]" in post["body"]
    assert "[已打码:身份证]" in post["body"]
    assert "2023010203" not in post["body"]
    assert "110101199003071234" not in post["body"]
    assert "代考" in post["body"]
    assert post["tags"] == ["代考", "[已打码:手机号]"]
    # 联系方式字段允许手机号，不打码
    assert post["contact"] == "微信 wx123456，电话 13900139000"

    item = moderation_item_for_post(client, school_id, post_id)
    rules = item["matchedRules"]
    assert "sensitive_word:代考" in rules
    assert "pii.phone" in rules
    assert "pii.student_id" in rules
    assert "pii.id_card" in rules
    assert item["riskScore"] >= 0.9
    assert "13900139000" not in item["preview"]
    assert "110101199003071234" not in item["content"]["body"]
    assert item["content"]["contact"] == "微信 wx123456，电话 13900139000"

    # 联系方式里的学号/身份证同样打码并命中
    contact_post = create_pending_post(
        device,
        school_id,
        title="正常约自习",
        body="周六上午图书馆自习，欢迎一起。",
        tags=[],
        contact="学号 2023010999",
    )
    assert contact_post["contact"] == "学号 [已打码:学号]"
    contact_item = moderation_item_for_post(client, school_id, contact_post["id"])
    assert "pii.student_id" in contact_item["matchedRules"]
    assert "pii.phone" not in contact_item["matchedRules"]

    # 干净帖子风险分为 0、无命中规则
    clean = create_pending_post(device, school_id, title="干净的求助帖", body="请问图书馆几点关门？")
    clean_item = moderation_item_for_post(client, school_id, clean["id"])
    assert clean_item["riskScore"] == 0
    assert clean_item["matchedRules"] == []


def test_profile_nickname_and_college(client: TestClient, device: DeviceClient, make_device, demo_school: dict) -> None:
    school_id = demo_school["id"]
    me = device.api("GET", "/v1/community/me/profile")
    assert me.status_code == 200
    profile = me.json()
    assert profile["nickname"].startswith("同学-")
    assert len(profile["nickname"]) == 7
    assert "college" not in profile

    updated = device.api(
        "PATCH",
        "/v1/community/me/profile",
        json_body={"nickname": "小明明", "college": "计算机学院"},
    )
    assert updated.status_code == 200
    assert updated.json()["nickname"] == "小明明"
    assert updated.json()["college"] == "计算机学院"
    assert_problem(
        device.api("PATCH", "/v1/community/me/profile", json_body={}),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        device.api("PATCH", "/v1/community/me/profile", json_body={"nickname": "x"}),
        422,
        "VALIDATION_FAILED",
    )
    cleared = device.api("PATCH", "/v1/community/me/profile", json_body={"college": ""})
    assert cleared.status_code == 200
    assert "college" not in cleared.json()
    assert device.api("GET", "/v1/community/me/profile").json()["nickname"] == "小明明"

    other = make_device()
    public = other.api("GET", f"/v1/community/users/{profile['userId']}", school_id=school_id)
    assert public.status_code == 200
    assert public.json()["nickname"] == "小明明"
    assert "emailMasked" not in public.json()
    assert_problem(
        other.api("GET", "/v1/community/users/00000000-0000-4000-8000-000000000000", school_id=school_id),
        404,
        "NOT_FOUND",
    )


def test_list_filters_time_campus_keyword_and_pagination(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    today = _today_noon_utc()
    next_week = _today_noon_utc(8)
    study = create_pending_post(
        device, school_id, type="study", title="高数复习搭子", body="今晚复习高数", startsAt=today
    )
    sport = create_pending_post(
        device,
        school_id,
        type="sport",
        title="篮球约战",
        body="下午操场三打三",
        tags=["篮球"],
        startsAt=today,
    )
    team = create_pending_post(
        device,
        school_id,
        type="team",
        title="竞赛组队",
        body="找队友参加程序设计竞赛",
        tags=["竞赛"],
        startsAt=next_week,
    )
    activity = create_pending_post(
        device,
        school_id,
        type="activity",
        title="社团招新",
        body="周五晚社团招新活动",
        tags=["招新"],
        campusId=None,
        startsAt=today,
    )
    for item in (study, sport, team, activity):
        approve_post(client, school_id, item["id"])

    def ids(params: dict) -> list[str]:
        response = client.get(
            "/v1/community/posts",
            params=params,
            headers={**device.headers, "X-School-Id": school_id},
        )
        assert response.status_code == 200, response.text
        return [item["id"] for item in response.json()["items"]]

    assert set(ids({"type": "sport"})) == {sport["id"]}
    assert set(ids({"q": "篮球"})) == {sport["id"]}
    assert set(ids({"q": "高数"})) == {study["id"]}
    assert set(ids({"campusId": "main"})) == {study["id"], sport["id"], team["id"]}
    today_ids = ids({"time": "today"})
    assert set(today_ids) == {study["id"], sport["id"], activity["id"]}
    week_ids = ids({"time": "this_week"})
    assert set(week_ids) == {study["id"], sport["id"], activity["id"]}
    assert set(ids({"time": "all"})) == {study["id"], sport["id"], team["id"], activity["id"]}

    # 分页：limit=1 依次翻页拿到全部
    page1 = client.get(
        "/v1/community/posts",
        params={"limit": 1},
        headers={**device.headers, "X-School-Id": school_id},
    )
    assert page1.status_code == 200
    page1_body = page1.json()
    assert len(page1_body["items"]) == 1
    assert page1_body["page"]["hasMore"] is True
    cursor = page1_body["page"]["nextCursor"]
    seen = {page1_body["items"][0]["id"]}
    while cursor:
        nxt = client.get(
            "/v1/community/posts",
            params={"limit": 1, "cursor": cursor},
            headers={**device.headers, "X-School-Id": school_id},
        )
        assert nxt.status_code == 200, nxt.text
        body = nxt.json()
        seen.update(item["id"] for item in body["items"])
        cursor = body["page"].get("nextCursor") if body["page"]["hasMore"] else None
    assert seen == {study["id"], sport["id"], team["id"], activity["id"]}

    bad_cursor = client.get(
        "/v1/community/posts",
        params={"cursor": "not-valid"},
        headers={**device.headers, "X-School-Id": school_id},
    )
    assert_problem(bad_cursor, 400, "BAD_REQUEST")
