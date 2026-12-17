"""数据库会话与引擎。

默认连接 PostgreSQL（psycopg 3）；本地无 PostgreSQL 时可通过 CAMPUS_CP_DATABASE_URL 指向 SQLite。
注意：引擎在导入时按配置创建，不会主动连接数据库，因此 /healthz 不依赖数据库可用。
"""

from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine
from sqlmodel import Session

from app.core.config import settings


def _connect_args(url: str) -> dict[str, object]:
    if url.startswith("sqlite"):
        return {"check_same_thread": False}
    return {}


engine = create_engine(
    settings.database_url,
    echo=False,
    future=True,
    pool_pre_ping=not settings.database_url.startswith("sqlite"),
    connect_args=_connect_args(settings.database_url),
)


def create_db_and_tables() -> None:
    """仅供本地开发/测试使用；生产环境请使用 Alembic 迁移。"""
    from sqlmodel import SQLModel

    import app.models  # noqa: F401  确保所有表已注册到 metadata

    SQLModel.metadata.create_all(engine)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
