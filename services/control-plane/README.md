# services/control-plane

云端控制面：承载账号、会话同步、生成任务与计费等需要服务端的能力。当前为可启动的 FastAPI 骨架，包含 PostgreSQL / Valkey / 对象存储的本地编排。

## 技术栈

- Python 3.12 + FastAPI + Uvicorn
- PostgreSQL 15（SQLAlchemy 2 + psycopg 3，Alembic 待接入）
- Valkey 7（Redis 协议，使用 redis-py）
- S3 兼容对象存储（本地使用 MinIO）
- uv

## 目录

```
app/
├── main.py          # FastAPI 应用装配
├── __main__.py      # python -m app
├── api/
│   ├── health.py    # /healthz
│   └── v1/router.py # v1 业务路由挂载点（暂空）
└── core/config.py   # 环境变量配置
docker-compose.yml   # PostgreSQL / Valkey / MinIO
.env.example
```

## 本地启动

```bash
cp .env.example .env
docker compose up -d      # 启动 PostgreSQL、Valkey、MinIO（/healthz 不依赖这三者）
uv sync
uv run uvicorn app.main:app --reload --port 8000
uv run pytest -q          # 冒烟测试（/healthz）
uv run ruff check .       # lint
```

健康检查：

```bash
curl http://127.0.0.1:8000/healthz
```

接口文档：<http://127.0.0.1:8000/docs>

MinIO 控制台：<http://127.0.0.1:9001>（`campus` / `campus-secret`）

## 配置

所有配置使用 `CAMPUS_CP_` 前缀，详见 `.env.example`：

| 变量 | 说明 |
| --- | --- |
| `CAMPUS_CP_ENVIRONMENT` | 运行环境标识 |
| `CAMPUS_CP_DATABASE_URL` | PostgreSQL 连接串 |
| `CAMPUS_CP_VALKEY_URL` | Valkey 连接串 |
| `CAMPUS_CP_S3_*` | 对象存储地址、桶与凭据 |

## 后续

- 按 `packages/contracts/openapi/campus-buddy.v1.yaml` 实现 v1 接口（当前仅 `/healthz` 已实现，其余为契约规划）。
- 接入 Alembic 迁移与 SQLAlchemy 会话管理。
- 补充鉴权（OAuth / 设备码）、任务队列与计费表达式。
- 生产部署使用独立的环境变量与密钥管理，不提交真实凭据。
