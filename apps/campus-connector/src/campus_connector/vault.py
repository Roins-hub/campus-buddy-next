"""凭据存储（OS 钥匙串）与内存 Cookie 容器。

硬约束：密码只进 OS 钥匙串；会话 Cookie 只在内存；两者都不进日志、返回值或云端。
"""

from __future__ import annotations

from typing import Protocol

from .errors import ConnectorError


class SecretStore(Protocol):
    def set_secret(self, key: str, value: str) -> None: ...
    def get_secret(self, key: str) -> str | None: ...
    def delete_secret(self, key: str) -> None: ...


class InMemorySecretStore:
    """仅用于测试与无钥匙串的本地夹具；不得在生产环境使用。"""

    def __init__(self) -> None:
        self._values: dict[str, str] = {}

    def set_secret(self, key: str, value: str) -> None:
        self._values[key] = value

    def get_secret(self, key: str) -> str | None:
        return self._values.get(key)

    def delete_secret(self, key: str) -> None:
        self._values.pop(key, None)


class KeyringSecretStore:
    """OS 钥匙串（Windows Credential Manager / macOS Keychain / Linux libsecret）。"""

    def __init__(self, service_name: str = "campus-buddy-connector") -> None:
        self._service = service_name

    @staticmethod
    def _keyring():
        try:
            import keyring
        except Exception as exc:
            raise ConnectorError("INTERNAL", "系统钥匙串不可用") from exc
        return keyring

    def set_secret(self, key: str, value: str) -> None:
        try:
            self._keyring().set_password(self._service, key, value)
        except ConnectorError:
            raise
        except Exception as exc:
            raise ConnectorError("INTERNAL", "写入系统钥匙串失败") from exc

    def get_secret(self, key: str) -> str | None:
        try:
            return self._keyring().get_password(self._service, key)
        except ConnectorError:
            raise
        except Exception as exc:
            raise ConnectorError("INTERNAL", "读取系统钥匙串失败") from exc

    def delete_secret(self, key: str) -> None:
        try:
            self._keyring().delete_password(self._service, key)
        except ConnectorError:
            raise
        except Exception:  # noqa: BLE001 - 条目不存在时忽略
            return


class CookieJar:
    """仅内存的 Cookie 容器；logout 必须清空。"""

    def __init__(self) -> None:
        self._cookies: dict[str, str] = {}

    def update_from_headers(self, headers: dict[str, str]) -> None:
        for name, value in headers.items():
            if name.lower() != "set-cookie":
                continue
            for line in value.splitlines():
                pair = line.split(";", 1)[0].strip()
                if "=" not in pair:
                    continue
                cookie_name, _, cookie_value = pair.partition("=")
                cookie_name = cookie_name.strip()
                if cookie_name:
                    self._cookies[cookie_name] = cookie_value.strip()

    def header_value(self) -> str | None:
        if not self._cookies:
            return None
        return "; ".join(f"{name}={value}" for name, value in self._cookies.items())

    def clear(self) -> None:
        self._cookies.clear()

    def __len__(self) -> int:
        return len(self._cookies)
