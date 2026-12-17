# services/control-plane

云端控制面（FastAPI + SQLModel/SQLAlchemy + Alembic）：已实现 P1-A M1（**设备优先账号（邮箱可选绑定/跨设备登录）、学校目录（虚构示例学校 `example-univ`）、校园绑定证明、同意记录**）与 P1-B（**校内知识库 BM25 检索、AI 模型网关（OpenAI 兼容适配器 + mock 回放、零留存用量计量、限流）**）。接口契约真相源为 `packages/contracts/openapi/campus-buddy.v1.yaml`。

## 技术栈

- Python 3.12 + FastAPI + Uvicorn
- SQLModel / SQLAlchemy 2 + Alembic（默认 PostgreSQL 15 / psycopg 3；本地无 PostgreSQL 时可切 SQLite）
- Valkey 7（Redis 协议，后续切片接入）、S3 兼容对象存储（本地 MinIO）
- PyJWT（HS256 access token 15 分钟）+ 轮换 refresh token（30 天，仅存哈希）
- cryptography（Ed25519 设备签名与绑定证明验签）

## 目录

```
app/
├── main.py              # FastAPI 装配（中间件 / 异常处理 / 路由）
├── seed.py              # python -m app.seed：写入虚构示例学校 example-univ + 示例知识库文档
├── seed_knowledge.py    # python -m app.seed_knowledge：单独入库/刷新示例知识库
├── models.py            # 汇总 ORM 模型（供 SQLModel.metadata / Alembic 使用）
├── api/
│   ├── health.py        # /healthz（不依赖数据库）
│   ├── v1/router.py     # v1 路由挂载
│   └── v1/deps.py       # 认证上下文（Bearer JWT + 会话/设备校验）与 Idempotency-Key 校验
├── core/
│   ├── config.py        # 配置（CAMPUS_CP_* 环境变量）
│   ├── db.py            # 引擎 / 会话（导入时不连接数据库）
│   ├── errors.py        # application/problem+json 统一错误信封
│   ├── middleware.py    # X-Trace-Id 与访问日志（白名单字段）
│   ├── schemas.py       # camelCase 契约字段公共模型
│   └── security.py      # 哈希/JWT/Ed25519/邮箱掩码
└── domains/
    ├── identity/        # 设备注册/挑战/令牌、refresh 轮换、logout、email 验证码、/auth/me
    ├── school/          # 学校搜索/详情/profile 摘要/适配器版本列表
    ├── binding/         # 绑定证明 attest / 列表 / 解绑（跨用户 404）
    ├── consent/         # 同意记录列表 / upsert
    ├── knowledge/       # 文档/切片模型、切片入库、中文 BM25 检索（按 school_id 严格隔离）、示例文档
    └── ai/              # 模型网关：/ai/models、/ai/chat SSE、mock/OpenAI 兼容适配器、滑动窗口限流、ai_usage 用量计量
alembic/                 # 迁移环境与 0001_initial、0002_p1b_knowledge_ai
alembic.ini
tests/                   # 39 项测试：OpenAPI 漂移、身份、邮箱、学校、绑定、同意、迁移、知识库检索、AI 网关
```

## 本地启动（Windows PowerShell 7）

### 方式一：无 Docker 的 SQLite 开发模式（最快）

```powershell
cd services\control-plane
Copy-Item .env.example .env
$env:CAMPUS_CP_DATABASE_URL = "sqlite:///./campus-dev.db"
$env:CAMPUS_CP_ENVIRONMENT = "local"
uv sync
uv run python -m app.seed            # 建表（开发便捷）并写入虚构示例学校 example-univ 与示例知识库文档
uv run uvicorn app.main:app --reload --port 8000
# 另开窗口：
curl.exe http://127.0.0.1:8000/healthz
```

### 方式二：PostgreSQL（docker compose）

```powershell
cd services\control-plane
Copy-Item .env.example .env
docker compose up -d                 # PostgreSQL 15 / Valkey 7 / MinIO
uv sync
uv run alembic upgrade head          # 建表（生产只用 Alembic，不用 create_all）
uv run python -m app.seed            # 可选：写入虚构示例学校
uv run uvicorn app.main:app --reload --port 8000
```

`/healthz` 不访问数据库，数据库/Redis/MinIO 未启动时也可用于存活检查。

### 测试与 Lint

