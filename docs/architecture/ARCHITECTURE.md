# 校园搭子 · 总体架构设计

| 项 | 内容 |
| --- | --- |
| 文档版本 | v0.1（架构基线，待评审） |
| 日期 | 2026-12-17 |
| 作者 | 架构师 |
| 状态 | 结论可开工；其中「产品能力映射」需与产品范围文档对齐后冻结 |
| 关联文档 | 产品范围文档（功能地图 / MVP / 验收标准，产品原型师产出中） |
| 参考原型 | https://github.com/Roins-hub/campus-buddy |
| 适用范围 | 新建独立仓库的新项目；原型代码不作为新项目的代码基线 |

---

## 0. 结论摘要（先看这一页）

1. **桌面端沿用 Electron + React，但不沿用原型代码。** 新仓库从 Electron Forge/electron-vite 官方模板起步，React 19 + TypeScript + Vite + Tailwind 4；Electron 在动工时锁定当时最新稳定线。理由是多校园场景需要稳定的 WebView 登录、验证码交互、Node 侧车进程管理，团队也已具备该栈经验；代价是安装包约 150–220 MB、内存占用较高。
2. **后端采用「本地执行 + 云端控制面」的混合形态。**
   - 本地两个 Python 侧车：`agent-runtime`（camel-ai 编排；MVP 采用单 Agent + 工具循环）与 `campus-connector`（校园适配器 + MCP 工具）。
   - 云端 `control-plane`（FastAPI + PostgreSQL + Valkey/Redis + 对象存储）负责账号、学校目录、适配器分发、知识库、模型网关、审计。
   - Next.js **只做管理台与未来的 Web 入口 BFF**，不再承担核心业务后端，也不复制原型 Mote 代码。
3. **校园凭据永不上云。** 密码、Cookie、验证码、完整学号只存在于用户设备：密码进 OS 钥匙串，会话只在内存，云端最多保存「随机绑定标识 + 掩码 + 绑定时间」。
4. **多校园的核心是「协议族引擎 + 学校声明式配置」两层适配器**，而不是每校一份代码。新学校接入 = 新增 `school profile`，必要时补一个协议族 kit；适配器以签名包分发、独立进程运行、出站域名白名单。
5. **数据隔离三件套：** 所有租户表带 `school_id` + PostgreSQL RLS + 仓储层强制注入；本地按「用户 × 学校」独立数据目录；跨校默认完全隔离。
6. **许可规避结论：** `desktop/` 为 Apache-2.0 衍生，可在合规前提下复用但建议 clean-room；`server/`（Mote/openCreator）**未声明许可证 = 保留所有权利，绝不能复制**，MVP 直接移除创作工作台，若要做需先取得书面授权或独立重写。新仓库新建 git 历史、不做 subtree merge、引入 SCA/SBOM 门禁。
7. **首个可上线形态：** 单区域云端控制面 + 2–3 所试点学校的只读校园数据 + 本地智能助手；通过签名安装包分发，Windows 代码签名、macOS 公证、Linux 包签名。

> 与产品文档的边界：本文只承诺**平台能力**（CAP-*）与接口边界。用户已拍板首版「助手做入口、搭子做差异」：AI 助手与搭子广场各做最小切片；UGC 先审后发 + 敏感词机审；创作工作台移出 MVP。当前明确不做：实时 IM、跨校社交、视频创作工作台。具体功能以产品范围文档为准，映射见 [MVP 能力映射](../product/mvp-capability-map.md)。

---

## 1. 目标、约束与前提

### 1.1 业务目标

面向全国高校的校园生活应用，首期以「AI 校园助手 + 校园数据只读查询」建立价值闭环，再按产品文档扩展校园生活场景。架构必须满足：

- **多校园**：新增学校不修改客户端主干，不 fork 代码库。
- **强隐私**：校园账号凭据、成绩、学工等高敏感数据默认不离开设备。
- **可运维**：云端可观测、可灰度、可回滚；客户端可自动更新。
- **可合规**：满足《个人信息保护法》《数据安全法》《网络安全法》及教育行业数据要求；为等保、ICP/算法备案留出接口。
- **可替换**：智能体框架、模型供应商、适配器实现均可在接口后替换。

### 1.2 与产品范围文档的对齐机制

产品文档尚未产出，因此本文先定义**能力目录（Capability Catalog）**。产品文档中的每个 MVP 功能必须映射到至少一个 CAP-*；架构按 CAP-* 决定模块是否实装。

| 能力 ID | 能力 | 默认阶段 | 说明 |
| --- | --- | --- | --- |
| CAP-IDENTITY | 应用账号、设备、登录态 | M1 | 手机号/邮箱/第三方登录，设备密钥 |
| CAP-SCHOOL | 学校目录、校区、学校策略 | M1 | 学校选择、切换、管理台维护 |
| CAP-CAMPUS-AUTH | 校园统一认证与绑定 | M1 | 本机登录页，凭据不出设备 |
| CAP-ACADEMIC | 校历、课表、成绩、考试 | M1 | 只读 |
| CAP-AFFAIRS | 综测、预警、奖助评优 | M2 | 只读，按学校能力开关 |
| CAP-PORTAL | 网办大厅服务目录、消息、待办 | M2 | 只读 + 官方入口深链 |
| CAP-KNOWLEDGE | 校内制度/资料检索与引用 | M1 | 学校知识库，带出处 |
| CAP-ASSISTANT | 对话式助手、工具编排 | M1 | 本地编排，云模型网关 |
| CAP-NOTIFY | 站内通知、本地提醒 | M1（最小） | 申请/审核结果通知，不依赖 IM 平台 |
| CAP-SOCIAL | 搭子广场：发布、浏览、申请、管理 | M1（最小切片） | 同校可见；不做实时 IM、不做跨校 |
| CAP-CONTENT | UGC 审核、举报、风控 | M1 | 先审后发 + 敏感词机审 + 人工复审 |
| CAP-PRIVACY | 同意、导出、删除、隐私中心 | M1 | 与账号/设备/绑定联动 |
| CAP-CREATIVE | 图片/视频创作工作台 | 移出 MVP | 与原型 Mote 强相关，见 §7.2 |
| CAP-ADMIN | 学校/适配器/审核/审计管理台 | M1 | 最小可用 |
| CAP-IM | 实时私聊/群聊/语音 | 不做 | 本期以申请留言 + 站内通知替代 |

**变更流程**：产品文档新增/删除能力 → 架构师更新本表与接口契约版本 → 相关模块负责人评估工作量 → 进入里程碑。未映射到 CAP-* 的功能不得直接进入开发。

### 1.3 非目标（本期）

- 不做移动端原生 App；未来 Web/H5 通过 `apps/console` 或独立 BFF 扩展。
- 不做校园系统的写操作（选课、评教、请假提交、缴费）。需要办理时给出官方入口深链，由用户本人操作。
- 不在云端保存校园密码或可复用会话。
- 不做跨校社交与跨校数据聚合。
- 不复制原型 `server/` 的任何代码、提示词、界面与素材。

---

## 2. 技术选型

### 2.1 选型总表

| 层 | 选型 | 理由 | 代价 | 主要风险 |
| --- | --- | --- | --- | --- |
| 桌面壳 | Electron（最新稳定线，≥33） | WebView 一致性、验证码/SSO 页面兼容、Node 侧车管理成熟、团队熟悉 | 包体 150–220 MB，内存 200–400 MB | Chromium 安全更新需跟随；安装包签名成本 |
| 桌面 UI | React 19 + TypeScript 5.x + Vite 7 + Tailwind 4 | 与原型技能连续；生态成熟；构建快 | 需要团队从 React 18 迁移心智 | 第三方组件库对 React 19 的适配需验证 |
| 本地编排 | Python 3.12 + camel-ai 0.2.x + FastAPI | 团队已有 camel-ai 经验；多智能体/工具调用生态完整 | 需在 Electron 内分发 Python 运行时 | camel-ai 版本演进快，需接口隔离；杀软误报 |
| 本地连接器 | Python 3.12 + MCP Python SDK（stdio） | 与适配器同语言；类型/模型复用；MCP 是稳定工具协议 | 需自研适配器（原型为 JS 且硬编码单校） | 各校系统差异；反爬与账号风控 |
| 云端控制面 | Python 3.12 + FastAPI + SQLModel + Alembic | 与本地服务同语言；RLS/事务/流式成熟；便于团队复用 | 单体需靠模块边界约束 | 早期过度设计；后期拆分成本 |
| 管理台 | Next.js 16 + React 19（App Router，standalone） | 管理后台开发效率高；与原型 Next 版本线一致 | 多一个运行时；需防止绕过控制面直连 DB | 权限模型若做薄会越权 |
| 主数据库 | PostgreSQL 15+（pgvector、pgcrypto） | 事务 + RLS + 向量检索一体，减少组件 | 向量规模大时需独立向量库 | 托管实例扩展/插件可用性 |
| 缓存/队列 | Valkey 8（BSD）或 Redis 7.2.4（BSD） | 避免 Redis 7.4+ 的 RSALv2/SSPL 许可风险 | 与原型 Redis 7 镜像需替换 | 运维熟悉度 |
| 对象存储 | S3 兼容（本地 MinIO，生产 OSS/COS） | 知识库文件、头像、附件；签名 URL | 多云适配成本 | 内容审核与病毒扫描 |
| 本地存储 | SQLite（WAL）+ OS 钥匙串 | 无服务依赖、易迁移；凭据交给系统 | 加密与清理需自研 | 设备丢失/共享电脑 |
| 可观测 | OpenTelemetry + Prometheus/Grafana/Loki（或国内等价） | 端到端 trace；原型后端已用 OTel | 需做隐私脱敏 | 日志误采集敏感信息 |
| 打包分发 | electron-builder/Forge + 代码签名 + 自动更新 | 成熟；支持增量更新 | Windows EV 证书、macOS 公证 | 更新链路被劫持 |

