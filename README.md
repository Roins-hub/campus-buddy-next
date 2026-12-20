# 校园搭子（Campus Buddy）

面向全国高校的校园生活桌面应用。首版价值主张：**助手做入口，搭子做差异**。

- **AI 助手最小切片**：学校选择 → 校园统一认证绑定 → 校历/课表/成绩/考试（只读）→ 校内制度检索（带引用）→ 对话问答。
- **搭子广场最小切片**：同校发布 → 先审后发 → 浏览/筛选 → 申请/同意 → 站内通知 → 举报与处置。
- **多校园**：学校是租户；新增学校以「协议族 kit + 学校 profile」接入，不 fork 客户端。

> **当前状态**：P1-A（账号与校园闭环）、**P1-B（助手闭环）**、**P1-C（搭子与审核）**、**P1-D（隐私中心与管理台）**、**P1-E1（管理台内容配置）**、**P1-E 发布硬化（可自动化部分）**、**P1-F 管理端角色与双人复核**、**P1-G 用户自建学校与自助适配器配置** 与 **P1-H 自助适配器连接自测与配置完善** 已完成：控制面新增 **管理员账号与会话**（platform_admin / school_admin、PBKDF2 密码哈希、会话令牌仅存 sha256、破窗令牌 `CAMPUS_CP_ADMIN_TOKEN` 仅 local/dev/test 兼容）、**学校范围隔离**（school_admin 仅本校学校/校历/知识库/审核策略/审核队列/审计）、**双人复核**（学校状态变更与桌面发布回滚由另一名 platform_admin 通过后执行，DB 会话直调返回 409 `APPROVAL_REQUIRED`）、**审计关键词 `q` 检索**（列表与 CSV）与 `admin_bootstrap` 建号 CLI；管理台 `apps/console` 支持管理员账号密码与破窗令牌双登录，新增「双人复核」「管理员」页签（仅 platform_admin 可见）、角色徽标、退出撤销会话与审计关键词检索；桌面端无改动，新增 `integration-admin-roles.test.ts` 覆盖角色范围、双人复核执行/驳回、发布回滚复核、审计 `q` 与停用/退出；**P1-G 用户自建学校与自助适配器配置**：用户可在桌面端自由添加自己的学校（不依赖平台预置），提交即生效进入公共目录（`source=user`，含查重/配额/封禁校验/审计），创建者自动成为维护者并获得绑定本校的 `school_admin` 控制台账号（初始密码仅返回一次）；可选自助填写简化适配器配置（仅 https 公网域名，自动派生 egressAllowlist 并生成只读连接器 profile，`YYYY.MM.N` 版本递增），未配置时回退 ICS/CSV 手工导入、知识库与助手；桌面端按所选学校动态写入 profile 并重启连接器（`example-univ` 保持默认 fixture 兼容）；**P1-H 自助适配器连接自测与配置完善**：控制面新增不落库的 `POST /schools/adapter/preview` 预览 profile，本机连接器新增只读诊断工具 `adapter_diagnose`（检查 profile/字段完整性、登录页是否检测到登录表单及验证码/二次验证提示、课表/成绩/考试路径可达性、校历配置与只读安全设置，不登录、不提交凭据、不返回页面原文），桌面端添加学校表单新增“测试配置并诊断连接”按钮与内联诊断报告（`campus:school:diagnoseAdapter`，使用独立临时连接器不打断当前绑定），已保存的自建学校卡片可随时“诊断适配器”复测，并补全高级配置默认路径/字段映射/能力/白名单说明；**P1-I 桌面端适配器编辑、协议族可配置与体验完善**：桌面端新增 `campus:school:mine`/`getAdapter`/`updateAdapter`，维护者可在学校选择页“编辑适配器”预填并保存已保存自建学校的配置（先测后存、草稿诊断）；自助适配器新增协议族 `kit` 选择（`jwglxt_v9` HTML 页面 / `jwglxt_v9_json` JSON 接口）与可校验的 `fieldMap`/`termEncoding` 覆盖项（服务端与默认值合并写入 profile，连接器实际按映射解析并按学期编码拼接 `xnm`/`xqm` 参数）；课表/成绩/考试展示补齐排序、按周分组、概览统计与最近考试提示；主进程新增桌面通知轮询（基线防补弹、开关与点击跳转 `campus:notify:open`）与更新安装包流式下载 sha256 复核/限定目录启动安装（`campus:update:download`/`install`）；Windows 打包产出未签名预览安装包与便携版。CI 覆盖契约、控制面 99 项 pytest、管理台 typecheck/build、桌面端 98 项 vitest 与八组真实集成（三端闭环、助手、广场审核、隐私管理台、管理台内容配置、用户自建学校、发布硬化、管理端角色与双人复核）。所有联调仍基于虚构 `example-univ` + 匿名化 fixture + mock 模型，**不访问真实学校系统与外部模型**。下一步：真实学校授权与真实模型接入、真实证书签名/侧车分发、异步导出队列与定时清理任务。详见 [P1-A 计划](docs/handover/P1-A-PLAN.md)、[P1-B 计划](docs/handover/P1-B-PLAN.md)、[P1-C 计划](docs/handover/P1-C-PLAN.md)、[P1-D 计划](docs/handover/P1-D-PLAN.md)、[P1-E1 计划](docs/handover/P1-E1-PLAN.md)、[P1-E2 计划](docs/handover/P1-E2-PLAN.md)、[P1-F 计划](docs/handover/P1-F-PLAN.md)、[P1-G 计划](docs/handover/P1-G-PLAN.md)、[P1-H 计划](docs/handover/P1-H-PLAN.md)、[P1-I 计划](docs/handover/P1-I-PLAN.md) 与 [docs/pilot/README.md](docs/pilot/README.md)。

