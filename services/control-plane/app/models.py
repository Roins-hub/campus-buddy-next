"""汇总导入全部 ORM 模型，供 SQLModel.metadata 与 Alembic autogenerate 使用。"""

from app.domains.ai.models import AiUsage
from app.domains.binding.models import CampusBinding
from app.domains.consent.models import ConsentRecord
from app.domains.identity.models import (
    AppUser,
    AuthSession,
    Device,
    DeviceChallenge,
    EmailCode,
    UserIdentity,
)
from app.domains.knowledge.models import KnowledgeChunk, KnowledgeDoc
from app.domains.school.models import Campus, ConnectorRelease, School, SchoolProfile

__all__ = [
    "AiUsage",
    "AppUser",
    "AuthSession",
    "Campus",
    "CampusBinding",
    "ConnectorRelease",
    "ConsentRecord",
    "Device",
    "DeviceChallenge",
    "EmailCode",
    "KnowledgeChunk",
    "KnowledgeDoc",
    "School",
    "SchoolProfile",
    "UserIdentity",
]
