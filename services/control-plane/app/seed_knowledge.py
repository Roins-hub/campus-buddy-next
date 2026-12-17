"""为虚构示例学校 example-univ 写入演示制度文档（本地/CI 使用）。

用法（在 services/control-plane 目录）：
    uv run python -m app.seed_knowledge
"""

from __future__ import annotations

from sqlmodel import Session

from app.core.db import create_db_and_tables, engine
from app.domains.knowledge.sample_docs import seed_example_knowledge


def main() -> None:
    create_db_and_tables()
    with Session(engine) as session:
        count = seed_example_knowledge(session)
    print(f"seeded {count} example knowledge docs" if count else "example-univ not found, skipped")


if __name__ == "__main__":
    main()
