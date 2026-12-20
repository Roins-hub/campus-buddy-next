# services/control-plane

云端控制面（FastAPI + SQLModel/SQLAlchemy + Alembic）：已实现 P1-A M1（**设备优先账号（邮箱可选绑定/跨设备登录）、学校目录（虚构示例学校 `example-univ`）、校园绑定证明、同意记录**）、P1-B（**校内知识库 BM25 检索、AI 模型网关（OpenAI 兼容适配器 + mock 回放、零留存用量计量、限流）**）、P1-C（**搭子广场、报名与联系方式可见性、先审后发 + 可解释机审与自动打码、审核队列/批量处置、举报与申诉、站内通知、审计日志、管理端 Token 认证**，见 ADR-0009）、P1-D（**隐私中心：数据导出 JSON + 下载/24h 过期/限流、账号注销立即匿名化与 30 天硬删 CLI；管理台：学校/profile 列表与新建编辑、停用启用、审计检索与脱敏 CSV 导出**，见 ADR-0010）、P1-E1（**管理台内容配置：校历与学期、学校知识库 txt/md/csv/pdf 上传/切片/删除、审核策略先发后审/学校敏感词/发布上限**，见 ADR-0011）、P1-E 发布硬化（**桌面发布通道 stable/beta、灰度与回滚、Ed25519 签名清单、`/readyz` 就绪探针与 `/metrics` Prometheus 指标**，见 ADR-0012）与 P1-F 管理端角色与双人复核（**管理员账号与会话登录（platform_admin/school_admin）、学校范围隔离、学校状态变更与发布回滚双人复核、审计关键词 `q` 检索、`admin_bootstrap` 建号 CLI**，见 ADR-0013）、P1-G 用户自建学校与自助适配器配置（**用户提交即生效添加自己的学校（source=user）、查重/配额/封禁/审计、自动维护者与 school_admin 控制台账号、自助适配器 https 公网域名校验与只读 profile 生成/版本递增**，见 ADR-0014）与 P1-H 自助适配器预览（**`POST /schools/adapter/preview` 不落库/不发起外部请求生成预览 profile，供桌面端本机连接器做连接自测**，见 ADR-0015）与 P1-I 自助适配器可配置（**`SchoolSelfAdapterConfig` 增加可选 `kit`（`jwglxt_v9`/`jwglxt_v9_json`）、课表 `fieldMap` 与 `termEncoding` 覆盖项，校验键/值格式后与默认值合并写入 profile；创建/更新/预览一致**，见 ADR-0016）与 P1-N 邮件通道与账号安全（**SMTP 邮件发送（验证码/通知/密码重置）、绑定邮箱密文存储与通知邮件 outbox 后台投递、管理员邮箱找回密码与 TOTP 两步验证、验证码/设备注册/管理员登录滑动窗口限流**，见 ADR-0022）。接口契约真相源为 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.10.0）。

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
├── privacy_purge.py     # python -m app.privacy_purge：注销到期（30 天）硬删残留数据 CLI（支持 --now/--dry-run）
├── admin_bootstrap.py   # python -m app.admin_bootstrap：管理员账号首次引导/密码重置 CLI（platform_admin/school_admin）
├── models.py            # 汇总 ORM 模型（供 SQLModel.metadata / Alembic 使用）
├── api/
│   ├── health.py        # /healthz（不依赖数据库）
│   ├── v1/router.py     # v1 路由挂载
│   └── v1/deps.py       # 认证上下文（Bearer JWT + 会话/设备校验）、学校租户上下文（X-School-Id）、管理端 Token 认证与 Idempotency-Key 校验
├── core/
│   ├── config.py        # 配置（CAMPUS_CP_* 环境变量）
│   ├── db.py            # 引擎 / 会话（导入时不连接数据库）
│   ├── errors.py        # application/problem+json 统一错误信封
│   ├── middleware.py    # X-Trace-Id 与访问日志（白名单字段）
│   ├── schemas.py       # camelCase 契约字段公共模型
│   └── security.py      # 哈希/JWT/Ed25519/邮箱掩码
└── domains/
    ├── identity/        # 设备注册/挑战/令牌、refresh 轮换、logout、email 验证码、/auth/me
    ├── school/          # 学校搜索/详情/profile 摘要/适配器版本列表；P1-G 用户自建学校（self_service.py：查重/配额/自动维护者与 school_admin 账号/自助适配器 profile 生成与版本递增）、GET/PUT /schools/{slug}/adapter；P1-H 预览 POST /schools/adapter/preview（preview_adapter 不落库/不写审计/不访问外网）；P1-I 协议族 kit 与 fieldMap/termEncoding 校验合并（schemas.py 常量与校验、self_service.build_profile_payload 按 key 合并默认值）
    ├── binding/         # 绑定证明 attest / 列表 / 解绑（跨用户 404）
    ├── consent/         # 同意记录列表 / upsert
    ├── knowledge/       # 文档/切片模型、切片入库、文本/PDF 提取（extract.py，纯标准库）、中文 BM25 检索（按 school_id 严格隔离）、示例文档
    ├── ai/              # 模型网关：/ai/models、/ai/chat SSE、mock/OpenAI 兼容适配器、滑动窗口限流、ai_usage 用量计量
    ├── community/       # 搭子广场/报名/举报/申诉/展示资料（router.py）、通知（notify_router.py）、
    │                    # 管理端审核队列/批量处置/申诉（admin_router.py）、机审规则（moderation.py）、
    │                    # 学校审核策略运行时读取（policy.py：审核模式/学校敏感词/发布上限）、
    │                    # 共享服务（service.py：可见性、分页、通知、审计、处置与封禁、先发后审发布/复核）
    ├── privacy/         # 隐私中心：导出工单/导出包构建（models/schemas/service）、/privacy/export、下载、/privacy/delete
    ├── release/         # P1-E 发布硬化：桌面发布记录（models/schemas/service）、GET /releases/desktop、管理端 desktop-releases 发布/更新/回滚
    └── admin/           # 管理台：/admin/schools 列表/新建/编辑（含 profile 能力与版本）、/admin/audit-logs 检索（含关键词 q）与 CSV 导出、
                         # P1-E1 校历（calendar.py）、知识库文档上传/列表/删除（knowledge.py）、审核策略（policy.py）、
                         # P1-F 管理员认证（auth.py）、管理员账号（users.py）、双人复核（approvals.py）、模型（models.py）
