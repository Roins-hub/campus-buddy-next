# 校园搭子（Campus Buddy）

> 把校园事务问清楚，把时间留给正事的桌面助手。

[![CI](https://github.com/Roins-hub/campus-buddy-next/actions/workflows/ci.yml/badge.svg)](https://github.com/Roins-hub/campus-buddy-next/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-0.2.1-2f6feb)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)
![Track](https://img.shields.io/badge/TRAE-大学生创造力大赛%20·%20校园生活-6f42c1)

**校园搭子（Campus Buddy）** 是一套面向全国高校学生的桌面端校园助手：把「只读查教务」「问校内制度」「找同校搭子」收进一个安静、可信的 Windows 应用里。项目由 **Electron 桌面端 + 内置 Python 侧车 + FastAPI 云端控制面 + Next.js 管理台** 组成，坚持**本地优先的隐私安全架构**——校园密码只进操作系统钥匙串、Cookie 只在内存，云端只保存随机绑定标识与掩码账号；校园系统只做只读查询，不代提交选课、评教、请假、缴费等任何写操作。

| 入口 | 地址 |
| --- | --- |
| 在线交互体验（无需安装，浏览器直接打开） | https://open.hhlai.xyz/campus-buddy-demo/ |
| Windows 桌面端 0.2.1 安装包（未签名预览包） | https://open.hhlai.xyz/updates/campus-buddy-0.2.1-x64-setup.exe |
| Windows 桌面端 0.2.1 便携版 | https://open.hhlai.xyz/updates/campus-buddy-0.2.1-x64-portable.exe |
| 控制面 API | https://open.hhlai.xyz/campus-buddy-api （`/healthz`、`/readyz`、`/metrics`） |
| 管理台 | https://open.hhlai.xyz/campus-buddy-admin/ |
| 源码仓库 | https://github.com/Roins-hub/campus-buddy-next |

> 在线体验版、演示学校 `example-univ` 均为匿名示例数据，不连接真实学校系统；完整桌面端支持用户自由添加自己的学校并配置适配器。安装包为未签名预览包，Windows SmartScreen 提示「未知发布者」时选择「仍要运行」即可。

## 目录

- [项目亮点](#项目亮点)
- [产品截图](#产品截图)
- [核心功能](#核心功能)
- [系统架构](#系统架构)
- [技术栈](#技术栈)
- [快速体验](#快速体验)
- [本地开发与运行](#本地开发与运行)
- [目录结构](#目录结构)
- [文档索引](#文档索引)
- [安全与隐私设计](#安全与隐私设计)
- [部署与运维](#部署与运维)
- [自动更新与发布](#自动更新与发布)
- [测试与质量](#测试与质量)
- [当前状态与已知限制](#当前状态与已知限制)
- [TRAE AI 全国大学生创造力大赛参赛作品](#trae-ai-全国大学生创造力大赛参赛作品)
- [开发约定](#开发约定)
- [许可与联系](#许可与联系)

## 项目亮点

- **本地优先的隐私安全架构**：绑定校园账号时，凭据只在桌面端本机 `127.0.0.1` 的一次性回环页输入，由连接器写入 Windows 凭据管理器（系统钥匙串）；会话 Cookie 只保存在内存，不落盘、不进日志、不上云；云端只保存随机 `subject_ref` 与掩码账号（如 `20****01`）。
- **只读可信**：教务查询仅覆盖校历、课表、成绩、考试安排；不代提交任何写操作，需要办理时给出官方入口与制度依据。
- **开箱即用的桌面端**：连接器与助手运行时用 PyInstaller 打成单文件 Python 侧车，随 Electron 安装包分发，用户无需安装 Python；支持自动更新（Ed25519 签名清单 + 灰度 + 回滚）。
- **用户自由接入自己的学校**：可在桌面端提交学校（提交即生效并自动成为维护者），也可自助配置适配器（认证方式、认证入口、教务根地址、协议族、路径、字段映射、学期编码）并做只读连接诊断；未配置时回退 ICS/CSV 手工导入、知识库与助手。
- **可运营的搭子广场**：同校发帖、报名、名额、联系方式可见性、机审（敏感词 + 手机号/学号/身份证自动打码 + 风险分）、人工审核队列、举报、申诉、站内通知、学校级审核策略与审计日志。
- **AI 助手与 BYOK**：默认基于校内知识库检索并给出引用出处；也支持在桌面端填写自己的 OpenAI 兼容模型（Base URL / 模型 / API Key），由本机直连、API Key 经系统安全存储加密保存、不经过云端、不写日志。
- **可交付的运维体系**：生产控制面与管理台已上线 HTTPS；每日数据库备份与恢复演练、注销到期硬删定时任务、每 5 分钟健康检查 + 邮件告警、日志轮转、证书续期、管理员 TOTP 两步验证与双人复核。

## 产品截图

| 助手与知识库问答 | 绑定前隐私摘要 |
| --- | --- |
| ![助手首页](docs/assets/screenshots/assistant.png) | ![绑定前隐私摘要](docs/assets/screenshots/privacy-consent.png) |
| **本机回环绑定页** | **助手回答与引用** |
| ![本机回环绑定页](docs/assets/screenshots/local-bind-page.png) | ![助手回答与引用](docs/assets/screenshots/assistant-answer.png) |
| **课表与教学周** | **成绩与 GPA** |
| ![课表](docs/assets/screenshots/schedule.png) | ![成绩](docs/assets/screenshots/grades.png) |
| **搭子广场** | **隐私中心** |
| ![搭子广场](docs/assets/screenshots/community.png) | ![隐私中心](docs/assets/screenshots/privacy-center.png) |

## 核心功能

1. **校园账号安全绑定**
   - 绑定前主动同意隐私摘要 → 桌面端启动本机 `127.0.0.1` 一次性回环绑定页 → 输入学号/密码/验证码 → 连接器登录校验并写入 Windows 凭据管理器（系统钥匙串）。
   - Cookie 只保存在内存；云端只保存随机绑定标识与掩码账号；解绑时同步清除钥匙串条目与内存会话。
   - 支持会话失效时从钥匙串单次静默重登（不绕过验证码/MFA，密码错误一次即停并清除本机凭据）。
2. **只读教务查询**
   - 校历与教学周、课表（今天/明天/本周/下周、单双周过滤）、成绩（GPA、课程成绩、学分、性质）、考试安排（时间/考场/座位）。
   - 支持 ICS/CSV 手工导入课表，按学校分文件保存在本机。
3. **校内制度助手**
   - 检索学校公开制度与办事指南并给出引用出处（如《补考申请指南》第 1/2 页）。
   - 支持 BYOK 自定义模型：在「我的 → 助手模型」启用开关、选择常用预设或自定义 Base URL / 模型 / API Key，支持测试连接、拉取模型列表、清除 Key。
4. **自由添加自己的学校 + 自助适配器**
   - 用户提交学校信息即生效并自动成为维护者，同时获得绑定本校的 `school_admin` 控制台账号（初始密码仅返回一次）。
   - 可配置认证方式（CAS / 教务密码）、认证入口、教务根地址、协议族（正方 v9 HTML / 正方 v9 JSON）、课表/成绩/考试路径、字段映射、学期编码，支持「测试配置并诊断连接」；已保存学校可随时「编辑适配器」与「诊断适配器」复测。
   - 未配置适配器的学校可回退 ICS/CSV 手工导入 + 知识库/助手。
5. **搭子广场（同校 UGC）**
   - 学习 / 运动 / 组队 / 活动 / 求助发帖；报名与名额管理；联系方式默认仅报名通过后可见（可切公开）。
   - 机审对手机号/学号/身份证自动打码为 `[已打码:手机号]`，敏感词计算风险分并进入人工审核队列；支持学校级审核策略（先审后发 / 先发后审）、学校敏感词、每日发布上限。
   - 人工审核队列（筛选/批量/通过/驳回/下架/封禁）、举报、申诉、站内通知与审计日志。
6. **隐私中心**
   - 隐私摘要四问、用途同意记录、一键导出 JSON、注销账号（立即清除本机凭据与缓存，云端立即匿名化并排期 30 天后硬删）。
   - 绑定邮箱后支持邮箱验证码登录、跨设备登录与找回；站内通知可同步邮件提醒。
7. **管理台与运维**
   - Next.js 管理台：审核队列、举报/申诉处置、学校管理、校历与学期、学校知识库上传、审核策略、发布管理、审计日志（关键词检索 + 脱敏 CSV 导出）、双人复核、管理员管理。
   - 管理员账号密码（PBKDF2）+ 会话（令牌仅存 sha256）+ TOTP 两步验证 + 登录限流；`platform_admin` / `school_admin` 学校范围隔离；高风险操作（学校状态变更、发布回滚）需另一名 `platform_admin` 复核。
   - PostgreSQL 每日备份与恢复演练、注销到期硬删定时任务、健康检查邮件告警、日志轮转、桌面端自动更新。

## 系统架构

![校园搭子系统架构图](docs/assets/architecture.png)

文字版架构示意：

```
┌────────────────────────────────────────────────────┐
│ apps/desktop（Electron + React 19 + TypeScript）   │
│ 界面外壳、窗口、IPC、助手页；按需拉起本地侧车      │
│ 主进程持有已绑定连接器会话 + 本机 toolBridge       │
└──────────┬────────────────────────┬────────────────┘
           │ HTTP / SSE             │ HTTPS
┌──────────▼─────────────┐   ┌──────▼─────────────────────────────┐
│ apps/agent-runtime     │   │ services/control-plane             │
│ Python 3.12 + FastAPI  │   │ Python 3.12 + FastAPI              │
│ 本地智能体运行时       │   │ 账号/学校/绑定证明/知识库/         │
│ 单 Agent 工具循环+SSE  │   │ 模型网关/搭子广场/审核/隐私/管理台  │
│ （BYOK 本机直连模型）  │   │ PostgreSQL 15 · Alembic            │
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

**关键数据流：**

- **凭据流**：桌面端 → 本机 `127.0.0.1` 一次性回环页 → `campus-connector` → Windows 凭据管理器（系统钥匙串）；Cookie 仅内存；云端只落 `subject_ref` + 掩码账号。密码、Cookie、完整学号不出本机、不进日志。
- **问答流**：桌面端 → 本机 `agent-runtime`（SSE）→ toolBridge 复用连接器只读工具 / 控制面知识库检索；若用户配置 BYOK，模型请求由本机直接发往用户填写的 OpenAI 兼容服务，API Key 不进事件、日志或云端。
- **广场流**：桌面端 → 控制面 → 机审（敏感词 + PII 打码 + 风险分）→ 人工审核队列 → 站内通知 / 邮件 outbox → SMTP。
- **管理流**：管理台 BFF（httpOnly Cookie，仅代理白名单 Admin API）→ 控制面 Admin API（RBAC、学校范围隔离、双人复核、审计）。
- **更新流**：桌面端 → 控制面发布接口 → Ed25519 签名清单校验（内置验签公钥）→ 流式下载安装包 + sha256 复核 → 限定目录启动安装。

**设计约定：**

- **契约先行**：`packages/contracts` 是三端唯一契约源（OpenAPI、工具描述符、能力目录、学校 profile、适配器 manifest、错误码、IPC）。接口变更先改契约，再改实现；契约漂移让 CI 失败。
- **本地执行 + 云端控制面**：智能体与校园连接器跑在本机；云端只做账号、学校目录、知识库、模型网关、搭子广场与审核等。
- **校园凭据永不上云**：密码进 OS 钥匙串，Cookie 只在内存；云端只保存随机 `subject_ref` + 掩码账号。
- **只读校园**：不做选课、评教、请假提交、缴费等写操作；需要办理时给官方入口。
- **clean-room**：不复制第三方项目（Mote / Eigent 等）的代码、提示词、UI 素材、字体或截图。

## 技术栈

| 层次 | 技术 |
| --- | --- |
| 桌面端 `apps/desktop` | Electron 45、React 19、TypeScript、Vite 8、Tailwind CSS 4、Vitest、electron-builder（NSIS + portable） |
| 内置侧车 | PyInstaller 单文件 `campus-connector.exe` / `campus-agent-runtime.exe`，随安装包 `resources/sidecar` 分发（ADR-0023） |
| 本地智能体 `apps/agent-runtime` | Python 3.12、FastAPI、`/v1/runs` SSE、单 Agent 工具循环、OpenAI 兼容 BYOK 客户端 |
| 校园连接器 `apps/campus-connector` | Python 3.12、MCP stdio、`keyring`、正方 v9 HTML/JSON 只读解析、CAS / 教务密码登录、只读诊断 `adapter_diagnose` |
| 控制面 `services/control-plane` | Python 3.12、FastAPI、SQLModel、PostgreSQL 15、Alembic、SMTP、Prometheus `/metrics` |
| 管理台 `apps/console` | Next.js 16（standalone + basePath）、TypeScript、BFF httpOnly Cookie |
| 契约 `packages/contracts` | OpenAPI 0.10.0、`agent-runtime.v1.yaml`、JSON Schema 校验与漂移检查 |
| CI / 质量 | GitHub Actions 9 项检查、pytest、vitest、ruff、许可门禁、CycloneDX SBOM |
| 运维 | Ubuntu 24.04、nginx、systemd、ufw、certbot、cron、logrotate |

## 快速体验

### 在线交互体验（推荐，无需安装）

打开 **https://open.hhlai.xyz/campus-buddy-demo/**，按页面右下角「演示导览」5 步体验：

1. **绑定校园账号**：隐私摘要 → 本机回环页 → 系统钥匙串；
2. **问助手**：提问「补考需要什么手续？」，查看带引用的制度回答；
3. **查课表 / 成绩 / 考试**：切换教学周与学期；
4. **逛广场**：发帖触发机审打码、报名并查看联系方式可见性；
5. **隐私中心**：查看同意记录、导出 JSON、注销账号。

### Windows 桌面端 0.2.1

- 安装包：https://open.hhlai.xyz/updates/campus-buddy-0.2.1-x64-setup.exe
- 便携版：https://open.hhlai.xyz/updates/campus-buddy-0.2.1-x64-portable.exe
- 打开后默认离线演示模式（mock），无需配置即可体验全部页面；在「我的 → 服务与连接」可切换真实服务，服务器地址填 `https://open.hhlai.xyz/campus-buddy-api`。
- 真实模式演示学校为虚构 `example-univ`（fixture 登录接受任意非空学号/密码，用于验证回环绑定、钥匙串读写、课表/成绩/考试与解绑）；真实学校系统需授权后联调。
- 桌面端 0.2.1 已验证：真实模式绑定 → 钥匙串写入 → 成绩/课表查询 → 解绑清除钥匙串；扫描用户数据目录与临时目录未发现会话 Cookie 落盘。

## 本地开发与运行

以下命令默认在仓库根目录执行，Windows PowerShell 7 环境。

### 环境要求

| 用途 | 版本 |
| --- | --- |
| 桌面端 | Node.js 22 LTS（`package.json` engines：`>=22.12 <23`）、npm 10+ |
| Python 项目 | Python 3.12（三个项目 `requires-python = ">=3.12,<3.13"`）+ uv |
| 契约校验 | Python 3.12 + `packages/contracts/requirements-dev.txt` |
| 控制面本地依赖（可选） | Docker Desktop（PostgreSQL / Valkey / MinIO）；`/healthz` 不依赖外部服务 |
| Git | 含 `git fsck` |

### 1. 桌面端（`apps/desktop`）

```powershell
cd apps\desktop
npm install
npm run typecheck
npm test                       # vitest：118 项（IPC、绑定页安全、导入解析、助手链路、广场、隐私、更新校验、侧车启动等）
npm run build                  # 产物输出到 apps/desktop/out/
npm run dev                    # 启动 Vite + Electron 开发窗口（默认 mock）
npm run sidecar:build          # 构建内置 Python 侧车到 apps/desktop/sidecar-dist/
npm run package:dir            # 生成未打包目录 release/win-unpacked/
npm run package:win            # 生成未签名 Windows 预览包（NSIS + portable）
npm run package:win:with-sidecar  # 构建侧车 + 打包（内置侧车的完整安装包）
npm run package:win:release    # 正式发布用：打包后执行 release-preflight 校验签名环境变量与产物
npm run release:manifest       # 生成 Ed25519 签名更新清单 JSON（CAMPUS_RELEASE_SIGNING_KEY 来自环境变量）
```

真实模式、服务与连接、BYOK、更新安装等桌面端配置详见 [apps/desktop/README.md](apps/desktop/README.md)。

### 2. 云端控制面（`services/control-plane`，127.0.0.1:8000）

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

`/healthz` 不依赖数据库；`/readyz` 检查数据库与迁移；`/metrics` 需要 `CAMPUS_CP_METRICS_TOKEN`。接口、环境变量与部署说明见 [services/control-plane/README.md](services/control-plane/README.md)。

注销到期清理（默认注销满 30 天后硬删云端残留，可重复执行；`--dry-run` 仅预览）：

```powershell
uv run python -m app.privacy_purge --dry-run
uv run python -m app.privacy_purge            # 生产环境已配置每日 04:00 定时任务
```

### 3. 管理台（`apps/console`，127.0.0.1:3100）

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
npm run dev            # http://127.0.0.1:3100：管理员账号密码 + TOTP 登录
```

管理台包含审核队列（筛选 + 批量处置）、举报处置、申诉处置、学校管理（列表/新建/编辑/停用启用、来源标识、适配器配置编辑）、审计日志（按操作人/动作/学校/时间/关键词 `q` 检索 + 脱敏 CSV 导出）、校历与学期、知识库上传、审核策略、发布管理、双人复核、管理员管理。管理员令牌保存在服务端 httpOnly Cookie 中，BFF 仅代理白名单内的 Admin API（含 PUT/DELETE）并透传 CSV。详见 [apps/console/README.md](apps/console/README.md)。

### 4. 本地智能体运行时（`apps/agent-runtime`，127.0.0.1:8765）

```powershell
cd apps\agent-runtime
uv sync
$env:CAMPUS_AGENT_CONTROL_PLANE_URL = "http://127.0.0.1:8000"
uv run python -m campus_buddy_agent_runtime      # 或：uv run campus-agent-runtime（桌面 real 模式会按需自动拉起）
# 另开一个窗口：
curl.exe http://127.0.0.1:8765/healthz
```

接口与配置见 [apps/agent-runtime/README.md](apps/agent-runtime/README.md)：`POST /v1/runs`、`GET /v1/runs/{run_id}/events`（SSE）、`POST /v1/runs/{run_id}/cancel`；桌面 real 模式通过本机回环 toolBridge 复用已绑定连接器会话，独立运行时可用 `CAMPUS_AGENT_CONNECTOR_COMMAND` 直连 MCP 连接器。

### 5. 校园连接器（`apps/campus-connector`，MCP stdio，无固定端口）

```powershell
cd apps\campus-connector
uv sync
uv run python scripts\mcp_smoke.py    # MCP 冒烟：initialize → tools/list → tools/call → 契约校验
uv run python -m campus_connector     # 手动挂 MCP stdio（阻塞等待 JSON-RPC 属预期）
```

连接器提供 8 个只读/认证工具（状态、绑定、解绑、校历、课表、成绩、考试、只读诊断），凭据默认写系统钥匙串；fixture 与适配器说明见 [apps/campus-connector/README.md](apps/campus-connector/README.md)。

### 6. 契约校验（`packages/contracts`）

```powershell
cd packages\contracts
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python scripts\validate_contracts.py        # 22 项 schema/示例/OpenAPI 合法性检查
python scripts\check_contract_refs.py       # 277 项能力目录 ↔ OpenAPI ↔ 工具 ↔ IPC ↔ 错误码 ↔ 功能映射
```

### 7. Lint / 测试 / 许可门禁（仓库根目录）

```powershell
python scripts\check_doc_links.py
node scripts\check_npm_licenses.mjs apps\desktop
node scripts\check_npm_licenses.mjs apps\console

cd apps\agent-runtime
uv run ruff check .
uv run pytest -q                     # 37 项
cd ..\campus-connector
uv run ruff check .
uv run pytest -q                     # 67 项
cd ..\..\services\control-plane
uv run ruff check .
uv run pytest -q                     # 113 项
cd ..\..

uv run --project apps/agent-runtime python scripts\check_licenses.py
uv run --project apps/campus-connector python scripts\check_licenses.py
uv run --project services/control-plane python scripts\check_licenses.py
```

## 目录结构

```
.
├── apps/
│   ├── desktop/            # Electron + React 19 + TypeScript + Vite + Tailwind CSS 4（助手、广场、通知、隐私中心、toolBridge、IPC、更新）
│   ├── console/            # Next.js 16 管理台（审核/举报/申诉/学校/审计/校历/知识库/审核策略/发布/双人复核/管理员 + BFF）
│   ├── agent-runtime/      # Python 3.12 + FastAPI（/v1/runs SSE、单 Agent 工具循环、控制面客户端、BYOK）
│   └── campus-connector/   # Python 3.12 + MCP stdio（只读契约工具、回环绑定页、钥匙串、正方 v9 适配器）
├── services/
│   └── control-plane/      # Python 3.12 + FastAPI + SQLModel + Alembic + PostgreSQL（身份/学校/绑定/知识库/AI 网关/广场/审核/隐私/管理/审计）
├── packages/
│   └── contracts/          # 契约真相源：OpenAPI 0.10.0 / agent-runtime.v1.yaml / 工具描述符 / 能力目录 / profile / adapter / 错误码 / IPC / 校验脚本
├── docs/
│   ├── architecture/       # 总体架构
│   ├── adr/                # 架构决策记录（23 份 + 索引）
│   ├── product/            # 产品范围文档、MVP 能力映射
│   ├── pilot/              # 试点清单、学校接入 runbook、fixture 指南
│   ├── legal/              # 隐私政策与用户协议草案（上线前法务定稿）
│   ├── ops/                # 发布/回滚/备份恢复/事故演练/健康检查运维手册
│   ├── handover/           # 交接文档、接手核对清单、P1-A～P1-I 计划
│   └── assets/             # README 截图等静态资源
├── scripts/                # 契约/文档/许可门禁等仓库级脚本
└── .github/workflows/      # CI（9 项检查）
```

## 文档索引

| 文档 | 说明 |
| --- | --- |
| [总体架构](docs/architecture/ARCHITECTURE.md) | 技术选型、多校园、隐私边界、模块边界、契约、里程碑、许可 |
| [ADR 索引](docs/adr/README.md) | 23 份架构决策记录（桌面技术栈、本地执行+云控制面、凭据不出设备、适配器 kit 与 profile、无 Mote 代码、BYOK、审核、发布硬化、双人复核、自建学校、自助诊断、协议族可配置、内置 Python 侧车等） |
| [产品范围文档](docs/product/campus-buddy-product-scope-v1.md) | 11 个页面、10 项功能、60+ 条验收条件（v1.0 基线） |
| [MVP 能力映射与开工清单](docs/product/mvp-capability-map.md) | 29 个 `F-*` → `CAP-*`、P1-A–P1-E、三角色任务与 DoD |
| [契约包说明](packages/contracts/README.md) | 契约来源、变更规则与校验命令 |
| [交接文档](docs/handover/HANDOVER.md) | 背景、现状、风险、下一步与各阶段实现记录 |
| [接手核对清单](docs/handover/TAKEOVER-CHECKLIST.md) | 收件/验仓/复跑验证结果、路径与契约差异 |
| [试点准备](docs/pilot/README.md) | 试点启动清单、学校接入 runbook、匿名化 fixture 指南、profile 模板与校验脚本、桌面打包与签名配置 |
| [试点核对清单](docs/pilot/PILOT-CHECKLIST.md) | 真实模式桌面端、打包签名、发布可观测性、法务文本等上线前核对项 |
| [学校接入 Runbook](docs/pilot/SCHOOL-ONBOARDING.md) | 新增学校与适配器接入流程、授权与验证步骤 |
| [Fixture 指南](docs/pilot/FIXTURE-GUIDE.md) | `example-univ` 匿名 fixture 的路由与数据说明 |
| [发布运维手册](docs/ops/RELEASE-RUNBOOK.md) | 签名与发布预检、签名清单生成与发布、灰度/回滚、`/readyz` `/metrics` 告警、备份恢复、健康检查告警、日志轮转与事故演练 |
| [隐私政策草案](docs/legal/PRIVACY-POLICY.md) / [用户协议草案](docs/legal/USER-AGREEMENT.md) | 与当前实现一致的法务文本草案（上线前需法务定稿） |
| [桌面端说明](apps/desktop/README.md) | 桌面端开发、真实模式、BYOK、服务与连接、打包与更新 |
| [连接器说明](apps/campus-connector/README.md) | MCP 工具、适配器、fixture、诊断与凭据存储 |
| [智能体运行时说明](apps/agent-runtime/README.md) | `/v1/runs` SSE、工具循环、BYOK 与配置 |
| [控制面说明](services/control-plane/README.md) | 接口、数据模型、迁移、部署与环境变量 |
| [管理台说明](apps/console/README.md) | 管理台页面、BFF Cookie 认证与安全边界 |

## 安全与隐私设计

- **凭据不上云**：校园密码只写入 Windows 凭据管理器（`keyring`，service `campus-buddy-connector`，key `<schoolId>:<adapterId>:credentials`）；Cookie 仅内存；云端只保存随机 `subject_ref` 与掩码账号。
- **绑定页安全**：本机 `127.0.0.1` 一次性回环页，同源校验 + 拒绝 `Origin: null` + `Referrer-Policy: same-origin`；绑定完成后立即关闭；不向页面回显密码。
- **只读与出站白名单**：连接器仅允许访问学校 profile 的 `egress_allowlist` HTTPS 域名；不提供任何写操作工具；`adapter_diagnose` 不登录、不提交凭据、不返回页面原文。
- **邮箱与账号安全**：绑定邮箱以 AES-256-GCM 密文保存，界面仅显示掩码；验证码带有效期且不在响应中返回；验证码发送、设备注册、管理员登录均有滑动窗口限流；管理员支持 TOTP 两步验证与密码找回。
- **管理端权限**：`platform_admin` / `school_admin` 角色与学校范围隔离；管理员会话令牌仅存 sha256；高风险操作需另一名 `platform_admin` 双人复核；管理台令牌只存在 httpOnly Cookie。
- **AI 零留存**：控制面 AI 网关只保存用量计量（模型、token 数、延迟、学校、时间），不保存提示词与回答正文；BYOK 请求由本机直连用户配置的模型服务，Key 经系统安全存储加密保存。
- **更新签名**：发布清单使用 Ed25519 签名，桌面端内置验签公钥；未通过验签的更新不会提示；安装包流式下载后复核 sha256。
- **不收集**：精确位置、通讯录、相册、剪贴板；不在服务端保存真实成绩/课表正文；不接入第三方广告或行为追踪 SDK。

## 部署与运维

当前生产环境（Ubuntu 24.04 单机）已落地：

- **服务**：nginx（HTTPS + 反向代理）、systemd `campus-control-plane.service`（127.0.0.1:8000）、`campus-buddy-console.service`（127.0.0.1:3100，`basePath=/campus-buddy-admin`）、PostgreSQL、certbot 证书自动续期。
- **网络**：ufw 仅放行 22/80/443；控制面与管理台仅监听回环地址。
- **备份与恢复**：每日 03:30 通过 `pg_dump` 生成 gzip 备份到 `/var/backups/campus-buddy/`（权限 600，保留 14 天）；已完成一次恢复演练（`alembic=0009_p1n_email_mfa_hardening`，public 36 张表与生产一致）。
- **隐私清理**：每日 04:00 执行 `privacy_purge`，删除注销满 30 天的云端残留数据。
- **健康检查**：每 5 分钟检查 `/healthz`、`/readyz`、systemd 服务与 HTTPS 证书，异常时通过 SMTP 发送邮件告警；支持 `--test-alert` 自测。
- **日志轮转**：`/etc/logrotate.d/campus-buddy` 对 nginx 与控制面日志做每日轮转压缩，已通过 `logrotate -d` 校验。
- **发布通道**：`/updates/` 提供安装包与签名清单；管理台「发布管理」可灰度/停流/恢复。

完整操作步骤、告警处理与演练记录见 [docs/ops/RELEASE-RUNBOOK.md](docs/ops/RELEASE-RUNBOOK.md)。

## 自动更新与发布

1. 桌面端构建侧车：`npm run sidecar:build`（PyInstaller 单文件，输出 `apps/desktop/sidecar-dist/`）。
2. 打包：`npm run package:win:with-sidecar`；正式发布使用 `npm run package:win:release`（需配置 Windows 代码签名环境变量 `CSC_LINK` / `CSC_KEY_PASSWORD`）。
3. 生成签名清单：`CAMPUS_RELEASE_SIGNING_KEY=<私钥种子> npm run release:manifest`（私钥不入仓）。
4. 上传安装包与清单到 `/updates/`，管理员通过管理台或 Admin API 发布（平台/架构/渠道/版本/哈希/签名/灰度百分比）。
5. 灰度与回滚：按设备确定性放量；异常时可将发布记录 `status` 置为 `revoked` 停流，或调整 `rolloutPercent`；恢复为 `active`。

当前状态：0.2.1 为 stable 100% 生效版本（0.2.0 已置为 `revoked`）；已验证 0.1.0 / 0.2.0 客户端检查更新返回 `0.2.1` 且验签通过，0.2.1 客户端返回 `available=false`；旧 0.1.0 应用界面可显示「发现新版本 v0.2.1」。

## 测试与质量

| 范围 | 测试数量 / 内容 |
| --- | --- |
| 桌面端 `apps/desktop` | 118 项 vitest（IPC、绑定页安全、导入解析、助手链路、广场模型、隐私、发布硬化、侧车启动解析等） |
| 控制面 `services/control-plane` | 113 项 pytest（账号、绑定、知识库、AI 网关、广场审核、隐私、管理台、邮件、MFA、限流等） |
| 连接器 `apps/campus-connector` | 67 项 pytest（profile、白名单、限速、绑定页、CAS/教务登录、正方 v9 解析、诊断、静默重登等） |
| 智能体运行时 `apps/agent-runtime` | 37 项 pytest（SSE、工具循环、toolBridge/MCP、BYOK、取消与脱敏） |
| 契约与文档 | `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项、`check_doc_links.py` |
| 端到端集成 | 8 组真实集成：三端闭环、助手、广场审核、隐私管理台、管理台内容配置、用户自建学校、发布硬化、管理端角色与双人复核 |
| CI（`.github/workflows/ci.yml`） | 9 项检查：contracts、desktop、console、python×3、integration、sca-sbom、package-windows |

CI 工作流包含：契约校验与文档链接、桌面端 typecheck/test/build、管理台 typecheck/build、三个 Python 项目 ruff/pytest、真实控制面+连接器+agent-runtime 集成测试、许可门禁与 CycloneDX SBOM、Windows 未签名预览包构建。

## 当前状态与已知限制

**已完成**：P1-A 账号与校园闭环、P1-B 助手闭环、P1-C 搭子与审核、P1-D 隐私中心与管理台、P1-E1 管理台内容配置、P1-E 发布硬化、P1-F 管理端角色与双人复核、P1-G 用户自建学校与自助适配器、P1-H 自助适配器诊断、P1-I 桌面端适配器编辑与体验完善、P1-N SMTP 邮件/管理员 TOTP/限流；控制面与管理台生产部署、备份恢复、健康检查告警、日志轮转、内置 Python 侧车与 0.2.1 自动更新发布。

**已知限制（上线前需补齐）**：

| 项 | 现状 | 说明 |
| --- | --- | --- |
| Windows 代码签名 | 未配置证书，0.2.1 为未签名预览包 | 正式分发前需采购证书并配置 `CSC_LINK` / `CSC_KEY_PASSWORD` 重新签名发布 |
| 真实学校适配 | 仅用虚构 `example-univ` fixture 验证 | 需学校书面授权与测试账号联调；目前协议族为正方 v9 HTML/JSON，其他厂商教务系统尚未实现 |
| 平台默认模型 | 控制面未配置默认模型 API Key | 助手默认走知识库检索（带引用）；完整模型对话需用户 BYOK 或运营方配置模型 Key |
| 法务与备案 | 隐私政策/用户协议为草案，运营主体与联系方式待填 | 国内公开发布前需法务定稿并办理 ICP/等保/算法备案等 |
| 广场 UGC 运营 | 功能已实现，生产审核策略/敏感词库/值班流程待定 | 公开开放前建议切为先审后发、补充敏感词库、明确审核 SLA 与举报处理时限 |
| 部署形态 | 单机单节点 | 面向试点/小规模使用；大规模生产需数据库高可用、对象存储与监控体系 |

**下一步**：Windows 代码签名证书 → 真实学校授权联调 → 平台模型 Key 或完善 BYOK 引导 → 法务与备案 → UGC 运营策略落地。

## TRAE AI 全国大学生创造力大赛参赛作品

- **赛道**：校园生活
- **作者**：马新伟（广东科学技术职业学院 · 软件技术专业 · 2024 级）
- **开发周期**：2026-12-17 至 2026-12-21，赛事期间从 0 到 1 由 TRAE 完成；仓库累计 60+ 次提交、30+ 个 PR（0.2.1 发布时 66 次提交、32 个 PR），CI 9 项检查全部通过。
- **在线体验**：https://open.hhlai.xyz/campus-buddy-demo/
- **演示视频**：https://open.hhlai.xyz/campus-buddy-demo/assets/demo-video.mp4
- **作品帖**：TRAE 官方社区 · 大学生创造力大赛专区（标题：校园生活｜校园搭子 Campus Buddy——把校园事务问清楚，把时间留给正事的桌面助手）
- **关键任务 Session ID**：
  - 新项目架构设计（产出 `docs/architecture/ARCHITECTURE.md`）：`6b2352b816cace42cce510c2`
  - 新项目仓库骨架（对应首个提交 `b326af9`）：`6b2356a854f7f8c174efe9e0`
  - 校园搭子项目完整实现 / 部署 / 0.2.1 修复主会话：`6b235dadc586508309bac2cf`
- **原创声明**：本仓库代码、文档与界面素材均在赛事期间由 TRAE 从 0 到 1 创作，未复制第三方项目代码、提示词、UI 素材、字体或截图；`example-univ` 为虚构示例学校，不包含真实学校账号或个人数据。

## 开发约定

- **契约先行**：改接口先改 `packages/contracts`，跑 `validate_contracts.py` 与 `check_contract_refs.py`，再改实现。
- **架构变更先写 ADR**：问题、选项、结论、影响、验证，放入 `docs/adr/`。
- **凭据不上云**：不在对话中向用户索要密码/验证码；不把 L2/L3 数据写进云端日志；云端只存随机 `subject_ref` + 掩码账号。
- **校园只读**：不做选课/评教/请假提交/缴费等写操作。
- **许可门禁**：拒绝 GPL/AGPL/SSPL/RSALv2；新增依赖须过 `scripts/check_licenses.py` 与 `scripts/check_npm_licenses.mjs`。
- 提交信息使用 Conventional Commits；代码注释使用中文；不提交真实校园账号、Cookie、Token、密码、密钥或服务器敏感配置。

## 许可与联系

- 本仓库公开用于大赛评审、学习与交流；当前未声明开源许可证，默认保留所有权利。如需复用代码或合作，请通过 GitHub Issues 联系作者。
- 问题反馈与建议：https://github.com/Roins-hub/campus-buddy-next/issues
