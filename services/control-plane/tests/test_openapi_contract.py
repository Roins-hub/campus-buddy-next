"""契约漂移测试：应用实际暴露的 /v1 端点必须与 packages/contracts OpenAPI 文档一致。"""

from __future__ import annotations

import re
from pathlib import Path

import yaml

from app.main import app

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACT_OPENAPI = REPO_ROOT / "packages" / "contracts" / "openapi" / "campus-buddy.v1.yaml"
METHODS = {"get", "post", "put", "patch", "delete"}


def _normalize(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "{}", path)


def _operations(paths: dict) -> set[tuple[str, str]]:
    result: set[tuple[str, str]] = set()
    for path, item in paths.items():
        for method, operation in item.items():
            if method.lower() in METHODS and isinstance(operation, dict):
                result.add((method.upper(), _normalize(path)))
    return result


def _app_v1_operations() -> set[tuple[str, str]]:
    schema = app.openapi()
    return {
        (method, path)
        for method, path in _operations(schema.get("paths", {}))
        if path.startswith("/v1/")
    }


def test_implemented_v1_routes_are_documented_in_contract() -> None:
    contract = yaml.safe_load(CONTRACT_OPENAPI.read_text(encoding="utf-8"))
    contract_ops = {
        (method, _normalize("/v1" + path if not path.startswith("/v1") else path))
        for method, path in _operations(contract.get("paths", {}))
    }
    implemented = _app_v1_operations()
    assert implemented, "未发现任何已实现的 /v1 路由"
    undocumented = implemented - contract_ops
    assert not undocumented, f"存在契约未定义的端点：{sorted(undocumented)}"


def test_m1_endpoint_set_matches_plan() -> None:
    expected = {
        ("POST", "/v1/auth/device/register"),
        ("POST", "/v1/auth/device/challenge"),
        ("POST", "/v1/auth/device/token"),
        ("POST", "/v1/auth/refresh"),
        ("POST", "/v1/auth/logout"),
        ("POST", "/v1/auth/email/code"),
        ("POST", "/v1/auth/email/verify"),
        ("GET", "/v1/auth/me"),
        ("GET", "/v1/schools"),
        ("POST", "/v1/schools"),
        ("GET", "/v1/schools/mine"),
        ("POST", "/v1/schools/adapter/preview"),
        ("GET", "/v1/schools/{}"),
        ("GET", "/v1/schools/{}/profile"),
        ("GET", "/v1/schools/{}/calendar"),
        ("GET", "/v1/schools/{}/connectors"),
        ("GET", "/v1/schools/{}/adapter"),
        ("PUT", "/v1/schools/{}/adapter"),
        ("POST", "/v1/bindings/attest"),
        ("GET", "/v1/bindings"),
        ("DELETE", "/v1/bindings/{}"),
        ("GET", "/v1/consents"),
        ("POST", "/v1/consents"),
        ("POST", "/v1/knowledge/search"),
        ("GET", "/v1/ai/models"),
        ("POST", "/v1/ai/chat"),
        # P1-C 搭子广场与审核
        ("GET", "/v1/community/posts"),
        ("POST", "/v1/community/posts"),
        ("GET", "/v1/community/posts/mine"),
        ("GET", "/v1/community/posts/{}"),
        ("PATCH", "/v1/community/posts/{}"),
        ("PATCH", "/v1/community/posts/{}/contact-policy"),
        ("POST", "/v1/community/posts/{}/close"),
        ("POST", "/v1/community/posts/{}/appeal"),
        ("GET", "/v1/community/posts/{}/applications"),
        ("POST", "/v1/community/posts/{}/applications"),
        ("DELETE", "/v1/community/posts/{}/applications/{}"),
        ("GET", "/v1/community/applications/mine"),
        ("POST", "/v1/community/applications/{}/decision"),
        ("POST", "/v1/community/reports"),
        ("GET", "/v1/community/reports/mine"),
        ("GET", "/v1/community/me/profile"),
        ("PATCH", "/v1/community/me/profile"),
        ("GET", "/v1/community/users/{}"),
        ("GET", "/v1/notifications"),
        ("POST", "/v1/notifications/{}/read"),
        ("POST", "/v1/notifications/read-all"),
        ("GET", "/v1/admin/moderation/queue"),
        ("POST", "/v1/admin/moderation/{}/decision"),
        ("POST", "/v1/admin/moderation/batch-decision"),
        ("GET", "/v1/admin/appeals"),
        ("POST", "/v1/admin/appeals/{}/decision"),
        ("GET", "/v1/admin/audit-logs"),
        # P1-D 隐私中心与管理台
        ("POST", "/v1/privacy/export"),
        ("GET", "/v1/privacy/export/{}/download"),
        ("POST", "/v1/privacy/delete"),
        ("GET", "/v1/admin/schools"),
        ("POST", "/v1/admin/schools"),
        ("PATCH", "/v1/admin/schools/{}"),
        ("GET", "/v1/admin/audit-logs/export"),
        # P1-E1 管理台内容配置（10-A2/A3/A4）
        ("GET", "/v1/admin/schools/{}/calendar"),
        ("PUT", "/v1/admin/schools/{}/calendar"),
        ("GET", "/v1/admin/schools/{}/adapter"),
        ("PUT", "/v1/admin/schools/{}/adapter"),
        ("GET", "/v1/admin/schools/{}/knowledge/docs"),
        ("POST", "/v1/admin/schools/{}/knowledge/docs"),
        ("DELETE", "/v1/admin/schools/{}/knowledge/docs/{}"),
        ("GET", "/v1/admin/schools/{}/moderation-policy"),
        ("PUT", "/v1/admin/schools/{}/moderation-policy"),
        # P1-E 发布硬化（发布通道与更新检查）
        ("GET", "/v1/releases/desktop"),
        ("GET", "/v1/admin/desktop-releases"),
        ("POST", "/v1/admin/desktop-releases"),
        ("PATCH", "/v1/admin/desktop-releases/{}"),
        ("POST", "/v1/admin/desktop-releases/{}/rollback"),
        # P1-F 管理端角色、双人复核与审计关键词检索
        ("POST", "/v1/admin/auth/login"),
        ("GET", "/v1/admin/auth/me"),
        ("POST", "/v1/admin/auth/logout"),
        # P1-N 管理员密码找回与 TOTP 两步验证
        ("POST", "/v1/admin/auth/password/forgot"),
        ("POST", "/v1/admin/auth/password/reset"),
        ("POST", "/v1/admin/auth/mfa/setup"),
        ("POST", "/v1/admin/auth/mfa/enable"),
        ("POST", "/v1/admin/auth/mfa/disable"),
        ("GET", "/v1/admin/admin-users"),
        ("POST", "/v1/admin/admin-users"),
        ("PATCH", "/v1/admin/admin-users/{}"),
        ("GET", "/v1/admin/approvals"),
        ("POST", "/v1/admin/approvals"),
        ("POST", "/v1/admin/approvals/{}/approve"),
        ("POST", "/v1/admin/approvals/{}/reject"),
    }
    assert _app_v1_operations() == expected
