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
| `F-IDENTITY-01` | 设备优先账号：设备匿名注册/签名换令牌/轮换/登出；邮箱可选绑定与跨设备登录（ADR-0007） | 全栈 / 桌面 |
| `F-IDENTITY-02` | 设备密钥生成与注册（Ed25519）、设备撤销后 1 分钟内失效 | 全栈 / 桌面 |
| `F-ONBOARD-01` | 首次启动学校选择：搜索、学校详情、能力标签、切换确认与缓存清理 | 桌面 / 全栈 |
| `F-CAMPUS-01` | 校园统一认证绑定：连接器本机回环页（CAS/账密/验证码）、密码进 OS 钥匙串、Cookie 只留内存、云端仅记录 `subject_ref` + 掩码账号 | 桌面 / 智能体 |
| `F-CAMPUS-02` | 解绑 / 切换账号：清空钥匙串、内存会话、本地缓存与旧账号上下文 | 连接器 / 桌面 |
| `F-ACADEMIC-01` | 校历 / 教学周（按学校 profile 计算，不硬编码任何学校） | 智能体 / 连接器 |
| `F-ACADEMIC-02` | 课表查询：今天 / 明天 / 本周 / 下周，单双周过滤，缓存优先 + 静默刷新 | 智能体 / 桌面 |
| `F-ACADEMIC-03` | 成绩查询：学分加权 GPA，标注「以教务处为准」 | 智能体 / 连接器 |
| `F-ACADEMIC-04` | 考试安排：课程 / 时间 / 考场 / 座位号；空结果不冒充成功 | 智能体 / 连接器 |
| `F-ACADEMIC-05` | 手工导入课表（ICS/CSV）：桌面端本地解析与存储、标注数据来源（ADR-0007） | 桌面 |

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

- ✅ 已写 ADR-0007（设备优先账号 + 示例学校 fixture + 手工导入兜底），并同步能力目录、MVP 映射与 OpenAPI / IPC。
- ✅ §3 中 #1–#6 契约已补齐并通过 `validate_contracts.py`、`check_contract_refs.py`、`check_doc_links.py`（状态见 §3）。
- 待完成：OpenAPI mock（本地 Prism 或轻量 FastAPI mock，需写明启动命令）、`example-univ` profile fixture 基线、连接器 fixture 目录约定（随 M1/M2 落地）。

### M1 控制面：账号 / 学校 / 绑定证明

- ✅ **已完成最小实现**（见 `services/control-plane/README.md`）：设备优先账号（注册/挑战/令牌/刷新轮换/登出、邮箱验证码绑定/登录、`/auth/me`）、学校目录（`example-univ` seed、搜索/详情/profile 摘要/connectors）、绑定证明 attest/列表/解绑、同意记录；统一 problem+json 错误与 `X-Trace-Id`；Alembic `0001_initial` 与 28 项测试（含 OpenAPI 漂移、跨用户 404、迁移一致性）。注：本机无 Docker，测试用 SQLite；PostgreSQL 集成与 RLS 在 P1-D/M2 补齐；SMTP 与 `Idempotency-Key` 重放缓存在后续切片。
- 原计划项：FastAPI 模块落地（`services/control-plane/app/domains/...`）：`identity`、`school`、`binding`、`consent`；SQLModel 模型 + Alembic 首次迁移（PostgreSQL 15）。
- 已定义接口实现：`POST /auth/device/register`、`POST /auth/device/token`、`POST /auth/refresh`、`POST /auth/logout`、`GET /schools`、`GET /schools/{slug}`、`GET /schools/{slug}/profile`、`GET /schools/{slug}/connectors`、`POST /bindings/attest`、`GET /bindings`、`DELETE /bindings/{id}`、`GET/POST /consents`。
- §3 新增的登录端点实现（按产品确认的方案）。
- 统一 `application/problem+json` 错误信封（`code/kind/message/retryable/traceId/details?`），`kind` 取自 `errors/error-codes.yaml`；请求日志白名单字段（`trace_id/school_slug/adapter_id/capability/duration_ms/error_kind/client_version`），禁止记录学号、姓名、凭据与成绩正文。
- 测试：路由与 OpenAPI 一致性（无未文档化端点）、设备注册/签名挑战/刷新轮换/撤销、学校搜索与 profile 摘要、绑定证明签名校验、跨租户访问返回 404、错误 kind 映射。

### M2 连接器：profile 加载 / 钥匙串 / CAS 与正方 v9 只读适配

