# apps/desktop

校园搭子桌面端（Electron 45 + React 19 + TypeScript + Vite + Tailwind CSS 4）。当前实现 **P1-A M4**：在 M3 闭环基础上完成**真实三端联调** —— 桌面端 ↔ FastAPI 控制面（HTTP + Ed25519 设备密钥/JWT）↔ Python 连接器（MCP stdio，`example-univ` fixture profile）。默认仍为离线 `mock` 模式；设置 `CAMPUS_DESKTOP_BACKEND=real` 启用真实联调。控制面与连接器均使用虚构 `example-univ` + 匿名化 HTML fixture，**不访问任何真实学校系统**。

## 技术栈

- Electron 45（`package.json` engines：Node.js `>=22.12 <23`；本地 Node 26 也可构建，仅有引擎警告）
- React 19 + TypeScript 5.9 + Vite 8（electron-vite 6）+ Tailwind CSS 4
- zod（IPC 入参校验）、vitest（主进程/共享逻辑单元测试）

## 目录

```
src/
├── shared/                 # 主进程与渲染层共享（无 Electron/Node 依赖，可测试）
│   ├── ipc-types.ts        # 与 packages/contracts/ipc/channels.yaml 对齐的类型
│   ├── ipc-schemas.ts      # zod 入参校验（主进程执行前校验）
│   ├── bridge.ts           # preload 具名 API 类型
│   ├── errors.ts           # 错误 kind → 中文用户文案
│   └── format.ts           # 脱敏、日期/教学周工具
├── main/
│   ├── index.ts            # Electron 装配：窗口、安全基线、外链/导航守卫、绑定页模态窗口、mock/real 后端选择
│   ├── ipc.ts              # 全部 P1-A IPC 处理器 + senderFrame/zod 校验（统一后端接口，含绑定证明上传/解绑清理）
│   ├── backend/types.ts    # ControlPlaneBackend / ConnectorBackend 接口（mock 与 real 共用）
│   ├── control-plane/client.ts  # 真实控制面 HTTP 客户端：Ed25519 设备密钥、挑战/JWT、邮箱、学校、绑定证明、safeStorage 编码
│   ├── connector/
│   │   ├── mcp-client.ts   # MCP stdio 客户端（newline JSON-RPC、BIND_URL 事件、超时/崩溃映射、自动重启）
│   │   ├── real-connector.ts # MCP 工具 → IPC 契约映射 + 绑定页窗口回调
│   │   └── launch.ts       # 连接器子进程启动配置（venv Python 优先，退回 uv run）
│   ├── state/store.ts      # 本地 JSON 存储（settings / mock 账号状态）
│   ├── mock/
│   │   ├── fixture-data.ts       # 虚构 example-univ 数据（与契约示例 profile、M2 fixture 对齐）
│   │   ├── mock-control-plane.ts # 设备优先账号 + 邮箱验证码绑定/登录 + 学校目录（演示码 123456）
│   │   └── mock-connector.ts     # 本机回环绑定页（127.0.0.1）+ fixture 教务数据
│   └── timetable/
│       ├── parser.ts       # ICS/CSV 解析、周次过滤、导入课表生成课表
│       └── service.ts      # 按学校隔离的本地存储
├── preload/index.ts        # contextBridge 暴露具名 campusBuddy API（无通用 ipcRenderer）
└── renderer/src/
    ├── App.tsx             # 启动加载、登录门禁、侧边导航、切校确认弹窗
    ├── ui.tsx              # 基础组件与样式
    └── pages/              # 登录、学校选择、绑定卡、今天、课表、成绩、考试、导入、我的
tests/                      # vitest：IPC zod、IPC 全链路、绑定页安全、导入解析、MCP 客户端、控制面客户端、真实三端集成（默认跳过）
```

## 已实现功能（P1-A）