alembic/                 # 迁移环境与 0001_initial、0002_p1b_knowledge_ai、0003_p1c_community_moderation、0004_p1d_privacy_admin、0005_admin_content_config、0006_release_hardening、0007_admin_roles_approvals、0008_user_created_schools
alembic.ini
tests/                   # 113 项测试：OpenAPI 漂移、身份、邮箱、学校、绑定、同意、迁移、知识库检索、AI 网关、
                         # 搭子广场 06-A1～A10、审核/举报 08-A1～A5、通知、管理端鉴权/批量/审计、
                         # P1-D 隐私导出/下载/过期/限流、注销匿名化与不可登录、到期硬删 CLI、学校管理与审计 CSV、审计关键词 q、
                         # P1-E1 校历读写/校验/公共读取、知识库 txt/md/csv/pdf 上传/去重/删除/隔离、审核策略先发后审/敏感词/发布上限、
                         # P1-E 发布管理/灰度/回滚/更新检查/审计、/readyz 与 /metrics（含令牌与生产环境门禁）、
                         # P1-F 管理员登录/会话/停用/改密、school_admin 范围隔离与 403、双人复核（自审 403/重复 409/通过执行/驳回/破窗直通）、admin_bootstrap CLI、
                         # P1-G 用户自建学校提交即生效/自动维护者登录管理台/查重配额封禁/自助适配器校验与 profile 生成/越权 403/审计、
                         # P1-H 适配器配置预览（不落库/校验/占位学校与预览版本/能力与 egress 白名单）、
                         # P1-I kit/字段映射/学期编码覆盖（创建/更新/预览合并默认值、更新审计 changed、非法键值 422）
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
| | `GET /readyz` | 就绪检查（数据库 `SELECT 1`；正常 200，异常 503 `degraded`，不泄露底层错误详情） |
| | `GET /metrics` | Prometheus 文本指标（HTTP 路由模板/方法/状态码/耗时聚合、更新检查计数、构建信息）；`CAMPUS_CP_METRICS_TOKEN` 配置时需 Bearer，未配置仅 local/dev/test 可访问 |
| 设备/账号 | `POST /auth/device/register` | 注册 Ed25519 设备公钥（base64 原始 32 字节）→ `deviceId` + `registrationToken` |
| | `POST /auth/device/challenge` | 签发一次性签名挑战（5 分钟有效） |
| | `POST /auth/device/token` | 设备私钥签 challenge 换 access/refresh token（设备优先匿名账号） |
| | `POST /auth/refresh` | 验签 + 轮换 refresh token（旧 refresh 立即失效） |
| | `POST /auth/logout` | 撤销当前会话（access token 立即失效） |
| 邮箱（可选） | `POST /auth/email/code` | 发送验证码：`purpose=bind_email`（绑定当前账号）/`login`（登录到邮箱账号） |
| | `POST /auth/email/verify` | 校验验证码；`login` 返回新 TokenPair 并把当前设备切到目标账号 |
| | `GET /auth/me` | 当前账号（`userId`、`emailMasked`、`createdAt`） |
| 学校 | `GET /schools` | 按 `q`（名称/简称/城市/域名）+ `city`/`domain` 搜索 + cursor 分页；返回 `source`（platform/user） |
| | `POST /schools` | P1-G 用户自建学校（提交即生效 `status=active/source=user`）：校验名称（去空白不区分大小写）/域名交集/显式 slug 唯一 409、每用户维护学校数上限（默认 5）409、封禁账号 403；可选 `adapter` 配置（仅 https 公网域名与安全路径，校验失败 422）；自动创建维护者 `school_maintainer(owner)` 与绑定本校的 `school_admin` 控制台账号（一次性返回初始密码，审计 `school.self_create` 不含密码）；未配适配器时创建空能力 profile 供手工导入兜底 |
| | `GET /schools/mine` | 当前用户维护（自建）的学校列表 |
| | `GET /schools/{slug}` | 学校详情（校区、策略、source） |
| | `GET /schools/{slug}/profile` | profile 摘要（版本、minClient、能力、签名要求） |
| | `GET /schools/{slug}/connectors` | 适配器 release 列表（当前为空，待发布流程） |
| | `GET /schools/{slug}/adapter` | P1-G/P1-I 任意登录用户读取自助适配器：`{available, profileVersion?, capabilities, config?, profile?}`；已配置时返回生成的只读 profile（`kit` 可为 `jwglxt_v9` 或 `jwglxt_v9_json`，`fieldMap`/`termEncoding` 为默认值与覆盖项合并结果；egressAllowlist 仅含两个 URL 主机、legal.readOnly=true/authorizationRef=USER-SELF-DECLARED、calendar 同步管理台校历且未配置时不编造学期） |
| | `PUT /schools/{slug}/adapter` | P1-G/P1-I 仅该校维护者可更新（其他用户 403）：重新校验（https 公网域名、安全路径、kit/字段映射/学期编码格式，非法 422）并重建 profile、能力与 `YYYY.MM.N` 递增版本，写审计 `school.adapter.update`（`changed` 含 fieldMap/termEncoding） |
| | `POST /schools/adapter/preview` | P1-H/P1-I 适配器配置预览（用户 JWT，不落库/不写审计/不发外部请求）：复用相同 URL/路径/kit/覆盖项校验与合并逻辑，返回 `available=true`、能力列表、规范化 config 与连接器 profile（占位学校标识 `preview-school`、预览版本 `YYYY.MM.0`、空校历），供桌面端本机连接器做只读连接诊断；校验失败 422 |
| 绑定 | `POST /bindings/attest` | 校验设备签名（canonical 原文见 OpenAPI）后记录绑定；**仅存随机 `subjectRef` 与掩码账号** |
| | `GET /bindings` | 当前用户绑定列表 |
| | `DELETE /bindings/{id}` | 解绑（软删除为 `revoked`）；非本人绑定返回 404 |
| 同意 | `GET /consents` / `POST /consents` | 按 `purpose + policyVersion` 记录授权/撤回 |
| 知识库（P1-B） | `POST /knowledge/search` | 校内制度/办事指南中文 BM25 检索：请求 `{schoolId, query, topK(1..10，默认 5), filters?}`；返回 `{chunks:[{docId, docTitle, page?, snippet, sourceUrl, score}], tookMs}`；严格按 `school_id` 与 `status=active` 过滤，无跨校结果 |
| 模型网关（P1-B） | `GET /ai/models` | 模型列表；可选 `schoolId` 应用学校策略（`allowCloudOrchestration`、`modelAllowlist`）后返回 `allowed` |
| | `POST /ai/chat` | OpenAI 兼容对话补全（SSE，`stream: true`）；支持 `tools` 工具名与 assistant `toolCalls`/tool `toolCallId` 消息；`ai_provider=mock` 为确定性回放，`openai_compatible` 透传云端模型；按 `userId:deviceId` 滑动窗口限流（超限 429 `RATE_LIMITED_API` + `Retry-After`）；**零留存**：只写 `ai_usage`（模型、token 数、延迟、学校，无正文） |
| 搭子广场（P1-C） | `GET /community/posts` | 同校已通过审核帖子列表（published/closed）；支持 `type`（study/sport/team/activity/help）、`q`、`time`（all/today/this_week，按 `CAMPUS_CP_COMMUNITY_TIMEZONE`）、`campusId`、cursor/limit；**必须带 `X-School-Id`** |
| | `POST /community/posts` | 发布搭子帖（必填 type/title/body/startsAt/location/capacity/contact；`contactPolicy` 默认 `on_accept`）；固定 `pending_review` + 机审打码 + 写入审核队列；24 小时超默认 5 条返回 429 |
| | `GET /community/posts/mine` | 我的发布（含全部状态、驳回理由、申诉状态） |
| | `GET/PATCH /community/posts/{id}` | 详情（非作者访问未公开状态返回 404，按可见性返回 contact）；作者修改并重新提交审核（仅 pending_review/rejected，重跑机审并生成新待审项） |
| | `PATCH /community/posts/{id}/contact-policy` | 作者随时切换联系方式可见性（on_accept/public） |
| | `POST /community/posts/{id}/close`、`POST /community/posts/{id}/appeal` | 作者关闭帖子（pending 自动拒绝、通知相关申请人）；对被驳回/下架帖子申诉 |
| | `GET/POST /community/posts/{id}/applications`、`DELETE .../applications/{applicationId}` | 作者查看报名列表；用户申请（不可重复、不可自申请、满员/结束 409）；作者移除报名者（幂等 204） |
| | `GET /community/applications/mine`、`POST /community/applications/{id}/decision` | 我的申请（含帖子摘要）；作者同意/拒绝（仅 pending，同意校验名额） |
| | `POST /community/reports`、`GET /community/reports/mine` | 举报帖子/用户/申请（不可自举报、同目标重复举报 409、24 小时限流 429），进入审核队列；我的举报与处理回执 |
| | `GET/PATCH /community/me/profile`、`GET /community/users/{id}` | 匿名昵称（自动生成「同学-XXXX」）与自填学院；同校公开资料（不展示学号/邮箱） |
| 通知（P1-C） | `GET /notifications`、`POST /notifications/{id}/read`、`POST /notifications/read-all` | 站内通知列表（`unreadOnly`/cursor/limit/未读数）、单条已读、全部已读；通知不含联系方式与敏感正文 |
| 管理端（P1-C） | `GET /admin/moderation/queue` | 审核队列（需 `Authorization: Bearer <CAMPUS_CP_ADMIN_TOKEN>`）：按 `schoolId`、`targetType`（post/application/report）、`type`（五类帖）、`status`、`minRisk`、`from`/`to` 筛选；返回脱敏 preview、riskScore、matchedRules 与复核快照 `content`（含 contact，仅管理台可见） |
| | `POST /admin/moderation/{id}/decision`、`POST /admin/moderation/batch-decision` | 通过/驳回（必填理由）/下架/封禁；批量最多 50 条逐条返回成功项与失败原因；所有处置写审计并通知用户 |
| | `GET /admin/appeals`、`POST /admin/appeals/{id}/decision` | 申诉队列与处置（accept 恢复发布并通知作者 / reject 维持原处置） |
| 隐私中心（P1-D） | `POST /privacy/export`、`GET /privacy/export/{id}/download` | 同步生成 JSON 导出工单（`201 {requestId,status:"ready",downloadUrl,expiresAt}`）并可直接下载；仅本人可下载（越权/不存在 404），超过 24 小时 410 `GONE`，单账号 24 小时默认 10 次（429）；内容仅含本人账号/设备/同意/绑定/资料/帖子/申请/通知/举报，不含密码/令牌/哈希/设备公钥/他人信息；写审计 `privacy.export` |
| | `POST /privacy/delete` | 确认后立即：撤销全部会话与设备、账号置 `deleted` 不可登录、清空邮箱哈希与身份、匿名化社区昵称「已注销用户」并清空学院、删除待审/驳回帖、关闭已发布帖并清空联系方式、删除本人申请/通知/举报、收口相关举报/申诉/审核项；返回 `202 {requestId,status:"processing",scheduledAt}`（+30 天）；写删除工单与审计 `privacy.delete`。到期由 `python -m app.privacy_purge` 硬删残留并写系统审计 `privacy.purge` |
| 管理台（P1-D/P1-F） | `GET /admin/schools`、`POST /admin/schools`、`PATCH /admin/schools/{id}` | 学校列表（含 profile 版本/能力/策略，支持 q/city/status/cursor 分页；school_admin 仅本校）、新建（仅 platform_admin；slug 唯一冲突 409，可初始化 profile 字段）、编辑（名称/简称/城市/域名/校区/策略合并/状态停用启用/profile 能力与版本；school_admin 仅本校且不可改状态；DB 会话改状态返回 409 `APPROVAL_REQUIRED`，破窗令牌直通）；写操作写审计 `school.create` / `school.update`；停用后学校租户接口返回 403 |
| | `GET /admin/audit-logs` | 审计日志：`schoolId`、`actorType`(user/admin/system)、`actorId`、`action`、`q`（≤80 字符，不区分大小写模糊匹配 actorId/action/target/detail JSON）、`from`/`to`、cursor/limit；school_admin 强制本校（显式别校 403）；返回含 `schoolId`；只记录操作人、动作、对象、理由与摘要，不含正文全文与联系方式 |
| | `GET /admin/audit-logs/export` | 按相同筛选（含 `q` 与学校范围）导出脱敏 CSV（UTF-8 BOM、`Content-Disposition: attachment`、`text/csv; charset=utf-8`，单次最多 5000 条，公式注入防护），列：id,createdAt,schoolId,actorType,actorId,action,target,detail |
| 校历（P1-E1） | `GET /schools/{slug}/calendar` | 登录用户读取学校校历（未配置返回 404，客户端回退连接器）；返回学期（名称/起止/第 1 周周一）、假期日期与备注 |
| 管理台内容配置（P1-E1） | `GET/PUT /admin/schools/{id}/calendar` | 管理台读取/保存校历（GET 未配置返回空配置；PUT 整体替换，校验名称唯一、日期范围合法不重叠、假期去重排序，写审计 `school.calendar.update`，仅记数量/备注长度） |
| | `GET/POST /admin/schools/{id}/knowledge/docs`、`DELETE .../knowledge/docs/{docId}` | 知识库文档列表（q/cursor/limit + 切片数）/ JSON Base64 上传（txt/md/csv/pdf，PDF 纯标准库解析按页提取；解码 ≤2MB、切片 ≤2000、同校同 sha256 409、无文本 422）/ 删除文档与切片（跨校 404）；写审计 `knowledge.doc.upload` / `knowledge.doc.delete`（不落正文）；入库即可被 `/knowledge/search` 按校隔离检索并带标题/来源/页码 |
| | `GET/PUT /admin/schools/{id}/moderation-policy` | 学校审核策略：GET 未配置返回默认 `reviewMode=pre` + `effectivePostDailyLimit`；PUT 校验模式（pre/post）、学校敏感词（1～24 字、≤200、去重）、发布上限覆盖（0～100 或 null 清除），写审计 `school.moderation_policy.update`（不落词表全文）。post 模式新帖/重提机审打码后直接 `published` 但仍进待复核队列（`content.reviewMode=post`）；学校敏感词追加到内置+全局词库（权重 0.7）；发布上限优先学校覆盖值并统计该用户在该校 24 小时发帖数 |
| 发布与更新（P1-E） | `GET /releases/desktop` | 登录设备按 `platform/arch/channel/currentVersion` 查询可用发布：stable/beta 分渠道；灰度按 `sha256("<deviceId>:<releaseId>") % 100 < rolloutPercent` 确定性放量；目标=满足灰度的最高 active 版本，高于当前 `upgrade`、低于当前 `rollback`、相等或无可用返回 `available=false`；返回下载地址、sha256、Ed25519 签名等供桌面端校验 |
| | `GET/POST /admin/desktop-releases`、`PATCH /admin/desktop-releases/{id}`、`POST .../{id}/rollback` | 仅 platform_admin（school_admin 403）：发布记录列表筛选/分页、发布（校验 semver/sha256 小写 64 位/base64 Ed25519 签名/https 下载地址，同平台架构渠道版本 409）、调整灰度(0～100)/状态(active/revoked)/更新说明、回滚（置 revoked；DB 会话返回 409 `APPROVAL_REQUIRED`，破窗令牌直通）；写审计 `release.desktop.publish/update/rollback`（不记录签名私钥） |
| 管理端角色与双人复核（P1-F） | `POST /admin/auth/login`、`GET /admin/auth/me`、`POST /admin/auth/logout` | 管理员账号密码登录（PBKDF2-HMAC-SHA256 校验；签发 opaque 会话令牌，服务端仅存 sha256，默认 12 小时；错误统一 401、停用 403；写审计 `admin.login`）；`me` 返回 `{actorId,role,authKind,schoolId?,displayName?,username?,mfaEnabled?}`（破窗令牌 `actorId=admin,role=platform_admin,authKind=token`）；logout 撤销当前会话（204） |
| 管理员安全（P1-N，ADR-0022） | `POST /admin/auth/password/forgot`、`POST /admin/auth/password/reset` | 密码找回：向管理员绑定邮箱发送 6 位一次性验证码（202 统一提示防枚举；默认 10 分钟/5 次尝试/60 秒冷却；按用户名与 IP 限流）；重置校验验证码后更新密码哈希并撤销该账号全部管理员会话；写审计 `admin.password.forgot` / `admin.password.reset` |
| | `POST /admin/auth/mfa/setup`、`POST /admin/auth/mfa/enable`、`POST /admin/auth/mfa/disable` | TOTP 两步验证（仅管理员账号会话，破窗令牌 403）：setup 校验当前密码并返回 `secret`/`otpauthUri`（密钥 AES-GCM 加密存储）；enable 校验 6 位动态码后启用；disable 需密码 + 动态码；写审计 `admin.mfa.setup/enable/disable`。启用后登录必须提供 `totpCode`，缺少时返回 401 且 `details.mfaRequired=true`；登录失败按用户名 5 次/15 分钟、IP 20 次/15 分钟锁定（429 `RATE_LIMITED_API` + `Retry-After`）；丢失认证器可由运维执行 `python -m app.admin_bootstrap --username <账号> --disable-mfa` |
| | `GET/POST /admin/admin-users`、`PATCH /admin/admin-users/{id}` | 仅 platform_admin：列表（用户名升序 cursor/limit）、新建（用户名唯一 409；school_admin 必须绑定已存在学校；platform_admin 不可绑定学校；密码 8～128 位哈希存储）、更新（停用/启用、重置密码、显示名；不能停用自己 409；停用或重置密码立即撤销该账号全部会话；角色与学校不可改）；写审计 `admin.user.create` / `admin.user.update`（不记录密码） |
| | `GET/POST /admin/approvals`、`POST /admin/approvals/{id}/approve`、`POST /admin/approvals/{id}/reject` | 仅 platform_admin：双人复核申请（`school.status.change` 需 `targetStatus`；`release.desktop.rollback`）；同动作+目标仅一条 pending（409）；申请人不得复核自己（403）；通过后立即执行（学校状态写入并写审计 `school.update`；发布置 revoked 并写审计 `release.desktop.rollback`；另写 `admin.approval.approve`），驳回不执行（写 `admin.approval.reject`）；申请写 `admin.approval.request` |

