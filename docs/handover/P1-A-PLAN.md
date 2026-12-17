# P1-A 详细计划：账号与校园闭环

| 项 | 内容 |
| --- | --- |
| 阶段 | P1-A（MVP 第一段） |
| 目标 | 用户能登录、选学校、完成校园绑定，并查到校历/课表/成绩/考试（只读） |
| 入口功能 | `F-IDENTITY-01/02`、`F-ONBOARD-01`、`F-CAMPUS-01/02`、`F-ACADEMIC-01..04` |
| 涉及能力 | `CAP-IDENTITY`、`CAP-SCHOOL`、`CAP-CAMPUS-AUTH`、`CAP-ACADEMIC`（均为 `mvp`） |
| 退出条件 | 10–20 名内部用户在试点学校完成真实查询；核心能力成功率 ≥95%；云端无 L3 数据；断网/未登录有明确降级 |
| 依据 | `HANDOVER.md` §6、`docs/product/mvp-capability-map.md`、`docs/architecture/ARCHITECTURE.md`、`packages/contracts/` |

---

## 1. 范围

### 1.1 做什么

| 功能 ID | 交付内容 | 主责 |
| --- | --- | --- |
| `F-IDENTITY-01` | 应用账号登录/登出、令牌轮换（邮箱/手机号方式待产品确认，见 §3） | 全栈 / 桌面 |
| `F-IDENTITY-02` | 设备密钥生成与注册（Ed25519）、设备撤销后 1 分钟内失效 | 全栈 / 桌面 |
| `F-ONBOARD-01` | 首次启动学校选择：搜索、学校详情、能力标签、切换确认与缓存清理 | 桌面 / 全栈 |
| `F-CAMPUS-01` | 校园统一认证绑定：连接器本机回环页（CAS/账密/验证码）、密码进 OS 钥匙串、Cookie 只留内存、云端仅记录 `subject_ref` + 掩码账号 | 桌面 / 智能体 |
| `F-CAMPUS-02` | 解绑 / 切换账号：清空钥匙串、内存会话、本地缓存与旧账号上下文 | 连接器 / 桌面 |
| `F-ACADEMIC-01` | 校历 / 教学周（按学校 profile 计算，不硬编码任何学校） | 智能体 / 连接器 |
| `F-ACADEMIC-02` | 课表查询：今天 / 明天 / 本周 / 下周，单双周过滤，缓存优先 + 静默刷新 | 智能体 / 桌面 |
| `F-ACADEMIC-03` | 成绩查询：学分加权 GPA，标注「以教务处为准」 | 智能体 / 连接器 |
| `F-ACADEMIC-04` | 考试安排：课程 / 时间 / 考场 / 座位号；空结果不冒充成功 | 智能体 / 连接器 |

### 1.2 不做什么（本阶段明确排除）

- 对话助手 / 知识库引用（P1-B）；搭子广场 / 审核 / 通知 / 举报（P1-C）；管理台 / 隐私导出删除（P1-D）；签名 / 自动更新（P1-E）。
- 校园写操作（选课、评教、请假提交、缴费等）；实时 IM；图片/视频上传；跨校社交；创作工作台；多智能体 Workforce。
- 真实学校系统的未授权接入：只对已签书面授权/合作备忘的试点学校做真实联调；其余全部走 `example-univ` 虚构 profile + 匿名化 fixture + mock。

### 1.3 红线（每步自检）

- L3 凭据（密码、Cookie、验证码、完整学号）只在设备：密码进 OS 钥匙串，会话 Cookie 只在连接器内存，云端与日志/崩溃报告/模型上下文永不出现。
- `subject_ref` 随机生成（`secrets.token_urlsafe`），不得由学号哈希/编码推导；云端只存 `subject_ref`、`masked_subject`、`adapter_id`、`verified_at`。
- 校园只读：连接器仅 GET / 登录 POST；遇到写操作返回 `WRITE_NOT_SUPPORTED` 并给官方入口。
- 不在对话或任何 UI 文本中向用户索要密码/验证码；登录只在本机回环页完成。
- 新增学校 = profile（+ 必要时 kit），不 fork 客户端；客户端与代码不得写死任何真实学校域名/名称。