| 页面/模块 | 行为 |
| --- | --- |
| 登录 | 首次启动由主进程静默注册设备账号（不强制邮箱/手机号）；退出后可用邮箱验证码重新登录（演示环境固定 123456） |
| 学校选择 | 按名称/简称/城市/域名搜索（IPC 走 `campus:school:list`），展示校区与能力标签；首次选择直接进入，已有学校时切换需在弹窗中二次确认；切换会调用 `connector.logout()` 清空原学校绑定与缓存，并回到未绑定 |
| 校园绑定 | 未绑定时只展示绑定引导（不展示假数据）；点击绑定由主进程启动 `127.0.0.1` 随机端口的本机绑定页模态窗口（CSP `default-src 'self'`、一次性令牌、同源校验、不在应用界面出现密码框）；成功只回显掩码账号与能力；支持换绑、退出绑定、超时/密码错误/验证码提示 |
| 今天 | 校历卡（日期/星期/教学周/学期/备注）+ 今日课程；未绑定时展示绑定引导与手工导入提示 |
| 课表 | 今天/明天/本周/下周视图、单双周过滤、来源标注（学校系统 / 手工导入）；未绑定且无导入时给出引导 |
| 成绩 / 考试 | 绑定后展示；成绩含学分加权 GPA 并标注「仅供参考，以教务处为准」；考试含时间/考场/座位；空态与错误重试 |
| 导入（`F-ACADEMIC-05`） | ICS/CSV 本地解析（支持中文/英文表头、周一…周日、单双周），按学校隔离保存；导入后「今天/课表」以 `source=manual_import` 展示今日课程；支持清空 |
| 我的 | 设备账号与邮箱绑定（演示码 123456）、退出登录、学校与绑定状态、隐私与只读声明、应用版本信息 |

## 安全基线

- 主窗口：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webSecurity: true`；preload 只暴露具名 `window.campusBuddy` 方法，不暴露 `ipcRenderer`。
- 所有 IPC：`event.senderFrame === 主窗口 main frame` 校验 + zod 入参校验（strict，拒绝多余字段）；未注册的通道不会暴露给渲染层。
- 外链与导航：`setWindowOpenHandler` 一律 deny，`will-navigate` 仅允许应用自身地址；外部地址仅允许 `https` 且主机属于当前学校 `domains`（如 `*.example.edu.cn`），其余交给系统浏览器前先校验。
- 绑定窗口：独立内存会话（`partition`）、无 preload、禁止新窗口、只允许在绑定页同源内导航；页面不含外部资源，不在应用内渲染密码输入框。
- 本地存储只保存设置（选中学校、主题）与 mock 账号状态（随机 userId、邮箱掩码）；**不保存校园密码、Cookie 或完整学号**（密码只在绑定页提交给 mock 连接器内存态；真实实现由连接器写入 OS 钥匙串）。

## 本地开发与验证（Windows PowerShell 7）

```powershell
cd apps\desktop
npm install
npm run typecheck    # 渲染层 + 主进程/预加载/共享/测试
npm test             # vitest：IPC zod、IPC 全链路、绑定页安全、导入解析、MCP 客户端、控制面客户端（24 项；真实集成默认跳过）
npm run build        # 产物输出到 apps/desktop/out/
npm run dev          # 启动 Vite + Electron 开发窗口（默认 mock 模式；真实模式见下）
npm run package:dir  # 未打包目录：release/win-unpacked/（需要 node_modules/electron/dist，见下方说明）
npm run package:win  # Windows 预览包：release/campus-buddy-<version>-<arch>-setup.exe 与 -portable.exe
```

演示流程（`npm run dev`）：

1. 首次启动自动进入「选择学校」→ 选择「示例大学」（虚构学校）。
2. 在「我的」或「今天/课表」点击「绑定学校账号」，在本机弹窗页面输入：学号 `20230134`、任意非空密码（输入 `wrong-password` 可模拟密码错误）、验证码 `7+3`。
3. 绑定成功后查看「今天 / 课表 / 成绩 / 考试」；也可在「导入」页粘贴或选择 CSV/ICS 课表（未绑定时作为兜底）。
4. 「我的 → 切换学校」可验证切校确认与缓存/绑定清理；「退出登录」后用邮箱 + 演示验证码 `123456` 重新登录。

## M4 真实联调模式（控制面 HTTP + Python 连接器 MCP stdio）

默认后端为 `mock`（内置 fixture，离线演示）。设置 `CAMPUS_DESKTOP_BACKEND=real` 后改为真实联调：

| 环境变量 | 说明 |
| --- | --- |
| `CAMPUS_DESKTOP_BACKEND=real` | 启用真实控制面 + 真实 Python 连接器；默认 `mock` |
| `CAMPUS_DESKTOP_CONTROL_PLANE_URL` | 控制面地址，默认 `http://127.0.0.1:8000` |
| `CAMPUS_DESKTOP_REPO_ROOT` | 仓库根目录（开发模式自动推断为 `apps/desktop/../..`） |
| `CAMPUS_DESKTOP_CONNECTOR_DIR` | 连接器目录，默认 `<repo>/apps/campus-connector` |
| `CAMPUS_DESKTOP_CONNECTOR_PYTHON` | 指定 Python 可执行文件；默认优先连接器目录 `.venv` 的 Python，否则 `uv run python -m campus_connector` |
| `CAMPUS_CONNECTOR_SECRET_BACKEND` | 连接器凭据存储：`keyring`（真实运行）或 `memory`（本地/集成测试） |