统一约定：

- 错误为 `application/problem+json`：`{code, kind, message, retryable, traceId, details?}`，`kind` 对齐 `packages/contracts/errors/error-codes.yaml`；校验错误为 422 `VALIDATION_FAILED`。
- 写接口（`/bindings/attest`、`/consents`、P1-C 创建/修改/关闭/申诉/申请/决定/举报）要求 `Idempotency-Key`（8–128 字符），缺失返回 400 `BAD_REQUEST`。
- 所有响应带 `X-Trace-Id`；访问日志只记录 method/path/status/duration_ms/trace_id。
- 认证：`Authorization: Bearer <accessToken>`，JWT 含 `sub/sid/did`，每次请求校验会话未撤销、设备未撤销、账号 active；被封禁账号（`banned_at` 非空）不能发帖/申请/举报/处理报名（403）。
- 租户上下文：`/community/**` 要求 `X-School-Id`（学校 UUID；缺失 400、不存在 404、学校停用 403）；跨校资源访问返回 404。
- 管理端认证：优先使用管理员账号登录签发的会话令牌（`Authorization: Bearer <token>`，服务端仅存 sha256、过期/撤销即失效）；`CAMPUS_CP_ADMIN_TOKEN` 仅作 `local/dev/test` 破窗 platform_admin（常量时间比较）。角色 `platform_admin` 全权、`school_admin` 仅本校（学校/校历/知识库/审核策略/审核队列/申诉/审计；发布、管理员账号、双人复核 403）；令牌缺失/无效 401，未配置破窗令牌且尚无管理员账号时保留 403。高风险操作（学校状态变更、发布回滚）DB 会话直调返回 409 `APPROVAL_REQUIRED`。