---

## 2. 里程碑与交付切分

> 顺序：契约 → 控制面 → 连接器（fixture）→ 桌面壳与页面 → mock 联调 → 试点真实联调。先跑 mock/契约测试，再接真实学校系统；三端不互相等待。

### M0 契约冻结与测试基座（开工前，阻塞后续编码）

- 完成 §3 的全部契约变更并通过 `validate_contracts.py`、`check_contract_refs.py`、`check_doc_links.py`。
- 若涉及架构选择（如登录方式、设备密钥存储介质、绑定页传输），先写 ADR（`docs/adr/0007-*.md`）。
- 产出：OpenAPI mock（本地 Prism 或轻量 FastAPI mock 任选其一，需写明启动命令）、`example-univ` profile fixture 基线、连接器 fixture 目录约定。

### M1 控制面：账号 / 学校 / 绑定证明

- FastAPI 模块落地（`services/control-plane/app/domains/...`）：`identity`、`school`、`binding`、`consent`；SQLModel 模型 + Alembic 首次迁移（PostgreSQL 15）。
- 已定义接口实现：`POST /auth/device/register`、`POST /auth/device/token`、`POST /auth/refresh`、`POST /auth/logout`、`GET /schools`、`GET /schools/{slug}`、`GET /schools/{slug}/profile`、`GET /schools/{slug}/connectors`、`POST /bindings/attest`、`GET /bindings`、`DELETE /bindings/{id}`、`GET/POST /consents`。
- §3 新增的登录端点实现（按产品确认的方案）。
- 统一 `application/problem+json` 错误信封（`code/kind/message/retryable/traceId/details?`），`kind` 取自 `errors/error-codes.yaml`；请求日志白名单字段（`trace_id/school_slug/adapter_id/capability/duration_ms/error_kind/client_version`），禁止记录学号、姓名、凭据与成绩正文。
- 测试：路由与 OpenAPI 一致性（无未文档化端点）、设备注册/签名挑战/刷新轮换/撤销、学校搜索与 profile 摘要、绑定证明签名校验、跨租户访问返回 404、错误 kind 映射。

### M2 连接器：profile 加载 / 钥匙串 / CAS 与正方 v9 只读适配

- `apps/campus-connector/src/campus_connector/` 新增模块：
  - `profile/`：按 `packages/contracts/school-profile/school-profile.schema.json` 加载并校验 profile（Pydantic）；manifest 校验（sha256；签名校验可在 P1-A 用示例 manifest 占位，真实发布前补齐 Ed25519）。
  - `egress/`：出站域名白名单 + DNS/IP 校验 + 重定向二次校验。
  - `vault/`：OS 钥匙串（Windows Credential Manager / macOS Keychain / Linux libsecret；本地开发可用环境变量注入的测试实现，禁止明文落盘）；内存 Cookie 容器；`logout` 清空会话并删钥匙串条目。
  - `binding/`：本机回环一次性绑定页（`127.0.0.1:<随机端口>`，一次性令牌 5 分钟有效、单次使用、校验 Origin/Referer、CSP `default-src 'self'`、无外部 CDN；验证码/滑块/MFA 全部人工完成，不 OCR/不绕过；完成后只回显掩码账号与能力探测结果）。
  - `kits/cas/`：CAS 登录流程（含验证码挂起与 MFA 挂起）；`kits/jwglxt_v9/`：只读课表/成绩/考试解析；`calendar` 直接由 profile 计算（不依赖登录）。
  - `ratelimit/`：默认 rps=1、concurrency=1、指数退避；密码错误一次即停止（`loginFailureLimit=1`），返回 `AUTH_FAILED` 不自动重试。
  - `audit/`：本地脱敏审计（动作、能力、耗时、结果；不含正文与凭据）。