## 架构定位

```
┌────────────────────────────────────────────────────┐
│ apps/desktop（Electron 45 + React 19 + Vite 8）    │
│ 界面外壳、窗口、IPC、助手页；按需拉起本地侧车      │
│ 主进程持有已绑定连接器会话 + 本机 toolBridge       │
└──────────┬────────────────────────┬────────────────┘
           │ HTTP / SSE             │ HTTPS
┌──────────▼─────────────┐   ┌──────▼─────────────────────────────┐
│ apps/agent-runtime     │   │ services/control-plane             │
│ Python 3.12 + FastAPI  │   │ Python 3.12 + FastAPI              │
│ 本地智能体运行时       │   │ 账号/学校/绑定证明/知识库/         │
│ 单 Agent 工具循环+SSE  │   │ 模型网关/搭子广场/审核/隐私/管理台  │
│ （camel-ai 预留依赖）  │   │ PostgreSQL 15 · Valkey · 对象存储  │
└──────────┬─────────────┘   └────────────────────────────────────┘
           │ 只读工具：桌面 toolBridge（复用连接器会话）或 MCP stdio
┌──────────▼─────────────┐
│ apps/campus-connector  │
│ Python 3.12 + MCP stdio│
│ 校园适配器（只读）     │
└──────────┬─────────────┘
           │ 出站域名白名单 HTTPS
      各校校园系统（只读）
```

设计约定：

- **契约先行**：`packages/contracts` 是三端唯一契约源（OpenAPI、工具描述符、能力目录、学校 profile、适配器 manifest、错误码、IPC）。接口变更先改契约，再改实现；契约漂移让 CI 失败。
- **本地执行 + 云端控制面**：智能体与校园连接器跑在本机；云端只做账号、学校目录、知识库、模型网关、搭子广场与审核等。
- **校园凭据永不上云**：密码进 OS 钥匙串，Cookie 只在内存；云端只保存随机 `subject_ref` + 掩码账号。
- **只读校园**：不做选课、评教、请假提交、缴费等写操作；需要办理时给官方入口。
- **clean-room**：不复制 Mote（openCreator）/ Eigent 的代码、提示词、UI 素材、字体或截图。

## 目录结构