## 凭据与隐私边界（M1 已落实）

- 云端数据库**不存**密码、Cookie、验证码、完整学号与明文邮箱；邮箱存 HMAC 摘要（`email_hash`）、掩码（`email_masked`）与 AES-256-GCM 密文（`email_encrypted`，仅用于发送验证码/通知邮件，密钥来自 `CAMPUS_CP_DATA_ENCRYPTION_KEY` 或由 `email_hmac_secret` 派生）；隐私导出不包含密文，注销与到期硬删清空密文并删除 outbox 行。
- 验证码只存 HMAC 摘要，一次性使用、有有效期与尝试次数上限；`email_mode=console` 仅允许 `local/dev/test` 环境（日志中邮箱为掩码），生产环境使用 `email_mode=smtp`（`CAMPUS_CP_SMTP_*`，支持 STARTTLS/SSL/明文）；SMTP 发送失败返回 503 `UPSTREAM_DOWN` 且验证码事务回滚。
- 通知邮件：仅在 SMTP 已配置时写入 `email_outbox`（与站内通知同事务），后台任务每 5 秒投递一次、失败重试 3 次；邮件正文不包含联系方式与敏感正文，仅含通知标题/正文与「请打开校园搭子桌面端查看详情」提示。
- 管理员安全：密码找回验证码只存 HMAC 摘要（默认 10 分钟、最多 5 次尝试、60 秒冷却），重置成功后撤销该账号全部会话；TOTP 密钥 AES-GCM 加密存储，启用后登录必须提供动态码；邮箱验证码、设备注册、管理员登录/找回/重置均使用数据库滑动窗口限流（`rate_limit_event`）。
- 绑定记录只保存随机 `subjectRef`、`maskedSubject`、`adapterId`、`verifiedAt`；`subjectRef` 随机生成，不得由学号推导。
- 设备公钥明文可存；设备注册接口不接收任何校园账号/密码。
- AI 网关**零留存**：不保存对话正文、提示词或模型回复；`ai_usage` 只记录 `userId/deviceId/school_id/model/tokens_in/tokens_out/latency_ms/created_at`。模型密钥只在控制面环境变量中，日志不输出请求体、响应体或密钥。
- 知识库仅保存学校公开制度/办事指南类文档切片及来源 URL；`embedding` 列预留（P1-B 先中文关键词/BM25，向量检索后续接入）。
- 搭子广场：联系方式是独立字段（不进入正文）；仅作者本人、`contactPolicy=public` 的同校用户、报名已通过的申请人可见，其余响应省略 `contact`。
- 机审（`community/moderation.py`）：标题/正文/标签/联系方式全部扫描敏感词与 PII 正则（手机号/学号/身份证），标题/正文/标签中的 PII 自动打码为 `[已打码:规则名]` 后落库；`contact` 允许整段手机号（不视为违规），但学号/身份证/敏感词仍命中；`matched_rules` 仅返回管理台，不向用户回传词库细节。默认先审后发（新帖与修改重提进入 `pending_review`）；学校配置 `reviewMode=post`（先发后审）时，机审打码后直接 `published` 并立即可见，同时写入待复核队列（`content.reviewMode=post`）；学校敏感词仅追加到机审词库（权重 0.7）且不通过公开 `/schools` 暴露；单用户 24 小时发布上限优先学校覆盖值（0=不限），统计该用户在该校的发帖数。上传知识库的文件原文/正文只入 `knowledge_doc`/`knowledge_chunk`，不写审计与日志。
- 审计与通知：`audit_log` 只保存操作人/动作/对象/理由/备注/命中规则与风险分，不保存正文全文与联系方式；通知正文不包含联系方式与敏感正文；举报回执 `report.resolution` 由处置理由/备注生成。
- 管理端复核快照 `moderation_item.content` 含联系方式与正文，仅管理端接口（管理员令牌）可读，用于人工复审；不得写入日志或审计。
- 封禁：`app_user.banned_at` 非空即封禁，不能发布/修改/申请/举报/处理报名；封禁用户的历史帖子默认保留（可由举报处置下架）。
- P1-D 隐私：导出包只聚合当前账号本人数据（不查他人帖子/申请/通知/举报），不包含 token、哈希、设备公钥；删除立即清空邮箱哈希与身份绑定（原邮箱可重新注册新账号），旧 access token 与 refresh token 立即 401；`privacy_delete_request` 记录 30 天后硬删时间，`python -m app.privacy_purge` 到期硬删残留（保留最小账号墓碑与审计）；审计 CSV 不含正文/联系方式并做公式注入转义。
- P1-E 发布硬化：发布记录只存清单公开字段（下载地址、sha256、Ed25519 签名、灰度/状态），签名私钥只在发布流水线环境变量；管理端校验签名格式但不持有私钥；审计只记发布版本/平台/架构/渠道/灰度/哈希，不记签名原文。`/readyz` 不泄露数据库错误详情；`/metrics` 只输出路由模板/方法/状态码/耗时聚合与更新检查计数，不含请求体/响应体/查询参数；`/metrics` 生产需配置令牌。