- ✅ **已完成（fixture 基线，未接真实学校）**：`apps/campus-connector` 实现 profile 校验、出站白名单（每跳重定向 + DNS/IP 公网校验）、1 rps 限速、OS 钥匙串/内存 Cookie、本机回环一次性绑定页（5 分钟令牌、CSP `default-src 'self'`、同源校验、验证码/MFA 挂起、密码错误一次即停）、CAS 登录、正方 v9 只读解析（课表/成绩/考试/校历），7 个 MCP 工具接入统一信封；`tests/fixtures/example-univ` 匿名化 HTML fixture 覆盖成功/未登录/密码错误/验证码/MFA/改版/超时/限流/重定向越界；41 项 pytest + MCP 冒烟（默认/`--fixture`）；日志/审计/响应断言不含密码、Cookie、完整学号。注：`LiveHttpTransport` 未对真实学校验证；真实 jwglxt v9 页面解析与 kit 扩展、绑定 URL 交桌面端（M3）、会话过期静默续期留后续。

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

- ✅ **已完成（mock 控制面 + fixture 连接器版，真实接入在 M4）**：`apps/desktop` 实现安全基线（contextIsolation/sandbox、具名 preload API、senderFrame + zod 校验、外链/导航白名单、绑定页独立内存会话模态窗口）；登录/设备账号（演示邮箱验证码 123456）、学校搜索与切换二次确认+清理、绑定引导与本机回环绑定页、今天/课表/成绩/考试、ICS/CSV 手工导入（`F-ACADEMIC-05`）、我的/隐私与只读声明；新增 IPC 通道 `campus:auth:emailCode`/`campus:auth:emailVerify`（契约先行）；19 项 vitest（IPC 校验与全链路、绑定页安全、导入解析）+ typecheck/build。注：学校目录为静态 `example-univ` fixture；真实控制面 HTTP/设备密钥 JWT、Python 连接器 MCP stdio 与绑定页 URL 传递在 M4 联调替换。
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

- ✅ **M4 真实三端联调已完成（fixture 基线）**：桌面端新增 `CAMPUS_DESKTOP_BACKEND=real`：`ControlPlaneClient`（Ed25519 设备密钥 + 挑战/JWT、safeStorage 编码、邮箱验证码、学校目录、绑定证明 canonical 验签上传/解绑清理）+ `McpConnectorClient`（newline JSON-RPC、`BIND_URL` stderr 事件打开回环绑定页、超时/崩溃映射 `UPSTREAM_DOWN` 并自动重启）+ `RealConnectorAdapter`；连接器 `auth_bind` 输出 `subjectRef` 并在开始绑定时向 stderr 输出 `BIND_URL=`；控制面 `q` 搜索覆盖城市/域名并输出 `campus` 日志；契约补充 `subjectRef`。桌面端 24 项单测（含 fake MCP 服务器与 fake 控制面 HTTP）+ 真实三端集成测试 `npm run test:integration`（本机通过；CI 新增 `integration` job：uvicorn + SQLite seed + Python 连接器 fixture + 桌面真实客户端，验证绑定证明 201 与解绑 204）。注：真实学校授权/测试账号、真实页面 kit 扩展、桌面打包签名与 10–20 人内部试用仍待推进。
- ✅ **试点准备（M4 后续，已完成可交付部分）**：新增 `docs/pilot/`（[PILOT-CHECKLIST.md](../pilot/PILOT-CHECKLIST.md) 试点启动条件、[SCHOOL-ONBOARDING.md](../pilot/SCHOOL-ONBOARDING.md) 学校接入 runbook、[FIXTURE-GUIDE.md](../pilot/FIXTURE-GUIDE.md) 匿名化 fixture 指南）；连接器新增 `templates/school-profile.template.yaml` 与 `scripts/validate_profile.py`（profile + fixture 主机白名单校验）；桌面端接入 `electron-builder`（`electron-builder.yml`、`package:dir`/`package:win`，本机已生成 `win-unpacked/`、NSIS `setup.exe` 与 `portable.exe` 未签名预览包，CI 新增 `package-windows` job）；`scripts/license_policy.json` 为 electron-builder 传递依赖增加 WTFPL / CC0-1.0 法务复核项。**待办**：正式代码签名证书与 SmartScreen 验证、应用图标、连接器 Python 侧车打包、真实学校授权与测试账号、真实页面 kit/fixture 扩展、内部 10–20 人试用。
- 先 mock → fixture 全链路回归（桌面 + 本地 agent-runtime 转发或直接 IPC 到连接器，按最小实现决定是否在本阶段引入 agent-runtime 的 `/v1/runs`；本阶段不要求对话，但连接器可被主进程直接经 MCP 客户端调用）。
- 真实学校（有书面授权/测试账号）：技术踏勘 → profile 编写 → fixture 回放 → 白名单账号小流量。
- 内部试用 10–20 人，统计：绑定成功率、各能力成功率（≥95%）、错误分布、缓存命中；云端抓包/DB 抽样确认无 L3；断网/未登录/学校系统异常有明确降级提示。

