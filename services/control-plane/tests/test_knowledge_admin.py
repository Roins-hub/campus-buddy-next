"""P1-E1 管理台学校知识库上传（10-A3）：文本/PDF 提取、检索引用、去重、删除与按校隔离。"""

from __future__ import annotations

import base64
import json
import uuid
import zlib

from fastapi.testclient import TestClient
from helpers import ADMIN_HEADERS, DeviceClient, assert_problem

from app.core.config import settings
from app.domains.knowledge.extract import _parse_to_unicode_cmap, extract_pages


def _admin_idem() -> dict[str, str]:
    return {**ADMIN_HEADERS, "Idempotency-Key": f"admin-key-{uuid.uuid4()}"}


def _b64(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return base64.b64encode(data).decode("ascii")


def _upload(
    client: TestClient,
    school_id: str,
    *,
    title: str,
    filename: str,
    content: bytes | str,
    source_url: str | None = None,
    license: str | None = None,
):
    payload: dict[str, object] = {
        "title": title,
        "filename": filename,
        "contentBase64": _b64(content),
    }
    if source_url is not None:
        payload["sourceUrl"] = source_url
    if license is not None:
        payload["license"] = license
    return client.post(
        f"/v1/admin/schools/{school_id}/knowledge/docs",
        json=payload,
        headers=_admin_idem(),
    )


def _create_school(client: TestClient, slug: str, name: str) -> dict:
    response = client.post(
        "/v1/admin/schools",
        json={"slug": slug, "name": name, "shortName": name[:4], "status": "pilot"},
        headers=_admin_idem(),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _search(client: TestClient, device: DeviceClient, school_id: str, query: str) -> list[dict]:
    response = client.post(
        "/v1/knowledge/search",
        headers=device.headers,
        json={"schoolId": school_id, "query": query, "topK": 5},
    )
    assert response.status_code == 200, response.text
    return response.json()["chunks"]


# ---------------------------------------------------------------------------
# 测试用最小 PDF 生成（纯标准库；可压缩 + ToUnicode CMap 中文）
# ---------------------------------------------------------------------------
def _stream(data: bytes, *, compress: bool = True) -> bytes:
    if compress:
        payload = zlib.compress(data)
        extra = b" /Filter /FlateDecode"
    else:
        payload = data
        extra = b""
    return (
        b"<< /Length "
        + str(len(payload)).encode("ascii")
        + extra
        + b" >>\nstream\n"
        + payload
        + b"\nendstream"
    )


def _assemble_pdf(objects: dict[int, bytes]) -> bytes:
    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    max_num = max(objects)
    for num in range(1, max_num + 1):
        body = objects.get(num, b"<< >>")
        offsets.append(len(out))
        out += f"{num} 0 obj\n".encode("ascii") + body + b"\nendobj\n"
    xref_pos = len(out)
    out += f"xref\n0 {max_num + 1}\n0000000000 65535 f \n".encode("ascii")
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode("ascii")
    out += (
        f"trailer\n<< /Size {max_num + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n"
    ).encode("ascii")
    return bytes(out)


def build_chinese_pdf(*, compress: bool = True) -> bytes:
    cmap = (
        b"/CIDInit /ProcSet findresource begin\n"
        b"12 dict begin\nbegincmap\n"
        b"1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
        b"15 beginbfchar\n"
        b"<0001> <56FE>\n<0002> <4E66>\n<0003> <9986>\n<0004> <5F00>\n"
        b"<0005> <653E>\n<0006> <65F6>\n<0007> <95F4>\n"
        b"<0010> <8003>\n<0011> <8BD5>\n<0012> <4F5C>\n<0013> <5F0A>\n"
        b"<0014> <5904>\n<0015> <7406>\n<0016> <529E>\n<0017> <6CD5>\n"
        b"endbfchar\nendcmap\nend\nend\n"
    )
    page1 = b"BT /F1 12 Tf 72 720 Td <0001000200030004000500060007> Tj ET"
    page2 = b"BT /F1 12 Tf 72 720 Td <00100011001200130014001500160017> Tj ET"
    objects: dict[int, bytes] = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: b"<< /Type /Pages /Kids [5 0 R 7 0 R] /Count 2 /MediaBox [0 0 612 792] >>",
        3: (
            b"<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H "
            b"/ToUnicode 4 0 R >>"
        ),
        4: _stream(cmap, compress=False),
        5: (
            b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> "
            b"/Contents 6 0 R >>"
        ),
        6: _stream(page1, compress=compress),
        7: (
            b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> "
            b"/Contents 8 0 R >>"
        ),
        8: _stream(page2, compress=compress),
    }
    return _assemble_pdf(objects)


def build_literal_pdf() -> bytes:
    content = (
        b"BT /F1 12 Tf 72 720 Td (Hello \\050PDF\\051 ) Tj [(World)] TJ "
        b"T* (Next line) Tj ET"
    )
    objects: dict[int, bytes] = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        3: (
            b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> "
            b"/Contents 5 0 R >>"
        ),
        4: b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        5: _stream(content, compress=False),
    }
    return _assemble_pdf(objects)