## 配置（`CAMPUS_CP_` 前缀，详见 `.env.example`）

| 变量 | 说明 |
| --- | --- |
| `CAMPUS_CP_ENVIRONMENT` | `local` / `dev` / `test` / `staging` / `prod` |
| `CAMPUS_CP_DATABASE_URL` | PostgreSQL 连接串（默认）或 `sqlite:///./campus-dev.db` |
| `CAMPUS_CP_JWT_SECRET` / `CAMPUS_CP_EMAIL_HMAC_SECRET` | 生产必须替换为随机长密钥（≥32 字节） |
| `CAMPUS_CP_ACCESS_TOKEN_TTL_SECONDS` / `CAMPUS_CP_REFRESH_TOKEN_TTL_DAYS` | access 15 分钟 / refresh 30 天 |
| `CAMPUS_CP_EMAIL_MODE` | `console`（仅 local/dev/test；验证码输出到 `campus.email` 日志即 uvicorn stderr，响应不回传验证码）或 `smtp`（生产，通过 SMTP 发送真实验证码/通知/密码重置邮件） |
| `CAMPUS_CP_SMTP_HOST` / `CAMPUS_CP_SMTP_PORT` / `CAMPUS_CP_SMTP_SECURITY` | SMTP 服务器、端口与安全模式（`starttls` 默认 587 / `ssl` 465 / `none`）；`CAMPUS_CP_SMTP_USERNAME` / `CAMPUS_CP_SMTP_PASSWORD` 为登录凭据；`CAMPUS_CP_SMTP_FROM` 为空时回退 `CAMPUS_CP_EMAIL_FROM`；`CAMPUS_CP_SMTP_TIMEOUT_SECONDS` 默认 10 |
| `CAMPUS_CP_DATA_ENCRYPTION_KEY` | 敏感字段静态加密密钥（绑定邮箱密文、管理员 TOTP 密钥）；为空时由 `email_hmac_secret` 派生（生产建议单独设置随机长密钥，变更后旧密文需重新绑定邮箱/重置 MFA） |
| `CAMPUS_CP_EMAIL_NOTIFICATIONS_ENABLED` / `CAMPUS_CP_EMAIL_OUTBOX_POLL_SECONDS` / `CAMPUS_CP_EMAIL_OUTBOX_MAX_ATTEMPTS` | 是否在站内通知产生时发送通知邮件（默认 true）、outbox 轮询间隔（默认 5s）与失败重试上限（默认 3） |
| `CAMPUS_CP_RATE_LIMIT_ENABLED` | 是否启用滑动窗口限流（默认 true；仅测试/排障可关闭）；相关阈值：`CAMPUS_CP_EMAIL_CODE_HOURLY_LIMIT_PER_EMAIL/PER_IP/PER_USER`（默认 10/20/10）、`CAMPUS_CP_EMAIL_VERIFY_MAX_FAILURES` / `CAMPUS_CP_EMAIL_VERIFY_LOCK_MINUTES`（默认 10/15）、`CAMPUS_CP_DEVICE_REGISTER_HOURLY_LIMIT_PER_IP`（默认 30）、`CAMPUS_CP_ADMIN_LOGIN_MAX_FAILURES` / `CAMPUS_CP_ADMIN_LOGIN_LOCK_MINUTES` / `CAMPUS_CP_ADMIN_LOGIN_IP_MAX_FAILURES`（默认 5/15/20）、`CAMPUS_CP_ADMIN_FORGOT_HOURLY_LIMIT_PER_USER` / `..._PER_IP` / `..._COOLDOWN_SECONDS`（默认 5/10/60）、`CAMPUS_CP_ADMIN_RESET_CODE_TTL_SECONDS` / `..._MAX_ATTEMPTS` / `..._MAX_FAILURES` / `..._LOCK_MINUTES`（默认 600/5/10/15） |
| `CAMPUS_CP_EMAIL_CODE_TTL_SECONDS` / `..._COOLDOWN_SECONDS` / `..._MAX_ATTEMPTS` | 验证码有效期/冷却/最大尝试 |
| `CAMPUS_CP_SEED_DEMO_SCHOOL` | 是否允许 seed 写入 `example-univ` |
| `CAMPUS_CP_AI_PROVIDER` | `mock`（默认，本地/CI 确定性回放，不访问外网）或 `openai_compatible` |
| `CAMPUS_CP_AI_BASE_URL` / `CAMPUS_CP_AI_API_KEY` | OpenAI 兼容上游地址与密钥（仅 `openai_compatible` 使用；密钥只在控制面环境变量，不落仓库/日志） |
| `CAMPUS_CP_AI_MODELS` / `CAMPUS_CP_AI_DEFAULT_MODEL` | 可用模型列表（逗号分隔）/ 默认模型 |
| `CAMPUS_CP_AI_TIMEOUT_SECONDS` | 上游模型超时（默认 30s） |
| `CAMPUS_CP_AI_RATE_LIMIT_PER_MINUTE` | 按 `userId:deviceId` 的每分钟对话请求上限（默认 30） |
| `CAMPUS_CP_ADMIN_TOKEN` | 管理端破窗 Bearer Token（platform_admin，仅 `local/dev/test` 生效，用于首次建号/应急；生产请用管理员账号登录，首次建号见 `python -m app.admin_bootstrap`） |
| `CAMPUS_CP_ADMIN_SESSION_TTL_HOURS` | 管理员账号会话令牌有效期（小时，默认 12） |
| `CAMPUS_CP_COMMUNITY_TIMEZONE` | 广场 `time=today/this_week` 筛选所用时区（默认 `Asia/Shanghai`） |
| `CAMPUS_CP_POST_DAILY_LIMIT` / `CAMPUS_CP_REPORT_DAILY_LIMIT` | 单账号 24 小时发布帖子上限（默认 5）与举报上限（默认 20）；0 表示不限制 |
| `CAMPUS_CP_COMMUNITY_SENSITIVE_WORDS` | 追加敏感词（逗号分隔），与内置最小词库合并（默认权重 0.7） |
| `CAMPUS_CP_PRIVACY_EXPORT_TTL_HOURS` / `CAMPUS_CP_PRIVACY_EXPORT_DAILY_LIMIT` | 导出包有效期（默认 24 小时）与单账号 24 小时导出次数上限（默认 10） |
| `CAMPUS_CP_PRIVACY_DELETE_GRACE_DAYS` | 注销后云端残留数据硬删等待天数（默认 30）；到期执行 `uv run python -m app.privacy_purge`（可加 `--dry-run` / `--now`） |
| `CAMPUS_CP_KNOWLEDGE_UPLOAD_MAX_BYTES` | 学校知识库上传解码后大小上限（默认 2000000 字节，即 2MB） |
| `CAMPUS_CP_KNOWLEDGE_UPLOAD_MAX_CHUNKS` | 单文档切片数量上限（默认 2000） |
| `CAMPUS_CP_METRICS_TOKEN` | `/metrics` 监控令牌：配置后需 `Authorization: Bearer <token>`；未配置时仅 `local/dev/test` 可访问，其他环境 403 |
| `CAMPUS_CP_USER_SCHOOL_LIMIT` | P1-G 每位用户最多维护（自建）学校数量（默认 5） |
| `CAMPUS_CP_VALKEY_URL`、`CAMPUS_CP_S3_*` | 后续切片使用（P1-B 知识库入库先用 `python -m app.seed_knowledge` / `app.seed` 的 CLIs；P1-E1 已提供管理台 HTTP 上传） |