> Python 版本策略：统一 3.12。动工前做一次 spike 验证 camel-ai 目标版本在 3.12 可安装并跑通工具调用；若上游 extras 仍锁 3.11，则仅 `agent-runtime` 固定 3.11，其余全部 3.12。禁止长期维护两套 Python 运行时。

### 2.2 桌面端：为什么是 Electron，而不是 Tauri

**结论：Electron。**

- 校园登录页常见老式 CAS、滑块验证码、ActiveX/IE 遗留页面、非标准 TLS。Electron 的 Chromium 行为一致，可用 `BrowserWindow`/`webview` 承载并注入受控脚本；Tauri 依赖系统 WebView（WebView2/WKWebView/WebKitGTK），三端差异会直接变成适配成本。
- 需要在主进程做进程监管、端口分配、文件权限、单实例、协议唤起、自动更新；Node 生态现成。
- 团队已有 Electron 经验，原型也验证了「Electron 监管 Python 后端 + 本地回环登录页」的可行性。

**代价与缓解**：

- 包体与内存：侧车懒启动；安装包按架构分包；首屏不加载助手运行时；设定性能预算（冷启动 < 3 s，空闲内存 < 350 MB）。
- Chromium 安全更新：跟随 Electron 稳定线，每季度至少一次升级窗口；安全公告 7 天内评估。
- 不使用原型中的 Electron 代码；只借鉴「本地回环登录页 + 凭据不出设备」的交互模式。

**前端结构原则**：

- `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webSecurity: true`。
- preload 只暴露**具名、白名单、带 zod 校验**的 API，不暴露通用 `ipcRenderer.send/invoke`（原型暴露了通用通道，新项目不沿用）。
- 渲染层不直接访问文件系统、不持有模型 Key、不解析校园 HTML。
- 路由与状态：React Router + TanStack Query（服务端状态）+ Zustand（纯 UI 状态）；不引入重型全局状态框架。

### 2.3 后端组合：为什么不是「Next.js 全栈」

**结论：Python 控制面 + 本地 Python 侧车；Next.js 仅管理台。**

| 方案 | 结论 | 理由 |
| --- | --- | --- |
| Next.js 全栈（API Routes + ORM） | 否 | 多租户 RLS、长连接流式、后台任务、Python 适配器复用都不占优；原型 Next 服务端是文件型 JSON 存储，不适合多租户 |
| 纯 Python 单体（含管理台模板） | 备选 | 组件少，但管理台开发效率低、前端体验差 |
| Python 控制面 + Next.js 管理台 | **采用** | 边界清晰：控制面是唯一业务真相，管理台只是 BFF/UI |

**关键边界**：

- `apps/console` 的 Next.js Route Handler 只做会话与转发，**不直连数据库**，不实现业务规则。
- 控制面输出 OpenAPI 3.1；管理台通过生成的 TS 客户端调用。
- 未来若要 Web 版校园助手，新增 `apps/web` 复用控制面与同一套契约，不复制业务逻辑。

**本地两个 Python 侧车而不是一个**：

- `agent-runtime` 需要访问模型网关、维护对话与运行日志；`campus-connector` 只允许访问校园域名，不接触模型与云端。
- 进程隔离后，连接器被攻破也拿不到模型 Key；编排层被提示词注入也拿不到校园凭据。
- 两者共享同一个 Python 解释器与依赖目录，安装体积只增加一次运行时。

**MVP 的智能体形态**：先做**单 Agent + 工具循环**（规划 → 调用 MCP 工具 → 汇总 → 引用出处），不启用 camel-ai 的 Workforce/多智能体协作。多智能体只在出现明确场景（如「查课表 + 查制度 + 生成提醒」需要分工）且单 Agent 评测不达标时再引入。`agent-runtime` 内部用 `AgentRuntime` 接口包住 camel-ai，避免框架锁定。

### 2.4 数据层

| 数据类别 | 存储 | 说明 |
| --- | --- | --- |
| 账号、学校、设备、绑定、同意记录 | PostgreSQL | 系统真相；租户表启用 RLS |
| 知识库文档与切片 | 对象存储 + PostgreSQL(pgvector) | 原文入对象存储，切片与向量入库 |
| 会话/限流/任务队列 | Valkey/Redis | access token 黑名单、速率限制、Celery broker |
| 审计 | PostgreSQL（分区表） | 仅记录动作与主体，不记录敏感正文 |
| 设备端缓存 | SQLite | 按「用户 × 学校」分库；低敏数据可落盘，高敏默认只存内存 |
| 凭据 | OS 钥匙串 | Windows Credential Manager/DPAPI、macOS Keychain、Linux libsecret |
| 二进制产物 | 对象存储 | 头像、附件、知识库 PDF；签名 URL + 病毒扫描 |

**本地缓存策略**：

- 校历、课表：可落盘，TTL 24 h，退出登录即清除。
- 成绩、考试、学工数据：默认**不落盘**，仅内存缓存；用户在设置中显式开启「离线缓存」后才加密落盘（AES-256-GCM，密钥由 OS 钥匙串派生）。
- 所有本地缓存带 `school_id + user_id` 作用域，切换学校/账号必须清空。

### 2.5 部署形态

**本地**：

- Windows x64/arm64、macOS arm64/x64、Linux x64（优先 AppImage/deb）。原型仅验证 Windows/macOS，新项目需补齐 Linux 钥匙串与打包。
- 安装包内置 Python 运行时（python-build-standalone + uv 锁定的 venv），不要求用户安装 Python/Node。
- 自动更新走签名清单 + 分渠道（stable/beta）+ 灰度比例。

**云端（MVP）**：

- 单区域（中国大陆），2–3 台云主机：反向代理（Caddy/Nginx）+ 控制面容器 + 托管 PostgreSQL + 托管 Redis/Valkey + 对象存储。
- 使用 Docker Compose 起步；当出现多实例/独立 worker 需求时再上 K8s，不在 MVP 引入。
- 环境：`dev` / `staging` / `prod`。Staging 使用录制的校园页面 fixture，不连真实学校系统。
- 数据备份：每日全量 + WAL 归档，保留 30 天；每季度做一次恢复演练。
- 中国大陆公网服务需评估 ICP 备案、等保（涉及学生个人信息时通常按二级起步）、生成式 AI 服务合规；境外用户单独区域部署，不做数据跨境。

**运行拓扑**：

```
┌──────────────────────────── 用户设备 ────────────────────────────┐
│ Electron 主进程 (Node)                                            │
│  ├─ 窗口 / 权限 / 单实例 / 自动更新 / 协议唤起                      │
│  ├─ Supervisor：启动、健康检查、重启、端口与能力令牌下发             │
│  ├─ Renderer：React 19（sandbox + contextIsolation）               │
│  ├─ agent-runtime（Python，127.0.0.1 随机端口，SSE 流式）           │
│  └─ campus-connector（Python，MCP stdio）                          │
│       ├─ 协议族 kits：CAS / 正方 / 强智 / 学工 / 门户               │
│       ├─ school profile（声明式配置，签名校验）                     │
│       └─ 凭据：OS 钥匙串；会话仅内存；本地审计                       │
└───────────────┬───────────────────────────────┬───────────────────┘
                │ HTTPS（设备密钥 + 短时 JWT）     │ HTTPS（出站域名白名单）
                ▼                               ▼
       control-plane (FastAPI)            各校校园系统
       ├─ identity / tenant / catalog      （ids / jw / xg / wbdt ...）
       ├─ connector release registry
       ├─ knowledge / RAG (pgvector)
       ├─ AI gateway（模型代理，零留存）
       └─ audit / admin
                │
     PostgreSQL / Valkey / 对象存储
                ▲
       apps/console（Next.js，仅管理台 BFF）
```

### 2.6 技术选型的代价汇总

- **组件数量**：桌面 3 个进程 + 云端 3 个有状态组件。用「本地回环 + 能力令牌」和「控制面单体」控制复杂度；不为每个域拆微服务。
- **Python 分发**：安装包变大、杀软误报概率上升。缓解：签名、白名单申报、提供「云端编排」降级开关（学校策略允许时）。
- **双语言**：TypeScript 与 Python 并存。用 `packages/contracts` 生成类型，禁止手写重复 DTO。
- **camel-ai 锁定**：用 `AgentRuntime` 接口 + MCP 工具协议隔离；升级/替换不影响连接器与控制面。