```
.
├── apps/
│   ├── desktop/            # Electron + React 19 + TypeScript + Vite + Tailwind CSS 4（助手页、广场、通知、隐私中心、toolBridge、IPC）
│   ├── console/            # Next.js 16 最小管理台（审核队列/举报处置/申诉处置/学校管理/审计日志/校历/知识库/审核策略/发布管理/双人复核/管理员 + BFF，httpOnly Cookie 注入管理员令牌，支持账号密码与破窗令牌双登录）
│   ├── agent-runtime/      # Python 3.12 + FastAPI（/v1/runs SSE、单 Agent 工具循环、控制面客户端）
│   └── campus-connector/   # Python 3.12 + MCP stdio（7 个只读契约工具，fixture 基线）
├── services/
│   └── control-plane/      # Python 3.12 + FastAPI + docker compose（身份/学校/绑定/知识库/AI 网关/搭子广场/审核/隐私/管理台/审计）
├── packages/
│   └── contracts/          # 契约真相源：OpenAPI 0.7.0（控制面 + agent-runtime）/ 工具描述符 / 能力目录 / profile / adapter / 错误码 / IPC / 校验与漂移检查脚本
├── docs/
│   ├── architecture/       # 总体架构
│   ├── adr/                # 架构决策记录（23 份 + 索引）
│   ├── product/           # 产品范围文档、MVP 能力映射
│   ├── pilot/             # 试点准备：启动清单、学校接入 runbook、fixture 指南
│   ├── legal/             # 隐私政策与用户协议草案（上线前法务定稿）
│   ├── ops/               # 发布/回滚/备份恢复/事故演练运维手册与告警规则示例
│   └── handover/           # 交接文档、接手核对清单、P1-A / P1-B / P1-C / P1-D / P1-E1 / P1-E2 / P1-F / P1-G / P1-H / P1-I 计划
├── scripts/                # 契约/文档/许可门禁等仓库级脚本
└── .github/workflows/      # CI
```

## 文档索引

