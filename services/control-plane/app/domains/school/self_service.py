"""用户自建学校与自助适配器配置（P1-G，见 ADR-0014）。

- 提交即生效：创建 active 学校（source=user），自动写 school_maintainer(owner) 并创建绑定本校的
  school_admin 控制台账号（初始密码仅响应返回一次，库里只存 PBKDF2 哈希、审计不记录密码）；
- 查重：slug/名称（不区分大小写）/域名交集；配额：每用户维护学校数上限；
- 自助适配器：从简化配置生成 jwglxt_v9 只读 profile，egressAllowlist 仅由两个 https URL 主机派生。
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime
from typing import Any
from urllib.parse import urlparse

from sqlmodel import Session, select

from app.core.config import settings
from app.core.errors import ProblemError
from app.core.security import hash_password, new_token, utcnow
from app.domains.admin.models import AdminUser, SchoolCalendar
from app.domains.community import service as community_service
from app.domains.identity.models import AppUser
from app.domains.school.models import Campus, School, SchoolMaintainer, SchoolProfile
from app.domains.school.schemas import (
    DEFAULT_FIELD_MAP,
    DEFAULT_KIT,
    DEFAULT_TERM_ENCODING,
    SUPPORTED_KITS,
    CampusOut,
    SchoolAdapterOut,
    SchoolAdapterPreviewIn,
    SchoolSelfAdapterConfig,
    SchoolSelfCampusIn,
    SchoolSelfCreate,
)

DEFAULT_PATHS = {
    "schedule": "/jwglxt/kbcx/xskbcx_cxXsKb.html",
    "grades": "/jwglxt/cjcx/cjcx_cxDgXscj.html",
    "exams": "/jwglxt/kwgl/kscx_cxXsksxxIndex.html",
}
ACADEMIC_CAPABILITIES = [
    "academic.calendar",
    "academic.schedule",
    "academic.grades",
    "academic.exams",
]
ACADEMIC_SYSTEM_CAPABILITIES = [
    "academic.schedule",
    "academic.grades",
    "academic.exams",
]


def latest_profile(session: Session, school_id: Any) -> SchoolProfile | None:
    return session.exec(
        select(SchoolProfile)
        .where(SchoolProfile.school_id == school_id)
        .order_by(SchoolProfile.published_at.desc(), SchoolProfile.created_at.desc())
    ).first()


def next_profile_version(latest: SchoolProfile | None, now: datetime) -> str:
    """profileVersion 形如 YYYY.MM.N；同月内每次更新补丁号 +1。"""
    prefix = f"{now.year:04d}.{now.month:02d}."
    if latest is not None and latest.version.startswith(prefix):
        tail = latest.version[len(prefix) :]
        if tail.isdigit():
            return f"{prefix}{int(tail) + 1}"
    return f"{prefix}1"


def derive_capabilities(config: dict[str, Any] | None) -> list[str]:
    if not config:
        return []
    auth_mode = str(config.get("authMode") or "")
    caps = [f"auth.{auth_mode}"] if auth_mode in {"cas", "jw_password"} else []
    caps.extend(ACADEMIC_CAPABILITIES)
    return caps


def derive_hosts(config: dict[str, Any]) -> list[str]:
    hosts: list[str] = []
    for key in ("authEntryUrl", "academicBaseUrl"):
        parsed = urlparse(str(config.get(key) or ""))
        host = (parsed.hostname or "").lower().rstrip(".")
        if host and host not in hosts:
            hosts.append(host)
    return sorted(hosts)


def build_profile_payload(
    school: School,
    campuses: list[Campus],
    calendar: SchoolCalendar | None,
    profile: SchoolProfile,
    config: SchoolSelfAdapterConfig,
    today: str,
) -> dict[str, Any]:
    """根据学校、校区、校历与自助适配器配置生成连接器 profile（不含任何密钥）。"""
    raw = config.to_config_dict()
    kit = config.kit if config.kit in SUPPORTED_KITS else DEFAULT_KIT
    capabilities = list(profile.capabilities or []) or derive_capabilities(raw)
    paths = {
        "schedule": raw.get("schedulePath") or DEFAULT_PATHS["schedule"],
        "grades": raw.get("gradesPath") or DEFAULT_PATHS["grades"],
        "exams": raw.get("examsPath") or DEFAULT_PATHS["exams"],
    }
    # P1-I：字段映射与学期编码允许在默认值基础上按键覆盖（键与值格式已由 schema 校验）
    field_map = {**DEFAULT_FIELD_MAP, **(raw.get("fieldMap") or {})}
    term_encoding = {**DEFAULT_TERM_ENCODING, **(raw.get("termEncoding") or {})}
    terms: list[dict[str, Any]] = []
    holidays: list[str] = []
    notes = ""
    anchor_date = today
    if calendar is not None:
        for item in calendar.terms or []:
            name = str(item.get("name") or "").strip()
            start = str(item.get("startDate") or "").strip()
            end = str(item.get("endDate") or "").strip()
            if not name or not start or not end:
                continue
            terms.append(
                {
                    "name": name,
                    "startDate": start,
                    "endDate": end,
                    "teachingWeekStart": 1,
                }
            )
            if anchor_date == today and str(item.get("firstWeekMonday") or "").strip():
                anchor_date = str(item.get("firstWeekMonday")).strip()
        holidays = sorted(set(calendar.holidays or []))
        notes = calendar.calendar_note or ""
    return {
        "schemaVersion": 1,
        "profileVersion": profile.version,
        "school": {
            "id": school.slug,
            "name": school.name,
            "shortName": school.short_name,
            "campuses": [
                {"id": campus.id, "name": campus.name, **({"code": campus.code} if campus.code else {})}
                for campus in campuses
            ],
            "timezone": "Asia/Shanghai",
            "locale": "zh-CN",
        },
        "adapter": {
            "kit": kit,
            "apiVersion": "1.2",
            "minClient": profile.min_client or "1.0.0",
            "capabilities": capabilities,
            "notes": f"用户自助配置的学校适配器（kit={kit}，只读查询，提交即生效）。",
        },
        "auth": {
            "methods": [config.auth_mode],
            "primary": config.auth_mode,
            "entryUrl": config.auth_entry_url,
            "mfa": {"required": False, "methods": ["none"]},
            "captcha": {
                "type": config.captcha_type,
                "interactive": True,
                "notes": "验证码/滑块由用户在本机绑定页完成，不做自动绕过。",
            },
            "session": {"maxIdleMinutes": 30, "maxLifetimeMinutes": 480},
            "notes": "自助配置：仅只读查询，密码错误一次即停止，避免锁号。",
        },
        "systems": {
            "academic": {
                "baseUrl": config.academic_base_url,
                "protocol": kit,
                "capabilities": list(ACADEMIC_SYSTEM_CAPABILITIES),
                "paths": paths,
                "fieldMap": field_map,
                "termEncoding": term_encoding,
            }
        },
        "calendar": {
            "terms": terms,
            "teachingWeekAnchor": {"date": anchor_date, "week": 1},
            "holidays": holidays,
            "notes": notes,
        },
        "egressAllowlist": derive_hosts(raw),
        "rateLimit": {
            "rps": 1,
            "burst": 3,
            "concurrency": 1,
            "maxRetries": 1,
            "backoffMs": 2000,
            "loginFailureLimit": 1,
        },
        "legal": {
            "readOnly": True,
            "authorizationRef": "USER-SELF-DECLARED",
            "dataProcessing": {"region": "CN", "retentionDays": 0},
        },
        "featureFlags": {"offlineCache": False, "allowCloudOrchestration": False},
    }


def _generate_slug(name: str) -> str:
    tokens = re.findall(r"[a-z0-9]+", name.lower())
    joined = "-".join(tokens).strip("-")
    joined = joined[:40].strip("-")
    if len(joined) < 2:
        return "school"
    return joined


def _unique_auto_slug(session: Session, name: str) -> str:
    base = _generate_slug(name)
    candidate = base
    for _ in range(8):
        existing = session.exec(select(School.id).where(School.slug == candidate)).first()
        if existing is None and len(candidate) >= 2:
            return candidate
        candidate = f"{base}-{secrets.token_hex(2)}"
    return f"school-{secrets.token_hex(6)}"


def _unique_admin_username(session: Session) -> str:
    for _ in range(8):
        username = f"owner-{secrets.token_hex(4)}"
        existing = session.exec(
            select(AdminUser.id).where(AdminUser.username == username)
        ).first()
        if existing is None:
            return username
    return f"owner-{secrets.token_hex(8)}"


def _ensure_not_banned(user: AppUser) -> None:
    if user.banned_at is not None:
        raise ProblemError("FORBIDDEN", "账号已被封禁，无法提交或维护学校")


def create_self_school(
    session: Session, user: AppUser, payload: SchoolSelfCreate
) -> tuple[School, AdminUser, str]:
    _ensure_not_banned(user)
    owned = session.exec(
        select(SchoolMaintainer).where(
            SchoolMaintainer.user_id == user.id, SchoolMaintainer.role == "owner"
        )
    ).all()
    if len(owned) >= settings.user_school_limit:
        raise ProblemError(
            "CONFLICT",
            f"每位用户最多维护 {settings.user_school_limit} 所学校，已达到上限",
        )

    existing_schools = session.exec(select(School)).all()
    name_key = payload.name.strip().lower()
    for school in existing_schools:
        if school.name.strip().lower() == name_key:
            raise ProblemError("CONFLICT", "学校名称已存在，请直接搜索并选择该学校")
    if payload.domains:
        wanted = set(payload.domains)
        for school in existing_schools:
            overlap = wanted & set(school.domains or [])
            if overlap:
                raise ProblemError(
                    "CONFLICT",
                    f"域名已被其他学校使用：{', '.join(sorted(overlap))}",
                )

    if payload.slug:
        occupied = session.exec(
            select(School.id).where(School.slug == payload.slug)
        ).first()
        if occupied is not None:
            raise ProblemError("CONFLICT", "slug 已被占用，请更换或留空自动生成")
        slug = payload.slug
    else:
        slug = _unique_auto_slug(session, payload.name)

    now = utcnow()
    school = School(
        slug=slug,
        name=payload.name,
        short_name=payload.short_name,
        city=payload.city,
        domains=list(payload.domains or []),
        status="active",
        source="user",
        policy={},
        created_at=now,
        updated_at=now,
    )
    session.add(school)
    session.flush()

    campuses_in: list[SchoolSelfCampusIn] = payload.campuses or [
        SchoolSelfCampusIn(id="main", name="主校区", code=None)
    ]
    for campus in campuses_in:
        session.add(
            Campus(
                school_id=school.id,
                id=campus.id,
                name=campus.name,
                code=campus.code,
            )
        )

    config_json = payload.adapter.to_config_dict() if payload.adapter is not None else None
    capabilities = derive_capabilities(config_json)
    version = next_profile_version(None, now)
    profile = SchoolProfile(
        school_id=school.id,
        version=version,
        min_client="1.0.0",
        capabilities=capabilities,
        signature_required=False,
        download_url=None,
        adapter_config=config_json,
        published_at=now,
        created_at=now,
    )
    session.add(profile)
    session.add(
        SchoolMaintainer(
            school_id=school.id,
            user_id=user.id,
            role="owner",
            created_at=now,
        )
    )

    username = _unique_admin_username(session)
    password = new_token(12)
    admin = AdminUser(
        username=username,
        password_hash=hash_password(password),
        role="school_admin",
        school_id=school.id,
        display_name=f"{school.name}维护员"[:64],
        status="active",
        created_at=now,
        updated_at=now,
    )
    session.add(admin)
    session.flush()

    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type="user",
        actor_id=str(user.id),
        action="school.self_create",
        target=f"school:{school.slug}",
        detail={
            "slug": school.slug,
            "source": "user",
            "adapterAvailable": config_json is not None,
            "profileVersion": version,
            "capabilities": capabilities,
            "maintainerUsername": admin.username,
        },
    )
    session.commit()
    session.refresh(school)
    session.refresh(admin)
    return school, admin, password


def is_maintainer(session: Session, school_id: Any, user_id: Any) -> bool:
    row = session.exec(
        select(SchoolMaintainer).where(
            SchoolMaintainer.school_id == school_id,
            SchoolMaintainer.user_id == user_id,
        )
    ).first()
    return row is not None


def update_adapter(
    session: Session,
    school: School,
    user: AppUser,
    payload: SchoolSelfAdapterConfig,
) -> SchoolProfile:
    _ensure_not_banned(user)
    if not is_maintainer(session, school.id, user.id):
        raise ProblemError("FORBIDDEN", "仅该校维护者可更新适配器配置")
    return _persist_adapter_update(
        session, school, payload, actor_type="user", actor_id=str(user.id)
    )


def update_adapter_by_admin(
    session: Session,
    school: School,
    admin_actor_id: str,
    payload: SchoolSelfAdapterConfig,
) -> SchoolProfile:
    """管理台维护者（platform_admin 或本校 school_admin）更新自建学校适配器配置。"""
    return _persist_adapter_update(
        session, school, payload, actor_type="admin", actor_id=admin_actor_id
    )


def _persist_adapter_update(
    session: Session,
    school: School,
    payload: SchoolSelfAdapterConfig,
    *,
    actor_type: str,
    actor_id: str,
) -> SchoolProfile:
    now = utcnow()
    config_json = payload.to_config_dict()
    capabilities = derive_capabilities(config_json)
    latest = latest_profile(session, school.id)
    if latest is None:
        profile = SchoolProfile(
            school_id=school.id,
            version=next_profile_version(None, now),
            min_client="1.0.0",
            capabilities=capabilities,
            signature_required=False,
            download_url=None,
            adapter_config=config_json,
            published_at=now,
            created_at=now,
        )
        session.add(profile)
        changed = ["adapter"]
    else:
        old = latest.adapter_config or {}
        changed = sorted(
            key for key in set(old) | set(config_json) if old.get(key) != config_json.get(key)
        ) or ["adapter"]
        latest.version = next_profile_version(latest, now)
        latest.min_client = latest.min_client or "1.0.0"
        latest.capabilities = capabilities
        latest.signature_required = False
        latest.adapter_config = config_json
        latest.published_at = now
        session.add(latest)
        profile = latest
    school.updated_at = now
    session.add(school)
    community_service.write_audit(
        session,
        school_id=school.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="school.adapter.update",
        target=f"school:{school.slug}",
        detail={
            "profileVersion": profile.version,
            "capabilities": capabilities,
            "hosts": derive_hosts(config_json),
            "changed": changed,
        },
    )
    session.commit()
    session.refresh(profile)
    return profile


def preview_adapter(payload: SchoolAdapterPreviewIn) -> SchoolAdapterOut:
    """生成不落库、不发外部请求的预览 profile（P1-H，见 ADR-0015）。"""
    now = utcnow()
    config = payload.config
    raw = config.to_config_dict()
    capabilities = derive_capabilities(raw)
    school = School(
        slug="preview-school",
        name=payload.name or "配置预览学校",
        short_name=payload.short_name or "配置预览",
        city=None,
        domains=[],
        status="active",
        source="user",
        policy={},
        created_at=now,
        updated_at=now,
    )
    school_id = school.id
    campus = Campus(school_id=school_id, id="main", name="主校区", code=None)
    version = f"{now.year:04d}.{now.month:02d}.0"
    profile = SchoolProfile(
        school_id=school_id,
        version=version,
        min_client="1.0.0",
        capabilities=capabilities,
        signature_required=False,
        adapter_config=raw,
        published_at=now,
        created_at=now,
    )
    profile_payload = build_profile_payload(
        school,
        [campus],
        None,
        profile,
        config,
        now.date().isoformat(),
    )
    return SchoolAdapterOut(
        available=True,
        profile_version=version,
        capabilities=capabilities,
        config=config,
        profile=profile_payload,
    )


def build_adapter_out(session: Session, school: School) -> SchoolAdapterOut:
    latest = latest_profile(session, school.id)
    if latest is None or not latest.adapter_config:
        return SchoolAdapterOut(
            available=False,
            capabilities=list(latest.capabilities or []) if latest is not None else [],
        )
    config = SchoolSelfAdapterConfig.model_validate(latest.adapter_config)
    campuses = session.exec(
        select(Campus).where(Campus.school_id == school.id).order_by(Campus.id)
    ).all()
    calendar = session.get(SchoolCalendar, school.id)
    profile_payload = build_profile_payload(
        school,
        list(campuses),
        calendar,
        latest,
        config,
        utcnow().date().isoformat(),
    )
    return SchoolAdapterOut(
        available=True,
        profile_version=latest.version,
        capabilities=list(latest.capabilities or []),
        config=config,
        profile=profile_payload,
    )


def campus_outs(campuses: list[Campus]) -> list[CampusOut]:
    return [CampusOut(id=campus.id, name=campus.name, code=campus.code) for campus in campuses]