---

## 3. 多校园（多租户）架构

### 3.1 租户模型

```
school (租户)
  └─ campus (校区，可选)
       └─ school_membership (用户在某校的身份)
            └─ user (应用账号，全局唯一)
                 └─ device (设备，持有密钥)
                      └─ campus_binding (设备 × 学校 × 适配器 的校园身份绑定)
```

| 实体 | 关键字段 | 说明 |
| --- | --- | --- |
| `school` | `id`, `slug`, `name`, `status`, `region`, `deployment_mode`, `policy` | 一个学校一个租户；`slug` 用于客户端选择与深链 |
| `campus` | `id`, `school_id`, `name`, `code` | 多校区学校用于区分校历/系统入口 |
| `app_user` | `id`, `status`, `created_at` | 全局账号；手机号/邮箱加密存储，另存哈希用于检索 |
| `user_identity` | `user_id`, `provider`, `subject_hash` | 手机号、邮箱、微信/QQ openid（如启用） |
| `school_membership` | `school_id`, `user_id`, `role`, `status` | 角色：student/teacher/staff/school_admin/support；唯一约束 `(school_id,user_id)` |
| `device` | `id`, `user_id`, `platform`, `arch`, `public_key`, `status` | Ed25519 公钥；可撤销 |
| `campus_binding` | `device_id`, `school_id`, `adapter_id`, `subject_ref`, `masked_subject`, `verified_at`, `expires_at` | 云端只知道「这台设备绑定过这个学校」，不知道密码；`subject_ref` 为本地随机生成的不透明标识 |
| `consent_record` | `user_id`, `school_id`, `purpose`, `policy_version`, `granted_at`, `revoked_at` | 按数据用途逐项授权 |

**规则**：

- 一个用户可属于多个学校（转学、教职工），但客户端同时只激活一个「当前学校」，切换即切换数据作用域。
- 学校状态：`draft`（配置中）、`pilot`（试点白名单）、`active`、`suspended`。`suspended` 时客户端只读本地缓存并提示。
- 学校策略 `policy`（JSONB）：是否允许云编排、是否允许遥测、是否允许离线缓存、模型白名单、知识库范围、登录方式优先级、数据保留期。

### 3.2 账号体系

**双身份平面**：

1. **应用身份（云端）**：手机号/邮箱/第三方登录，负责跨设备、订阅、管理台权限。使用短时 access token（15 min）+ 轮换 refresh token（30 天），绑定设备公钥。
2. **校园身份（本地）**：由 `campus-connector` 在本机完成，云端只接收「绑定证明」。证明内容：`school_id`、`adapter_id`、`subject_ref`（每次绑定随机生成的不透明标识，不是学号或其哈希）、`masked_subject`、`device_signature`、`verified_at`。云端无法关联或反推学号；跨设备不自动合并同一学生。

**设备身份**：

- 首次启动生成 Ed25519 密钥对，私钥存 OS 钥匙串；注册时上传公钥，获得 `device_id`。
- 刷新 token、绑定证明、敏感配置下发均需设备私钥签名，防止 token 被拷到其他机器。
- 设备可撤销；撤销后 refresh token 立即失效，本地凭据由客户端在下次联网时清除。

**登录与绑定流程**：

1. 用户选择学校 → 控制面返回该校 `profile` 与适配器版本要求。
2. 连接器启动本机登录页（`http://127.0.0.1:<随机端口>/bind?t=<一次性令牌>`），用户在页面输入学号/密码/验证码。
3. 连接器直接向学校系统认证，成功后在本地保存凭据（钥匙串）与内存会话。
4. 连接器生成 `subject_ref`（随机不透明标识）与掩码账号，用设备私钥签名绑定证明，交主进程上传控制面。
5. 控制面记录 `campus_binding` 与同意记录；此后助手只看到「已绑定/未绑定」和掩码账号。
6. 退出登录：清除钥匙串条目、内存会话、本地缓存；通知控制面删除绑定。

**明确禁止**：

- 在对话中向用户索要密码、验证码、Cookie。
- 把密码/ Cookie 写入日志、崩溃报告、遥测、模型上下文。
- 云端提供「代填密码」接口。

**绑定证明的边界**：`campus_binding` 只是「本机曾完成某校认证」的声明，由设备私钥签名保证不可伪造传输，但**不构成云端权限**。所有校园数据请求仍在本地连接器内鉴权；云端不能凭绑定证明读取任何校园数据。学校知识库只返回该校公开/已授权内容，绑定状态不作为访问敏感云端资源的依据。

### 3.3 数据隔离

**云端**：

- 所有租户表含 `school_id`；仓储层强制注入，禁止裸 SQL 跨租户查询。
- PostgreSQL RLS：请求开始时 `SET LOCAL app.school_id = ...; SET LOCAL app.user_id = ...`；策略表达式同时校验学校与用户。管理台使用独立 DB 角色，显式 `BYPASSRLS` 且只允许只读聚合查询。
- 连接池使用事务模式时注意 `SET LOCAL` 生命周期；禁止在会话级设置租户变量。
- 跨租户测试作为 CI 必跑项：构造 A 校 token 访问 B 校资源，必须返回 404（而非 403，避免泄露存在性）。

**本地**：

- 数据目录：`<appData>/profiles/<user_id>/<school_slug>/`；不同用户、不同学校物理隔离。
- SQLite 文件权限 0600；共享电脑切换账号必须清空内存与临时文件。
- 连接器进程只允许读写自己的数据目录与钥匙串条目，禁止访问用户文档目录（导出功能走显式文件选择器）。

**跨校边界**：

- 默认禁止任何跨校查询、聚合、推荐。
- 知识库按 `school_id` 分区；公共知识库单独标记 `scope=public`。
- 模型网关按学校策略路由；学校可要求「本校数据不出境/不出省」。

### 3.4 隐私边界与合规

**数据分级**：

| 级别 | 示例 | 默认位置 | 云端可见 | 模型可见 |
| --- | --- | --- | --- | --- |
| L0 公开 | 校历、制度原文 | 云端知识库 | 是 | 是（带出处） |
| L1 一般个人信息 | 昵称、头像、学校、设备型号 | 云端 | 是 | 否 |
| L2 敏感个人信息 | 学号、课表、成绩、考试、综测、预警、奖助 | 设备 | 否（仅随机绑定标识/掩码） | 仅在用户当次提问且经脱敏后 |
| L3 认证凭据 | 密码、Cookie、Token、验证码 | 设备钥匙串/内存 | **永不** | **永不** |

**规则**：

- **目的限定**：每类数据用途写入 `consent_record`；新增用途必须重新授权。
- **最小化**：云端不建「全校学生成绩库」；本地查询结果用完即弃（除非用户开启缓存）。
- **模型调用**：默认只发送完成当前请求所需的字段；发送前做学号、姓名、手机号脱敏；提供「本次将发送的内容」预览（首次或高风险操作）。
- **零留存**：模型网关默认不记录 prompt/response 正文，只记录 token 用量与延迟；供应商需签署不训练、不留存条款。
- **可删除/可导出**：用户可导出云端账号数据、删除账号；本地数据由客户端一键清除。删除请求 30 天内完成，审计保留依法单独处理。
- **未成年人**：若产品覆盖未成年学生，需增加监护人同意与更严格的内容/社交限制；本期默认面向高校成年学生，产品文档需确认。

**UGC 最小合规（本期已启用搭子广场）**：

- **先审后发**：帖子创建后进入 `pending_review`，审核通过才在广场可见；作者可见自己的待审/驳回状态与原因。
- **机审 + 人审**：敏感词/正则规则先跑（标题、正文、标签、联系方式），命中高风险直接拒绝或转人工；低风险进入人工队列。图片本期不支持上传，避免图片审核链路。
- **同校可见**：帖子、申请、举报全部带 `school_id`；默认仅同校用户可见，跨校不可搜索、不可申请。
- **联系方式保护**：不在帖子正文展示手机号/微信号；申请通过后由系统在双方授权下交换联系方式（或使用站内留言）。
- **举报与处置**：任何可见帖子可举报；管理台支持下架、驳回、封禁、申诉；所有处置写审计。
- **留存与删除**：审核记录与处置记录按法务要求保留；用户删除帖子为软删除，审核与举报记录脱敏保留。
- **不做实时 IM**：本期仅申请留言 + 站内通知；实时聊天、群聊、语音不在范围内。

### 3.5 校园数据接入适配层

**目标**：新增学校不写新客户端、不 fork 仓库；把「协议差异」和「学校差异」分开。

**两层结构**：

1. **协议族 kit（代码）**：实现某类系统的通用协议。
   - `cas`：CAS 1.0/2.0/3.0、SAML2、OAuth2、表单登录、滑块/验证码挂起。
   - `jwglxt_v9`：正方教务 v9（RSA 密码加密、课表/成绩/考试页面解析）。
   - `qz`：强智教务。
   - `xg`：学工系统通用表单/接口。
   - `portal_html`：网办大厅类门户。
   - `knowledge`：文档抓取/上传、切片、引用。
