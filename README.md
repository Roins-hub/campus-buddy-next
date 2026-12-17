# 校园搭子（Campus Buddy）

面向学生的校园 AI 助手：桌面端负责交互与本地智能体编排，校园连接器负责对接门户 / 教务 / 学工等校内系统，云端控制面负责账号、会话同步、生成任务与计费。

> 当前仓库为**全新骨架**，只包含目录结构、依赖清单与可运行的占位入口，不包含业务实现。项目为独立实现，不包含 Mote / Eigent 的衍生代码。

## 架构定位

```
┌────────────────────────────────────────────┐
│ apps/desktop（Electron + React 19）         │
│  - 界面外壳、窗口与 IPC                     │
│  - 拉起本地 agent-runtime 与 connector     │
└───────────────┬────────────────────────────┘
                │ HTTP / stdio
┌───────────────▼──────────────┐   ┌──────────────────────────┐
│ apps/agent-runtime           │   │ apps/campus-connector     │
│ Python 3.11 + camel-ai       │   │ Python + MCP（stdio）     │
│ 本地多智能体编排             │   │ 门户 / 教务 / 学工工具    │
└───────────────┬──────────────┘   └──────────────────────────┘
                │ HTTPS（按 packages/contracts 契约）
┌───────────────▼────────────────────────────────────────────┐
│ services/control-plane（FastAPI）                           │
│ PostgreSQL 15 · Valkey 7 · S3 兼容对象存储                   │
└────────────────────────────────────────────────────────────┘
```

设计约定：

- **契约优先**：控制面接口写在 `packages/contracts/openapi/`，MCP 工具 schema 写在 `packages/contracts/mcp/`，各端按其实现。
- **本地优先**：智能体与校园连接器跑在本机，云端控制面只承载账号、同步与增值能力。
- **独立进程**：桌面端不内嵌 Python 逻辑，通过本地端口与 stdio 调用两个运行时。

## 目录结构

```
.
├── apps/
│   ├── desktop/            # Electron + React 19 + TypeScript + Vite + Tailwind CSS 4
│   ├── agent-runtime/      # Python 3.11 + camel-ai 本地智能体运行时（FastAPI 占位）
│   └── campus-connector/   # Python MCP 校园连接器（stdio）
├── services/
│   └── control-plane/      # FastAPI 云端控制面 + docker compose（Postgres / Valkey / MinIO）
├── packages/
│   └── contracts/          # OpenAPI 与 MCP 工具 schema 能力契约
├── docs/
│   └── adr/                # 架构决策记录（ADR）
├── .editorconfig
└── README.md
```

各子项目的详细说明见其目录下的 `README.md`。

## 环境要求

| 用途 | 版本 |
| --- | --- |
| 桌面端 | Node.js 22.12+（22 LTS）、npm 10+ |
| Python 应用 | Python 3.11（`uv` 管理） |
| 控制面本地依赖 | Docker + Docker Compose（PostgreSQL 15、Valkey 7、MinIO） |

## 本地开发启动

首次准备：

```bash
git clone <repo-url> campus-buddy
cd campus-buddy
```

### 1. 桌面端

```bash
cd apps/desktop
npm install
npm run dev          # 启动 Vite + Electron 开发窗口
```

类型检查与产物构建：

```bash
npm run typecheck
npm run build        # 产物输出到 apps/desktop/out/
```

### 2. 本地智能体运行时

```bash
cd apps/agent-runtime
uv sync
uv run python -m campus_buddy_agent_runtime   # 默认监听 http://127.0.0.1:8765
```

健康检查：`curl http://127.0.0.1:8765/healthz`

### 3. 校园连接器（MCP，stdio）

```bash
cd apps/campus-connector
uv sync
uv run campus-connector        # 以 stdio 方式等待 MCP 客户端接入
```

由桌面端或支持 MCP 的客户端作为子进程拉起，一般不单独使用。

### 4. 云端控制面

```bash
cd services/control-plane
cp .env.example .env
docker compose up -d          # PostgreSQL / Valkey / MinIO
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

健康检查：`curl http://127.0.0.1:8000/healthz`

### 5. 能力契约

```bash
cd packages/contracts
npm install
npm run typecheck
```

## Windows 本地开发（解压到 D:\projects）

```powershell
cd D:\projects\campus-buddy

# 桌面端
cd apps\desktop
npm install
npm run dev

# 另开终端：本地智能体运行时
cd D:\projects\campus-buddy\apps\agent-runtime
uv python install 3.11
uv sync
uv run python -m campus_buddy_agent_runtime

# 另开终端：控制面依赖（需 Docker Desktop，启用 WSL2 后端）
cd D:\projects\campus-buddy\services\control-plane
Copy-Item .env.example .env
docker compose up -d
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

注意事项：

- 桌面端首次 `npm install` 会下载 Electron 二进制，耗时较长；网络受限时可为 npm / Electron 配置镜像。
- 仓库统一使用 LF（见 `.gitattributes`），无需调整 `core.autocrlf`。
- 当前骨架中桌面端**不会**自动拉起 Python 运行时与连接器，需要按上面的方式分别启动。
- 路径避免包含中文或空格以外的特殊字符；项目可放在 `D:\projects\campus-buddy`。

## 开发约定

- 新增接口：先改 `packages/contracts`（OpenAPI / MCP schema），再实现各端并补测试。
- 提交信息使用 Conventional Commits（`feat:` / `fix:` / `chore:` / `docs:`）。
- 代码注释使用中文。
- 不提交任何真实校园账号、Cookie、Token；本地配置统一放在 `.env`（已被忽略）。

## 当前状态

骨架阶段：所有入口均为占位实现，尚未接入真实校园系统与业务逻辑。后续按 ADR 逐步补齐。