- MCP 工具保持契约 7 个工具名与 schema，返回统一信封；实现错误映射：`NOT_CONFIGURED / AUTH_REQUIRED / AUTH_FAILED / CAPTCHA_REQUIRED / MFA_REQUIRED / RATE_LIMITED / UPSTREAM_DOWN / SCHEMA_CHANGED / WRITE_NOT_SUPPORTED / UNSUPPORTED_CAPABILITY / INTERNAL`。
- 测试（匿名化 fixture，覆盖成功 / 未登录 / 密码错误 / 验证码 / 改版 / 超时 / 限流 / 写操作拒绝）；`mcp_smoke.py` 升级为可切换 fixture 模式；断言日志/返回值中不含密码、Cookie、完整学号。

### M3 桌面端：登录 / 学校选择 / 绑定 / 学业查询

- 安全基线：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；preload 只暴露具名 API（按 `packages/contracts/ipc/channels.yaml` 生成或手写白名单 + zod 校验）；主进程校验 `event.senderFrame` 为主窗口；`window.open` 拦截转 `shell.openExternal`（仅 https + 域名白名单）。
- IPC handlers（先 mock 控制面/连接器）：`campus:app:info`、`campus:auth:*`、`campus:school:list/select`、`campus:connector:status/bind/logout`、`campus:settings:get/set`、`campus:shell:openExternal`、`campus:update:check`（P1-E 前可返回 unavailable）。
- 页面（按产品范围文档 §4.2 与验收 01/02/03）：
  1. 首次启动 / 学校选择：搜索、学校卡片（全称/校区/能力标签）、切换二次确认并清空上一学校缓存与绑定态。
  2. 登录：邮箱/手机号方式（按 §3 确认结果）；设备密钥生成/注册/令牌安全存储（Electron `safeStorage`，不可用时降级内存并提示）。
  3. 绑定页：应用内 `BrowserWindow` 打开连接器回环页；处理成功、失败、验证码挂起、令牌过期、5 秒超时；展示掩码账号与绑定时间；解绑/换号。
  4. 课表与校历：今天 / 明天 / 本周 / 下周；教学周与假期/学期未开始状态；单双周过滤；缓存先出（≤1 秒）再静默刷新，失败保留缓存并标注时间。
  5. 成绩与考试：按学期筛选、加权 GPA 标注「仅供参考，以教务处为准」、空态与错误态；L2 默认不落盘（内存缓存）。
  6. 错误映射：`error-codes.yaml` → 用户可操作动作（去绑定/重新登录/稍后重试/维护中），界面不出现内部英文工具名与错误码。
- 测试：IPC 入参/出参 zod 校验、页面关键状态（加载/空/未绑定/审核外不涉及）、typecheck/build；与 mock 控制面 + fixture 连接器跑通端到端。

### M4 联调与试点验证

- 先 mock → fixture 全链路回归（桌面 + 本地 agent-runtime 转发或直接 IPC 到连接器，按最小实现决定是否在本阶段引入 agent-runtime 的 `/v1/runs`；本阶段不要求对话，但连接器可被主进程直接经 MCP 客户端调用）。
- 真实学校（有书面授权/测试账号）：技术踏勘 → profile 编写 → fixture 回放 → 白名单账号小流量。
- 内部试用 10–20 人，统计：绑定成功率、各能力成功率（≥95%）、错误分布、缓存命中；云端抓包/DB 抽样确认无 L3；断网/未登录/学校系统异常有明确降级提示。

---

## 3. 开工前必须补齐的契约（先改 `packages/contracts`，再改实现）