def test_parse_to_unicode_cmap_bfrange() -> None:
    cmap = (
        b"begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
        b"2 beginbfrange\n"
        b"<0010> <0012> <0041>\n"
        b"<0020> <0021> [<4E2D> <6587>]\n"
        b"endbfrange\n"
    )
    code_len, mapping = _parse_to_unicode_cmap(cmap)
    assert code_len == 2
    assert mapping[0x10] == "A" and mapping[0x11] == "B" and mapping[0x12] == "C"
    assert mapping[0x20] == "中" and mapping[0x21] == "文"


def test_extract_pdf_supports_pages_to_unicode_and_literals() -> None:
    pages = extract_pages(".pdf", build_chinese_pdf())
    assert [page for page, _ in pages] == [1, 2]
    assert pages[0][1] == "图书馆开放时间"
    assert pages[1][1] == "考试作弊处理办法"

    uncompressed = extract_pages(".pdf", build_chinese_pdf(compress=False))
    assert uncompressed[1][1] == "考试作弊处理办法"

    literal = extract_pages(".pdf", build_literal_pdf())
    assert len(literal) == 1 and literal[0][0] == 1
    text = literal[0][1]
    assert "Hello (PDF)" in text and "World" in text and "Next line" in text


def test_knowledge_admin_auth_validation_and_list(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    base = f"/v1/admin/schools/{school_id}/knowledge/docs"
    assert_problem(client.get(base), 401, "UNAUTHORIZED")
    assert_problem(
        client.get(base, headers={"Authorization": "Bearer wrong-token"}), 401, "UNAUTHORIZED"
    )
    assert_problem(client.get(base, headers=device.headers), 401, "UNAUTHORIZED")
    assert_problem(
        client.post(
            base,
            json={"title": "x", "filename": "a.txt", "contentBase64": _b64("hello")},
            headers=ADMIN_HEADERS,
        ),
        400,
        "BAD_REQUEST",
    )
    assert_problem(
        client.delete(f"{base}/{uuid.uuid4()}", headers=device.headers), 401, "UNAUTHORIZED"
    )
    missing = uuid.uuid4()
    assert_problem(
        client.get(f"/v1/admin/schools/{missing}/knowledge/docs", headers=ADMIN_HEADERS),
        404,
        "NOT_FOUND",
    )
    assert_problem(
        client.post(
            f"/v1/admin/schools/{missing}/knowledge/docs",
            json={"title": "x", "filename": "a.txt", "contentBase64": _b64("hello")},
            headers=_admin_idem(),
        ),
        404,
        "NOT_FOUND",
    )
    assert_problem(
        client.delete(f"/v1/admin/schools/{missing}/knowledge/docs/{uuid.uuid4()}", headers=ADMIN_HEADERS),
        404,
        "NOT_FOUND",
    )

    # seed 文档列表
    listing = client.get(base, headers=ADMIN_HEADERS)
    assert listing.status_code == 200, listing.text
    body = listing.json()
    assert len(body["items"]) == 3
    assert body["page"]["hasMore"] is False
    for item in body["items"]:
        assert item["status"] == "active"
        assert item["chunkCount"] >= 1
        assert item["createdAt"]
        assert "filename" not in item and "contentType" not in item
    titles = {item["title"] for item in body["items"]}
    assert {"补考申请指南", "学生请假办理指南", "成绩复核办法"} <= titles

    # q 过滤与分页
    filtered = client.get(base, params={"q": "补考"}, headers=ADMIN_HEADERS).json()
    assert [item["title"] for item in filtered["items"]] == ["补考申请指南"]
    assert client.get(base, params={"q": "不存在"}, headers=ADMIN_HEADERS).json()["items"] == []
    page1 = client.get(base, params={"limit": 1}, headers=ADMIN_HEADERS).json()
    assert len(page1["items"]) == 1 and page1["page"]["hasMore"] is True
    assert page1["page"]["nextCursor"]
    page2 = client.get(
        base,
        params={"limit": 1, "cursor": page1["page"]["nextCursor"]},
        headers=ADMIN_HEADERS,
    ).json()
    assert len(page2["items"]) == 1
    assert page2["items"][0]["id"] != page1["items"][0]["id"]
    assert_problem(
        client.get(base, params={"cursor": "!!!bad!!!"}, headers=ADMIN_HEADERS),
        400,
        "BAD_REQUEST",
    )


def test_upload_text_search_and_audit(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    base = f"/v1/admin/schools/{school_id}/knowledge/docs"
    content = (
        "校园卡补办请到信息中心一楼，携带学生证。\n\n"
        "补办周期为三个工作日，补办期间可使用临时卡进图书馆。"
    )
    uploaded = _upload(
        client,
        school_id,
        title="校园卡补办指南",
        filename="campus-card.txt",
        content=content,
    )
    assert uploaded.status_code == 201, uploaded.text
    doc = uploaded.json()
    assert doc["title"] == "校园卡补办指南"
    assert doc["sourceUrl"] == "upload://campus-card.txt"
    assert doc["filename"] == "campus-card.txt"
    assert doc["contentType"] == "text/plain"
    assert doc["status"] == "active"
    assert doc["chunkCount"] >= 1
    assert doc["createdAt"]

    # 立即可被 /knowledge/search 检索，带标题/来源，无页码
    hits = _search(client, device, school_id, "校园卡补办")
    assert hits, "上传文档应立即可检索"
    top = hits[0]
    assert top["docTitle"] == "校园卡补办指南"
    assert top["sourceUrl"] == "upload://campus-card.txt"
    assert "page" not in top
    assert "补办" in top["snippet"]

    # 列表包含新文档且支持按文件名搜索
    listing = client.get(base, headers=ADMIN_HEADERS).json()
    assert len(listing["items"]) == 4
    newest = listing["items"][0]
    assert newest["id"] == doc["id"] and newest["filename"] == "campus-card.txt"
    by_filename = client.get(base, params={"q": "campus-card"}, headers=ADMIN_HEADERS).json()
    assert [item["id"] for item in by_filename["items"]] == [doc["id"]]

    # md / csv 与自定义 sourceUrl / license
    md = _upload(
        client,
        school_id,
        title="选课说明",
        filename="course.md",
        content="# 选课\n\n退补选阶段请在教务系统提交申请。",
        source_url="https://www.example.edu.cn/rules/course",
        license="demo",
    )
    assert md.status_code == 201, md.text
    assert md.json()["contentType"] == "text/markdown"
    assert md.json()["sourceUrl"] == "https://www.example.edu.cn/rules/course"
    csv = _upload(
        client,
        school_id,
        title="办事地点表",
        filename="office.csv",
        content="事项,地点\n成绩单打印,行政楼 201\n",
    )
    assert csv.status_code == 201, csv.text
    assert csv.json()["contentType"] == "text/csv"

    # 同校同内容 sha256 去重 → 409
    duplicate = _upload(
        client,
        school_id,
        title="重复上传",
        filename="campus-card-copy.txt",
        content=content,
    )
    assert_problem(duplicate, 409, "CONFLICT")

    # 审计：knowledge.doc.upload 不落正文
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"schoolId": school_id, "action": "knowledge.doc.upload", "limit": 100},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    logs = audit.json()["items"]
    assert len(logs) == 3
    first = next(log for log in logs if log["detail"]["title"] == "校园卡补办指南")
    assert first["actorType"] == "admin" and first["actorId"] == "admin"
    assert first["detail"]["filename"] == "campus-card.txt"
    assert first["detail"]["chunkCount"] == doc["chunkCount"]
    assert "信息中心一楼" not in json.dumps(logs, ensure_ascii=False)
    assert "补办周期" not in json.dumps(logs, ensure_ascii=False)


def test_upload_validation_and_limits(
    client: TestClient, device: DeviceClient, demo_school: dict, monkeypatch
) -> None:
    school_id = demo_school["id"]
    base = f"/v1/admin/schools/{school_id}/knowledge/docs"

    assert_problem(
        _upload(client, school_id, title="不支持", filename="rules.docx", content="x"),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        client.post(
            base,
            json={"title": "坏 Base64", "filename": "a.txt", "contentBase64": "!!!not-base64!!!"},
            headers=_admin_idem(),
        ),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        _upload(client, school_id, title="非 UTF-8", filename="a.txt", content=b"\xff\xfe\xfd"),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        _upload(client, school_id, title="空白文本", filename="a.txt", content="  \n\n \n"),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        _upload(client, school_id, title="空文件", filename="a.txt", content=b""),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        _upload(client, school_id, title="空记录", filename="a.txt", content=b"\xef\xbb\xbf"),
        422,
        "VALIDATION_FAILED",
    )
    assert_problem(
        _upload(client, school_id, title="假 PDF", filename="fake.pdf", content="not a pdf"),
        422,
        "VALIDATION_FAILED",
    )
    # 无可用文本的 PDF（空内容流）
    objects = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        3: b"<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
        4: _stream(b"", compress=True),
    }
    assert_problem(
        _upload(client, school_id, title="扫描件", filename="scan.pdf", content=_assemble_pdf(objects)),
        422,
        "VALIDATION_FAILED",
    )
    # 超过大小上限
    monkeypatch.setattr(settings, "knowledge_upload_max_bytes", 10)
    assert_problem(
        _upload(client, school_id, title="超大文件", filename="big.txt", content="x" * 20),
        422,
        "VALIDATION_FAILED",
    )
    monkeypatch.setattr(settings, "knowledge_upload_max_bytes", 2_000_000)
    # 超过切片数上限（单段 600 字 → 2 片，上限 1）
    monkeypatch.setattr(settings, "knowledge_upload_max_chunks", 1)
    assert_problem(
        _upload(client, school_id, title="切片过多", filename="long.txt", content="一" * 600),
        422,
        "VALIDATION_FAILED",
    )