真实模式实现要点：

- **账号**：`ControlPlaneClient` 首次启动生成 Ed25519 设备密钥（私钥经 Electron `safeStorage` 加密保存到 `control-plane-session.json`，不可用时退回 `plain:` 编码并仅用于本地开发），调用 `/auth/device/register` → `/auth/device/challenge` → 签名 → `/auth/device/token` 获取短时 JWT；401 自动用设备私钥重新换令牌并重试一次；退出登录置 `loggedOut` 标记，之后可用邮箱验证码登录。
- **绑定**：`auth_bind` 工具执行期间，Python 连接器向 stderr 输出 `BIND_URL=http://127.0.0.1:<port>/bind?t=...` 事件行；`McpConnectorClient` 解析该行并打开本机绑定页模态窗口；绑定成功后工具返回 `maskedAccount`、`capabilities` 与随机 `subjectRef`，桌面端用设备私钥按契约 canonical 原文签名并调用 `POST /v1/bindings/attest` 上传绑定证明；解绑/切校时调用 `DELETE /v1/bindings/{id}` 尽力清理云端绑定。
- **MCP 客户端**：`McpConnectorClient` 用 newline-delimited JSON-RPC 2.0 完成 `initialize` / `notifications/initialized` / `tools/list` / `tools/call`；进程崩溃或超时映射为 `UPSTREAM_DOWN`，下次调用自动重启连接器进程。
- **教务查询**：校历/课表/成绩/考试经 MCP 工具返回；未绑定且无手工导入时返回 `AUTH_REQUIRED`；手工导入（ICS/CSV）仍在桌面端本地解析并按学校隔离存储。

### 真实联调本地启动（Windows PowerShell 7）

```powershell
# 1) 启动控制面（SQLite + seed example-univ；email_mode=console 把验证码输出到服务端日志）
cd services\control-plane
$env:CAMPUS_CP_DATABASE_URL = "sqlite:///./campus-dev.db"
$env:CAMPUS_CP_ENVIRONMENT = "local"
uv sync
uv run python -m app.seed
uv run uvicorn app.main:app --port 8000

# 2) 启动桌面端（另开窗口；连接器 fixture 模式走 apps\campus-connector\\.venv）
cd apps\desktop
npm install
$env:CAMPUS_DESKTOP_BACKEND = "real"
$env:CAMPUS_DESKTOP_CONTROL_PLANE_URL = "http://127.0.0.1:8000"
$env:CAMPUS_CONNECTOR_SECRET_BACKEND = "memory"   # 本地 fixture 演示；真实运行请使用 keyring
npm run dev
```

### 真实三端集成测试（CI `integration` job 同样运行）

```powershell
# 先按上面启动控制面（或任意端口），把 stderr 重定向到日志文件以便读取邮箱验证码
cd apps\desktop
$env:CAMPUS_INTEGRATION = "1"
$env:CAMPUS_DESKTOP_CONTROL_PLANE_URL = "http://127.0.0.1:18000"
$env:CAMPUS_INTEGRATION_EMAIL_LOG = "C:\path\to\control-plane.err.log"
$env:CAMPUS_CONNECTOR_SECRET_BACKEND = "memory"
npm run test:integration
```