| # | 缺口 | 建议变更（需评审） | 阻塞 |
| --- | --- | --- | --- |
| 1 | `F-IDENTITY-01` 手机号/邮箱登录无端点 | OpenAPI 增加登录方式端点（如 `POST /auth/email/code`、`POST /auth/email/verify`、`POST /auth/phone/code`、`POST /auth/phone/verify`，以及 `GET /auth/me`）；或产品确认仅做邮箱/仅做手机号后再落契约。短信/邮件服务商未定前，本地开发用固定测试码/控制台输出验证码 | **P1-A** |
| 2 | `/auth/device/token` 需要 `challenge` 但无获取端点 | 增加 `POST /auth/device/challenge`（返回一次性随机挑战与过期时间），或在 OpenAPI 明确挑战由服务端按 `deviceId` 下发并补充校验语义；同时明确 `deviceSignature` 的签名原文规范（避免各端实现不一致） | **P1-A** |
| 3 | `/bindings/attest` 的 `deviceSignature` 签名原文未定义 | 在 OpenAPI 描述或 schema 中约定 canonical payload（字段顺序、分隔、编码）与签名算法（Ed25519），连接器与控制面共用测试向量 | **P1-A** |
| 4 | 学校搜索字段 | 产品 01-A1 要求按名称、城市、域名搜索；OpenAPI `GET /schools` 只有 `q`。补 `city`/`domain` 查询参数或在契约中明确 `q` 覆盖范围 | **P1-A** |
| 5 | 绑定页结果与错误回传 | IPC `campus:connector:bind` 响应目前只有 `ok/maskedAccount`；补 `error?{kind,message,retryable}` 或约定统一错误信封，便于处理 `AUTH_FAILED/CAPTCHA_REQUIRED/AUTH_REQUIRED` 等 | **P1-A** |
| 6 | `CAP-ACADEMIC` 工具描述符输出 vs 错误 | 已在 Step 1 修正 `required: ["ok"]` 与 `error` 属性；P1-A 实现时按此返回 | 已完成 |
| 7 | 校历/课表缓存策略字段 | 若需要控制面下发学校策略 `allowOfflineCache`（OpenAPI `SchoolPolicy` 已有），桌面端按此开关决定课表/校历是否落盘（默认 TTL 24h、退出登录清除） | 可随后 |
| 8 | 诊断包导出通道 | ARCHITECTURE §4.2 有 `campus:diagnostics:export`，`ipc/channels.yaml` 缺失；P1-A 可不做，若做需先补契约 | P1-D 前 |

> 契约变更流程：改 `packages/contracts` → 跑 `validate_contracts.py` 与 `check_contract_refs.py` → 评审影响面（CAP-* 与端）→ 再改实现；破坏性变更升主版本。

---

## 4. 建议改动文件清单（按工作流）

### 4.1 契约与文档

- `packages/contracts/openapi/campus-buddy.v1.yaml`（§3 #1–#4、#5 涉及的 schema/端点）
- `packages/contracts/ipc/channels.yaml`（绑定错误回传等）
- `packages/contracts/capabilities/capabilities.yaml`（如新增事件/契约引用）
- `docs/adr/0007-*.md`（如登录方式/设备密钥存储/绑定页实现等架构选择）
- `docs/product/mvp-capability-map.md`（仅当产品确认范围调整时）

### 4.2 控制面（`services/control-plane`）

- `app/core/`：数据库会话、RLS 上下文依赖（`SET LOCAL app.school_id/app.user_id`）、Problem 错误、ID 与时间工具。
- `app/domains/identity/`：`app_user`、`user_identity`、`device`、token 轮换/撤销、设备挑战与签名校验。
- `app/domains/school/`：`school`、`campus`、`school_profile`、搜索/详情/profile 摘要/connector release 列表；seed 虚构学校 `example-univ`。
- `app/domains/binding/`：`campus_binding`、`consent_record`；attest 验签与去重；`DELETE /bindings/{id}`。
- `app/api/v1/`：路由挂载与响应模型对齐 OpenAPI。
- `alembic/`：首次迁移与回滚脚本。
- `tests/`：unit + contract（OpenAPI 校验）+ tenant isolation 基础用例。

### 4.3 连接器（`apps/campus-connector`）

- `src/campus_connector/profile/`、`egress/`、`vault/`、`binding/`、`ratelimit/`、`audit/`
- `src/campus_connector/kits/cas/`、`kits/jwglxt_v9/`
- `src/campus_connector/server.py`（7 个工具从 stub 切换为真实实现 + 错误映射）
- `tests/fixtures/example-univ/`（匿名化 HTML fixture）与契约测试
- `scripts/mcp_smoke.py`（保持可跑；支持 fixture 模式）

### 4.4 桌面端（`apps/desktop`）

