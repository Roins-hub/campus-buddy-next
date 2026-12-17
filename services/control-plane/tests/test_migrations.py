"""Alembic 迁移与 ORM 模型一致性（SQLite 跑 upgrade/downgrade）。"""

from __future__ import annotations

from pathlib import Path

from alembic.config import Config
from sqlalchemy import create_engine, inspect
from sqlmodel import SQLModel

from alembic import command

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def test_alembic_upgrade_head_matches_models(tmp_path: Path) -> None:
    db_path = tmp_path / "migrated.db"
    config = Config(str(PROJECT_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(PROJECT_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")

    command.upgrade(config, "head")
    engine = create_engine(f"sqlite:///{db_path}")
    migrated = set(inspect(engine).get_table_names()) - {"alembic_version"}
    model_tables = set(SQLModel.metadata.tables.keys())
    assert migrated == model_tables

    command.downgrade(config, "base")
    remaining = set(inspect(engine).get_table_names()) - {"alembic_version"}
    assert remaining == set()
