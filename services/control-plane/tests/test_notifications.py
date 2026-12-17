"""P1-C 站内通知测试（F-NOTIFY-01）。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from helpers import (
    DeviceClient,
    approve_post,
    assert_problem,
    create_pending_post,
)


def test_notification_list_unread_read_and_read_all(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    applicant = make_device()

    post = create_pending_post(author, school_id)
    post_id = post["id"]
    approve_post(client, school_id, post_id)
    app = applicant.api(
        "POST",
        f"/v1/community/posts/{post_id}/applications",
        json_body={"message": "我想加入"},
        school_id=school_id,
        idem=True,
    ).json()

    # 作者收到 post_approved（审核通过）与 application_created；申请人尚无通知
    author_notes = author.api("GET", "/v1/notifications")
    assert author_notes.status_code == 200
    body = author_notes.json()
    assert body["unread"] == 2
    assert len(body["items"]) == 2
    assert {item["type"] for item in body["items"]} == {"post_approved", "application_created"}
    created = body["items"][0]
    assert created["type"] == "application_created"
    assert created["read"] is False
    assert created["title"] == "收到新的报名申请"
    assert created["link"] == f"/community/posts/{post_id}"
    assert "13800138000" not in created.get("body", "")
    assert applicant.api("GET", "/v1/notifications").json()["items"] == []

    # 申请人不可把作者的通知标为已读（404）
    assert_problem(
        applicant.api("POST", f"/v1/notifications/{created['id']}/read"),
        404,
        "NOT_FOUND",
    )
    # 单条已读幂等
    assert author.api("POST", f"/v1/notifications/{created['id']}/read").status_code == 204
    assert author.api("POST", f"/v1/notifications/{created['id']}/read").status_code == 204
    after_read = author.api("GET", "/v1/notifications").json()
    assert after_read["unread"] == 1
    assert after_read["items"][0]["read"] is True

    # 决定申请后申请人收到 application_decided
    decided = author.api(
        "POST",
        f"/v1/community/applications/{app['id']}/decision",
        json_body={"decision": "accept"},
        idem=True,
    )
    assert decided.status_code == 200
    applicant_notes = applicant.api("GET", "/v1/notifications").json()
    assert applicant_notes["unread"] == 1
    decided_note = applicant_notes["items"][0]
    assert decided_note["type"] == "application_decided"
    assert "已通过" in decided_note["title"]
    assert "13800138000" not in decided_note.get("body", "")

    # unreadOnly 过滤
    unread_only = applicant.api("GET", "/v1/notifications?unreadOnly=true").json()
    assert unread_only["unread"] == 1
    assert len(unread_only["items"]) == 1

    # 全部已读
    all_read = applicant.api("POST", "/v1/notifications/read-all")
    assert all_read.status_code == 200
    assert all_read.json()["updated"] == 1
    after_all = applicant.api("GET", "/v1/notifications").json()
    assert after_all["unread"] == 0
    assert all(item["read"] for item in after_all["items"])
    again = applicant.api("POST", "/v1/notifications/read-all")
    assert again.json()["updated"] == 0


def test_notification_pagination_and_missing_target(
    client: TestClient, device: DeviceClient, make_device, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    author = device
    post = create_pending_post(author, school_id, capacity=5)
    post_id = post["id"]
    approve_post(client, school_id, post_id)
    for index in range(3):
        applicant = make_device()
        response = applicant.api(
            "POST",
            f"/v1/community/posts/{post_id}/applications",
            json_body={"message": f"报名 {index + 1}"},
            school_id=school_id,
            idem=True,
        )
        assert response.status_code == 201, response.text

    page1 = author.api("GET", "/v1/notifications?limit=2").json()
    assert len(page1["items"]) == 2
    assert page1["unread"] == 4  # post_approved + 3 条 application_created
    assert page1["page"]["hasMore"] is True
    cursor = page1["page"]["nextCursor"]
    page2 = author.api("GET", f"/v1/notifications?limit=2&cursor={cursor}").json()
    assert len(page2["items"]) == 2
    assert page2["page"]["hasMore"] is False
    assert {item["id"] for item in page1["items"]} & {item["id"] for item in page2["items"]} == set()

    assert_problem(
        author.api("POST", "/v1/notifications/00000000-0000-4000-8000-000000000000/read"),
        404,
        "NOT_FOUND",
    )
    assert_problem(author.api("GET", "/v1/notifications?cursor=bad-cursor"), 400, "BAD_REQUEST")
