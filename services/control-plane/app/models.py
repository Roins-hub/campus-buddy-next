"""汇总导入全部 ORM 模型，供 SQLModel.metadata 与 Alembic autogenerate 使用。"""

from app.domains.admin.models import (
    AdminApproval,
    AdminSession,
    AdminUser,
    SchoolCalendar,
    SchoolModerationPolicy,
)
from app.domains.ai.models import AiUsage
from app.domains.binding.models import CampusBinding
from app.domains.community.models import (
    AuditLog,
    CommunityAppeal,
    CommunityPost,
    CommunityReport,
    CommunityUserProfile,
    ModerationItem,
    Notification,
    PostApplication,
)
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
from app.domains.privacy.models import PrivacyDeleteRequest, PrivacyExportRequest
from app.domains.release.models import DesktopRelease
from app.domains.school.models import (
    Campus,
    ConnectorRelease,
    School,
    SchoolMaintainer,
    SchoolProfile,
)

__all__ = [
    "AdminApproval",
    "AdminSession",
    "AdminUser",
    "AiUsage",
    "AppUser",
    "AuditLog",
    "AuthSession",
    "Campus",
    "CampusBinding",
    "CommunityAppeal",
    "CommunityPost",
    "CommunityReport",
    "CommunityUserProfile",
    "ConnectorRelease",
    "ConsentRecord",
    "DesktopRelease",
    "Device",
    "DeviceChallenge",
    "EmailCode",
    "KnowledgeChunk",
    "KnowledgeDoc",
    "ModerationItem",
    "Notification",
    "PostApplication",
    "PrivacyDeleteRequest",
    "PrivacyExportRequest",
    "School",
    "SchoolCalendar",
    "SchoolMaintainer",
    "SchoolModerationPolicy",
    "SchoolProfile",
    "UserIdentity",
]
