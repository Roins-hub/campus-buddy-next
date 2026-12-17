# apps/desktop

校园搭子桌面端（Electron 45 + React 19 + TypeScript + Vite + Tailwind CSS 4）。当前实现 **P1-A M3**：使用**本地 mock 控制面**与 **example-univ fixture 连接器**跑通账号、学校选择、校园绑定、校历/课表/成绩/考试与 ICS/CSV 手工导入课表的完整闭环；不访问任何真实学校系统。真实控制面 HTTP 与 Python 连接器 MCP 接入在 M4 联调时替换 `src/main/mock/` 下的实现。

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
│   ├── index.ts            # Electron 装配：窗口、安全基线、外链/导航守卫、绑定页模态窗口
│   ├── ipc.ts              # 全部 P1-A IPC 处理器 + senderFrame/zod 校验
│   ├── state/store.ts      # 本地 JSON 存储（settings / mock 账号状态）
│   ├── mock/
│   │   ├── fixture-data.ts       # 虚构 example-univ 数据（与契约示例 profile、M2 fixture 对齐）
│   │   ├── mock-control-plane.ts # 设备优先账号 + 邮箱验证码绑定/登录（演示码 123456）
│   │   └── mock-connector.ts     # 本机回环绑定页（127.0.0.1）+ fixture 教务数据
│   └── timetable/
│       ├── parser.ts       # ICS/CSV 解析、周次过滤、导入课表生成课表
│       └── service.ts      # 按学校隔离的本地存储
├── preload/index.ts        # contextBridge 暴露具名 campusBuddy API（无通用 ipcRenderer）
└── renderer/src/
    ├── App.tsx             # 启动加载、登录门禁、侧边导航、切校确认弹窗
    ├── ui.tsx              # 基础组件与样式
    └── pages/              # 登录、学校选择、绑定卡、今天、课表、成绩、考试、导入、我的
tests/                      # vitest：IPC zod、IPC 处理器全链路、mock 连接器绑定页、导入解析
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
npm test             # vitest：IPC zod 校验、IPC 全链路、绑定页安全、导入解析（19 项）
npm run build        # 产物输出到 apps/desktop/out/
npm run dev          # 启动 Vite + Electron 开发窗口
```

演示流程（`npm run dev`）：

1. 首次启动自动进入「选择学校」→ 选择「示例大学」（虚构学校）。
2. 在「我的」或「今天/课表」点击「绑定学校账号」，在本机弹窗页面输入：学号 `20230134`、任意非空密码（输入 `wrong-password` 可模拟密码错误）、验证码 `7+3`。
3. 绑定成功后查看「今天 / 课表 / 成绩 / 考试」；也可在「导入」页粘贴或选择 CSV/ICS 课表（未绑定时作为兜底）。
4. 「我的 → 切换学校」可验证切校确认与缓存/绑定清理；「退出登录」后用邮箱 + 演示验证码 `123456` 重新登录。

## 当前限制（M3 范围外）

- 控制面与连接器为**桌面端内置 mock/fixture**（仅虚构 `example-univ`），不代表真实后端联调；真实接入（HTTP 控制面 + 设备密钥/JWT + Python 连接器 MCP stdio + 绑定页 URL 传递）在 M4 完成。
- 学校目录为静态单个示例学校；动态学校目录/管理台在学校通过控制面下发后生效。
- 离线缓存策略（课表/校历落盘 TTL）与启动性能指标、自动更新、诊断包导出、管理台/搭子/知识库/助手（P1-B～P1-E）未包含在本切片。
- 课表视图提供今天/明天/本周/下周与周次过滤；成绩/考试暂不支持历史学期切换（mock 数据为当前学期）。
