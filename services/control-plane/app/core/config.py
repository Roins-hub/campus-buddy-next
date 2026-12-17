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

    # PostgreSQL（SQLAlchemy 使用 psycopg 3 驱动）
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


settings = Settings()