| 文档 | 说明 |
| --- | --- |
| [产品范围文档](docs/product/campus-buddy-product-scope-v1.md) | 11 个页面、10 项功能、60+ 条验收条件（v1.0 基线） |
| [MVP 能力映射与开工清单](docs/product/mvp-capability-map.md) | 29 个 `F-*` → `CAP-*`，P1-A–P1-E，三角色任务与 DoD |
| [总体架构](docs/architecture/ARCHITECTURE.md) | 技术选型、多校园、隐私边界、模块边界、契约、里程碑、许可 |
| [ADR 索引](docs/adr/README.md) | 23 份架构决策记录（含 ADR-0008 P1-B 模型网关与知识库检索、ADR-0009 P1-C 搭子与审核、ADR-0010 P1-D 隐私中心与管理台、ADR-0011 P1-E1 管理台内容配置、ADR-0012 P1-E 发布硬化、ADR-0013 管理端角色与双人复核、ADR-0014 用户自建学校与自助适配器配置、ADR-0015 自助适配器诊断、ADR-0016 适配器可配置协议族与在线编辑、ADR-0017 桌面端体验与更新安装、ADR-0018 界面对齐原项目设计系统与动效、ADR-0019 真实登录/BYOK/管理台适配器编辑、ADR-0020 桌面端全局布局重构、ADR-0021 桌面端服务与连接配置、ADR-0022 邮件通道与账号安全、ADR-0023 安装包内置 Python 侧车） |
| [契约包说明](packages/contracts/README.md) | 契约来源、变更规则与校验命令 |
| [交接文档](docs/handover/HANDOVER.md) | 背景、现状、风险、下一步 |
| [试点准备](docs/pilot/README.md) | 试点启动清单、学校接入 runbook、匿名化 fixture 指南、profile 模板与校验脚本、桌面打包与签名配置 |
| [接手核对清单](docs/handover/TAKEOVER-CHECKLIST.md) | 收件/验仓/复跑验证结果、路径与契约差异 |
| [P1-A 详细计划](docs/handover/P1-A-PLAN.md) | 账号与校园闭环的目标、范围、任务拆分、契约补充与验收 |
| [P1-B 详细计划](docs/handover/P1-B-PLAN.md) | 助手闭环的目标、方案决策、B0–B5 交付、05-A1～A9 验收对照与后续 |
| [P1-C 详细计划](docs/handover/P1-C-PLAN.md) | 搭子与审核的目标、四项拍板、C0–C4 交付、06-A1～A10 / 08-A1～A5 验收对照与后续 |
| [P1-D 详细计划](docs/handover/P1-D-PLAN.md) | 隐私中心与管理台的目标、四项拍板、D0–D4 交付、09-A1/A3/A5 与 10-A1/A5 验收对照与后续 |
| [P1-E1 详细计划](docs/handover/P1-E1-PLAN.md) | 管理台内容配置补全（10-A2/A3/A4）：校历与学期、学校知识库上传、审核策略的契约/控制面/管理台/桌面端/集成验收对照 |
| [P1-E2 详细计划](docs/handover/P1-E2-PLAN.md) | 发布硬化（可自动化部分）：发布通道 stable/beta 灰度与回滚、Ed25519 签名清单、管理台发布管理、可观测性与法务/运维文档 |
| [P1-F 详细计划](docs/handover/P1-F-PLAN.md) | 管理端角色（platform_admin/school_admin）与会话登录、学校范围隔离、高风险操作双人复核（学校状态变更/发布回滚）、审计关键词检索与 `admin_bootstrap` 建号 CLI |
| [P1-G 详细计划](docs/handover/P1-G-PLAN.md) | 用户自建学校（提交即生效、自动维护者与 `school_admin` 控制台账号、查重/配额/审计）与自助适配器配置（https 公网域名校验、自动生成只读 profile、桌面端按校动态配置连接器） |
| [P1-H 详细计划](docs/handover/P1-H-PLAN.md) | 自助适配器连接自测与诊断：控制面不落库 profile 预览、连接器只读诊断 `adapter_diagnose`、桌面端添加表单测试按钮与已保存学校复测、高级配置说明 |
| [P1-I 详细计划](docs/handover/P1-I-PLAN.md) | 桌面端编辑已保存适配器、协议族 kit（HTML/JSON）与字段映射/学期编码可视化配置、课表/成绩/考试展示打磨、桌面通知与更新下载校验安装、Windows 预览打包 |
| [发布运维手册](docs/ops/RELEASE-RUNBOOK.md) | 签名与发布预检、签名清单生成与发布、灰度/回滚、`/readyz` `/metrics` 告警、备份恢复与事故演练 |
| [隐私政策草案](docs/legal/PRIVACY-POLICY.md) / [用户协议草案](docs/legal/USER-AGREEMENT.md) | 与当前实现一致的法务文本草案（上线前需法务定稿） |
| [管理台说明](apps/console/README.md) | 最小管理台：审核队列/举报处置/申诉处置/学校管理/审计日志/校历/知识库/审核策略/发布管理/双人复核/管理员、BFF Cookie 认证与安全边界 |

## 环境要求

| 用途 | 版本 |
| --- | --- |
| 桌面端 | Node.js 22 LTS（`package.json` engines：`>=22.12 <23`）、npm 10+ |
| Python 项目 | Python 3.12（三个项目 `requires-python = ">=3.12,<3.13"`）+ uv |
| 契约校验 | Python 3.12 + `packages/contracts/requirements-dev.txt` |
| 控制面本地依赖（可选） | Docker Desktop；`/healthz` 不依赖 PostgreSQL / Valkey / MinIO |
| Git | 含 `git fsck` |

## Windows 启动与验证（PowerShell 7）

以下命令默认在仓库根目录执行；每个服务使用独立终端窗口。

### 1. 桌面端（`apps/desktop`）

```powershell
cd apps\desktop
npm install
npm run typecheck
npm test               # vitest：IPC zod/处理器全链路/绑定页安全/导入解析/助手链路与事件归约/广场模型与 mock 社区/隐私模型与隐私通道/校历计算/发布硬化更新校验与签名脚本（73 项）
npm run build          # 产物输出到 apps/desktop/out/
npm run dev            # 启动 Vite + Electron 开发窗口（默认 mock；真实模式见 apps/desktop/README.md）
npm run package:dir    # 生成未打包目录 release/win-unpacked/（需先具备 Electron 运行时，见 README）
npm run package:win    # 生成 Windows 预览包（未签名，仅本地/CI 预览）
npm run package:win:release   # 正式发布用：打包后执行 release-preflight 校验签名环境变量与产物（见 docs/ops/RELEASE-RUNBOOK.md）
npm run release:manifest      # 生成 Ed25519 签名更新清单 JSON（CAMPUS_RELEASE_SIGNING_KEY 来自环境变量）
```

