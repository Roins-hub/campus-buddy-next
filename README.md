# 校园搭子（Campus Buddy）

面向全国高校的校园生活桌面应用。首版价值主张：**助手做入口，搭子做差异**。

- **AI 助手最小切片**：学校选择 → 校园统一认证绑定 → 校历/课表/成绩/考试（只读）→ 校内制度检索（带引用）→ 对话问答。
- **搭子广场最小切片**：同校发布 → 先审后发 → 浏览/筛选 → 申请/同意 → 站内通知 → 举报与处置。
- **多校园**：学校是租户；新增学校以「协议族 kit + 学校 profile」接入，不 fork 客户端。

> **当前状态**：P1-A（账号与校园闭环）M0–M4 已完成，并完成试点准备的可交付部分：`docs/pilot/`（试点启动清单、学校接入 runbook、匿名化 fixture 指南）、学校 profile 模板与校验脚本、桌面端 `electron-builder` 打包配置（Windows NSIS 安装包 + 便携版预览包，CI `package-windows` 验证）。所有联调仍基于虚构 `example-univ` + 匿名化 fixture，**不访问真实学校系统**。下一步：真实学校书面授权/测试账号、按真实页面扩展 kit/fixture、正式代码签名证书与 SmartScreen 验证、连接器 Python 侧车打包。详见 [docs/pilot/README.md](docs/pilot/README.md) 与 [P1-A 详细计划](docs/handover/P1-A-PLAN.md)。`apps/agent-runtime` 仍为占位。

## 架构定位

```
┌────────────────────────────────────────────────────┐
│ apps/desktop（Electron 45 + React 19 + Vite 8）    │
│ 界面外壳、窗口、IPC；监管本地侧车（规划中）        │
└──────────┬────────────────────────┬────────────────┘
           │ HTTP / SSE             │ HTTPS
┌──────────▼─────────────┐   ┌──────▼─────────────────────────────┐
│ apps/agent-runtime     │   │ services/control-plane             │
│ Python 3.12 + FastAPI  │   │ Python 3.12 + FastAPI              │
│ 本地智能体编排         │   │ 账号/学校/绑定证明/知识库/         │
│ （camel-ai，规划中）   │   │ 模型网关/搭子广场/审核/审计        │
└──────────┬─────────────┘   │ PostgreSQL 15 · Valkey · 对象存储  │
           │ MCP stdio       └────────────────────────────────────┘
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
│   ├── desktop/            # Electron + React 19 + TypeScript + Vite + Tailwind CSS 4
│   ├── agent-runtime/      # Python 3.12 + FastAPI（camel-ai 规划中）
│   └── campus-connector/   # Python 3.12 + MCP stdio（契约 7 个工具的占位实现）
├── services/
│   └── control-plane/      # Python 3.12 + FastAPI + docker compose（Postgres / Valkey / MinIO）
├── packages/
│   └── contracts/          # 契约真相源：OpenAPI / 工具描述符 / 能力目录 / profile / adapter / 错误码 / IPC / 校验与漂移检查脚本
├── docs/
│   ├── architecture/       # 总体架构
│   ├── adr/                # 架构决策记录（6 份 + 索引）
│   ├── product/           # 产品范围文档、MVP 能力映射
│   ├── pilot/             # 试点准备：启动清单、学校接入 runbook、fixture 指南
│   └── handover/           # 交接文档、接手核对清单、P1-A 计划
├── scripts/                # 契约/文档/许可门禁等仓库级脚本
└── .github/workflows/      # CI
```

## 文档索引

