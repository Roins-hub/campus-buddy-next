"""虚构示例学校 example-univ 的演示制度文档（与真实学校无关，用于本地/CI/fixture 测试）。"""

from __future__ import annotations

from sqlmodel import Session, select

from app.domains.knowledge.ingest import ingest_doc
from app.domains.school.models import School

EXAMPLE_KNOWLEDGE_DOCS: list[dict[str, object]] = [
    {
        "title": "补考申请指南",
        "source_url": "https://www.example.edu.cn/rules/makeup-exam",
        "license": "demo-fixture",
        "pages": [
            (
                1,
                ("课程考核不及格的本科生可在下一学期开学第 1-2 周通过教务系统提交补考申请，"
                "逾期不再受理。补考不收取费用，申请前请核对课程名称与学分。"),
            ),
            (
                2,
                ("补考安排一般在第 4 周公布，学生可在教务系统查询补考时间与考场。"
                "补考成绩按及格记 60 分，具体以教务处公布为准。"),
            ),
        ],
    },
    {
        "title": "学生请假办理指南",
        "source_url": "https://www.example.edu.cn/services/leave",
        "license": "demo-fixture",
        "pages": [
            (
                1,
                ("学生请假须本人通过学校网办大厅提交申请：病假需上传校医院证明，"
                "事假需说明事由并由辅导员审批。请假 1 天以内由辅导员审批，3 天以上需学院分管领导审批。"),
            ),
            (
                2,
                "请假申请需本人到网办大厅提交，本应用仅提供办理指南与官方入口链接，不代为提交。",
            ),
        ],
    },
    {
        "title": "成绩复核办法",
        "source_url": "https://www.example.edu.cn/rules/grade-review",
        "license": "demo-fixture",
        "pages": [
            (
                1,
                ("对成绩有异议的学生可在成绩公布后 5 个工作日内向开课学院提交成绩复核申请，"
                "复核范围包括漏评、错统、错登，不重新评阅试卷。"),
            )
        ],
    },
]


def seed_example_knowledge(session: Session, school_slug: str = "example-univ") -> int:
    school = session.exec(select(School).where(School.slug == school_slug)).first()
    if school is None:
        return 0
    ingested = 0
    for item in EXAMPLE_KNOWLEDGE_DOCS:
        ingest_doc(
            session,
            school,
            title=str(item["title"]),
            source_url=str(item["source_url"]),
            license=str(item.get("license", "")),
            pages=list(item["pages"]),  # type: ignore[arg-type]
        )
        ingested += 1
    return ingested
