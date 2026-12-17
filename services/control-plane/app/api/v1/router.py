from fastapi import APIRouter

from app.domains.binding.router import router as binding_router
from app.domains.consent.router import router as consent_router
from app.domains.identity.router import router as identity_router
from app.domains.school.router import router as school_router

# v1 业务路由，接口契约见 packages/contracts/openapi/campus-buddy.v1.yaml
router = APIRouter()
router.include_router(identity_router)
router.include_router(school_router)
router.include_router(binding_router)
router.include_router(consent_router)