### 2. 本地智能体运行时（`apps/agent-runtime`，127.0.0.1:8765）

```powershell
cd apps\agent-runtime
uv sync
$env:CAMPUS_AGENT_CONTROL_PLANE_URL = "http://127.0.0.1:8000"
uv run python -m campus_buddy_agent_runtime      # 或：uv run campus-agent-runtime（桌面 real 模式会按需自动拉起，无需手动启动）
# 另开一个窗口：
curl.exe http://127.0.0.1:8765/healthz
```

运行时接口与配置见 [apps/agent-runtime/README.md](apps/agent-runtime/README.md)：`POST /v1/runs`、`GET /v1/runs/{run_id}/events`（SSE）、`POST /v1/runs/{run_id}/cancel`；桌面 real 模式通过本机回环 toolBridge 复用已绑定连接器会话，独立运行时可用 `CAMPUS_AGENT_CONNECTOR_COMMAND` 直连 MCP 连接器。

### 3. 校园连接器（`apps/campus-connector`，MCP stdio，无固定端口）

```powershell
cd apps\campus-connector
uv sync
uv run python scripts\mcp_smoke.py    # MCP 冒烟：initialize → tools/list → tools/call → 契约校验
uv run python -m campus_connector     # 手动挂 MCP stdio（阻塞等待 JSON-RPC 属预期）
```

### 4. 云端控制面（`services/control-plane`，127.0.0.1:8000）

```powershell
cd services\control-plane
Copy-Item .env.example .env
uv sync

# 方式 A（无 Docker，本地 SQLite 开发最快）：
$env:CAMPUS_CP_DATABASE_URL = "sqlite:///./campus-dev.db"
uv run python -m app.seed            # 建表并写入虚构示例学校 example-univ

# 方式 B（PostgreSQL）：docker compose up -d
#   uv run alembic upgrade head
#   uv run python -m app.seed

uv run uvicorn app.main:app --reload --port 8000
# 另开一个窗口：
curl.exe http://127.0.0.1:8000/healthz
```

`/healthz` 不依赖数据库；控制面接口与配置说明见 [services/control-plane/README.md](services/control-plane/README.md)。

注销到期清理（默认注销满 30 天后硬删云端残留，可重复执行；`--dry-run` 仅预览）：

```powershell
uv run python -m app.privacy_purge --dry-run
uv run python -m app.privacy_purge            # 生产环境需配置定时任务每日执行
```

### 4.1 管理台（`apps/console`，127.0.0.1:3100）

```powershell
# 控制面需在 local/dev/test 环境并配置破窗令牌（首次引导建管理员账号 / 应急直通）：
#   $env:CAMPUS_CP_ADMIN_TOKEN = "local-admin-token-change-me"
# 首次建管理员账号（也可在管理台用破窗令牌登录后在「管理员」页签创建）：
#   uv run python -m app.admin_bootstrap --username platform.admin --password '<至少 8 位>' --display-name 平台管理员
cd apps\console
npm install
$env:CAMPUS_CONSOLE_CONTROL_PLANE_URL = "http://127.0.0.1:18000"   # 默认值
npm run typecheck
npm run build
npm run dev            # http://127.0.0.1:3100：管理员账号密码登录，或切换「破窗令牌」用 CAMPUS_CP_ADMIN_TOKEN 登录
```