```powershell
cd services\control-plane
uv run ruff check .
uv run pytest -q
```

测试使用临时 SQLite 文件，不依赖 Docker / PostgreSQL；`tests/test_migrations.py` 会在 SQLite 上执行 Alembic `upgrade head` 并核对迁移结果与 ORM 模型表集合一致。

## 已实现接口（/v1，与 OpenAPI 一致）

| 分组 | 接口 | 说明 |
| --- | --- | --- |
| 健康 | `GET /healthz` | 存活检查（不依赖 DB） |
| 设备/账号 | `POST /auth/device/register` | 注册 Ed25519 设备公钥（base64 原始 32 字节）→ `deviceId` + `registrationToken` |
| | `POST /auth/device/challenge` | 签发一次性签名挑战（5 分钟有效） |
| | `POST /auth/device/token` | 设备私钥签 challenge 换 access/refresh token（设备优先匿名账号） |
| | `POST /auth/refresh` | 验签 + 轮换 refresh token（旧 refresh 立即失效） |
| | `POST /auth/logout` | 撤销当前会话（access token 立即失效） |
| 邮箱（可选） | `POST /auth/email/code` | 发送验证码：`purpose=bind_email`（绑定当前账号）/`login`（登录到邮箱账号） |
| | `POST /auth/email/verify` | 校验验证码；`login` 返回新 TokenPair 并把当前设备切到目标账号 |
| | `GET /auth/me` | 当前账号（`userId`、`emailMasked`、`createdAt`） |
| 学校 | `GET /schools` | 按 `q`（名称/简称/城市/域名）+ `city`/`domain` 搜索 + cursor 分页 |
| | `GET /schools/{slug}` | 学校详情（校区、策略） |
| | `GET /schools/{slug}/profile` | profile 摘要（版本、minClient、能力、签名要求） |
| | `GET /schools/{slug}/connectors` | 适配器 release 列表（当前为空，待发布流程） |
| 绑定 | `POST /bindings/attest` | 校验设备签名（canonical 原文见 OpenAPI）后记录绑定；**仅存随机 `subjectRef` 与掩码账号** |
| | `GET /bindings` | 当前用户绑定列表 |
| | `DELETE /bindings/{id}` | 解绑（软删除为 `revoked`）；非本人绑定返回 404 |
| 同意 | `GET /consents` / `POST /consents` | 按 `purpose + policyVersion` 记录授权/撤回 |
| 知识库（P1-B） | `POST /knowledge/search` | 校内制度/办事指南中文 BM25 检索：请求 `{schoolId, query, topK(1..10，默认 5), filters?}`；返回 `{chunks:[{docId, docTitle, page?, snippet, sourceUrl, score}], tookMs}`；严格按 `school_id` 与 `status=active` 过滤，无跨校结果 |
| 模型网关（P1-B） | `GET /ai/models` | 模型列表；可选 `schoolId` 应用学校策略（`allowCloudOrchestration`、`modelAllowlist`）后返回 `allowed` |
| | `POST /ai/chat` | OpenAI 兼容对话补全（SSE，`stream: true`）；支持 `tools` 工具名与 assistant `toolCalls`/tool `toolCallId` 消息；`ai_provider=mock` 为确定性回放，`openai_compatible` 透传云端模型；按 `userId:deviceId` 滑动窗口限流（超限 429 `RATE_LIMITED_API` + `Retry-After`）；**零留存**：只写 `ai_usage`（模型、token 数、延迟、学校，无正文） |

统一约定：

- 错误为 `application/problem+json`：`{code, kind, message, retryable, traceId, details?}`，`kind` 对齐 `packages/contracts/errors/error-codes.yaml`；校验错误为 422 `VALIDATION_FAILED`。
- 写接口（`/bindings/attest`、`/consents`）要求 `Idempotency-Key`（8–128 字符），缺失返回 400 `BAD_REQUEST`。
- 所有响应带 `X-Trace-Id`；访问日志只记录 method/path/status/duration_ms/trace_id。
- 认证：`Authorization: Bearer <accessToken>`，JWT 含 `sub/sid/did`，每次请求校验会话未撤销、设备未撤销、账号 active。

## 凭据与隐私边界（M1 已落实）