## 自建学校适配器（P1-G/P1-H/P1-I/P1-J）

- 用户侧：`POST /v1/schools`（提交即生效、自动维护者与 school_admin 账号）、`GET /v1/schools/mine`、`GET /v1/schools/{slug}/adapter`、`PUT /v1/schools/{slug}/adapter`（仅创建者维护者）、`POST /v1/schools/adapter/preview`（不落库预览）。配置支持 `authMode`（cas/jw_password）、`captchaType`、`kit`（jwglxt_v9/jwglxt_v9_json）、三条路径、`fieldMap`、`termEncoding`，服务端校验后合并默认值写入只读 profile 并自动派生 egressAllowlist，更新递增 `YYYY.MM.N` 版本并写审计 `school.adapter.update`。
- 管理台侧（P1-J）：`GET/PUT /v1/admin/schools/{school_id}/adapter`（`platform_admin` 任意学校、`school_admin` 仅本校；沿用同一校验与 profile 生成逻辑；审计 `actor_type=admin`），供 `apps/console` 的“适配器配置”面板维护。

## 与桌面端真实模式对接（ADR-0021）

- 桌面端「我的 → 服务与连接」可填写本服务地址（根地址或反向代理路径前缀，如 `https://open.hhlai.xyz/campus-buddy-api`）并调用 `GET {url}/healthz` 测试连通性，保存后重启进入真实模式；环境变量 `CAMPUS_DESKTOP_BACKEND=real` / `CAMPUS_DESKTOP_CONTROL_PLANE_URL` 仍优先（测试与 CI 使用）。
- 搭子广场、审核、站内通知与账号在真实模式下由本服务统一存储与分发：**多人共享广场必须部署并运行本服务**；离线演示模式（桌面端默认）的广场数据仅保存在本机内存，不访问本服务。
- 远程访问请通过 HTTPS 反向代理暴露本服务；桌面端会拒绝非本机的明文 http 地址。退出登录后桌面端可用本机设备账号一键重新登录（`POST /v1/auth/device/*`），不依赖邮箱/SMTP。