def test_upload_pdf_pages_and_search(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    uploaded = _upload(
        client,
        school_id,
        title="考试纪律规定",
        filename="exam-rules.pdf",
        content=build_chinese_pdf(),
    )
    assert uploaded.status_code == 201, uploaded.text
    doc = uploaded.json()
    assert doc["contentType"] == "application/pdf"
    assert doc["sourceUrl"] == "upload://exam-rules.pdf"
    assert doc["chunkCount"] == 2

    second_page_hits = _search(client, device, school_id, "作弊处理")
    assert second_page_hits, "PDF 第二页应可检索"
    top = second_page_hits[0]
    assert top["docTitle"] == "考试纪律规定"
    assert top["page"] == 2
    assert top["sourceUrl"] == "upload://exam-rules.pdf"

    first_page_hits = _search(client, device, school_id, "图书馆开放时间")
    assert first_page_hits
    assert first_page_hits[0]["page"] == 1
    assert first_page_hits[0]["docTitle"] == "考试纪律规定"


def test_delete_school_isolation_and_audit(
    client: TestClient, device: DeviceClient, demo_school: dict
) -> None:
    school_id = demo_school["id"]
    other = _create_school(client, "south-tech", "南方理工大学")
    other_id = other["id"]

    uploaded = _upload(
        client,
        school_id,
        title="独有规章",
        filename="unique-rule.txt",
        content="独有规章检索词：期末缓考需提前五个工作日申请。",
    )
    assert uploaded.status_code == 201, uploaded.text
    doc_id = uploaded.json()["id"]

    # 其他学校检索不到、列表不可见
    assert _search(client, device, school_id, "期末缓考")
    assert _search(client, device, other_id, "期末缓考") == []
    other_list = client.get(
        f"/v1/admin/schools/{other_id}/knowledge/docs", headers=ADMIN_HEADERS
    ).json()
    assert other_list["items"] == []
    # 跨校删除 404
    assert_problem(
        client.delete(
            f"/v1/admin/schools/{other_id}/knowledge/docs/{doc_id}", headers=ADMIN_HEADERS
        ),
        404,
        "NOT_FOUND",
    )
    # 本校本删除 204
    deleted = client.delete(
        f"/v1/admin/schools/{school_id}/knowledge/docs/{doc_id}", headers=ADMIN_HEADERS
    )
    assert deleted.status_code == 204, deleted.text
    assert client.delete(
        f"/v1/admin/schools/{school_id}/knowledge/docs/{doc_id}", headers=ADMIN_HEADERS
    ).status_code == 404
    assert _search(client, device, school_id, "期末缓考") == []
    listing = client.get(
        f"/v1/admin/schools/{school_id}/knowledge/docs", headers=ADMIN_HEADERS
    ).json()
    assert doc_id not in {item["id"] for item in listing["items"]}

    # 删除审计
    audit = client.get(
        "/v1/admin/audit-logs",
        params={"schoolId": school_id, "action": "knowledge.doc.delete"},
        headers=ADMIN_HEADERS,
    )
    assert audit.status_code == 200, audit.text
    logs = audit.json()["items"]
    assert len(logs) == 1
    assert logs[0]["detail"]["docId"] == doc_id
    assert logs[0]["detail"]["title"] == "独有规章"
    assert logs[0]["detail"]["chunkCount"] >= 1

    # 另一学校上传文档互不影响
    other_doc = _upload(
        client,
        other_id,
        title="南方理工图书馆规则",
        filename="library.txt",
        content="南方理工图书馆开放时间为每天八点到二十二点。",
    )
    assert other_doc.status_code == 201, other_doc.text
    assert _search(client, device, other_id, "南方理工图书馆")
    assert _search(client, device, school_id, "南方理工图书馆") == []