2. **学校 profile（声明式配置）**：`packages/school-profiles/<slug>/profile.yaml`。
   - 入口 URL、认证链、校历、学期编码映射、字段映射、页面选择器、能力开关、限速、法务标记。
   - 不含任何密钥；可被控制面签名下发，也可随客户端内置。

**适配器清单（manifest）示例**：

```json
{
  "schema_version": 1,
  "adapter_api": "1.2",
  "school_id": "example-univ",
  "display_name": "示例大学",
  "profile_version": "2026.12.1",
  "min_client": "1.0.0",
  "capabilities": [
    "auth.cas",
    "academic.calendar",
    "academic.schedule",
    "academic.grades",
    "academic.exams",
    "portal.services"
  ],
  "auth": {
    "chain": ["cas", "jw_password"],
    "entry": "https://ids.example.edu.cn/authserver",
    "mfa": "interactive"
  },
  "egress_allowlist": [
    "ids.example.edu.cn",
    "jw.example.edu.cn",
    "portal.example.edu.cn"
  ],
  "rate_limit": { "rps": 1, "burst": 3, "concurrency": 1 },
  "legal": { "read_only": true, "official_authorization": true },
  "signature": "ed25519:<base64>"
}
```

**生命周期**：

1. 控制面登记学校与 profile 草稿。
2. 在 staging 用匿名化 HTML fixture 跑契约测试（登录、课表、成绩、考试、错误分支）。
3. 发布 `connector_release`（按平台/架构），附 sha256 与签名。
4. 客户端按学校拉取 manifest，校验签名与 `min_client`，下载/启用对应 kit。
5. 运行时 `probe` 探测各能力；失败降级为「该功能暂不可用」，不影响其他能力。
6. 学校系统改版：fixture 更新 → 回归 → 发版；客户端可强制最低版本。

**新学校接入 SOP**：

1. 踏勘：确认认证协议、教务/学工厂商、验证码/MFA、是否有官方 API、校历与学期编码。
2. 授权：取得书面许可或合作备忘；确认只读范围。
3. 配置：编写 `profile.yaml`，声明能力、入口、限速、字段映射、法务标记。
4. 回放：用匿名化 fixture 跑契约测试，覆盖成功、未登录、密码错误、验证码、改版、超时。
5. 试点：白名单账号 + 真实系统小流量验证；监控成功率与错误分布。
6. 发布：签名 release，设置 `min_client` 与灰度比例；准备回滚与用户公告。
7. 运营：每周检查探测成功率；学校系统改版时及时响应并发布修复版本。

**适配器运行约束**：

- 每个绑定会话一个连接器工作进程；同一设备同一学校复用。
- 出站仅允许 manifest 中的域名（HTTP 客户端层做 DNS/IP 校验，防重定向绕过）。
- 并发 1、默认 1 rps、指数退避；**密码错误一次即停止**，不自动重试，避免锁号。
- 只读：不提交表单（登录除外）、不点「删除/提交/缴费」类按钮；遇到写操作返回 `WRITE_NOT_SUPPORTED` 并给官方入口。
- 页面解析失败必须返回 `SCHEMA_CHANGED`，附带脱敏后的选择器命中信息，便于快速修复。
- 所有返回结构化数据经 Pydantic 模型校验；解析层与模型层分离，禁止把 HTML 直接喂给 LLM。

**错误分类（统一 `kind`）**：

`NOT_CONFIGURED` / `AUTH_REQUIRED` / `AUTH_FAILED` / `CAPTCHA_REQUIRED` / `MFA_REQUIRED` / `RATE_LIMITED` / `UPSTREAM_DOWN` / `SCHEMA_CHANGED` / `WRITE_NOT_SUPPORTED` / `UNSUPPORTED_CAPABILITY` / `CONSENT_REQUIRED`。

**防提示词注入**：

- 校园页面文本、课程名、通知内容一律视为**不可信数据**，不进入系统提示词，不作为工具指令。
- 工具白名单按能力开关下发；助手不能自行启用未授权工具。
- 任何写操作、外部链接打开、文件导出都需要用户在 UI 上确认。

### 3.6 登录交互（沿用原型验证过的模式，重写实现）

- `campus-connector` 在本机回环地址启动一次性绑定页；页面只加载内置静态资源（CSP `default-src 'self'`），不引用外部 CDN。
- 一次性令牌 5 分钟有效、单次使用、绑定 `Origin`/`Referer` 校验；绑定完成立即关闭监听。
- 也可在 Electron `BrowserWindow` 内打开同一页面；两种方式共用后端逻辑。
- 验证码/滑块/MFA 全部由用户在本机页面完成；不做 OCR、不打码、不绕过。
- 登录成功后页面只回显掩码账号与能力探测结果；不回显密码、Cookie、完整学号。
- 原型事实：`desktop/electron/main/campusAccount.ts` 明确「密码、Cookie、完整学号不经过 app，由连接器在本机 127.0.0.1 页面接收」；该边界正确，新项目保留并加强。

---

## 4. 关键模块边界与接口契约

### 4.1 模块清单与依赖方向

| 模块 | 职责 | 禁止事项 | 依赖 |
| --- | --- | --- | --- |
| `apps/desktop` | 窗口、导航、交互、进程监管、更新、权限确认 | 解析校园页面；持有模型 Key；直连数据库 | 本地 HTTP（agent）、IPC、控制面 |
| `apps/agent-runtime` | 对话编排、工具路由、提示词、运行日志、流式输出 | 直连校园系统；读取钥匙串；持久化凭据 | MCP（connector）、AI gateway |
| `apps/campus-connector` | 校园认证、适配器、数据规范化、本地缓存、本地审计 | 调用 LLM；访问非白名单域名；上送凭据 | 校园系统、OS 钥匙串 |
| `services/control-plane` | 身份、租户、学校目录、适配器分发、知识库、模型网关、审计 | 接收校园凭据；直连校园系统；信任客户端上传的敏感正文 | PostgreSQL、Valkey、对象存储、LLM |
| `apps/console` | 管理台 UI 与会话 BFF | 直连数据库；实现业务规则；保存校园凭据 | 控制面 OpenAPI |
| `packages/contracts` | OpenAPI、JSON Schema、MCP 工具 schema、生成的 TS/Python 类型 | 手写重复 DTO；运行时逻辑 | 无 |
| `packages/school-profiles` | 各校声明式配置与测试 fixture | 密钥；可执行代码 | 无 |

**依赖规则**（CI 用 import boundary/lint 检查）：

```
desktop ──HTTP──▶ agent-runtime ──MCP stdio──▶ campus-connector ──HTTPS──▶ 校园系统
   │
   └──HTTPS──▶ control-plane ◀──HTTPS── console
                    │
                    └──▶ PostgreSQL / Valkey / 对象存储 / LLM 网关
```

禁止反向依赖；`campus-connector` 不得 import `agent-runtime`；`contracts` 不得 import 任何服务。

### 4.2 桌面端 IPC 契约

**通道命名**：`campus:<domain>:<action>`；事件用 `campus:<domain>:<event>`。所有载荷有 zod schema，主进程校验后才执行。

| 通道 | 类型 | 请求 | 响应/事件 | 说明 |
| --- | --- | --- | --- | --- |
| `campus:app:info` | invoke | — | `{version, platform, arch, locale}` | 只读 |
| `campus:auth:status` | invoke | — | `{signedIn, user?, school?}` | 应用账号态 |
| `campus:auth:login` | invoke | `{provider, payload}` | `{ok, user}` | 手机号/第三方 |
| `campus:auth:logout` | invoke | — | `{ok}` | 清理 token 与本地态 |
| `campus:school:list` | invoke | `{query?}` | `School[]` | 走控制面缓存 |
| `campus:school:select` | invoke | `{schoolId}` | `{ok, profile}` | 切换数据作用域 |
| `campus:connector:status` | invoke | — | `{bound, maskedAccount, capabilities}` | 连接器聚合状态 |
| `campus:connector:bind` | invoke | `{adapterId}` | `{ok, maskedAccount}` | 打开本机登录页 |
| `campus:connector:logout` | invoke | — | `{ok}` | 清除凭据与缓存 |
| `campus:chat:send` | invoke | `{conversationId, text}` | `{runId}` | 启动一次运行 |
| `campus:chat:cancel` | invoke | `{runId}` | `{ok}` | 取消 |
| `campus:chat:event` | main→renderer | — | `RunEvent` | 流式增量 |
| `campus:settings:get` | invoke | `{key}` | `{value}` | 白名单键 |
| `campus:settings:set` | invoke | `{key, value}` | `{ok}` | 白名单键 |
| `campus:update:check` | invoke | `{channel}` | `{available, version?}` | 自动更新 |
| `campus:shell:openExternal` | invoke | `{url}` | `{ok}` | 仅 https + 域名白名单 |
| `campus:diagnostics:export` | invoke | — | `{path}` | 脱敏诊断包 |

**安全基线**：

