"""学校 profile 加载与约束校验（虚构 example-univ，不涉及真实学校）。"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from support import PROFILE_PATH

from campus_connector.profile import ProfileError, load_profile


def test_load_example_profile() -> None:
    profile = load_profile(PROFILE_PATH)
    assert profile.schema_version == 1
    assert profile.school.id == "example-univ"
    assert profile.school.name == "示例大学"
    assert profile.adapter.kit == "jwglxt_v9"
    assert profile.adapter_id == "example-univ-jwglxt_v9"
    assert "academic.schedule" in profile.adapter.capabilities
    assert profile.host_allowed("ids.example.edu.cn")
    assert profile.host_allowed("IDS.EXAMPLE.EDU.CN.")
    assert not profile.host_allowed("ids.example.edu.cn.evil.com")
    assert profile.legal.read_only is True
    assert profile.rate_limit.login_failure_limit == 1


def _write_mutated(tmp_path: Path, mutate) -> Path:
    data = yaml.safe_load(PROFILE_PATH.read_text(encoding="utf-8"))
    mutate(data)
    target = tmp_path / "profile.yaml"
    target.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    return target


@pytest.mark.parametrize(
    "mutate",
    [
        lambda data: data.__setitem__("schemaVersion", 2),
        lambda data: data["adapter"].__setitem__("kit", "unknown-kit"),
        lambda data: data["legal"].__setitem__("readOnly", False),
        lambda data: data.__setitem__("egressAllowlist", []),
        lambda data: data["egressAllowlist"].remove("ids.example.edu.cn"),
        lambda data: data["auth"].__setitem__("entryUrl", "not-a-url"),
    ],
)
def test_invalid_profile_rejected(tmp_path: Path, mutate) -> None:
    path = _write_mutated(tmp_path, mutate)
    with pytest.raises(ProfileError):
        load_profile(path)


def test_non_object_or_broken_yaml_rejected(tmp_path: Path) -> None:
    bad = tmp_path / "bad.yaml"
    bad.write_text("- just\n- a\n- list\n", encoding="utf-8")
    with pytest.raises(ProfileError):
        load_profile(bad)

    broken = tmp_path / "broken.yaml"
    broken.write_text("schemaVersion: [unclosed\n", encoding="utf-8")
    with pytest.raises(ProfileError):
        load_profile(broken)

    with pytest.raises(ProfileError):
        load_profile(tmp_path / "missing.yaml")