---

## 3. 开工前必须补齐的契约（先改 `packages/contracts`，再改实现）

| # | 缺口 | 变更 / 结论 | 状态 |
| --- | --- | --- | --- |
| 1 | `F-IDENTITY-01` 登录方式未定、无登录端点 | 用户确认：**设备优先 + 邮箱可选**（ADR-0007）。OpenAPI 新增 `POST /auth/device/challenge`、`POST /auth/email/code`、`POST /auth/email/verify`、`GET /auth/me`；生产接 SMTP，开发环境验证码输出到服务端日志/配置固定测试码 | ✅ M0 已补 |
| 2 | `/auth/device/token` 的 `challenge` 无获取端点 | 新增 `POST /auth/device/challenge`（一次性随机挑战 + 过期时间）；`DeviceTokenRequest.signature` 明确为 Ed25519 对 challenge 原文的签名 | ✅ M0 已补 |
| 3 | `/bindings/attest` 的 `deviceSignature` 签名原文未定义 | 在 `BindingAttestRequest.deviceSignature` 描述中约定 canonical 字符串（`campus-buddy-binding-v1\n{schoolId}\n{adapterId}\n{subjectRef}\n{maskedSubject}\n{verifiedAt}`）与 Ed25519；连接器/控制面共用测试向量（M1 实现） | ✅ 契约已补；测试向量 M1 补 |
| 4 | 学校搜索字段（产品 01-A1 要名称/城市/域名） | OpenAPI `GET /schools` 增加 `city`、`domain` 查询参数；`School` / `SchoolCreate` 增加可选 `city`、`domains` | ✅ M0 已补 |
| 5 | 绑定页结果与错误回传 | IPC `campus:connector:bind` 响应增加 `error?{kind,message,retryable}`；`campus:auth:status` 增加 `emailMasked?` | ✅ M0 已补 |
| 6 | 手工导入课表（`F-ACADEMIC-05`）与学业查询通道 | IPC 新增 `campus:timetable:import`、`campus:timetable:clear` 与 `campus:academic:calendar/schedule/grades/exams`（响应带 `source`：`school_system`/`manual_import`/`school_profile`） | ✅ M0 已补 |
| 7 | `CAP-ACADEMIC` 工具描述符输出 vs 错误 | 已在 Step 1 修正 `required: ["ok"]` 与 `error` 属性；P1-A 实现时按此返回 | ✅ 已完成 |
| 8 | 校历/课表缓存策略字段 | 桌面端按 `SchoolPolicy.allowOfflineCache`（默认 false）决定课表/校历是否落盘（默认 TTL 24h、退出登录清除）；其余 L2 仅内存 | 可随后 |
| 9 | 诊断包导出通道 | ARCHITECTURE §4.2 有 `campus:diagnostics:export`，`ipc/channels.yaml` 缺失；P1-A 可不做，若做需先补契约 | P1-D 前 |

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
| 1 | ~~登录方式：邮箱 / 手机号 / 两者~~ → **已定：设备优先 + 邮箱可选**（ADR-0007，2026-12-17） | 用户已确认 | 生产环境需配置 SMTP；开发环境验证码输出到服务端日志/固定测试码 | M0 已落契约 |
| 2 | 试点学校名单、测试账号、书面授权/合作备忘 | BD + 法务 | 阻塞真实联调（M4） | 先用虚构 `example-univ` + fixture 推进 M0–M3 |
| 3 | 试点学校系统形态（认证协议、教务厂商、验证码/MFA、是否官方 API） | BD + 架构 | 决定 kit 工作量 | 技术踏勘后再排 kit 优先级（P1-A 先 CAS + 正方 v9） |
| 4 | `subject_ref` 跨设备策略：同一学生换设备是否需要关联 | 产品 + 法务 | 影响数据模型 | 按 ADR-0003：不自动合并，每设备独立绑定 |
| 5 | 课表/校历离线缓存是否默认开启 | 产品 | `SchoolPolicy.allowOfflineCache` 默认 false | P1-A 默认仅日历/课表 TTL 24h 可落盘且退出登录清除，其余 L2 仅内存；待确认 |
| 6 | Node 版本与 Windows 构建：本地 Node 26、`engines` 要求 22.x；生产构建需在 Linux/macOS | 工程 | 开发体验/发布 | 建议本地安装 Node 22 LTS 或放宽 engines（需评估，不擅自改） |
| 7 | 产品文档 v1.0 与已拍板范围差异（失物招领、校园通知、成绩/考试阶段等） | 产品 | 文档基线与契约口径 | 见 `TAKEOVER-CHECKLIST.md` §5，P1-A 以已拍板 + MVP 映射为准 |
