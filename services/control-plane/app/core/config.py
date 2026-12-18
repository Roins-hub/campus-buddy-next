from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """控制面配置，从环境变量或 .env 读取。"""

    model_config = SettingsConfigDict(
        env_prefix="CAMPUS_CP_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Campus Buddy Control Plane"
    environment: str = "local"

    # PostgreSQL（SQLAlchemy 使用 psycopg 3 驱动）；本地无 PostgreSQL 时可用 sqlite:///./campus-dev.db
    database_url: str = "postgresql+psycopg://campus:campus@127.0.0.1:5432/campus_buddy"

    # Valkey 兼容 Redis 协议，使用 redis-py 连接
    valkey_url: str = "redis://127.0.0.1:6379/0"

    # S3 兼容对象存储（本地默认 MinIO）
    s3_endpoint_url: str = "http://127.0.0.1:9000"
    s3_region: str = "us-east-1"
    s3_bucket: str = "campus-buddy"
    s3_access_key_id: str = "campus"
    s3_secret_access_key: str = "campus-secret"
    s3_force_path_style: bool = True

    # 应用账号：JWT（access token 15 分钟）+ 轮换 refresh token（30 天）
    # 生产环境必须通过 CAMPUS_CP_JWT_SECRET / CAMPUS_CP_EMAIL_HMAC_SECRET 覆盖
    jwt_secret: str = "dev-only-jwt-secret-change-me-32bytes-minimum-0001"
    jwt_algorithm: str = "HS256"
    access_token_ttl_seconds: int = 900
    refresh_token_ttl_days: int = 30
    device_challenge_ttl_seconds: int = 300

    # 邮箱验证码（设备优先 + 邮箱可选绑定/登录）
    # email_mode=console 时验证码只输出到服务端日志（带掩码邮箱），不落库明文、不在响应中返回；
    # 该模式仅允许 local/dev/test 环境，生产环境必须接入 SMTP（后续切片）。
    email_mode: str = "console"
    email_from: str = "no-reply@campus-buddy.local"
    email_hmac_secret: str = "dev-only-email-hmac-secret-change-me-32bytes-minimum"
    email_code_ttl_seconds: int = 600
    email_code_cooldown_seconds: int = 60
    email_code_max_attempts: int = 5

    # 是否允许 `python -m app.seed` 写入虚构示例学校（example-univ）；不影响服务启动
    seed_demo_school: bool = True

    # P1-B AI 网关：provider=mock（本地/CI 确定性回放）或 openai_compatible（生产接云端模型）
    ai_provider: str = "mock"
    ai_base_url: str = ""
    ai_api_key: str = ""
    ai_models: str = ""  # 逗号分隔的可用模型；为空时 mock 使用 ai_default_model
    ai_default_model: str = "campus-mock-1"
    ai_timeout_seconds: float = 30.0
    ai_rate_limit_per_minute: int = 30

    # P1-C 社区与审核（见 ADR-0009）
    # 管理台 Bearer token：仅 local/dev/test 环境生效；为空时管理端接口返回 403
    admin_token: str = ""
    # P1-F 管理员账号会话令牌有效期（小时），见 ADR-0013
    admin_session_ttl_hours: int = 12
    # 活动时间筛选（今天/本周）使用的服务器时区
    community_timezone: str = "Asia/Shanghai"
    # 同一账号 24 小时内发布帖子上限（06-A8）与举报上限（防刷）
    post_daily_limit: int = 5
    report_daily_limit: int = 20
    # 额外敏感词（逗号分隔），与内置最小词库合并
    community_sensitive_words: str = ""

    # P1-D 隐私中心（见 ADR-0010）
    # 导出包有效期（小时）与单账号 24 小时导出次数上限（防滥用）
    privacy_export_ttl_hours: int = 24
    privacy_export_daily_limit: int = 10
    # 账号注销后云端残留数据的硬删等待天数（到期由 python -m app.privacy_purge 清理）
    privacy_delete_grace_days: int = 30

    # P1-E1 管理台内容配置（见 ADR-0011）
    # 学校知识库上传：解码后文件大小上限（字节）与单文档切片数量上限
    knowledge_upload_max_bytes: int = 2_000_000
    knowledge_upload_max_chunks: int = 2_000

    # P1-E 发布硬化（见 ADR-0012）
    # Prometheus /metrics 监控令牌：配置后需 Authorization: Bearer <token>；未配置时仅 local/dev/test 可访问
    metrics_token: str = ""

    # P1-G 用户自建学校（见 ADR-0014）：每位用户最多维护（自建）学校数量
    user_school_limit: int = 5


settings = Settings()
