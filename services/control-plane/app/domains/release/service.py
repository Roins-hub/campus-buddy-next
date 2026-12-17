"""桌面发布通道语义：semver 比较、确定性灰度分桶与目标版本选择（纯函数，见 ADR-0012）。"""

from __future__ import annotations

import functools
import hashlib
import uuid
from typing import Literal

from sqlmodel import Session, select

from app.domains.release.models import DesktopRelease
from app.domains.release.schemas import (
    SEMVER_RE,
    DesktopReleaseOut,
    DesktopUpdateReleaseOut,
)

VersionKey = tuple[int, int, int, int, tuple[tuple[int, object], ...]]


def parse_semver(value: str) -> VersionKey:
    """解析 semver；release（无 prerelease）排序高于同版本 prerelease。"""
    stripped = value.strip()
    if not SEMVER_RE.fullmatch(stripped):
        raise ValueError("version 必须为 semver")
    core, _, pre = stripped.partition("-")
    major, minor, patch = (int(part) for part in core.split("."))
    if not pre:
        return (major, minor, patch, 1, ())
    identifiers: list[tuple[int, object]] = []
    for part in pre.split("."):
        if part.isdigit():
            identifiers.append((0, int(part)))
        else:
            identifiers.append((1, part))
    return (major, minor, patch, 0, tuple(identifiers))


def compare_versions(left: str, right: str) -> int:
    left_key = parse_semver(left)
    right_key = parse_semver(right)
    if left_key == right_key:
        return 0
    return 1 if left_key > right_key else -1


def rollout_allows(release: DesktopRelease, device_id: uuid.UUID | str) -> bool:
    """确定性灰度分桶：sha256("<deviceId>:<releaseId>") 前 8 位十六进制 % 100 < rolloutPercent。"""
    percent = int(release.rollout_percent)
    if percent <= 0:
        return False
    if percent >= 100:
        return True
    digest = hashlib.sha256(f"{device_id}:{release.id}".encode()).hexdigest()
    bucket = int(digest[:8], 16) % 100
    return bucket < percent


def select_release(
    session: Session,
    *,
    platform: str,
    arch: str,
    channel: str,
    current_version: str,
    device_id: uuid.UUID,
) -> tuple[DesktopRelease, Literal["upgrade", "rollback"]] | None:
    """选取满足灰度条件的最高 active 版本；与当前版本相同或无可用返回 None。"""
    rows = session.exec(
        select(DesktopRelease).where(
            DesktopRelease.platform == platform,
            DesktopRelease.arch == arch,
            DesktopRelease.channel == channel,
            DesktopRelease.status == "active",
        )
    ).all()
    ordered = sorted(
        rows,
        key=functools.cmp_to_key(lambda a, b: compare_versions(a.version, b.version)),
        reverse=True,
    )
    for release in ordered:
        if not rollout_allows(release, device_id):
            continue
        comparison = compare_versions(release.version, current_version)
        if comparison == 0:
            return None
        return release, ("upgrade" if comparison > 0 else "rollback")
    return None


def serialize_release(row: DesktopRelease) -> DesktopReleaseOut:
    return DesktopReleaseOut(
        id=row.id,
        platform=row.platform,
        arch=row.arch,
        channel=row.channel,
        version=row.version,
        download_url=row.download_url,
        sha256=row.sha256,
        signature=row.signature,
        size_bytes=row.size_bytes,
        rollout_percent=row.rollout_percent,
        status=row.status,
        release_notes=row.release_notes,
        published_by=row.published_by,
        published_at=row.published_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def serialize_update_release(
    row: DesktopRelease, direction: Literal["upgrade", "rollback"]
) -> DesktopUpdateReleaseOut:
    return DesktopUpdateReleaseOut(
        release_id=row.id,
        version=row.version,
        channel=row.channel,
        platform=row.platform,
        arch=row.arch,
        download_url=row.download_url,
        sha256=row.sha256,
        signature=row.signature,
        size_bytes=row.size_bytes,
        release_notes=row.release_notes,
        published_at=row.published_at,
        direction=direction,
        rollout_percent=row.rollout_percent,
    )
