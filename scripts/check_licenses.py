#!/usr/bin/env python3
"""Python 依赖许可门禁（SCA）。

在已同步的 uv 项目环境内运行，例如：
    uv run --project services/control-plane python scripts/check_licenses.py

规则见 scripts/license_policy.json：拒绝 GPL/AGPL/SSPL/RSALv2 与未知许可；
MPL-2.0 / LGPL-3.0-only / CC-BY-4.0 等白名单外但逐案审查的许可打印提示后放行。
"""

from __future__ import annotations

import importlib.metadata as md
import json
import re
import sys
from pathlib import Path

POLICY_PATH = Path(__file__).resolve().parent / "license_policy.json"
OWN_PREFIXES = ("campus-buddy-",)

ALIASES = {
    "MIT License": "MIT",
    "Apache License 2.0": "Apache-2.0",
    "Apache Software License": "Apache-2.0",
    "Apache 2.0": "Apache-2.0",
    "BSD License": "BSD-3-Clause",
    "BSD": "BSD-3-Clause",
    "Python Software Foundation License": "PSF-2.0",
    "PSF": "PSF-2.0",
    "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0",
    "GNU Lesser General Public License v3 (LGPLv3)": "LGPL-3.0-only",
}

SPDX_TOKEN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.+\-]*$")


def split_expression(text: str) -> list[str]:
    return [part.strip() for part in re.split(r"\s+(?:OR|AND)\s+", text) if part.strip()]


def map_token(raw: str) -> str | None:
    token = raw.strip()
    if token in ALIASES:
        return ALIASES[token]
    if token.startswith("MIT License"):
        return "MIT"
    if SPDX_TOKEN.match(token) and any(ch.isupper() for ch in token):
        return token
    return None


def collect_tokens(md_obj: md.PackageMetadata) -> set[str]:
    tokens: set[str] = set()
    expr = md_obj.get("License-Expression") or ""
    if expr.strip():
        for part in split_expression(expr):
            mapped = map_token(part)
            if mapped:
                tokens.add(mapped)
    license_field = " ".join((md_obj.get("License") or "").split())
    if license_field and not expr.strip():
        for part in split_expression(license_field):
            mapped = map_token(part)
            if mapped:
                tokens.add(mapped)
    for classifier in md_obj.get_all("Classifier") or []:
        if classifier.startswith("License :: OSI Approved ::"):
            raw = classifier.split("License :: OSI Approved ::", 1)[1].strip()
            mapped = map_token(raw)
            if mapped:
                tokens.add(mapped)
    return tokens


def main() -> int:
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    deny = [re.compile(pattern, re.I) for pattern in policy["deny"]]
    allowed = set(policy["allowed"])
    review = policy["review"]

    failures: list[str] = []
    reviews: list[str] = []
    checked = 0

    for dist in sorted(md.distributions(), key=lambda d: (d.metadata.get("Name") or "").lower()):
        name = dist.metadata.get("Name") or "?"
        if name.lower().startswith(OWN_PREFIXES):
            continue
        checked += 1
        version = dist.version
        tokens = collect_tokens(dist.metadata)
        if not tokens:
            failures.append(f"{name}=={version}: 未识别到许可证信息")
            continue
        for token in sorted(tokens):
            if any(pattern.search(token) for pattern in deny):
                failures.append(f"{name}=={version}: 命中拒绝许可 {token}")
            elif token in allowed:
                continue
            elif token in review:
                reviews.append(f"{name}=={version}: {token}（{review[token]}）")
            else:
                failures.append(f"{name}=={version}: 未在白名单中的许可 {token}")

    for item in sorted(set(reviews)):
        print(f"REVIEW: {item}")

    if failures:
        print(f"FAILED: 许可门禁未通过（{len(failures)} 项，检查 {checked} 个依赖）")
        for item in failures:
            print(f"  - {item}")
        return 1

    print(f"OK: 许可门禁通过（{checked} 个依赖，{len(set(reviews))} 项待法务复核）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