管理台包含审核队列（筛选 + 批量处置）、举报处置、申诉处置，P1-D 的学校管理（列表/新建/编辑/停用启用、profile 版本与能力可见）和审计日志（按操作人/动作/学校/时间/关键词 `q` 检索 + 脱敏 CSV 导出），P1-E1 的「校历」「知识库」「审核策略」页签，P1-E 的「发布管理」页签（仅 platform_admin 可见），以及 P1-F 的「双人复核」与「管理员」页签（仅 platform_admin 可见）；`school_admin` 仅可访问本校数据，高风险操作（学校状态变更、发布回滚）由 DB 管理员会话提交复核申请、另一名 platform_admin 通过后执行。管理员令牌保存在服务端 httpOnly Cookie 中，BFF 仅代理白名单内的 Admin API（含 PUT/DELETE）并透传 CSV。详见 [apps/console/README.md](apps/console/README.md)。

### 5. 契约校验（`packages/contracts`）

```powershell
cd packages\contracts
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python scripts\validate_contracts.py        # schema/示例/OpenAPI（控制面 + agent-runtime）合法性检查
python scripts\check_contract_refs.py       # 能力目录 ↔ OpenAPI ↔ 工具 ↔ IPC ↔ 错误码 ↔ 功能映射
```

### 6. Lint / 测试 / 许可门禁（仓库根目录）

```powershell
python scripts\check_doc_links.py
node scripts\check_npm_licenses.mjs apps\desktop
node scripts\check_npm_licenses.mjs apps\console

cd apps\agent-runtime
uv run ruff check .
uv run pytest -q
cd ..\campus-connector
uv run ruff check .
uv run pytest -q
cd ..\..\services\control-plane
uv run ruff check .
uv run pytest -q
cd ..\..

uv run --project apps/agent-runtime python scripts\check_licenses.py
uv run --project apps/campus-connector python scripts\check_licenses.py
uv run --project services/control-plane python scripts\check_licenses.py
```

## 端口约定

| 服务 | 端口 |
| --- | --- |
| control-plane | 8000 |
| console（Next.js 管理台） | 3100 |
| agent-runtime | 8765 |
| PostgreSQL | 5432 |
| Valkey | 6379 |
| MinIO API / Console | 9000 / 9001 |
| Vite dev server | 5173 |
| campus-connector | 无（stdio；绑定页使用临时回环端口） |

## CI（`.github/workflows/ci.yml`）

| Job | 内容 |
| --- | --- |
| `contracts` | `validate_contracts.py`、`check_contract_refs.py`、`check_doc_links.py` |
| `desktop` | Node 22：`npm ci`、`npm run typecheck`、`npm test`、`npm run build` |
| `console` | Node 22：`apps/console` `npm ci`、`npm run typecheck`、`npm run build` |
| `integration` | Node 22 + uv（Python 3.12）：真实控制面（SQLite + seed 学校与知识库 + mock 模型 + 管理端破窗令牌）+ 真实连接器（fixture）+ 真实 agent-runtime（测试内 supervisor 拉起）+ 桌面端真实客户端/工具桥/事件归约 `npm run test:integration`（三端闭环 + 助手 05-A1～A9 + 广场与审核 06-A1～A10 / 08-A1～A5 + 隐私与管理台 09-A1/A3/A5、10-A1/A5 + 内容配置 10-A2/A3/A4 + 发布硬化：发布/灰度/回滚/签名校验/审计/监控端点 + 管理端角色/双人复核/审计关键词） |
| `python`（矩阵） | 三个 Python 项目：`uv sync`、`ruff check`、`pytest` |
| `sca-sbom` | 三个 Python 环境许可门禁、桌面端 + 管理台 npm 许可门禁、生成 CycloneDX SBOM 并上传 artifact |
| `package-windows` | Windows runner：`npm ci` + `npm run package:win`（未签名预览包：NSIS 安装包 + 便携版），上传 artifact |

## 开发约定

