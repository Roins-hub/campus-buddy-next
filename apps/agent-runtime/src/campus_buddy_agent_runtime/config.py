from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """运行时配置，可通过环境变量或 .env 覆盖。"""

    model_config = SettingsConfigDict(
        env_prefix="CAMPUS_AGENT_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    host: str = "127.0.0.1"
    port: int = 8765
    log_level: str = "info"
    # 控制面地址，接入云端能力时使用
    control_plane_url: str = "http://127.0.0.1:8000"


settings = Settings()