- 云端数据库**不存**密码、Cookie、验证码、完整学号；邮箱只存 HMAC 摘要（`email_hash`）与掩码（`email_masked`），不存明文。
- 验证码只存 HMAC 摘要，一次性使用、有有效期与尝试次数上限；`email_mode=console` 仅允许 `local/dev/test` 环境（日志中邮箱为掩码），生产环境需接入 SMTP（后续切片）。
- 绑定记录只保存随机 `subjectRef`、`maskedSubject`、`adapterId`、`verifiedAt`；`subjectRef` 随机生成，不得由学号推导。
- 设备公钥明文可存；设备注册接口不接收任何校园账号/密码。
- AI 网关**零留存**：不保存对话正文、提示词或模型回复；`ai_usage` 只记录 `userId/deviceId/school_id/model/tokens_in/tokens_out/latency_ms/created_at`。模型密钥只在控制面环境变量中，日志不输出请求体、响应体或密钥。
- 知识库仅保存学校公开制度/办事指南类文档切片及来源 URL；`embedding` 列预留（P1-B 先中文关键词/BM25，向量检索后续接入）。

## 配置（`CAMPUS_CP_` 前缀，详见 `.env.example`）

| 变量 | 说明 |
| --- | --- |
| `CAMPUS_CP_ENVIRONMENT` | `local` / `dev` / `test` / `staging` / `prod` |
| `CAMPUS_CP_DATABASE_URL` | PostgreSQL 连接串（默认）或 `sqlite:///./campus-dev.db` |
| `CAMPUS_CP_JWT_SECRET` / `CAMPUS_CP_EMAIL_HMAC_SECRET` | 生产必须替换为随机长密钥（≥32 字节） |
| `CAMPUS_CP_ACCESS_TOKEN_TTL_SECONDS` / `CAMPUS_CP_REFRESH_TOKEN_TTL_DAYS` | access 15 分钟 / refresh 30 天 |
| `CAMPUS_CP_EMAIL_MODE` | `console`（仅 local/dev/test；验证码输出到 `campus.email` 日志即 uvicorn stderr，响应不回传验证码；生产需 SMTP，后续实现） |
| `CAMPUS_CP_EMAIL_CODE_TTL_SECONDS` / `..._COOLDOWN_SECONDS` / `..._MAX_ATTEMPTS` | 验证码有效期/冷却/最大尝试 |
| `CAMPUS_CP_SEED_DEMO_SCHOOL` | 是否允许 seed 写入 `example-univ` |
| `CAMPUS_CP_AI_PROVIDER` | `mock`（默认，本地/CI 确定性回放，不访问外网）或 `openai_compatible` |
| `CAMPUS_CP_AI_BASE_URL` / `CAMPUS_CP_AI_API_KEY` | OpenAI 兼容上游地址与密钥（仅 `openai_compatible` 使用；密钥只在控制面环境变量，不落仓库/日志） |
| `CAMPUS_CP_AI_MODELS` / `CAMPUS_CP_AI_DEFAULT_MODEL` | 可用模型列表（逗号分隔）/ 默认模型 |
| `CAMPUS_CP_AI_TIMEOUT_SECONDS` | 上游模型超时（默认 30s） |
| `CAMPUS_CP_AI_RATE_LIMIT_PER_MINUTE` | 按 `userId:deviceId` 的每分钟对话请求上限（默认 30） |
| `CAMPUS_CP_VALKEY_URL`、`CAMPUS_CP_S3_*` | 后续切片使用（P1-B 知识库入库先用 `python -m app.seed_knowledge` / `app.seed` 的 CLIs，管理台上传入库待 P1-D 补契约） |

## P1-B 暂未覆盖 / 后续切片

- 真实 SMTP 发送、登录/绑定限流（当前仅邮箱验证码冷却；Redis 速率限制待接入）。
- PostgreSQL 集成测试与 RLS 策略（本机无 Docker；当前测试用 SQLite + 仓储层按 `user_id` / `school_id` 过滤，跨用户/跨校隔离已覆盖；RLS 在 P1-D 补齐）。
- `Idempotency-Key` 重放缓存（当前仅校验格式；重复提交由业务唯一性约束/冲突处理兜底）。
- 知识库管理后台（文档上传/审核/下架）与向量检索（`embedding` 列与检索接口预留）、真实模型供应商接入（只用 mock 跑通，填 `CAMPUS_CP_AI_*` 即可切换 OpenAI 兼容模型）。
- 搭子广场/审核、管理台、隐私导出删除等接口（P1-C / P1-D）。
