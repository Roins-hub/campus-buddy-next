#!/usr/bin/env python3
"""契约校验：JSON Schema 自检、示例校验、OpenAPI 3.1 校验。

只依赖 requirements-dev.txt；不导入任何业务代码。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import ValidationError
from openapi_spec_validator import validate as validate_openapi

ROOT = Path(__file__).resolve().parents[1]
ERRORS: list[str] = []
CHECKED = 0


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def load_yaml(path: Path):
    with path.open(encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def check(condition: bool, message: str) -> None:
    global CHECKED
    CHECKED += 1
    if not condition:
        ERRORS.append(message)


def validate_schema_file(path: Path) -> None:
    schema = load_json(path)
    Draft202012Validator.check_schema(schema)
    check(True, f"{path} schema self-check")


def validate_instance(instance_path: Path, schema_path: Path, label: str) -> None:
    global CHECKED
    CHECKED += 1
    schema = load_json(schema_path)
    instance = load_yaml(instance_path) if instance_path.suffix in {".yaml", ".yml"} else load_json(instance_path)
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    try:
        validator.validate(instance)
    except ValidationError as exc:
        location = "/".join(str(p) for p in exc.absolute_path) or "<root>"
        ERRORS.append(f"{label}: {instance_path} -> {location}: {exc.message}")


def main() -> int:
    schema_files = sorted(ROOT.glob("**/*.schema.json"))
    for path in schema_files:
        validate_schema_file(path)

    validate_instance(
        ROOT / "capabilities/capabilities.yaml",
        ROOT / "capabilities/capabilities.schema.json",
        "capability catalog",
    )
    validate_instance(
        ROOT / "school-profile/examples/example-univ.profile.yaml",
        ROOT / "school-profile/school-profile.schema.json",
        "school profile",
    )
    validate_instance(
        ROOT / "adapter/examples/example-univ.manifest.json",
        ROOT / "adapter/adapter-manifest.schema.json",
        "adapter manifest",
    )

    tool_schema = ROOT / "tools/tool-descriptor.schema.json"
    for path in sorted(ROOT.glob("tools/*/*.json")):
        validate_instance(path, tool_schema, "tool descriptor")

    for path in sorted(ROOT.glob("errors/*.yaml")) + sorted(ROOT.glob("ipc/*.yaml")):
        check(isinstance(load_yaml(path), dict), f"yaml root object: {path}")

    for openapi_path in sorted(ROOT.glob("openapi/*.yaml")):
        spec = load_yaml(openapi_path)
        global CHECKED
        CHECKED += 1
        try:
            validate_openapi(spec)
        except Exception as exc:  # noqa: BLE001 - 校验器异常类型不稳定
            ERRORS.append(f"OpenAPI: {openapi_path}: {exc}")

    if ERRORS:
        print(f"FAILED ({len(ERRORS)} error(s), {CHECKED} check(s))")
        for err in ERRORS:
            print(f"  - {err}")
        return 1

    print(f"OK: {CHECKED} check(s) passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