- **契约先行**：改接口先改 `packages/contracts`，跑 `validate_contracts.py` 与 `check_contract_refs.py`，再改实现。
- **架构变更先写 ADR**：问题、选项、结论、影响、验证，放入 `docs/adr/`。
- **凭据不上云**：不在对话中向用户索要密码/验证码；不把 L2/L3 数据写进云端日志；云端只存随机 `subject_ref` + 掩码账号。
- **校园只读**：不做选课/评教/请假提交/缴费等写操作。
- **许可门禁**：拒绝 GPL/AGPL/SSPL/RSALv2；新增依赖须过 `scripts/check_licenses.py` 与 `scripts/check_npm_licenses.mjs`（MPL-2.0 / LGPL-3.0-only / LGPL-3.0-or-later（Next.js 可选 sharp/libvips，管理台未使用 next/image）/ CC-BY-4.0 目前列为逐案审查提示，见 `scripts/license_policy.json`）。
- 提交信息使用 Conventional Commits；代码注释使用中文；不提交真实校园账号、Cookie、Token。

## 当前状态

| 项 | 状态 |
| --- | --- |
| 远程仓库 | `https://github.com/Roins-hub/campus-buddy-next`（public），`main` 已开启分支保护（要求 PR、禁 force push/删除） |
| 契约与文档 | 完整契约包（控制面 OpenAPI 0.10.0 + `agent-runtime.v1.yaml` + `check_contract_refs.py`）、23 份 ADR（含 ADR-0009 P1-C、ADR-0010 P1-D、ADR-0011 P1-E1、ADR-0012 P1-E 发布硬化、ADR-0013 管理端角色与双人复核、ADR-0014 用户自建学校与自助适配器配置、ADR-0015 自助适配器诊断、ADR-0016 适配器可配置协议族与在线编辑、ADR-0017 桌面端体验与更新安装、ADR-0018 界面对齐原项目设计系统与动效、ADR-0019 真实登录/BYOK/管理台适配器编辑、ADR-0020 桌面端全局布局重构、ADR-0021 桌面端服务与连接配置、ADR-0022 邮件通道与账号安全、ADR-0023 安装包内置 Python 侧车）、架构/产品/MVP 映射/交接文档/P1-A、P1-B、P1-C、P1-D、P1-E1、P1-E2、P1-F、P1-G、P1-H、P1-I 计划、发布运维手册与法务草案已入仓；`validate_contracts.py`（22 项）、`check_contract_refs.py`（277 项）与文档链接检查全部通过 |
| CI | 契约校验、桌面端 typecheck/test/build、管理台 typecheck/build、Python lint/test、真实端到端集成（含助手 05-A1～A9、广场与审核 06-A1～A10 / 08-A1～A5、隐私与管理台 09-A1/A3/A5、10-A1/A5、内容配置 10-A2/A3/A4、用户自建学校与自助适配器、发布硬化、管理端角色与双人复核）、SCA 许可门禁（Python×3 + desktop + console）、SBOM、Windows 预览包 |
| 业务实现 | **P1-A + P1-B + P1-C + P1-D + P1-E1 + P1-E 发布硬化（可自动化部分）+ P1-F 管理端角色与双人复核 + P1-G 用户自建学校与自助适配器配置 + P1-H 自助适配器连接自测与配置完善完成**：`services/control-plane`（设备优先账号、邮箱验证码、学校目录、绑定证明、同意记录、知识库 BM25、AI 网关、搭子广场/报名/机审/审核队列/举报/申诉/通知/审计/管理端令牌 + P1-D 隐私导出/下载/限流/过期、注销立即匿名化与不可登录、30 天硬删 CLI、学校管理/停用启用、审计检索与脱敏 CSV 导出 + P1-E1 校历与学期、知识库 txt/md/csv/pdf 上传/切片/删除、审核策略先发后审/学校敏感词/发布上限 + P1-E 桌面发布通道（stable/beta、灰度、回滚、Ed25519 签名清单校验元数据）、`/readyz` 与 Prometheus `/metrics` + P1-F 管理员账号与会话（platform_admin/school_admin、PBKDF2 密码、会话令牌仅存 sha256、破窗令牌兼容）、学校范围隔离、高风险操作双人复核（学校状态变更/发布回滚，409 `APPROVAL_REQUIRED`）、审计关键词 `q` 检索、`admin_bootstrap` 建号 CLI + **P1-G 用户自建学校（提交即生效、source=user、查重/配额/封禁/审计、自动维护者与 school_admin 账号）与自助适配器配置（https 公网域名校验、自动派生 egressAllowlist、生成只读 profile、仅维护者可更新）与 **P1-H 不落库适配器预览 `POST /schools/adapter/preview`（占位学校标识/预览版本/空校历，复用同一套校验）** + P1-N SMTP 邮件通道（验证码/通知/密码重置）、绑定邮箱密文与通知邮件 outbox 后台投递、管理员邮箱找回密码与 TOTP 两步验证、验证码/设备注册/管理员登录滑动窗口限流，113 项测试，迁移 `0009`）；`apps/console`（Next.js 16 最小管理台：管理员账号密码/破窗令牌双登录、身份与角色徽标、审核队列与批量处置、举报处置、申诉处置、学校管理（含平台预置/用户自建来源标识与 P1-J 适配器配置编辑：authMode/kit/URL/路径/字段映射/学期编码、profile 版本与能力刷新）、审计日志关键词检索与 CSV 导出 + 校历/知识库/审核策略/发布管理页签 + 双人复核与管理员页签（仅 platform_admin） + 白名单 BFF）；`apps/agent-runtime`（`/v1/runs` SSE、单 Agent 工具循环、toolBridge/MCP 双工具来源、知识库检索与引用、取消/会话隔离/脱敏 + **P1-J BYOK 自定义模型直连（`byokModel` 每次运行传入，OpenAI 兼容 `/chat/completions` SSE/JSON 与工具调用转换，API Key 不进事件/日志）**，37 项测试）；`apps/campus-connector`（profile 校验、出站白名单、限速、回环绑定页、钥匙串/内存 Cookie、CAS + 教务密码 `jw_password` 分支登录与正方 v9 RSA 公钥识别加密、验证码/MFA 挂起与失败一次即停、会话失效时钥匙串单次静默重登、正方 v9 只读解析（data-* 属性 / 真实表头列映射 / JSON POST 表单与 GET 回退）、**P1-H 只读连接诊断 `adapter_diagnose`（登录页表单/验证码/二次验证检测、三条教务路径可达性、校历与只读安全检查，不登录/不提交凭据/不返回页面原文，不加入助手工具白名单）**，67 项测试 + MCP 冒烟）；`apps/desktop`（登录、选校、添加我的学校（含可选自助适配器配置、P1-I 已保存学校适配器在线编辑/kit/字段映射/学期编码、一次性维护者凭据展示、高级配置默认值说明、“测试配置并诊断连接”按钮与内联诊断报告）、已保存自建学校“诊断适配器”复测、按校动态写入 profile 并重启连接器、绑定、今天/课表/成绩/考试、ICS/CSV 导入、我的（含 **P1-J BYOK 自定义模型设置**：启用开关、常用预设、自定义 Base URL/模型/API Key 本机安全存储、测试连接与模型列表、清除 Key）、助手（BYOK 徽标）、广场、通知、隐私中心与绑定前隐私摘要主动同意门禁、控制面校历优先计算周次与刷新校历、发布提示兼容先发后审、`campus:update:check` 校验签名清单并提示可用更新/回滚、检查更新入口、`release-manifest.mjs` 签名清单脚本与 `release-preflight.mjs` 发布预检；mock/real 双后端；P1-K 桌面端全局布局重构（全幅无边框双栏壳层、移除主区顶部横栏与原生菜单栏、反色 hero 与大留白无边框软面板、去虚线空态框与微标签，ADR-0020）、P1-M 桌面端服务与连接配置（「我的 → 服务与连接」运行模式/控制面地址/测试连接/保存重启、支持反向代理路径前缀、广场离线演示提示与配置入口、真实服务不可达切回离线出口、真实模式启动单飞与设备账号快速重新登录，ADR-0021）、P1-P 安装包内置 Python 侧车（PyInstaller 构建连接器与 agent-runtime、`extraResources` 随包分发、侧车优先于源码 venv/uv，ADR-0023）；118 项单测 + 八组真实集成测试；`electron-builder` 打包配置 + mac/linux 目标占位）；`docs/pilot/` 试点材料、`docs/legal/` 与 `docs/ops/`；真实证书/公证/备案等外部依赖见运维手册 |