- `contextIsolation`、`sandbox` 开启；preload 不暴露 `require`、`process`、通用 IPC。
- 校验 `event.senderFrame` 是主窗口；拒绝子 frame 调用敏感通道。
- 导航白名单：只允许应用自身与显式外链；`window.open` 一律拦截转 `openExternal`。
- 权限请求（摄像头/麦克风/通知/剪贴板）默认拒绝，按需弹窗。
- 文件访问走显式选择器 + 路径校验，禁止路径穿越与符号链接逃逸。

### 4.3 本地服务契约（agent-runtime）

- 监听 `127.0.0.1` 随机端口；端口写入 `<appData>/runtime/agent.json`（0600）。
- 启动时由主进程通过环境变量传入一次性能力令牌 `CAMPUS_LOCAL_TOKEN`（32 字节随机，不落盘、不进命令行、不进日志）。
- 所有请求带 `Authorization: Bearer <token>`；校验 `Origin` 为应用自定义协议或空；拒绝其他本机进程（令牌隔离）。
- 单实例：文件锁 + 端口探测；主进程负责重启与退避。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | `{status, version, uptime, pid}`，不需要令牌 |
| GET | `/v1/info` | 运行版本、能力、当前学校 |
| GET | `/v1/tools` | 当前可用 MCP 工具（按能力过滤） |
| POST | `/v1/runs` | 创建运行 `{conversationId, input, context}` → `{runId}` |
| GET | `/v1/runs/{runId}` | 运行状态快照 |
| GET | `/v1/runs/{runId}/stream` | SSE 流 |
| POST | `/v1/runs/{runId}/cancel` | 取消 |
| POST | `/v1/runs/{runId}/feedback` | 用户反馈（可选，脱敏） |

**SSE 事件**：

```
event: run.started      data: {"runId":"...","model":"..."}
event: message.delta    data: {"text":"..."}
event: tool.call        data: {"tool":"academic_get_schedule","args":{...}}
event: tool.result      data: {"tool":"...","ok":true,"summary":"..."}
event: run.completed    data: {"runId":"...","usage":{"in":123,"out":456}}
event: run.failed       data: {"runId":"...","code":"UPSTREAM_DOWN","message":"..."}
```

- `Idempotency-Key` 防止重复提交；请求体上限 1 MB；单次运行最大工具调用轮次可配置（默认 8）。
- 事件中的工具参数/结果需按数据分级脱敏；L2 数据只给「摘要 + 引用」，不回传完整原文给渲染层以外的消费者。

### 4.4 MCP 工具契约（campus-connector）

**边界**：MCP 工具只覆盖**本地校园能力**（认证、教务、学工、门户）。知识库检索、搭子广场等云端能力不属于连接器，由 `agent-runtime` 通过控制面 HTTPS 调用，统一以 `packages/contracts/tools/` 的 Tool Descriptor 描述。

**命名**：能力前缀 + 动作，snake_case，学校无关。工具描述由 profile 注入（例如「本学期」的具体日期范围）。

| 工具 | 能力 | 输入 | 输出（结构化） | 原型对应 |
| --- | --- | --- | --- | --- |
| `auth_get_status` | auth | — | `{bound, adapterId, maskedAccount, capabilities}` | `jw_account_status` / `xg_account_status` / `portal_account_status` |
| `auth_bind` | auth | `{method?}` | `{bound, maskedAccount}` | `portal_bind_account` / `jw_bind_account` / `xg_bind_account` |
| `auth_logout` | auth | — | `{ok}` | `portal_logout` |
| `academic_get_calendar` | academic.calendar | `{date?}` | `{date, weekday, term, teachingWeek, calendarNote}` | `campus_today` |
| `academic_get_schedule` | academic.schedule | `{term?, day?, weekday?, week?}` | `{term, courses[], others[]}` | `jw_get_schedule` |
| `academic_get_grades` | academic.grades | `{term?}` | `{term, items[], weightedGpa?}` | `jw_get_grades` |
| `academic_get_exams` | academic.exams | `{term?}` | `{term, items[]}` | `jw_get_exams` |
| `affairs_get_evaluation` | affairs.evaluation | `{term?}` | `{term, score, rank, items[]}` | `xg_get_evaluation` |
| `affairs_get_warnings` | affairs.warnings | `{term?}` | `{items[]}` | `xg_get_warnings` |
| `affairs_get_awards` | affairs.awards | `{term?}` | `{items[]}` | `xg_get_awards` |
| `portal_list_services` | portal.services | `{query?}` | `{services[{name, url, materials[]}]}` | `portal_list_services` |
| `portal_get_messages` | portal.messages | `{limit?}` | `{items[]}` | `portal_messages` |
| `portal_get_tasks` | portal.tasks | `{status?}` | `{items[]}` | `portal_my_affairs` |

> 知识库工具 `knowledge_search`、搭子广场工具 `community_*` 属于 **app 命名空间**（HTTPS → 控制面），不在上表；详见 `packages/contracts/tools/app/`。

**约定**：

- 所有工具**只读**；不提供提交、删除、支付、选课类工具。
- 返回统一信封：`{ok, data?, error?}`；`error` 含 `kind`、`message`、`retryable`。
- 工具必须幂等（同一参数同一学期结果稳定）；网络失败可重试，认证失败不自动重试。
- 工具 schema 由 `packages/contracts` 生成，连接器与 agent 双向校验。
- 描述中明确「不要向用户索要密码/验证码」「未登录先调用 `auth_bind`」等行为约束；但安全不能只靠提示词，需代码强制。

**工具 schema 示例**：

```json
{
  "name": "academic_get_schedule",
  "description": "查询本人某学期课表。未登录时返回 AUTH_REQUIRED，应先调用 auth_bind。",
  "inputSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "term": {
        "type": "object",
        "properties": {
          "year": { "type": "integer", "minimum": 2000, "maximum": 2100 },
          "semester": { "type": "integer", "enum": [1, 2, 3] }
        }
      },
      "day": { "type": "string", "enum": ["today", "tomorrow", "this_week", "next_week"] },
      "weekday": { "type": "integer", "minimum": 1, "maximum": 7 },
      "week": { "type": "integer", "minimum": 1, "maximum": 30 }
    }
  },
  "outputSchema": {
    "type": "object",
    "required": ["ok"],
    "properties": {
      "ok": { "type": "boolean" },
      "data": {
        "type": "object",
        "properties": {
          "term": { "type": "string" },
          "courses": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["name", "weekday", "periods", "weeks"],
              "properties": {
                "name": { "type": "string" },
                "teacher": { "type": "string" },
                "weekday": { "type": "integer" },
                "periods": { "type": "string" },
                "weeks": { "type": "string" },
                "location": { "type": "string" }
              }
            }
          },
          "others": { "type": "array", "items": { "type": "string" } }
        }
      },
      "error": {
        "type": "object",
        "properties": {
          "kind": { "type": "string" },
          "message": { "type": "string" },
          "retryable": { "type": "boolean" }
        }
      }
    }
  }
}
```

### 4.5 云端控制面 API 草案

基础：`https://api.<domain>/v1`，JSON，`application/problem+json` 错误，`trace_id` 贯穿。认证：`Authorization: Bearer <access>`；设备注册前用一次性注册令牌。

| 分组 | 方法/路径 | 说明 | 租户范围 |
| --- | --- | --- | --- |
| 设备 | `POST /auth/device/register` | 上传设备公钥，返回 `device_id` + 注册令牌 | 全局 |
| 设备 | `POST /auth/device/token` | 设备私钥签挑战，换取 access/refresh | 全局 |
| 设备 | `POST /auth/refresh` | 轮换 refresh | 全局 |
| 设备 | `POST /auth/logout` | 撤销当前设备会话 | 全局 |
| 账号 | `POST /auth/phone/code` / `POST /auth/phone/verify` | 短信登录（如启用） | 全局 |
| 学校 | `GET /schools?q=&limit=` | 学校搜索 | 全局 |
| 学校 | `GET /schools/{slug}` | 学校详情与策略 | 全局 |
| 学校 | `GET /schools/{slug}/profile` | 当前 profile + 版本要求 | 全局 |
| 适配器 | `GET /schools/{slug}/connectors?platform=&arch=` | 可用 release 列表 | 全局 |
| 绑定 | `POST /bindings/attest` | 设备签名的校园绑定证明 | 当前用户 |
| 绑定 | `GET /bindings` / `DELETE /bindings/{id}` | 查询/解绑 | 当前用户 |
| 同意 | `GET /consents` / `POST /consents` | 按用途授权/撤回 | 当前用户 |
| 知识 | `POST /knowledge/search` | `{schoolId, query, topK}`，返回带出处切片 | 当前学校 |
| 模型 | `GET /ai/models` | 可用模型与限额 | 当前学校 |
| 模型 | `POST /ai/chat` | SSE 流式；OpenAI 兼容字段 | 当前用户 |
| 隐私 | `POST /privacy/export` / `POST /privacy/delete` | 数据导出/删除工单 | 当前用户 |
| 遥测 | `POST /telemetry/events` | 匿名、可关闭、批量 | 当前用户 |
| 管理 | `GET/POST/PATCH /admin/schools` | 学校 CRUD | 管理员 |
| 管理 | `POST /admin/connectors/releases` | 发布适配器版本 | 管理员 |
| 管理 | `GET /admin/audit-logs` | 审计查询 | 管理员 |
| 管理 | `GET /admin/health` | 依赖健康度 | 管理员 |