集成测试覆盖：设备注册/挑战/签名换 JWT → 邮箱验证码绑定（验证码只从控制面日志读取）→ 学校搜索（名称/城市/域名）与选择 → 真实 Python 连接器启动与未绑定 `AUTH_REQUIRED` → 本机回环绑定页完成登录 → 绑定证明上传控制面（设备私钥验签）→ 校历/课表/成绩/考试 → 解绑并删除云端绑定 → 连接器退出。

## 打包与签名（试点准备）

配置见 `electron-builder.yml`（`appId: cn.campusbuddy.desktop`，产品名 `Campus Buddy`，可执行文件 `campus-buddy.exe`）：

- **产物**：`npm run package:win` 生成 `release/campus-buddy-0.1.0-x64-setup.exe`（NSIS，可选安装目录、桌面/开始菜单快捷方式）与 `release/campus-buddy-0.1.0-x64-portable.exe`（便携版）；`npm run package:dir` 仅生成 `release/win-unpacked/`。
- **运行时**：`electronDist: node_modules/electron/dist` 直接使用本地已安装的 Electron 运行时，打包阶段不再从网络下载 Electron。若本机 `node_modules/electron/dist` 不存在（部分 npm 版本默认不执行安装脚本），先执行 `node node_modules/electron/install.js`，或参考 `apps/desktop/README.md` 在 CI（`package-windows` job 使用 `npm ci`）中验证。
- **代码签名**：证书不写入仓库，通过环境变量注入（Windows：`CSC_LINK` / `CSC_KEY_PASSWORD`，或 `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`；未配置时 electron-builder 会跳过签名，仅用于内部预览）。正式试点发布前需采购 OV/EV 代码签名证书（建议带时间戳），并在干净 Windows 机器上验证 SmartScreen 与杀毒软件告警。CI `package-windows` 产生的是**未签名预览包**，不得对外分发。
- **应用图标**：当前未提供自定义图标（使用 Electron 默认图标，构建时有提示）；正式发布前将 `.ico` 放入 `build/` 并在 `electron-builder.yml` 配置 `win.icon`。
- **连接器运行时**：安装包目前只包含桌面端（默认 mock 后端可离线演示）；真实模式需要本机 Python 连接器（`CAMPUS_DESKTOP_CONNECTOR_PYTHON` 指向 Python 或 `uv` 可用，并按 [docs/pilot/SCHOOL-ONBOARDING.md](../../docs/pilot/SCHOOL-ONBOARDING.md) 配置 profile）。把 Python 连接器打包为侧车（如 PyInstaller 可执行文件放入 `extraResources`）属于试点发布待办，见 [docs/pilot/PILOT-CHECKLIST.md](../../docs/pilot/PILOT-CHECKLIST.md)。

已在本机验证：`npm run package:dir` 与 `npm run package:win` 成功生成 `win-unpacked/`（`app.asar` 含 `out/main`、`out/preload`、`out/renderer`、`node_modules/zod` 与 `package.json`）、NSIS 安装包与便携版 exe（未签名）。

## 当前限制（M4 范围外）

- 真实学校尚未接入：控制面与连接器仍使用虚构 `example-univ` profile + 匿名化 HTML fixture（无真实学校授权/测试账号）；真实学校接入流程与模板见 [docs/pilot/](../../docs/pilot/README.md)，只需新增 profile（必要时补 kit）并获取书面授权。
- `SafeStorage` 编码仅在 Electron 运行时可用；无 Electron 的集成测试使用 `plain:` 编码（临时目录）。真实 Connector 凭据存储默认为 `keyring`，fixture 联调可用 `memory`。
- 桌面端外链白名单当前固定为 `example-univ` 域名；多学校动态域名随控制面学校目录扩展。
- 连接器进程重启后内存会话丢失（钥匙串保留凭据但未实现静默重登）；退出登录后需重新绑定或登录。
- 学校目录为控制面返回的已接入学校（当前 seed 仅 `example-univ`）；管理台、搭子、知识库、助手（P1-B～P1-E）、自动更新、诊断包导出、离线缓存策略与历史学期切换不在本切片。