### 生产部署（systemd + PostgreSQL + nginx 路径前缀，无 Docker 也可）

1. 服务器准备独立目录（如 `/opt/campus-control-plane`）与专用系统用户（如 `campus-cp`）；Python 3.12 依赖可在本地 `uv pip install --target site-packages --python-version 3.12 --python-platform x86_64-manylinux_2_28 --only-binary :all: -r <锁定依赖>` 下载后随源码上传，服务器无外网时直接拷入 venv 的 `site-packages`（`python3 -m venv --without-pip` 即可）。
2. PostgreSQL 建独立库与账号（如 `campus_buddy_cp` / `campus_cp`），`/etc/campus-control-plane.env` 设为 `0600`：至少设置 `CAMPUS_CP_ENVIRONMENT=prod`、`CAMPUS_CP_DATABASE_URL`、随机 `CAMPUS_CP_JWT_SECRET` / `CAMPUS_CP_EMAIL_HMAC_SECRET` / `CAMPUS_CP_DATA_ENCRYPTION_KEY` / `CAMPUS_CP_METRICS_TOKEN`，`CAMPUS_CP_ADMIN_TOKEN` 留空；需要邮件能力时设置 `CAMPUS_CP_EMAIL_MODE=smtp` 与 `CAMPUS_CP_SMTP_HOST/PORT/SECURITY/USERNAME/PASSWORD/FROM`（如 QQ 邮箱 `smtp.qq.com:465` + `security=ssl` + 授权码；163 邮箱 `smtp.163.com:465`；Gmail `smtp.gmail.com:587` + `starttls`）。
3. 在应用目录执行 `alembic upgrade head`（`python -m alembic upgrade head`）、`python -m app.seed`（写入 `example-univ` 与示例知识库）与 `python -m app.admin_bootstrap --username admin --password '<强密码>' --role platform_admin --email '<管理员邮箱>'`（绑定邮箱后才能找回密码）。
4. systemd 以专用用户运行 `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --loop asyncio --http h11 --proxy-headers --forwarded-allow-ips 127.0.0.1 --workers 1`，`EnvironmentFile=/etc/campus-control-plane.env`，建议开启 `NoNewPrivileges=true`、`PrivateTmp=true`、`ProtectSystem=strict`、`ProtectHome=true` 与 `MemoryMax=600M`。
5. nginx 复用现有 HTTPS 站点，新增路径前缀（`proxy_pass` 末尾斜杠去掉前缀）：
   ```nginx
   location = /campus-buddy-api { return 301 /campus-buddy-api/; }
   location ^~ /campus-buddy-api/ {
       proxy_pass http://127.0.0.1:8000/;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-Prefix /campus-buddy-api;
       client_max_body_size 4m;
   }
   ```
   `nginx -t` 后 `systemctl reload nginx`；验证 `https://<域名>/campus-buddy-api/healthz` 与 `/readyz`，并确认原站点路由未受影响。