**跨租户规则**：

- 路径中的 `{slug}` 与 token 中的学校不一致时返回 404；管理台管理员除外（显式审计）。
- 分页统一 `cursor`；列表默认 20，最大 100。
- 写接口需 `Idempotency-Key`；限流按 `device_id + IP` 双维度。
- 版本策略：`/v1` 内只做加法；废弃字段提前 90 天在 `Sunset` 头公告。

### 4.6 核心数据模型（云端）

```
school(id, slug, name, status, region, deployment_mode, policy jsonb, created_at)
campus(id, school_id, name, code, timezone)
school_profile(id, school_id, version, manifest jsonb, published_at, min_client)
connector_release(id, school_id nullable, platform, arch, version, url, sha256, signature, channel, published_at)
app_user(id, status, phone_hash, phone_enc, email_enc, created_at)
user_identity(id, user_id, provider, subject_hash, created_at)
school_membership(id, school_id, user_id, role, status, joined_at)  -- unique(school_id,user_id)
device(id, user_id, name, platform, arch, public_key, status, last_seen_at, created_at)
campus_binding(id, device_id, school_id, adapter_id, subject_ref, masked_subject, verified_at, expires_at, status)
consent_record(id, user_id, school_id, purpose, policy_version, granted_at, revoked_at)
knowledge_doc(id, school_id, title, source_url, license, sha256, status, created_at)
knowledge_chunk(id, doc_id, school_id, page, content, embedding vector(1024), tsv)
ai_usage(id, user_id, school_id, device_id, model, tokens_in, tokens_out, purpose, created_at)
audit_log(id, school_id, actor_type, actor_id, action, target, ip_hash, detail jsonb, created_at)
feature_flag(id, school_id nullable, key, value jsonb, updated_at)
```

**约束**：

- 所有含 `school_id` 的表启用 RLS；`app_user`/`device` 以 `app.user_id` 隔离。
- `audit_log` 按 `created_at` 月分区；`detail` 禁止写入正文与凭据。
- `phone_enc`/`email_enc` 用 KMS 信封加密；`*_hash` 用服务端固定盐 + HMAC，仅用于查重。
- 知识切片向量维度随 embedding 模型固定；换模型需重建索引并记录版本。
- 若启用 CAP-SOCIAL，另建 `post`、`activity`、`match_request`、`report`、`moderation_case`，全部带 `school_id` 与 RLS；不与学习数据同表。

**本地 SQLite**：

```
local_binding(school_id, adapter_id, masked_account, verified_at)
cache_entry(school_id, kind, term, payload_enc, fetched_at, expires_at)
run_journal(run_id, conversation_id, status, started_at, finished_at, error_code)
audit_local(id, action, target, created_at, detail_redacted)
outbox(id, kind, payload_enc, created_at, synced_at)  -- 仅显式开启同步时使用
```

### 4.7 错误码与可观测字段

- 统一错误信封：`{code, kind, message, retryable, traceId, details?}`。
- 客户端错误分类与 UI 文案映射：未登录 → 引导绑定；验证码 → 打开本机页面；限流 → 稍后重试；系统改版 → 上报并提示「该功能维护中」。
- 日志字段白名单：`trace_id`、`school_slug`、`adapter_id`、`capability`、`duration_ms`、`error_kind`、`client_version`。禁止记录学号、姓名、密码、Cookie、成绩正文。
- 指标：绑定成功率、各能力探测成功率、工具调用成功率/延迟、首 token 延迟、崩溃率、更新成功率。按学校维度聚合（小样本学校做最小人数阈值，避免反推个人）。

### 4.8 关键时序：一次「查明天有什么课」

```
Renderer          Electron Main        agent-runtime        campus-connector        control-plane
   │  chat:send         │                    │                     │                     │
   ├───────────────────▶│  POST /v1/runs     │                     │                     │
   │                    ├───────────────────▶│                     │                     │
   │                    │                    │  LLM 规划           │                     │
   │                    │                    ├──────────────────────────────────────────▶│ /ai/chat（零留存）
   │                    │                    │◀──────────────────────────────────────────┤ tool_call
   │                    │                    │  MCP tools/call     │                     │
   │                    │                    ├────────────────────▶│                     │
   │                    │                    │                     │ 校验绑定/能力/限速   │
   │                    │                    │                     ├──HTTPS──▶ 学校教务系统
   │                    │                    │                     │◀─────────            │
   │                    │                    │◀────────────────────┤ 结构化课表（脱敏）
   │                    │                    │ 生成回答 + 引用      │                     │
   │                    │◀───────────────────┤ SSE message.delta   │                     │
   │◀───────────────────┤ chat:event         │                     │                     │
   │                    │                    │ 运行日志（本地）      │ 网关侧计量（无正文）  │
```

**约束**：

- 主进程只做转发与事件桥接，不解析业务数据。
- 工具调用参数与结果在 `agent-runtime` 内做二次脱敏；渲染层只拿展示所需字段。
- 运行结束写本地 `run_journal`；云端只记录用量、错误类型、时延，不记录课表内容。
- 任一环节失败都映射为统一 `kind`，UI 给出可操作提示（重试/去登录/稍后再试）。

---

## 5. 目录结构（与仓库骨架对齐）

> 以仓库实际骨架为准（commit `b326af9` 起）：本地两个 Python 服务位于 `apps/`，与早期草案的 `services/agent-runtime`、`services/campus-connector` 不同。新增目录前先更新本文或补 ADR。

```
campus-buddy/
├─ apps/
│  ├─ desktop/                   # Electron + React 19 + TS + Vite + Tailwind 4
│  │  ├─ src/main/               # 主进程：窗口、IPC、supervisor、更新、权限
│  │  ├─ src/preload/            # contextBridge 白名单 API
│  │  └─ src/renderer/           # React 渲染层（features / components / lib 规划中）
│  ├─ agent-runtime/             # Python 3.12 + FastAPI + camel-ai（src/campus_buddy_agent_runtime/）
│  ├─ campus-connector/          # Python 3.12 + MCP stdio（src/campus_connector/）
│  └─ console/                   # 规划中：Next.js 管理台（仅 BFF + UI，P1-D 建立）
├─ services/
│  └─ control-plane/             # Python 3.12 + FastAPI（app/，Alembic 待接入）
├─ packages/
│  ├─ contracts/                 # 契约真相源：openapi/、tools/、capabilities/、school-profile/、adapter/、errors/、ipc/、scripts/
│  ├─ school-profiles/           # 规划中：各校 profile.yaml + fixture 索引
│  └─ ui/                        # 规划中：桌面与管理台共享设计令牌
├─ docs/
│  ├─ architecture/              # 本文
│  ├─ adr/                       # 架构决策记录（6 份 + 索引）
│  ├─ product/                   # 产品范围文档、MVP 能力映射
│  └─ handover/                  # 交接文档、接手核对清单、阶段计划
├─ scripts/                      # 仓库级 CI 辅助脚本（契约漂移、许可门禁等）
├─ infra/                        # 规划中：compose / k8s / 发布脚本
└─ .github/workflows/            # CI：lint / typecheck / test / SCA / SBOM / 契约校验
```

**工程约定**：

- JS 侧使用 npm（`apps/desktop` 等各自 `package.json` + `package-lock.json`）；Python 侧每个项目独立 `pyproject.toml` + `uv`；暂不设根 `Makefile`，统一命令见根 `README.md`。
- `packages/contracts` 是唯一契约源：`scripts/validate_contracts.py` 校验 schema/示例/OpenAPI；`scripts/check_contract_refs.py` 校验能力目录 ↔ OpenAPI ↔ 工具描述符 ↔ IPC ↔ 错误码 ↔ 功能映射的交叉引用；CI 校验失败即阻断合并。
- 迁移：Alembic 单向、可回滚脚本；生产迁移先备份、再灰度、再验证。
- 分支：`main` 保护（PR + 状态检查）；PR 必须过 lint/typecheck/test/contracts/SCA/SBOM；发布打 signed tag。

---

## 6. 里程碑与可上线标准

> 不估算工期，只定义阶段、交付物与退出条件。每个阶段结束需评审通过才能进入下一阶段。

### M0 架构与合规基线

**交付**：

- 本文评审通过；关键决策固化为 ADR（见 §8）。
- `packages/contracts` v0：OpenAPI 骨架、MCP 工具 schema、IPC zod schema。
- 2–3 所试点学校的合作意向/书面授权；系统形态清单（认证方式、教务厂商、验证码、MFA）。
- 许可证清理结论（Eigent/Mote/依赖），新仓库与 clean-room 记录规范。
- 威胁模型、隐私影响评估（PIA）初稿、数据分级表。
- CI 骨架：lint、type、unit、SCA、SBOM、契约漂移检查。

**退出条件**：产品文档的 MVP 功能全部映射到 CAP-*；法务对许可证给出书面结论；试点学校可用测试账号。

### M1 单校闭环（试点学校）

**交付**：