- `src/main/`：IPC handlers、窗口/导航白名单、safeStorage 封装、连接器 MCP 客户端或调用桥、错误映射
- `src/preload/`：按 `ipc/channels.yaml` 的具名 API + 类型
- `src/renderer/src/features/{onboarding,auth,campus,academic}/`、`src/lib/ipc/`、`src/lib/errors/`
- `resources/`：自有图标（OFL/ISC），不使用原型/Eigent/Mote 素材
- 测试：zod schema、错误映射、关键页面状态；`npm run typecheck`、`npm run build` 保持通过

---

## 5. 验证方式（每完成一个切片即复跑）

| 层 | 命令 / 方式 | 通过标准 |
| --- | --- | --- |
| 契约 | `python scripts/validate_contracts.py && python scripts/check_contract_refs.py` | 全绿；新增端点/工具/错误码被引用 |
| 链接 | `python scripts/check_doc_links.py` | 全绿 |
| 控制面 | `cd services/control-plane; uv sync; uv run ruff check .; uv run pytest -q` | lint + 测试通过；/healthz 200；OpenAPI 一致性测试通过 |
| 连接器 | `cd apps/campus-connector; uv sync; uv run ruff check .; uv run pytest -q; uv run python scripts/mcp_smoke.py` | fixture 契约测试全过（含错误分支）；MCP 冒烟通过；日志无凭据 |
| agent-runtime | `cd apps/agent-runtime; uv run ruff check .; uv run pytest -q` | 通过（本阶段不新增编排职责，仅保持回归） |
| 桌面端 | `cd apps/desktop; npm ci; npm run typecheck; npm run build` | 通过；手工走查验收 01/02/03 各状态 |
| 许可 | `python scripts/check_licenses.py`（三个环境）、`node scripts/check_npm_licenses.mjs apps/desktop` | 无拒绝项；新增 review 项需记录 |
| 隐私专项 | 云端抓包 + DB 抽样 + 本地日志扫描；换号/解绑/退出后检查钥匙串与缓存 | 无密码/Cookie/完整学号/成绩正文落云；本地无明文密码 |
| 试点验收 | 10–20 名内部用户在试点校完成真实查询 | 核心能力成功率 ≥95%；断网/未登录/系统异常有明确降级 |

---

## 6. 待确认 / 风险（P1-A 阶段）

| # | 事项 | 需要谁 | 影响 | 当前处理 |
| --- | --- | --- | --- | --- |
| 1 | 登录方式：邮箱 or 手机号 or 两者；验证码服务商（SMTP/短信签名报备） | 产品 + 运维 | 阻塞 §3 #1 契约 | 先按「邮箱为主、手机号可选」设计契约，服务商未定前用开发验证码 |
| 2 | 试点学校名单、测试账号、书面授权/合作备忘 | BD + 法务 | 阻塞真实联调（M4） | 先用虚构 `example-univ` + fixture 推进 M0–M3 |
| 3 | 试点学校系统形态（认证协议、教务厂商、验证码/MFA、是否官方 API） | BD + 架构 | 决定 kit 工作量 | 技术踏勘后再排 kit 优先级（P1-A 先 CAS + 正方 v9） |
| 4 | `subject_ref` 跨设备策略：同一学生换设备是否需要关联 | 产品 + 法务 | 影响数据模型 | 按 ADR-0003：不自动合并，每设备独立绑定 |
| 5 | 课表/校历离线缓存是否默认开启 | 产品 | `SchoolPolicy.allowOfflineCache` 默认 false | P1-A 默认仅日历/课表 TTL 24h 可落盘且退出登录清除，其余 L2 仅内存；待确认 |
| 6 | Node 版本与 Windows 构建：本地 Node 26、`engines` 要求 22.x；生产构建需在 Linux/macOS | 工程 | 开发体验/发布 | 建议本地安装 Node 22 LTS 或放宽 engines（需评估，不擅自改） |
| 7 | 产品文档 v1.0 与已拍板范围差异（失物招领、校园通知、成绩/考试阶段等） | 产品 | 文档基线与契约口径 | 见 `TAKEOVER-CHECKLIST.md` §5，P1-A 以已拍板 + MVP 映射为准 |