6. 审核策略：默认 `pre`（先审后发）。小规模部署可用管理员账号登录 `POST /v1/admin/auth/login` 后调用 `PUT /v1/admin/schools/{id}/moderation-policy` 将目标学校设为 `reviewMode=post`（先发后审：机审打码后立即发布并进入复核队列）；`CAMPUS_CP_EMAIL_MODE=console` 仅 local/dev/test 可用，`prod` 下未配置 SMTP 时发送邮箱验证码返回 `INTERNAL`（设备账号不受影响）。
7. 邮件与账号安全：配置 SMTP 后重启服务即启用真实验证码/通知邮件/密码重置邮件；管理员可在登录后通过 `/v1/admin/auth/mfa/setup` → `/v1/admin/auth/mfa/enable` 绑定认证器（管理台登录页在返回 `details.mfaRequired` 时会提示输入动态码）；忘记密码可在管理台登录页走「忘记密码」流程。

## 暂未覆盖 / 后续切片

- Redis 分布式限流与邮件异步队列（当前限流与通知邮件 outbox 使用数据库 + 单进程后台任务，适合单 worker 部署；多 worker 时 outbox 需改为带锁领取）；真实 SMTP 已在 P1-N 落地，但未接入邮件退信/退订管理与移动端推送（当前无移动端 App）。
- PostgreSQL 集成测试与 RLS 策略（本机无 Docker；当前测试用 SQLite + 仓储层按 `user_id` / `school_id` 过滤，跨用户/跨校隔离已覆盖；RLS 留待后续切片）。
- `Idempotency-Key` 重放缓存（当前仅校验格式；重复提交由业务唯一性约束/冲突处理兜底）。
- 知识库向量检索（`embedding` 列与检索接口预留；P1-E1 已提供管理台上传/删除 txt/md/csv/pdf，不做 PDF OCR/扫描件、docx/xlsx 与在线编辑/版本回滚）、真实模型供应商接入（控制面网关默认 mock，填 `CAMPUS_CP_AI_*` 可切换 OpenAI 兼容模型；P1-J 起桌面端用户也可配置 BYOK 自定义模型由本机 agent-runtime 直连，不使用本网关）。
- 管理端 OAuth/OIDC/SSO、MFA、密码找回邮件、角色/绑定学校在线变更、审批超时自动过期/通知（P1-F 已落地账号会话、platform_admin/school_admin 范围隔离、学校状态与发布回滚双人复核、审计关键词模糊检索）；profile 签名签发与品牌图片管理（后续切片）；审核策略多套模板/定时生效与独立审计全文搜索引擎（当前为 SQLite/Python 侧不区分大小写子串匹配）。
- P1-E 外部依赖：真实代码签名证书、Apple 公证、Linux 包签名、ICP/等保/算法备案与生产监控后端需运维配置（见 `docs/ops/RELEASE-RUNBOOK.md`）；桌面端自动静默安装/真实崩溃上报后端与 Python 侧车分发方案待后续确定，本切片提供签名清单校验、更新检查、灰度/回滚与可观测性闭环。
- 异步导出队列/对象存储与邮件发送导出包（当前同步生成 JSON 工单并即时可下载；到期清理为运维 CLI，生产需接入定时任务）。
- 作者主动删除帖子、申请撤回、评论/点赞、图片上传、活动报名、失物招领/二手、实时 IM（明确不做，见 ADR-0009/0010）。