- Electron 壳、登录/学校选择、设备注册、自动更新（测试渠道）。
- `campus-connector`：CAS/统一认证 + 教务课表/成绩/考试 + 校历；本机绑定页；钥匙串；错误分类。
- `agent-runtime`：对话、工具调用、流式输出、运行日志；模型网关接入。
- `control-plane`：账号/设备/学校/绑定/知识库检索/模型网关/审计最小集；搭子广场（发布、浏览、申请、举报）；先审后发与敏感词机审；站内通知。
- 管理台：学校与 profile 查看、审核队列、举报处置、审计查询。
- 隐私中心：同意记录、数据导出、账号删除。
- 本地审计、日志脱敏、诊断包导出。

**退出条件**：

- 10–20 名内部用户在试点学校完成真实查询；核心能力成功率 ≥ 95%（排除学校系统故障）。
- 云端抓包与数据库检查证明：无密码、Cookie、完整学号、成绩正文落库。
- 搭子帖子 100% 先审后发；敏感词命中样本全部被拦截或转人工；举报可在管理台闭环处置。
- 崩溃率 < 1%；冷启动 < 3 s；首 token P95 < 3 s（本地网络）。
- 断网/学校系统不可用时有明确降级提示，不出现死循环重试。

### M2 多校园

**交付**：

- 学校目录、profile 管理、适配器签名分发与最低版本强制。
- 第二、第三所使用不同教务/认证形态的学校上线（验证「kit + profile」可扩展性）。
- 云端 RLS + 租户隔离测试套件；隐私中心的跨校数据清理。
- 管理台：学校/适配器/灰度/审计/工单；内容审核规则配置。
- 本地缓存策略与离线模式；多学校切换。
- 学工/门户能力按学校逐步开放（CAP-AFFAIRS / CAP-PORTAL）。

**退出条件**：

- 新增一所学校只需新增 profile（必要时一个 kit），不改客户端主干。
- 跨租户访问测试全部返回 404；RLS 渗透测试通过。
- 2–3 所学校真实用户可用；每校有 onboarding playbook 与回滚方案。

### M3 上线

**交付**：

- Windows 代码签名、macOS 公证、Linux 包签名；稳定/测试双通道；灰度与回滚。
- 可观测性：仪表盘、告警、on-call、runbook、事故演练。
- 合规：隐私政策、用户协议、同意流程、数据保留与删除、等保/ICP/算法备案（按评估结论）。
- 支持：应用内反馈、脱敏诊断、学校管理员培训、FAQ。
- 安全：渗透测试、依赖与密钥审计、SBOM 归档。

**上线门槛（Definition of Launch-Ready）**：

| 维度 | 标准 |
| --- | --- |
| 功能 | 产品文档 MVP 验收标准全部通过；2–3 所学校可用 |
| 质量 | 崩溃率 < 0.5%；核心能力成功率 ≥ 95%；P95 首 token < 3 s |
| 安全 | 无 P0/P1 未闭环；渗透测试通过；构建可复现且签名 |
| 隐私 | PIA 完成；同意/导出/删除可用；无凭据上云 |
| 合规 | 许可证清单法务签字；备案/等保按结论完成 |
| 运维 | 备份恢复演练通过；回滚演练通过；告警覆盖率 ≥ 90% |
| 支持 | 学校 onboarding 文档、故障分级与响应时限明确 |

---

## 7. 外部依赖与风险

### 7.1 必须先确认的外部依赖

| # | 依赖 | 为什么必须先确认 | 验证方式 | 责任方 |
| --- | --- | --- | --- | --- |
| 1 | 产品范围文档（功能地图/MVP/验收） | 决定 CAP-* 实装范围与优先级 | 能力映射表签字 | 产品 + 架构 |
| 2 | 2–3 所试点学校及书面授权 | 无授权做登录自动化存在合规与封号风险 | 合作备忘录/邮件确认 | BD + 法务 |
| 3 | 各校系统形态：认证协议、教务厂商、验证码、MFA、是否提供 API | 决定 kit 与工作量 | 技术踏勘 + 测试账号 | 架构 + 学校 |
| 4 | 教务/学工厂商是否可合作 | 官方 API 可大幅降低解析与封号风险 | 厂商沟通纪要 | BD |
| 5 | LLM 供应商与合规资质 | 决定模型网关、内容安全、成本 | 合同 + DPA + 测评报告 | 法务 + 后端 |
| 6 | 微信/QQ 开放平台账号（如做登录/通知） | 审核周期与能力范围不可控 | 开放平台资质审核 | 产品 + 法务 |
| 7 | 短信服务商与签名报备 | 手机号登录前置 | 模板审核通过 | 后端 |
| 8 | Windows EV 代码签名证书、Apple Developer 账号 | 安装与自动更新必须签名 | 证书签发 + 公证成功 | 运维 |
| 9 | 域名、ICP 备案、等保测评机构 | 公网服务合规前置 | 备案号/测评合同 | 法务 + 运维 |
| 10 | 对象存储与云资源 | 知识库、附件、日志 | 资源开通与压测 | 运维 |
| 11 | Eigent/Mote 许可结论 | 决定是否可复用任何代码 | 法务书面意见 | 法务 |
| 12 | 设计资源与字体/图标授权 | 避免复制原型素材 | 授权清单 | 设计 + 法务 |

### 7.2 许可证：Eigent 与 Mote 的处理

**事实核对**（基于仓库现状）：

- `NOTICE` 声明：`desktop/` 基于 Eigent（Apache-2.0）修改；`server/` 基于 hughedward/openCreator（Mote）二次开发，**原项目未声明开源许可证，默认保留所有权利**。
- `desktop/LICENSE` 为 Apache-2.0，源文件头部保留 Eigent 版权；但 `desktop/package.json` 的 `license` 字段写的是 `MIT`，与 LICENSE/文件头不一致。新项目不能继承这种不一致。
- `server/package.json` 未声明 `license`；`server/` 下未发现独立 LICENSE。
- `server/campus-mcp` 与 `server/video-mcp` 属于原型自有代码，但同样处于「未确定对外许可」状态。

**Eigent（Apache-2.0）**：

- 允许商用、修改、分发；义务：附许可证、保留版权与 NOTICE、标注修改、不得使用其商标/品牌暗示背书。
- Apache-2.0 含专利授权，对衍生项目有利。
- **建议**：新项目 **clean-room 重写**，不复制 `desktop/` 代码；仅借鉴架构模式（本地回环登录、侧车监管）。如确需复用个别工具函数，必须：单独目录、保留 Apache 头、更新 `THIRD_PARTY_NOTICES`、在 ADR 记录修改点。
- **禁止**：使用「Eigent」名称/Logo/截图/界面素材；复制 `desktop/licenses` 之外的字体、插画、图标（除非单独确认许可）。

**Mote / openCreator（无许可证）**：

- 依《著作权法》与伯尔尼公约，无许可证 = 保留所有权利。**复制、修改、分发、衍生均需书面授权**。
- 三个选项：
  1. **取得书面授权**：明确商用、修改、再分发、子许可、源码交付与终止条款；注意原作者可能已使用第三方素材，需要一并清理。
  2. **完全重写**：真正 clean-room——未接触过 Mote 源码的团队、只基于公开需求与接口文档实现；保留设计记录与人员隔离证据。
  3. **移出 MVP**：本期不做创作工作台；若未来需要，优先采购合规的图片/视频生成 API 或基于 MIT/Apache 项目自建。
- **建议**：选 3，同时并行推进 1（若创作是战略功能）。在授权落地前，`server/` 目录不得进入新仓库，不得被新项目 import、拷贝、改写。
- **注意**：Next.js、React 等框架本身是 MIT，但 Mote 的应用代码、提示词、UI、素材不是；「用了同一个框架」不构成许可。

**新项目的许可治理**：

- 新仓库新建 git 历史，**不导入原型历史、不做 subtree merge**；原型仅作为阅读参考。
- 新项目默认闭源专有（`UNLICENSED`/`LicenseRef-Proprietary`）；`packages/contracts` 与适配器 API 规范可考虑 Apache-2.0 以鼓励学校/厂商对接（需法务确认）。
- 每个源文件统一 SPDX 头；根目录 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`SBOM/`。
- CI 门禁：
  - `pip-licenses` / `pnpm licenses list` / `syft` 生成 SBOM（CycloneDX）。
  - 允许列表：MIT、Apache-2.0、BSD-2/3、ISC、PSF、PostgreSQL；逐案审查：MPL-2.0、LGPL-2.1/3.0；拒绝：GPL、AGPL、SSPL、RSALv2、CC-BY-NC、未知许可。
  - 新增依赖必须走 PR 审批，附许可证与用途。
