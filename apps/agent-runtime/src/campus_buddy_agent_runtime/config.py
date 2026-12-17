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
    # 控制面地址（/v1/ai/chat、/v1/knowledge/search、/v1/ai/models）
    control_plane_url: str = "http://127.0.0.1:8000"

    # 模型：为空时向控制面 /v1/ai/models 选择第一个 allowed 模型
    ai_model: str = ""
    max_tool_rounds: int = 3
    max_history_messages: int = 12
    request_timeout_seconds: float = 60.0

    # 独立运行/测试时的 MCP 连接器命令（如 "uv run python -m campus_connector"）；
    # 桌面端联调时通过 run 请求的 toolBridge 复用桌面已绑定连接器会话。
    connector_command: str = ""
    connector_cwd: str = ""


settings = Settings()
