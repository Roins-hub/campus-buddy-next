from fastapi import APIRouter

from app.domains.admin.adapter import router as admin_adapter_router
from app.domains.admin.approvals import router as admin_approvals_router
from app.domains.admin.auth import router as admin_auth_router
from app.domains.admin.calendar import router as admin_calendar_router
from app.domains.admin.knowledge import router as admin_knowledge_router
from app.domains.admin.policy import router as admin_policy_router
from app.domains.admin.router import router as admin_router
from app.domains.admin.users import router as admin_users_router
from app.domains.ai.router import router as ai_router
from app.domains.binding.router import router as binding_router
from app.domains.community.admin_router import router as moderation_admin_router
from app.domains.community.notify_router import router as notify_router
from app.domains.community.router import router as community_router
from app.domains.consent.router import router as consent_router
from app.domains.identity.router import router as identity_router
from app.domains.knowledge.router import router as knowledge_router
from app.domains.privacy.router import router as privacy_router
from app.domains.release.admin_router import router as release_admin_router
from app.domains.release.router import router as release_router
from app.domains.school.router import router as school_router

# v1 业务路由，接口契约见 packages/contracts/openapi/campus-buddy.v1.yaml
router = APIRouter()
router.include_router(identity_router)
router.include_router(school_router)
router.include_router(binding_router)
router.include_router(consent_router)
router.include_router(knowledge_router)
router.include_router(ai_router)
router.include_router(community_router)
router.include_router(notify_router)
router.include_router(moderation_admin_router)
router.include_router(privacy_router)
router.include_router(admin_router)
router.include_router(admin_auth_router)
router.include_router(admin_users_router)
router.include_router(admin_approvals_router)
router.include_router(admin_calendar_router)
router.include_router(admin_adapter_router)
router.include_router(admin_knowledge_router)
router.include_router(admin_policy_router)
router.include_router(release_router)
router.include_router(release_admin_router)