- **Redis 许可**：Redis 7.4+ 改为 RSALv2/SSPLv1，不符合闭源商用分发预期。使用 **Valkey 8（BSD-3）** 或锁定 **Redis ≤ 7.2.4（BSD-3）**。原型 `docker-compose.yml` 的 `redis:7-alpine` 浮动标签需固定并替换。
- **Electron/Chromium/FFmpeg**：Electron 为 MIT，但内置 Chromium/FFmpeg 有独立通知义务；安装包需附第三方许可页。避免引入 GPL 编解码器；如必须使用 LGPL FFmpeg，动态链接并附源码获取方式。
- **字体/图标**：使用 Noto Sans SC（OFL）、Lucide（ISC）等；不复制原型素材。
- **代码相似度审计**：发布前用 `jscpd`/`pmd-cpd` + 人工抽查对比原型，保留 clean-room 记录；对曾参与原型开发的成员做隔离或书面声明。

### 7.3 技术与运营风险

| 风险 | 影响 | 概率 | 缓解 |
| --- | --- | --- | --- |
| 学校系统改版导致解析失败 | 核心功能不可用 | 高 | fixture 回归、`SCHEMA_CHANGED` 告警、远程降级提示、快速发版 |
| 账号被风控/锁定 | 用户无法登录，投诉 | 中高 | 只读、低频、失败即停、不自动重试密码、提示用户手动处理 |
| 验证码/滑块/MFA 无法自动化 | 登录失败率上升 | 高 | 人工本机页面；不破解；提供「稍后重试/换方式」 |
| 学校禁止自动化访问 | 合规/封禁 | 中 | 书面授权；优先厂商 API；提供手动导入降级 |
| 凭据泄露 | 严重隐私事故 | 中 | 钥匙串、内存会话、日志脱敏、禁遥测、最小权限、审计 |
| 提示词注入（校园页面/通知） | 越权工具调用/信息泄露 | 中 | 不可信数据处理、工具白名单、写操作确认、只读 |
| 跨租户越权 | 数据泄露 | 中 | RLS + 仓储层 + 隔离测试 + 404 策略 |
| LLM 内容合规 | 下架/处罚 | 中 | 境内合规模型、内容审核、备案、零留存、用户协议 |
| UGC/搭子合规（本期已启用） | 审核/实名/举报成本，可能需 ICP 许可证 | 高 | 先审后发 + 敏感词机审 + 人工复审；同校可见；不做实时 IM；单独合规评估 |
| 数据跨境 | 法律风险 | 低中 | 境内存储；境外独立区域；不做跨境传输 |
| Python 打包被杀软误报 | 安装失败 | 中 | 官方运行时、签名、厂商白名单、可选云端编排 |
| Electron 包体/内存 | 留存下降 | 中 | 懒启动、按需加载、性能预算、安装包分架构 |
| 自动更新被劫持 | 供应链攻击 | 低 | 签名清单、TLS、分渠道灰度、回滚 |
| camel-ai 升级破坏兼容 | 开发受阻 | 中 | 锁定版本、`AgentRuntime` 接口隔离、契约测试 |
| 依赖许可证污染 | 无法商用 | 中 | SCA 门禁、SBOM、法务评审、拒绝 GPL/AGPL/SSPL |
| 云厂商锁定 | 迁移成本 | 低中 | S3 兼容、标准 Postgres、容器化 |
| 知识库版权 | 侵权投诉 | 中 | 只收录授权/公开文档、注明出处、下架流程 |
| 品牌/商标冲突 | 无法推广 | 低中 | 商标检索、避免 Eigent/Mote 品牌资产 |

---

## 8. 决策记录（ADR 摘要）

> 正式 ADR 已落地 6 份，见 [ADR 索引](../adr/README.md)；以下为结论与影响摘要，供开工评审。

### ADR-001 桌面端沿用 Electron + React

- **问题**：新项目是否继续使用 Electron + React，还是转 Tauri/原生？
- **选项**：A. Electron + React；B. Tauri 2 + React；C. 原生。
- **结论**：A。团队经验、WebView 一致性、SSO/验证码兼容、Node 侧车管理是决定性因素。
- **影响**：接受包体与内存成本；必须跟随 Electron 安全更新；不复制原型 Electron 代码。

### ADR-002 本地执行 + 云端控制面

- **问题**：校园数据接入与智能体编排放本地还是云端？
- **选项**：A. 全本地；B. 全云端；C. 本地执行 + 云端控制面。
- **结论**：C。凭据与高敏数据留在本地；账号、目录、知识库、模型网关、审计在云端。
- **影响**：需要侧车分发与进程监管；云端不直连校园系统；离线/弱网体验需设计。

### ADR-003 Next.js 仅做管理台

- **问题**：是否沿用原型的 Next.js 服务端作为业务后端？
- **选项**：A. Next.js 全栈；B. Python 控制面 + Next.js 管理台；C. 纯 Python。
- **结论**：B。控制面统一业务真相；管理台只做 BFF/UI。
- **影响**：多一个运行时；需禁止管理台直连 DB；OpenAPI 契约成为团队边界。

### ADR-004 适配器采用「协议族 kit + 学校 profile」

- **问题**：多校园如何避免每校一份代码？
- **选项**：A. 每校一个 fork；B. 通用爬虫 + 大模型解析；C. 协议族 kit + 声明式 profile。
- **结论**：C。可测试、可签名分发、可灰度；大模型解析不可控且泄露风险高。
- **影响**：需要 fixture 体系与 profile 规范；新学校接入仍需技术踏勘。

### ADR-005 凭据永不离开设备

- **问题**：云端是否保存校园凭据以支持多设备/代登录？
- **选项**：A. 云端加密保存；B. 设备本地保存。
- **结论**：B。云端只保存绑定证明（随机 `subject_ref` + 掩码）。
- **影响**：多设备需分别绑定；无法做「云端代查」；隐私与合规风险显著降低。

### ADR-006 不复制原型 server/ 代码

- **问题**：Mote 无许可证，如何处理？
- **选项**：A. 直接复用；B. 取得授权后复用；C. 移除并重写。
- **结论**：C（MVP 移除创作工作台）；B 作为后续并行事项。
- **影响**：MVP 少一个功能域；如业务坚持，需等待授权或独立重写。

---

## 9. 待确认问题（按优先级）

1. **产品**：MVP 是否包含「搭子匹配/活动/UGC」？若包含，是否接受实名、内容审核、举报与相应合规成本？
2. **产品**：是否保留「创作工作台（图片/视频）」？若保留，是否接受等待 Mote 授权或重写？
3. **产品**：首发学校数量与名单？是否接受「仅试点学校可用」的发布策略？
4. **法务**：Eigent Apache-2.0 的复用边界；Mote 授权可行性与时间；「校园搭子」商标检索结论。
5. **法务/合规**：是否需要 ICP 许可证、等保测评、算法备案？目标上线区域是否仅中国大陆？
6. **BD**：试点学校能否提供测试账号与书面授权？是否可对接教务厂商官方 API？
7. **模型**：首选模型供应商、预算、是否允许境外模型、是否要求零留存与内容审核。
8. **运维**：云厂商与区域、是否有现成域名/备案、代码签名证书归属。
9. **设计**：是否提供自有设计系统与素材授权？是否禁止使用原型视觉资产。
10. **数据**：是否要求跨设备同步？若要求，是否接受端到端加密同步（而非云端明文）？

---

## 附录 A：术语

| 术语 | 含义 |
| --- | --- |
| CAP-* | 平台能力编号，产品文档与架构的映射单位 |
| profile | 某学校的声明式接入配置，不含密钥 |
| kit | 某类校园系统的协议实现代码 |
| 绑定 | 设备完成校园认证后，云端记录的证明（不含凭据） |
| 侧车（sidecar） | 由 Electron 主进程监管的本地独立进程 |
| RLS | PostgreSQL Row Level Security |
| 零留存 | 模型网关不保存 prompt/response 正文 |

## 附录 B：原型事实索引（只读参考）

| 事实 | 位置 |
| --- | --- |
| 校园连接器描述硬编码「广东科学技术职业学院」 | `desktop/electron/main/campusConnectors.ts` |
| 校园账号由连接器持有，密码/Cookie/完整学号不经过 app | `desktop/electron/main/campusAccount.ts` |
| 连接器为 Node MCP stdio，工具名 `jw_*`/`xg_*`/`portal_*` | `server/campus-mcp/server.mjs` |
| 统一认证/教务/学工/网办大厅域名硬编码为 gdit | `server/campus-mcp/portal.mjs`、`server/campus-mcp/server.mjs`、`server/campus-mcp/xg.mjs` |
| 凭据本地加密：Windows DPAPI、macOS Keychain（未覆盖 Linux） | `server/campus-mcp/secrets.mjs` |
| Python 后端本地回环 + 能力令牌 + SSE | `desktop/backend/main.py`、`desktop/backend/app/controller/run_controller.py` |
| 业务服务 FastAPI + SQLModel + Celery + Postgres/Redis | `desktop/server/` |
| 设备令牌 `bqd_`、设备绑定与配对 | `desktop/server/app/domains/user/api/campus_login_controller.py`、`server/src/lib/agent/devices.ts` |
| Next.js 服务端为文件型 JSON 存储、按 Key 哈希隔离 | `server/src/lib/identity.ts`、`server/src/lib/store.ts`、`server/src/lib/json-store.ts` |
| 许可证声明：desktop 为 Apache-2.0 衍生，server 基于无许可证的 Mote | `NOTICE`、`desktop/LICENSE` |