| 文档 | 说明 |
| --- | --- |
| [产品范围文档](docs/product/campus-buddy-product-scope-v1.md) | 11 个页面、10 项功能、60+ 条验收条件（v1.0 基线） |
| [MVP 能力映射与开工清单](docs/product/mvp-capability-map.md) | 29 个 `F-*` → `CAP-*`，P1-A–P1-E，三角色任务与 DoD |
| [总体架构](docs/architecture/ARCHITECTURE.md) | 技术选型、多校园、隐私边界、模块边界、契约、里程碑、许可 |
| [ADR 索引](docs/adr/README.md) | 6 份架构决策记录 |
| [契约包说明](packages/contracts/README.md) | 契约来源、变更规则与校验命令 |
| [交接文档](docs/handover/HANDOVER.md) | 背景、现状、风险、下一步 |
| [试点准备](docs/pilot/README.md) | 试点启动清单、学校接入 runbook、匿名化 fixture 指南、profile 模板与校验脚本、桌面打包与签名配置 |
| [接手核对清单](docs/handover/TAKEOVER-CHECKLIST.md) | 收件/验仓/复跑验证结果、路径与契约差异 |
| [P1-A 详细计划](docs/handover/P1-A-PLAN.md) | 账号与校园闭环的目标、范围、任务拆分、契约补充与验收 |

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
npm test               # vitest：IPC zod/处理器全链路/绑定页安全/导入解析（19 项）
npm run build          # 产物输出到 apps/desktop/out/
npm run dev            # 启动 Vite + Electron 开发窗口（默认 mock；真实模式见 apps/desktop/README.md）
npm run package:dir    # 生成未打包目录 release/win-unpacked/（需先具备 Electron 运行时，见 README）
npm run package:win    # 生成 Windows 安装包与便携版到 release/（签名通过环境变量注入，不落仓库）
```

### 2. 本地智能体运行时（`apps/agent-runtime`，127.0.0.1:8765）

```powershell
cd apps\agent-runtime
uv sync
uv run python -m campus_buddy_agent_runtime      # 或：uv run campus-agent-runtime
# 另开一个窗口：
curl.exe http://127.0.0.1:8765/healthz
```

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

### 5. 契约校验（`packages/contracts`）

```powershell
cd packages\contracts
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python scripts\validate_contracts.py        # schema/示例/OpenAPI 合法性（20 项检查）
python scripts\check_contract_refs.py       # 能力目录 ↔ OpenAPI ↔ 工具 ↔ IPC ↔ 错误码 ↔ 功能映射
```

### 6. Lint / 测试 / 许可门禁（仓库根目录）

```powershell
python scripts\check_doc_links.py
node scripts\check_npm_licenses.mjs apps\desktop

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
| `integration` | Node 22 + uv（Python 3.12）：真实控制面（SQLite + seed）+ 真实连接器（fixture）+ 桌面端真实客户端 `npm run test:integration` |
| `python`（矩阵） | 三个 Python 项目：`uv sync`、`ruff check`、`pytest` |
| `sca-sbom` | 三个 Python 环境许可门禁、桌面端 npm 许可门禁、生成 CycloneDX SBOM 并上传 artifact |
| `package-windows` | Windows runner：`npm ci` + `npm run package:win`（未签名预览包：NSIS 安装包 + 便携版），上传 artifact |

## 开发约定

- **契约先行**：改接口先改 `packages/contracts`，跑 `validate_contracts.py` 与 `check_contract_refs.py`，再改实现。
- **架构变更先写 ADR**：问题、选项、结论、影响、验证，放入 `docs/adr/`。
- **凭据不上云**：不在对话中向用户索要密码/验证码；不把 L2/L3 数据写进云端日志；云端只存随机 `subject_ref` + 掩码账号。
- **校园只读**：不做选课/评教/请假提交/缴费等写操作。
- **许可门禁**：拒绝 GPL/AGPL/SSPL/RSALv2；新增依赖须过 `scripts/check_licenses.py` 与 `scripts/check_npm_licenses.mjs`（MPL-2.0 / LGPL-3.0-only / CC-BY-4.0 目前列为逐案审查提示，见 `scripts/license_policy.json`）。
- 提交信息使用 Conventional Commits；代码注释使用中文；不提交真实校园账号、Cookie、Token。

## 当前状态

| 项 | 状态 |
| --- | --- |
| 远程仓库 | `https://github.com/Roins-hub/campus-buddy-next`（public），`main` 已开启分支保护（要求 PR、禁 force push/删除） |
| 契约与文档 | 完整契约包（原 29 文件 + 新增 `check_contract_refs.py`）、7 份 ADR、架构/产品/MVP 映射/交接文档已入仓；`validate_contracts.py` 20 项、`check_contract_refs.py` 全部通过 |
| CI | 契约校验、桌面端 typecheck/build、Python lint/test、SCA 许可门禁、SBOM |
| 业务实现 | **P1-A M0–M4 + 试点准备**：`services/control-plane`（设备优先账号、邮箱验证码、学校目录、绑定证明、同意记录，28 项测试）；`apps/campus-connector`（profile 校验、出站白名单、限速、回环绑定页、钥匙串/内存 Cookie、CAS + 正方 v9 只读解析，42 项测试 + MCP 冒烟；profile 模板与 `validate_profile.py`）；`apps/desktop`（登录、学校搜索/切换确认、绑定引导、今天/课表/成绩/考试、ICS/CSV 手工导入、我的；mock/real 双后端；24 项单测 + 真实三端集成测试；`electron-builder` 打包配置，本机生成未签名 NSIS 安装包与便携版预览包）；`docs/pilot/` 试点启动清单/学校接入 runbook/fixture 指南；`agent-runtime` 仍为 `/healthz` + `/v1/runtime` 占位 |
