from __future__ import annotations

import uuid
from typing import Any

from app.core.schemas import CamelModel, UtcDatetime


class CampusOut(CamelModel):
    id: str
    name: str
    code: str | None = None


class SchoolOut(CamelModel):
    id: uuid.UUID
    slug: str
    name: str
    short_name: str
    city: str | None = None
    domains: list[str] | None = None
    status: str
    campuses: list[CampusOut]
    policy: dict[str, Any]


class PageMeta(CamelModel):
    next_cursor: str | None = None
    has_more: bool


class SchoolListResponse(CamelModel):
    items: list[SchoolOut]
    page: PageMeta


class SchoolProfileSummaryOut(CamelModel):
    school_id: str
    profile_version: str
    min_client: str
    capabilities: list[str]
    signature_required: bool
    download_url: str | None = None


class ConnectorReleaseOut(CamelModel):
    id: uuid.UUID
    version: str
    platform: str
    arch: str
    url: str
    sha256: str
    size_bytes: int
    channel: str
    min_client: str
    published_at: UtcDatetime


class ConnectorReleaseListResponse(CamelModel):
    items: list[ConnectorReleaseOut]
