# 0001 采用「桌面端 + 本地运行时 + 云端控制面」三层架构

- 状态：已接受
- 日期：2026-12-17

## 背景

校园搭子需要在学生本机完成与校园系统的交互，同时提供跨设备的账号、会话同步和需要服务端算力的能力（生成任务、计费等）。校园系统普遍只支持网页登录，认证态与网络环境都在本机。

## 决策

拆成三层，各自独立进程、独立依赖：

1. `apps/desktop`：Electron + React 桌面端，只负责界面、窗口、IPC 与进程编排。
2. `apps/agent-runtime`：Python + camel-ai 本地智能体运行时，负责多智能体编排与工具调用。
3. `apps/campus-connector`：Python MCP（stdio）连接器，封装门户 / 教务 / 学工等校园系统访问。
4. `services/control-plane`：FastAPI 云端控制面，承载账号、同步、任务与计费，依赖 PostgreSQL、Valkey 与对象存储。

## 理由

- 校园登录态与内网访问必须留在本机，不适合放到云端。
- Python 生态（camel-ai、校园系统 SDK）与前端生态分离，避免在 Electron 内嵌 Python 运行时带来的打包与升级复杂度。
- MCP 作为连接器协议，可被桌面端或其他 MCP 客户端复用。
- 云端只做增值能力，断网时桌面端仍可完成基础交互。

## 影响

- 桌面端需要管理两个本地子进程的生命周期、端口与健康检查。
- 三个进程之间必须版本对齐，依赖 `packages/contracts` 的契约与版本号约束。
- 本地部署链路变长（Postgres / Valkey / 对象存储），CI 需要提供 compose 环境。

## 备选方案

- 单进程 Electron + Node 后端：无法复用 camel-ai 与 Python 校园 SDK。
- 全部云端化：无法满足校园系统登录态与本机网络要求。
