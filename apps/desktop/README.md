# apps/desktop

校园搭子桌面端（Electron 45 + React 19 + TypeScript + Vite + Tailwind CSS 4）。已实现 **P1-A（账号与校园闭环）**、**P1-B（助手闭环）**、**P1-C（搭子与审核）**、**P1-D（隐私中心）**、**P1-E1（校历生效与先发后审提示）** 与 **P1-E 发布硬化（更新检查与签名校验）**：登录/学校选择/校园绑定/校历课表成绩考试/ICS-CSV 导入、「助手」页（流式问答、工具卡片、引用列表、取消/重试、首次提问 AI 告知、换校/换号清空会话）、「广场」与「通知」页签（同校浏览筛选、发布/修改重提、详情与联系方式可见性、报名与报名管理、移除/关闭、举报、申诉、我的发布/申请/举报、展示资料；通知未读徽标与点击定位），「隐私」页签（隐私摘要、用途同意/撤回、一键导出 JSON、删除账号与本机清理、绑定前隐私摘要主动同意门禁），real 模式优先使用控制面校历计算今天/周次/备注与「刷新校历」按钮，以及「我的」页检查更新（stable/beta、签名清单校验、升级/回滚提示）；**P1-G 用户自建学校**：学校选择页可自由添加自己的学校（基础信息 + 可选高级教务适配器配置，提交即生效进入公共目录），成功后一次性展示控制台维护者账号初始密码，`source=user` 卡片显示「用户自建」标识，真实模式按所选学校写入连接器 profile 并重启子进程（无适配器学校回退手工导入/知识库/助手）；**P1-H 自助适配器连接自测与配置完善**：添加学校高级配置区补全默认路径/字段映射/能力/出站白名单说明，新增“测试配置并诊断连接”按钮与内联诊断报告（总体状态、逐项检查、能力/白名单摘要）；已保存的自建学校卡片可“诊断适配器”复测；诊断在本机由独立临时连接器子进程执行，不登录、不提交凭据、不打断当前学校绑定会话。

- 默认 `mock` 模式：离线演示，不访问控制面与真实学校系统（内置确定性的 mock 助手 + fixture 连接器 + 内存 mock 社区：命中违规词自动驳回、其余自动通过以模拟人工复核；真实控制面默认先审后发，学校可配置先发后审）。
- `CAMPUS_DESKTOP_BACKEND=real`：桌面主进程 → 本机 agent-runtime（按需拉起，`/v1/runs` SSE）→ 控制面模型网关；教务工具经主进程本机回环 toolBridge 复用已绑定连接器会话；校历优先读取控制面 `GET /schools/{slug}/calendar`（未配置回退连接器）；广场与通知直接调用控制面 `/v1/community/**`、`/v1/notifications/**`（携带 `X-School-Id`）。`example-univ` 仍使用虚构示例 profile + 匿名化 HTML fixture；用户自建学校按其自助适配器生成 profile（写入 `userData/profiles/<slug>.profile.json`，仅按 egressAllowlist 访问其填写的 https 学校地址），未配置适配器时不传 profile（连接器返回 `NOT_CONFIGURED`，回退 ICS/CSV 手工导入与知识库/助手），**凭据仍只在本机输入且不上云**。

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
│   ├── privacy.ts          # 隐私中心共享常量（用途 privacy_summary、策略版本 2026-12-17、30 天硬删说明）
│   ├── errors.ts           # 错误 kind → 中文用户文案
│   └── format.ts           # 脱敏、日期/教学周工具
├── main/
│   ├── index.ts            # Electron 装配：窗口、安全基线、外链/导航守卫、绑定页模态窗口、mock/real 后端选择、chat 事件转发
│   ├── ipc.ts              # 全部 IPC 处理器 + senderFrame/zod 校验（统一后端接口，含绑定证明上传/解绑清理、chat:send/cancel、换校/换号/退出清空会话）
│   ├── backend/types.ts    # ControlPlaneBackend / ConnectorBackend / ChatBackend 接口（mock 与 real 共用）
│   ├── control-plane/client.ts  # 真实控制面 HTTP 客户端：Ed25519 设备密钥、挑战/JWT、邮箱、学校（含 P1-G createSchool/getSchoolAdapter）、绑定证明、safeStorage 编码、getAccessToken、getSchoolCalendar、广场/通知（X-School-Id + Idempotency-Key）
│   ├── calendar.ts         # 控制面校历配置 → 今天卡片/课表周次纯函数（学期/第 1 周周一/假期/未开学提示/课表周次覆盖）
│   ├── update.ts           # P1-E 发布硬化：semver 比较、更新清单规范原文与 Ed25519 签名校验（fail closed）
│   ├── chat/
│   │   ├── tool-bridge.ts      # 本机回环工具桥（127.0.0.1 随机端口 + 每次运行一次性令牌；仅 4 个只读教务工具白名单；复用连接器会话）
│   │   ├── agent-client.ts     # 本地 agent-runtime 客户端：POST /v1/runs、SSE events 解析、cancel、Problem 映射
│   │   ├── runtime-process.ts  # agent-runtime 启动配置解析（venv Python 优先，退回 uv run）与按需拉起/healthz 等待/退出清理
│   │   └── real-chat.ts        # 真实助手链路：签发/吊销 toolBridge 令牌、转发运行事件、取消/重置/失败映射
│   ├── connector/
│   │   ├── mcp-client.ts   # MCP stdio 客户端（newline JSON-RPC、BIND_URL 事件、超时/崩溃映射、自动重启；P1-G reconfigure 切校/切 profile 重启）
│   │   ├── real-connector.ts # MCP 工具 → IPC 契约映射 + 绑定页窗口回调
│   │   ├── launch.ts       # 连接器子进程启动配置（venv Python 优先，退回 uv run；支持按学校覆盖 profile 与禁用 fixture）
│   │   └── profile-files.ts # P1-G 按所选学校写入 userData/profiles/<slug>.profile.json 与解析连接器启动配置
│   ├── state/store.ts      # 本地 JSON 存储（settings / mock 账号状态）；白名单含 selectedSchoolSlug/theme/chatAiNoticeAcknowledged
│   ├── mock/
│   │   ├── fixture-data.ts       # 虚构 example-univ 数据（与契约示例 profile、M2 fixture 对齐）
│   │   ├── mock-control-plane.ts # 设备优先账号 + 邮箱验证码绑定/登录 + 学校目录 + 隐私中心（同意/示例导出/删除重置）
│   │   ├── mock-community.ts     # 离线 mock 社区：内存帖子/报名/举报/申诉/通知/资料 + 模拟机审（按当前学校隔离）
│   │   ├── mock-connector.ts     # 本机回环绑定页（127.0.0.1）+ fixture 教务数据
│   │   └── mock-chat.ts          # 离线 mock 助手：确定性规则 + 示例知识库 + 连接器查询，事件结构与 agent-runtime 一致
│   └── timetable/
│       ├── parser.ts       # ICS/CSV 解析、周次过滤、导入课表生成课表
│       └── service.ts      # 按学校隔离的本地存储
├── preload/index.ts        # contextBridge 暴露具名 campusBuddy API（无通用 ipcRenderer；含 chat.send/cancel/onEvent）
└── renderer/src/
    ├── App.tsx             # 启动加载、登录门禁、侧边导航（含通知未读徽标）、切校确认弹窗、隐私摘要同意弹窗、删除回执页、会话重置 token
    ├── chat-model.ts       # 助手消息状态与事件归约（纯函数，可单测）
    ├── community-model.ts  # 广场文案、表单校验、报名按钮状态、通知 link 解析（纯函数，可单测）
    ├── privacy-model.ts    # 隐私摘要文案、用途定义、同意状态判断与时间格式化（纯函数，可单测）
    ├── ui.tsx              # 基础组件与样式
    └── pages/              # 登录、学校选择（含添加我的学校表单与维护者凭据一次性展示）、绑定卡、今天、课表、成绩、考试、导入、我的、隐私中心（PrivacyPage）、
                            # 助手（ChatPage）、广场（CommunityPage）与 community/PostForm、community/PostDetail、通知（NotificationsPage）
tests/                      # vitest：IPC zod、IPC 全链路、绑定页安全、导入解析、MCP 客户端（含 reconfigure）、控制面客户端（含社区、隐私与自建学校/适配器）、
                            # 按校连接器 profile 解析、工具桥、agent-runtime 客户端、助手链路、消息归约、mock 助手、广场/隐私模型与 mock 社区、真实集成（默认跳过）
```

## 已实现功能（P1-A）

| 页面/模块 | 行为 |
| --- | --- |
| 登录 | 首次启动由主进程静默注册设备账号（不强制邮箱/手机号）；退出后可用邮箱验证码重新登录（演示环境固定 123456） |
| 学校选择 | 按名称/简称/城市/域名搜索（IPC 走 `campus:school:list`），展示校区与能力标签；首次选择直接进入，已有学校时切换需在弹窗中二次确认；切换会调用 `connector.logout()` 清空原学校绑定与缓存，并回到未绑定 |
| 校园绑定 | 未绑定时只展示绑定引导（不展示假数据）；点击绑定由主进程启动 `127.0.0.1` 随机端口的本机绑定页模态窗口（CSP `default-src 'self'`、一次性令牌、同源校验、不在应用界面出现密码框）；成功只回显掩码账号与能力；支持换绑、退出绑定、超时/密码错误/验证码提示 |
| 今天 | 校历卡（日期/星期/教学周/学期/备注）+ 今日课程 +「刷新校历」按钮；real 模式优先按控制面校历计算并展示（假期「假期中」、未开学「学期未开始，X 开学」），未配置回退连接器；未绑定时展示绑定引导与手工导入提示 |
| 课表 | 今天/明天/本周/下周视图、单双周过滤、来源标注（学校系统 / 手工导入）；未绑定且无导入时给出引导 |
| 成绩 / 考试 | 绑定后展示；成绩含学分加权 GPA 并标注「仅供参考，以教务处为准」；考试含时间/考场/座位；空态与错误重试 |
| 导入（`F-ACADEMIC-05`） | ICS/CSV 本地解析（支持中文/英文表头、周一…周日、单双周），按学校隔离保存；导入后「今天/课表」以 `source=manual_import` 展示今日课程；支持清空 |
| 我的 | 设备账号与邮箱绑定（演示码 123456）、退出登录、学校与绑定状态、隐私与只读声明（可跳转隐私中心）、应用版本信息 |
| 助手（P1-B） | 首次提问前一次性告知「问题与脱敏后的必要字段会发送给模型」并需确认；流式输出（`message.delta` 增量拼接）；工具卡片（中文动作名/参数摘要/结果摘要/失败原因，不展示内部工具英文名）；引用列表（文档标题 + 页码/章节 + 摘录，点击走外链白名单打开官方来源）；停止回答 / 失败重试 / 重新生成；清空会话；未绑定时提示可咨询制度但个人查询会引导绑定（不展示示例数据）；切换学校、换绑账号、退出绑定/登录时取消进行中的回答并切换新 `conversationId`（不引用上一账号上下文） |
| 隐私中心（P1-D） | 「隐私」页签：隐私摘要（采集什么/存在哪/给谁看/怎么删，策略版本 `2026-12-17`）；用途同意列表与授权/撤回（`privacy_summary` 绑定前置、匿名遥测、云端模型编排）；一键导出 JSON 保存到 `userData/exports/privacy-export-<工单号>.json` 并展示保存路径/工单号/生成时间；删除账号二次确认 → 云端立即匿名化并返回删除工单与 30 天硬删时间 → 立即清除本机连接器会话、助手记录、课表缓存、本地设置与控制面设备/会话并展示删除回执；**09-A1 绑定门禁**：未同意当前版本隐私摘要时点击绑定会先弹出隐私摘要确认（主进程 `campus:connector:bind` 同样校验并返回 `CONSENT_REQUIRED`），同意后自动继续绑定，撤回后再次绑定需重新同意 |
| 广场（P1-C） | 同校列表（仅已通过审核 published/closed）：按类型（学习/运动/组队/活动/求助）、时间（今天/本周/全部）、校区、关键词筛选，分页加载；发布/修改重提表单（类型/标题/说明/时间/地点或校区/人数上限/联系方式/可见性，必填缺失不可提交）；详情展示发起人匿名昵称与自填学院（不展示学号）、已报名人数与剩余名额、报名按钮状态（我的帖子/审核中/已申请/已报名成功/已满/已结束/已下架）；联系方式默认仅作者与报名通过者可见，公开后同校可见，作者可随时改回；作者查看报名列表、同意/拒绝、移除报名者、关闭帖子、编辑重提、申诉；举报帖子/作者（选原因+补充，重复举报提示已举报）；「我的发布/我的申请/我的举报/我的资料」；切换学校重置广场上下文 |
| 通知（P1-C） | 侧边栏未读徽标；通知列表（标题/正文/未读标识/时间）；点击标记已读并定位到对应帖子；全部已读；通知正文不含联系方式与敏感正文 |

## P1-B 助手链路实现（mock / real）

- **事件契约**：主进程通过 `campus:chat:event` 向渲染层推送 `{runId, event, data}`，事件枚举与 payload 对齐 `packages/contracts/ipc/channels.yaml` 与 `packages/contracts/openapi/agent-runtime.v1.yaml`；渲染层按 `runId` 归约消息（`src/renderer/src/chat-model.ts`），支持事件早于 `chat.send` 返回时到达。
- **mock 模式**：`MockChatBackend` 不访问网络，按问题关键词调用本地 mock 连接器（课表/成绩/考试/校历）或内置示例知识库（补考/请假/成绩复核，带引用与「不代为提交」声明），未绑定返回 `AUTH_REQUIRED` 引导绑定；用于离线演示与单测。
- **real 模式**：
  - `chat:send` 立即生成 `runId` 返回；主进程取当前学校/能力与控制面 access token，签发一次性 toolBridge 令牌，调用本地 agent-runtime `POST /v1/runs` 并通过 SSE 订阅事件转发渲染层。
  - agent-runtime 需要的教务工具查询由桌面主进程 `ToolBridgeServer`（仅监听 127.0.0.1 随机端口、Bearer 令牌常量时间校验、仅 4 个只读教务工具白名单、拒绝超大请求体）转给已绑定的连接器会话执行；运行结束/取消/重置即吊销令牌。
  - 失败统一映射为 `run.failed {kind, message, retryable}`（如 `AUTH_REQUIRED`、`RATE_LIMITED_API`、`UPSTREAM_DOWN`、`NOT_CONFIGURED`、`CANCELLED`），渲染层显示原因与重试入口。
  - 会话历史只存在本地 agent-runtime 内存（`conversationId` 维度）；渲染层在换校/换号/退出/清空时更换 `conversationId` 并取消进行中的运行。

## P1-C 搭子广场与通知实现（mock / real）

- **IPC 契约**：`packages/contracts/ipc/channels.yaml` 新增/更新 20 个通道（`campus:community:*` 17 个 + `campus:notify:*` 3 个），全部经 senderFrame + zod 严格校验；渲染层通过具名 `window.campusBuddy.community` / `window.campusBuddy.notify` 调用。
- **real 模式**：`ControlPlaneClient` 调用控制面契约端点（OpenAPI 0.3.0），每次请求带 `X-School-Id`（当前所选学校 UUID）与 Bearer JWT，写操作自动生成 `Idempotency-Key`；业务错误以 `{ok:false,error:{kind,message,retryable}}` 返回并由渲染层映射中文提示。
- **mock 模式**：`MockCommunityBackend` 内存实现同一套接口（帖子/报名/举报/申诉/资料/通知），按学校上下文隔离；为便于离线演示，mock 以「命中违规词（代考/替考/刷单/赌博/色情）自动 rejected、其余自动 published」模拟机审+人工复核，真实控制面一律先审后发并由管理台处置。
- **安全**：不展示学号与邮箱；联系方式仅在控制面按可见性规则返回时才展示；渲染层不缓存凭据；通知正文不包含联系方式；`link` 仅解析站内 `/community/posts/{uuid}` 路径后跳转到广场详情。

## P1-D 隐私中心实现（mock / real）

- **IPC 契约**：`packages/contracts/ipc/channels.yaml` 新增 `campus:privacy:consents`、`campus:privacy:setConsent`，并补充 `campus:privacy:export`（`filePath/requestId/exportedAt/error`）与 `campus:privacy:delete`（`requestId/scheduledAt/error`）响应字段；全部经 senderFrame + zod 严格校验（`delete` 仅接受 `confirm: true`）。
- **real 模式**：`ControlPlaneClient` 调用 `GET/POST /consents`、`POST /privacy/export` + `GET /privacy/export/{id}/download`、`POST /privacy/delete`（写操作带 `Idempotency-Key`）；主进程将导出包写入 `userData/exports/` 后返回 `filePath`；删除成功后调用 `resetAfterDelete()` 清除设备私钥/会话（下次登录重新注册新设备账号）。
- **mock 模式**：`MockControlPlane` 以 `ControlPlaneState.consents` 记录同意，生成与契约同结构的示例导出 JSON（含账号/设备/同意记录，其余数组为空），删除返回 30 天工单并重置为新匿名账号、清空社区内存数据。
- **绑定前门禁（09-A1）**：渲染层 `App.handleBind` 先查询 `campus:privacy:consents`，未同意当前版本 `privacy_summary` 时弹出隐私摘要确认（同意并继续绑定 / 暂不同意）；主进程 `campus:connector:bind` 同样校验并返回 `CONSENT_REQUIRED`，保证 mock/real 与绕过渲染层时行为一致。
- **删除本地清理**：`campus:privacy:delete` 成功后依次清除连接器会话、助手记录、当前学校课表缓存、本地设置、云端绑定（尽力）与控制面设备/会话，渲染层展示删除工单与计划硬删时间后回到选校/登录流程。

## P1-E1 校历生效与先发后审提示（10-A2/A4）

- **校历（10-A2）**：real 模式 `campus:academic:calendar` 优先调用 `ControlPlaneClient.getSchoolCalendar(slug)` 读取管理台保存的校历，由 `src/main/calendar.ts` 纯函数按「当前日期 + 学期起止 + 第 1 周周一 + 假期」计算 `term/teachingWeek/calendarNote`；未配置（404）或异常回退连接器校历。每次进入「今天」页或点击「刷新校历」都会重新拉取（手动刷新生效，或下次启动/次日生效）。
- **课表周次**：real 模式已绑定连接器且当前日期在控制面学期内时，`campus:academic:schedule` 按控制面校历计算目标周次（`week` 传给连接器并覆盖响应的 `term/teachingWeek`）；手工导入课表仍按导入时指定的学期起始周计算。
- **先发后审文案（10-A4）**：发布/修改表单与广场说明兼容「默认先审后发 / 学校开启先发后审时经机审打码立即发布并进入人工复核」；保存后按返回的帖子状态提示「已发布（进入人工复核队列）」或「已提交审核」。

## P1-E 发布硬化（更新检查与签名清单）

- **更新检查**：real 模式 `campus:update:check` 调用 `ControlPlaneClient.checkDesktopUpdate`（`GET /v1/releases/desktop`），
  控制面按平台/架构/渠道（stable/beta）与当前版本、设备确定性灰度选择目标版本并返回 `direction=upgrade|rollback`；
  桌面端用 `src/main/update.ts` 校验 Ed25519 签名清单（规范原文见 ADR-0012）、sha256 格式、https 下载地址、
  平台/渠道/方向一致性，任何不匹配或未配置 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY` 时 fail closed 返回不可用；
  校验通过后仅向渲染层返回 `version/channel/direction/downloadUrl/sha256/releaseNotes/publishedAt`（不暴露签名原文）。
- **界面**：「我的」页「检查更新」卡片可选择 stable/beta 并展示发现的版本/回滚版本、渠道、sha256 摘要与更新说明。
- **发布脚本**：
  - `node scripts/release-manifest.mjs ...` 计算文件 sha256 并用 `CAMPUS_RELEASE_SIGNING_KEY`（base64 32 字节 Ed25519 种子）生成签名清单 JSON；
  - `node scripts/release-preflight.mjs --require-signing [--require-artifacts]` 校验版本、Windows 签名环境变量与发布产物，
    `npm run package:win:release` 在预览打包后强制执行；`package:win` 仍仅用于未签名预览包；
  - 签名/公证/发布/回滚/备份恢复完整流程见 [docs/ops/RELEASE-RUNBOOK.md](../../docs/ops/RELEASE-RUNBOOK.md)。
- **环境变量**：`CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY`（base64 32 字节 Ed25519 原始公钥，未配置则不提示更新）、
  `CAMPUS_DESKTOP_UPDATE_CHANNEL`（默认 stable，可设 beta；IPC 显式传入 channel 优先）。
- **边界**：本切片不做自动静默安装（不引入 electron-updater）与真实证书签发；真实 EV 证书、Apple 公证与侧车分发方式由运维按手册配置。

## P1-G 用户自建学校与按校动态连接器

- **添加我的学校（IPC `campus:school:create`）**：学校选择页「添加我的学校」表单填写名称/简称/城市/域名/可选 slug 与可选高级适配器配置（认证方式 cas/jw_password、认证入口地址、教务根地址、验证码类型、课表/成绩/考试路径）；提交后调用控制面 `POST /schools`（提交即生效、`source=user`），创建成功一次性展示自动生成的 `school_admin` 控制台维护者用户名与初始密码（提示立即保存，不落盘），点击「我已保存，进入学校」后再选中新学校。
- **来源标识**：`SchoolItem.source` 映射控制面 `platform/user`，列表卡片对用户自建学校显示「用户自建」徽标；官方示例学校保持平台预置无徽标。
- **按校连接器配置（`connector/profile-files.ts` + `McpConnectorClient.reconfigure`）**：真实模式主进程根据当前所选学校准备连接器——`example-univ` 保持既有默认示例 profile + fixture；用户自建且 `GET /schools/{slug}/adapter` 返回 `available=true` 时把生成的 profile 写入 `userData/profiles/<slug>.profile.json`，以该 profile 启动连接器且禁用 fixture；无适配器时不传 profile/fixture（连接器 `NOT_CONFIGURED`，回退手工导入与知识库/助手）。切校、新建或适配器版本变化后重启连接器子进程；外部显式设置的 `CAMPUS_CONNECTOR_PROFILE` / `CAMPUS_CONNECTOR_FIXTURE_DIR` 仍优先。
- **会话与安全**：切校/新建仍复用既有登出清理（原学校绑定与助手会话清空）；控制台初始密码只在创建响应中返回一次，桌面端不持久化；适配器 URL 的 https 公网域名校验由控制面强制（桌面端仅做基本表单校验与错误提示）。

## P1-H 自助适配器连接自测与诊断

- **IPC `campus:school:diagnoseAdapter`**：请求 `schoolSlug` 与 `adapter` 二选一（zod 强校验）；响应 `{ok, report?: {overall, checks, capabilities?, hosts?, profileVersion?}, error?}`。
  - 草稿配置（添加学校表单）：主进程先调控制面 `previewSchoolAdapter`（`POST /schools/adapter/preview` 不落库）拿到预览 profile，写入 `userData/profiles/diagnose-preview.profile.json`，用独立临时 `McpConnectorClient`（带该 profile、禁用默认 fixture）调用连接器 `adapter_diagnose`，完成后关闭子进程；不触碰当前已选学校连接器与会话。
  - 已保存学校（学校卡片）：读取 `GET /schools/{slug}/adapter`；未配置适配器时直接返回“尚未配置自助适配器”的 fail 报告，否则写入 `<slug>.profile.json` 后用同一临时连接器流程诊断。
  - Mock 模式由 `MockConnector.diagnoseAdapter` 返回同结构的离线演示报告（8 项检查）。
- **连接器诊断映射**：`RealConnectorAdapter.diagnoseAdapter` 调用 MCP 工具 `adapter_diagnose`（超时 45s）并映射 `data.overall/checks`；错误映射 `UPSTREAM_DOWN`/`NOT_CONFIGURED`。
- **界面**：`SchoolSelect.tsx` 高级配置说明（默认路径、字段映射、能力与白名单、只读声明）；「测试配置并诊断连接」按钮与内联 `DiagnosisPanel`（总体 pass/warn/fail 徽标、逐项状态与可读原因、能力标签、出站白名单、profile 版本）；`source=user` 且含 academic 能力的学校卡片显示「诊断适配器」按钮。
- **边界**：诊断只读探测登录页与三条教务页面可达性，不登录、不提交凭据、不返回页面原文；控制面预览不发起外部请求；诊断工具不在智能体工具白名单内。

## P1-I 适配器在线编辑、协议族可配置与体验完善

- **我维护的学校与在线编辑**：新增 IPC `campus:school:mine`（`GET /schools/mine`）、`campus:school:getAdapter`（`GET /schools/{slug}/adapter` 带错误语义）、`campus:school:updateAdapter`（`PUT /schools/{slug}/adapter` + `Idempotency-Key`）。学校选择页加载维护学校集合，校卡显示「我维护的」徽标与「编辑适配器」按钮；编辑卡片预填当前配置，支持「保存适配器」（保存后提示新 profile 版本并刷新列表/能力）与「测试配置并诊断连接」（使用当前表单草稿经控制面预览 + 临时连接器诊断，不影响已保存配置）；403/404/422 映射为可读错误。Mock 模式同样支持列表/读取/更新（版本补丁号递增、非维护者 403、未知学校 404）。
- **协议族 kit 与字段映射/学期编码可视化配置**：`AdapterConfigFields.tsx` 复用于添加与编辑表单——选择 `jwglxt_v9`（HTML 页面模式）或 `jwglxt_v9_json`（JSON 接口模式）、填写认证入口/教务根地址与三条路径、可视化编辑 6 个课表字段映射（`courseName/teacher/weekday/periods/weeks/location`）与 3 个学期编码（`1/2/3` → `xqm` 代码），默认值预填且仅与默认不同的项作为覆盖提交，支持“恢复默认映射与编码”；`src/shared/adapter-config.ts`/`adapter-form.ts` 为共用默认值与校验。
- **展示打磨**：课表按星期/节次排序并显示课程门数，本周/下周按星期分组；成绩新增课程数/总学分/加权绩点/学期概览卡片、成绩着色与按绩点/学分排序；考试按时间排序并显示总场次与“最近一场”提示（`src/shared/academic-view.ts`）。
- **桌面通知**：主进程 `notify-poller.ts` 每 30 秒轮询未读通知，首次拉取建立基线不补弹历史；之后仅对本机运行期间新出现的未读 ID 弹 Electron 系统通知（单轮最多 3 条），点击通知聚焦窗口并经 `campus:notify:open` 让渲染进程跳转通知页；设置项 `desktopNotifyEnabled` 默认开启，「我的」页可切换持久化，关闭时仍记录已见避免补弹。
- **更新下载与安装**：`campus:update:download` 仅接受 https 地址、64 位 sha256 与 semver 版本，流式写入 `userData/updates` 临时文件并复核 sha256（不匹配/超限/HTTP 错误立即删除并返回 `CHECKSUM_MISMATCH`/`PAYLOAD_TOO_LARGE`/`UPSTREAM_DOWN`），成功后重命名为 `campus-buddy-<version>-<清洗文件名>`；`campus:update:install` 仅允许启动 `userData/updates` 目录内、存在且非空、扩展名符合当前平台（Windows `.exe/.msi`、macOS `.dmg/.pkg/.zip`、Linux `.AppImage/.deb/.rpm/.tar.gz`）的安装包；账户页在发现更新后展示“下载更新包”→“启动安装程序”与可读错误。
- **打包产物**：`npm run package:win` 已在本机生成 `release/campus-buddy-0.1.0-x64-setup.exe`（约 117 MB）与 `release/campus-buddy-0.1.0-x64-portable.exe`（约 106 MB）及 `release/win-unpacked/`（未签名预览包，启动冒烟通过；正式发布需外部证书并走 `package:win:release` 预检）。

## 界面风格与动效（对齐原项目设计系统）

参考原项目 [Roins-hub/campus-buddy](https://github.com/Roins-hub/campus-buddy)（Eigent 派生设计系统）重建桌面端视觉与动效，不新增第三方依赖（见 [ADR-0018](../../docs/adr/0018-desktop-original-design-system-and-motion.md)）：

- **设计令牌与主题**：`src/renderer/src/assets/main.css` 定义暖中性单色令牌——浅色 `#ffffff / #1f201d`、深色 `#141413 / #f2f2f0`、accent 为墨色/暖白；支持「跟随系统 / 浅色 / 深色」，侧边栏底部一键切换并持久化到设置项 `theme`；语义色（成功/警告/危险/信息）与原项目固定锚点一致。
- **几何与排版**：胶囊按钮（`rounded-full`）、控件圆角 12px、卡片与弹层圆角 16px、hairline 边框与柔和层级投影、紧凑 13px 正文与 11px 元信息；使用原项目 `campus_icon.svg` 作为品牌图标；旧页面残留的 slate/white/emerald 工具类由兼容映射层统一映射到令牌。
- **侧边栏与壳层**：圆角面板侧边栏、分组导航（校园/账户）、32px 导航行 + 线性图标悬停缩放、选中填充块在条目间以 travel 缓动滑动；页面切换进入动效；登录/首次选校/切换学校弹窗均为暖中性表面与弹性缩放进入。
- **自定义下拉框**：`components/Select.tsx` 使用 Portal 弹层（圆角 16px、hairline、浮层投影、选中对勾、悬停高亮、顶部/底部空间自适应与滚动重定位、完整键盘导航）替换全部原生 `<select>`（适配器配置、社区筛选/发帖/详情、成绩排序、导入格式、更新渠道），浅色/深色主题均一致。
- **动效体系**：按原项目 motion 令牌（control 200ms / enter 280ms / exit 180ms / page 420ms / press 120ms / slide 360ms / stagger 45ms；ease-out 与 travel 缓动）实现页面进入、列表错峰、消息进入、弹层/遮罩、提示条、下拉与对勾、骨架微光、按钮按压回弹、卡片悬停上浮、导航图标缩放与主题切换 View Transitions 过渡；尊重 `prefers-reduced-motion: reduce`。

### 全局布局重构（ADR-0020）

在既有暖中性设计令牌上对应用全局信息架构做重设计，不新增依赖（见 [ADR-0020](../../docs/adr/0020-desktop-global-layout-redesign.md)）：

- **壳层**：外层 `bg-shell` + 248px 圆角侧栏（品牌、学校空间卡、分组导航、账户/主题坞）+ 圆角内容面板；面板顶部 52px 全局上下文条（面包屑、日期、校园绑定状态），**顶栏与内容之间不加分隔线**，保持连续画布。
- **视觉体系**：新增反色焦点面板 `.ds-hero`（浅色墨黑 / 深色自动反转为暖白）、`.ds-lift` 悬浮反馈、`bg-shell` 令牌；页面标题 28px + eyebrow + actions，正文基准 14px，`Card` 支持 `padding` 档位，`EmptyState` 支持图标/说明/操作。
- **无缝细节**：助手页输入区不加顶部分割线与底色差，右侧上下文栏不加竖线/底色差，靠浮起的输入卡与工具卡建立层次；空会话不再自动滚动，避免裁掉顶部告知与欢迎区。
- **各页编排**：助手全高工作区（欢迎 hero + 2×2 建议卡 + 右侧上下文栏）；今天为日期 hero + 课程时间线 + 绑定/概览双栏；课表为分段工具条 + 概览条 + 自适应卡片网格；成绩为 GPA 反色卡 + 成绩表；考试为最近一场 hero + 双列卡片；社区/账号为左侧频道/设置导航 + 右侧内容区；通知、导入、隐私为左右分栏；登录为分屏品牌面板 + 登录卡；首次选校为分步引导壳层。
- **兼容性**：保留全部导航标签、文案、IPC/API 契约、BYOK/绑定/隐私/社区等交互逻辑与测试契约；旧页面兼容映射层继续生效。

### 二次调整：去网页感与桌面原生化（ADR-0020 补充）

- **全幅双栏**：去掉外层 `bg-shell` 留边与圆角面板，全幅左侧栏（`bg-sidebar`）与主画布（`bg-app`）以色调区分，不加边框/圆角/壳层阴影；移除主内容区顶部「面包屑 + 日期 + 绑定状态」横栏与 Electron 默认菜单栏，页面直接从内容开始（绑定状态保留在侧栏学校卡，日期保留在「今天」页）。
- **无边框软面板**：`Card` 为无边框 24px 圆角 + 柔和投影，`Badge`、提示条、内部小面板、`EmptyState` 全部去边框/去虚线框；输入框与下拉触发器改为浅填充无边框聚焦显现；按钮高 40px，侧栏导航高 40px。
- **大留白**：移除全部 `eyebrow` 与大写宽字距微标签；页面根间距 `gap-8`、栅格 `gap-6~12`、卡片内边距 `p-6~8`；标题 32px / 正文 14px；课表与成绩统计改为开放式大数字排版；通知页为左侧未读反色概览 + 胶囊筛选，右侧无边框列表/大留白空态。
- **助手页**：欢迎 hero 与 2×2 建议卡在默认 1240×840 窗口内完整显示，上下文右栏改为无边框分段并避免内容被裁切。
- **绑定弹窗**：本机连接器绑定页通过同源 `/bind/bind.css` 使用暖中性样式（品牌页头、软卡片、浅填充输入框、胶囊按钮、成功/错误状态卡，支持系统深色）；绑定模态窗口 560×700，底色随系统明暗切换为 `#f7f6f4` / `#1a1a18`。

## 安全基线

- 主窗口：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webSecurity: true`；preload 只暴露具名 `window.campusBuddy` 方法，不暴露 `ipcRenderer`。
- 所有 IPC：`event.senderFrame === 主窗口 main frame` 校验 + zod 入参校验（strict，拒绝多余字段）；未注册的通道不会暴露给渲染层。
- 外链与导航：`setWindowOpenHandler` 一律 deny，`will-navigate` 仅允许应用自身地址；外部地址仅允许 `https` 且主机属于当前学校 `domains`（如 `*.example.edu.cn`），其余交给系统浏览器前先校验。
- 绑定窗口：独立内存会话（`partition`）、无 preload、禁止新窗口、只允许在绑定页同源内导航；页面不含外部资源，不在应用内渲染密码输入框。
- 本地存储只保存设置（选中学校、主题、AI 告知是否已确认）与 mock 账号状态（随机 userId、邮箱掩码）；**不保存校园密码、Cookie 或完整学号**（密码只在绑定页提交给 mock 连接器内存态；真实实现由连接器写入 OS 钥匙串）。
- 助手链路：access token 只在主进程内存与本地 127.0.0.1 请求头中使用，不写入日志、不进入事件；toolBridge 令牌每次运行一次性签发并吊销；渲染层只收到脱敏事件（工具卡片仅中文标题/参数摘要/结果摘要，引用仅公开文档信息），消息历史不落盘。

## 本地开发与验证（Windows PowerShell 7）

```powershell
cd apps\desktop
npm install
npm run typecheck    # 渲染层 + 主进程/预加载/共享/测试
npm test             # vitest：IPC zod、IPC 全链路、绑定页安全、导入解析、MCP 客户端（含 reconfigure）、控制面客户端（含社区、隐私、校历、更新检查、自建学校/适配器/预览与 P1-I 编辑/更新）、按校连接器 profile 解析、工具桥、agent 客户端、助手链路、消息归约、mock 助手、广场/隐私模型与 mock 社区、校历计算、签名清单校验与发布脚本、P1-I 更新下载校验/安装包限制/通知轮询/适配器表单与展示排序、运行模式/服务器配置校验与 IPC（113 项；真实集成默认跳过）
npm run build        # 产物输出到 apps/desktop/out/
npm run dev          # 启动 Vite + Electron 开发窗口（默认 mock 模式；真实模式见下）
npm run package:dir  # 未打包目录：release/win-unpacked/（需要 node_modules/electron/dist，见下方说明）
npm run package:win  # Windows 预览包：release/campus-buddy-<version>-<arch>-setup.exe 与 -portable.exe
```

演示流程（`npm run dev`）：

1. 首次启动自动进入「选择学校」→ 选择「示例大学」（虚构学校）。
2. 在「我的」或「今天/课表」点击「绑定学校账号」，在本机弹窗页面输入：学号 `20230134`、任意非空密码（输入 `wrong-password` 可模拟密码错误）、验证码 `7+3`。
3. 绑定成功后查看「今天 / 课表 / 成绩 / 考试」；也可在「导入」页粘贴或选择 CSV/ICS 课表（未绑定时作为兜底）。
4. 进入「助手」页（默认页签）：首次需点击「我已知晓，开始提问」；可试问「明天有什么课？」「补考怎么申请？」「本周还剩几节课？」「成绩复核的流程是什么？」；观察流式回答、工具卡片、引用来源、停止回答与清空会话；未绑定时问课表会提示绑定。
5. 进入「广场」页：可直接发布搭子帖（例如标题写「图书馆复习搭子」会自动通过；含「代考」等违规词会被 mock 机审驳回，可在「我的发布」→ 详情修改重提或申诉），切换类型/时间/校区/关键词筛选；在「我的资料」修改匿名昵称与学院；「通知」页查看审核通知并标记已读。
6. 「我的 → 切换学校」可验证切校确认与缓存/绑定清理，助手会话与广场上下文同时清空；「退出登录」后用邮箱 + 演示验证码 `123456` 重新登录。

## M4 真实联调模式（控制面 HTTP + Python 连接器 MCP stdio）

默认后端为 `mock`（内置 fixture，离线演示）。设置 `CAMPUS_DESKTOP_BACKEND=real` 后改为真实联调：

| 环境变量 | 说明 |
| --- | --- |
| `CAMPUS_DESKTOP_BACKEND=real` | 启用真实控制面 + 真实 Python 连接器；默认 `mock` |
| `CAMPUS_DESKTOP_CONTROL_PLANE_URL` | 控制面地址，默认 `http://127.0.0.1:8000` |
| `CAMPUS_DESKTOP_REPO_ROOT` | 仓库根目录（开发模式自动推断为 `apps/desktop/../..`） |
| `CAMPUS_DESKTOP_CONNECTOR_DIR` | 连接器目录，默认 `<repo>/apps/campus-connector` |
| `CAMPUS_DESKTOP_CONNECTOR_PYTHON` | 指定 Python 可执行文件；默认优先连接器目录 `.venv` 的 Python，否则 `uv run python -m campus_connector` |
| `CAMPUS_DESKTOP_AGENT_RUNTIME_URL` | 本地 agent-runtime 地址，默认 `http://127.0.0.1:8765` |
| `CAMPUS_DESKTOP_AGENT_RUNTIME_DIR` | agent-runtime 目录，默认 `<repo>/apps/agent-runtime` |
| `CAMPUS_DESKTOP_AGENT_RUNTIME_PYTHON` | 指定运行 agent-runtime 的 Python；默认优先 `.venv` 的 Python，否则 `uv run python -m campus_buddy_agent_runtime` |
| `CAMPUS_CONNECTOR_SECRET_BACKEND` | 连接器凭据存储：`keyring`（真实运行）或 `memory`（本地/集成测试） |
| `CAMPUS_DESKTOP_UPDATE_CHANNEL` | 默认更新渠道：`stable`（默认）或 `beta`；`campus:update:check` 显式传 `channel` 时以传入为准 |
| `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY` | 更新清单 Ed25519 公钥（base64 32 字节原始公钥）；未配置时更新检查 fail closed 不提示更新 |

真实模式实现要点：

- **账号**：`ControlPlaneClient` 首次启动生成 Ed25519 设备密钥（私钥经 Electron `safeStorage` 加密保存到 `control-plane-session.json`，不可用时退回 `plain:` 编码并仅用于本地开发），调用 `/auth/device/register` → `/auth/device/challenge` → 签名 → `/auth/device/token` 获取短时 JWT；401 自动用设备私钥重新换令牌并重试一次；退出登录置 `loggedOut` 标记，之后可用邮箱验证码登录。
- **绑定**：`auth_bind` 工具执行期间，Python 连接器向 stderr 输出 `BIND_URL=http://127.0.0.1:<port>/bind?t=...` 事件行；`McpConnectorClient` 解析该行并打开本机绑定页模态窗口；绑定成功后工具返回 `maskedAccount`、`capabilities` 与随机 `subjectRef`，桌面端用设备私钥按契约 canonical 原文签名并调用 `POST /v1/bindings/attest` 上传绑定证明；解绑/切校时调用 `DELETE /v1/bindings/{id}` 尽力清理云端绑定。
- **MCP 客户端**：`McpConnectorClient` 用 newline-delimited JSON-RPC 2.0 完成 `initialize` / `notifications/initialized` / `tools/list` / `tools/call`；进程崩溃或超时映射为 `UPSTREAM_DOWN`，下次调用自动重启连接器进程。
- **教务查询**：校历优先读控制面校历配置（未配置回退 MCP 连接器）；课表/成绩/考试经 MCP 工具返回，课表周次在控制面已配置校历时以控制面为准；未绑定且无手工导入时返回 `AUTH_REQUIRED`；手工导入（ICS/CSV）仍在桌面端本地解析并按学校隔离存储。
- **助手**：`RealChatBackend` 通过 `AgentRuntimeSupervisor` 按需拉起本地 agent-runtime（`apps/agent-runtime/.venv` 的 Python 或 `uv run`，`CAMPUS_AGENT_CONTROL_PLANE_URL` 指向当前控制面、`CAMPUS_AGENT_PORT` 取自 runtime URL），运行时工具查询走 `ToolBridgeServer` 回环桥复用已绑定连接器会话；控制面默认 `CAMPUS_CP_AI_PROVIDER=mock` 即可完成真实闭环，配置 `CAMPUS_CP_AI_PROVIDER=openai_compatible` 与 `CAMPUS_CP_AI_*` 后切换为真实云端模型（无需改桌面端）。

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

### 真实端到端集成测试（CI `integration` job 同样运行）

```powershell
# 先按上面启动控制面（或任意端口），把输出重定向到日志文件以便读取邮箱验证码
# 需要先 `uv sync` 三个 Python 项目（特别是 apps/agent-runtime）；agent-runtime 由测试进程的 supervisor 按需拉起
cd apps\desktop
$env:CAMPUS_INTEGRATION = "1"
$env:CAMPUS_DESKTOP_CONTROL_PLANE_URL = "http://127.0.0.1:18000"
$env:CAMPUS_DESKTOP_AGENT_RUNTIME_URL = "http://127.0.0.1:18765"
$env:CAMPUS_INTEGRATION_EMAIL_LOG = "C:\path\to\control-plane.log"
$env:CAMPUS_CONNECTOR_SECRET_BACKEND = "memory"
# P1-C 广场/审核集成：与控制面 CAMPUS_CP_ADMIN_TOKEN 一致
$env:CAMPUS_INTEGRATION_ADMIN_TOKEN = "ci-admin-token-0123456789"
npm run test:integration
```

CI 中控制面需设置 `CAMPUS_CP_AI_RATE_LIMIT_PER_MINUTE=120`（默认 30 对多轮集成测试偏紧）、`CAMPUS_CP_AI_PROVIDER=mock`（默认）与 `CAMPUS_CP_ADMIN_TOKEN`（与 `CAMPUS_INTEGRATION_ADMIN_TOKEN` 一致）；`app.seed` 同时写入 `example-univ` 策略（演示环境允许云编排）、3 份示例知识库文档与示例校历（2026-2027 两学期）。

集成测试覆盖：

- `tests/integration-real.test.ts`：设备注册/挑战/签名换 JWT → 邮箱验证码绑定（验证码只从控制面日志读取）→ 学校搜索（名称/城市/域名）与选择 → 真实 Python 连接器启动与未绑定 `AUTH_REQUIRED` → 本机回环绑定页完成登录 → 绑定证明上传控制面（设备私钥验签）→ 校历/课表/成绩/考试 → 解绑并删除云端绑定 → 连接器退出。
- `tests/integration-chat.test.ts`（P1-B 验收 05-A1～A9 可自动化部分）：supervisor 拉起真实 agent-runtime → 制度检索带文档名/页码/引用、无结果明说 → 未绑定问课表引导绑定且无示例数据 → 绑定后明天课表与课表页数据源一致（日期/星期/教学周/课程/教室）→ 本周剩余课时剔除已过去课程 → 办事指南含材料/入口说明与不代提交声明 → 换绑账号 + 新会话不引用上一账号内容 → 回答与工具卡片无内部工具名/标识 → 首 token 延迟 < 3s → 事件与回答不含 access token/密码/完整学号、运行结束后 toolBridge 令牌已吊销。
- `tests/integration-community.test.ts`（P1-C 验收 06-A1～A10、08-A1～A5 可自动化部分）：两个真实桌面客户端 + 管理台 HTTP（管理员令牌）→ 匿名昵称与学院 → 机审打码（敏感词/学号）与待审仅作者可见 → 管理员驳回（必填理由）→ 修改重提生成新待审项 → 通过发布 → 列表/筛选/详情与联系方式默认隐藏 → 重复申请 409、仅作者决定 403、通过后可见联系方式、名额满 409、移除通知 → 联系方式公开/改回 → 关闭终态不可报名 → 举报重复 409/自举报 400、审核台下架、举报回执与作者通知 → 申诉冲突/管理台通过恢复发布 → 举报用户封禁后禁止发帖 → 审计可查且不含正文/联系方式 → 通知已读与全部已读 → 24 小时发布上限 429。
- `tests/integration-admin-config.test.ts`（P1-E1 验收 10-A2/A3/A4 可自动化部分）：独立新建学校 → 管理端权限 401 → 校历保存/校验/公共读取/桌面 real 客户端读取并按第 1 周周一计算教学周/假期在本学期与修改后刷新生效 → 审计不含备注全文；上传 txt 与两页中文 PDF → `/knowledge/search` 命中并带标题/来源/页码 → 重复 409/不支持 422 → 删除后不可检索 → 审计不含正文；保存先发后审 + 学校敏感词 + 发布上限 1 → 新帖立即可见、进待复核队列、命中自定义词、复核通过保持发布、超限 429 → 复核驳回转 rejected 并通知 → 切回先审后发并清除覆盖恢复默认 → 审计可查。
- `tests/integration-release.test.ts`（P1-E 发布硬化）：管理端权限 401 → 发布 stable 灰度 0（不可见）→ 调灰度 100 → 桌面 real 客户端 `checkDesktopUpdate` 读取并由 `verifyUpdateResponse` 校验 Ed25519 签名（错误公钥 fail closed）→ 发布更高版本后回滚，当前版本收到 `rollback` 到较低有效版本 → beta 渠道隔离并校验 → 列表筛选与 `release.desktop.publish/update/rollback` 审计（不含签名）→ `/readyz` 就绪与 `/metrics` 更新检查/HTTP 计数。
- `tests/integration-privacy.test.ts`（P1-D 验收 09-A1/A3/A5、10-A1/A5 可自动化部分）：真实控制面 + 桌面真实客户端 + 管理端 HTTP → 管理端无/错/普通用户令牌 401 → 学校列表（profile 版本/能力）→ 新建学校（重复 slug 409）→ 公开目录可见 → 编辑名称/能力/profile 版本 → 停用后社区租户 403 → 启用 → 学校审计检索与 `school.create/update` 记录 → 同意记录与撤回 → 导出包仅含本人数据且不含 token/设备公钥/他人信息 → 越权下载 404 → 删除账号返回 30 天工单、旧令牌 401、已发布帖关闭且作者显示「已注销用户」、联系方式不可见、待审帖删除、本人申请删除 → 审计 `privacy.delete` 检索与 CSV 导出（BOM/附件头/不含联系方式与帖子标题）与学校维度 CSV 筛选 → 无令牌导出 401。
- `tests/integration-user-school.test.ts`（P1-G/P1-H/P1-I）：用户 JWT 建校（含自助适配器，`source=user`/active）→ 公共目录与另一用户搜索可见 → `/schools/mine` 隔离与桌面客户端 `listMySchools`/`getSchoolAdapterResult`（含不存在 404）→ `GET /schools/{slug}/adapter` 返回 profile 并写入本机 `profiles/<slug>.profile.json`（egressAllowlist 仅含两个 URL 主机）→ **P1-H `POST /schools/adapter/preview` 生成预览 profile（占位学校/预览版本/能力/白名单，且不落库）**；**P1-I 预览与更新合并 `kit=jwglxt_v9_json` + `fieldMap`/`termEncoding` 覆盖项（默认值按键补齐）** → 自动创建的 `school_admin` 控制台账号登录并维护本校校历/知识库上传与检索/审核策略/审核队列 → 维护者校历同步进生成的 profile → school_admin 越权（改状态/管理员/复核）403 → 其他用户更新适配器 403、维护者更新后能力/白名单/版本刷新 → 维护者客户端 `updateSchoolAdapter` 更新 kit/映射/编码后 profile 合并与版本递增、非维护者 403 与非法覆盖 422 → 重复名称 409 → 审计 `school.self_create`/`school.adapter.update` 且不含初始密码。
- `tests/integration-real.test.ts` 补充 P1-H：真实 Python 连接器对 example-univ fixture 执行 `adapter_diagnose` 返回 `overall=pass` 且 8 项检查顺序稳定。
- `tests/integration-admin-roles.test.ts`（P1-F）：破窗令牌创建管理员账号/学校 → platform_admin 与 school_admin 账号密码登录、`/auth/me` 身份与破窗令牌兼容 → school_admin 仅本校学校列表/校历 403/状态变更 403/发布与管理员与复核 403/审计与 CSV 仅本校 → 平台会话直调学校状态变更与发布回滚 409 `APPROVAL_REQUIRED` → A 提交复核（重复 409）、A 自审 403、B 通过后立即执行并写 `admin.approval.approve` + `school.update`（viaApproval）→ 驳回不执行并可重提 → 发布回滚复核执行并写 `release.desktop.rollback` → 审计关键词 `q` 列表与 CSV 导出、school_admin 范围过滤 → 退出登录撤销会话、停用账号撤销会话且不可登录。

## 打包与签名（试点准备）

配置见 `electron-builder.yml`（`appId: cn.campusbuddy.desktop`，产品名 `Campus Buddy`，可执行文件 `campus-buddy.exe`）：

- **产物**：`npm run package:win` 生成 `release/campus-buddy-0.1.0-x64-setup.exe`（NSIS，可选安装目录、桌面/开始菜单快捷方式）与 `release/campus-buddy-0.1.0-x64-portable.exe`（便携版）；`npm run package:dir` 仅生成 `release/win-unpacked/`。
- **运行时**：`electronDist: node_modules/electron/dist` 直接使用本地已安装的 Electron 运行时，打包阶段不再从网络下载 Electron。若本机 `node_modules/electron/dist` 不存在（部分 npm 版本默认不执行安装脚本），先执行 `node node_modules/electron/install.js`，或参考 `apps/desktop/README.md` 在 CI（`package-windows` job 使用 `npm ci`）中验证。
- **代码签名**：证书不写入仓库，通过环境变量注入（Windows：`CSC_LINK` / `CSC_KEY_PASSWORD`，或 `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`；未配置时 electron-builder 会跳过签名，仅用于内部预览）。正式试点发布前需采购 OV/EV 代码签名证书（建议带时间戳），并在干净 Windows 机器上验证 SmartScreen 与杀毒软件告警。CI `package-windows` 产生的是**未签名预览包**，不得对外分发。
- **应用图标**：当前未提供自定义图标（使用 Electron 默认图标，构建时有提示）；正式发布前将 `.ico` 放入 `build/` 并在 `electron-builder.yml` 配置 `win.icon`。
- **连接器与助手运行时（内置 Python 侧车，ADR-0023）**：`npm run sidecar:build` 用 PyInstaller 构建连接器与 agent-runtime 单文件可执行程序到 `sidecar-dist/`，`electron-builder.yml` 通过 `extraResources` 复制为安装包 `resources/sidecar/`；`npm run package:win` 在 `sidecar-dist` 已构建时自动带入，`npm run package:win:with-sidecar` 串联构建与打包。未内置侧车（如 CI 预览包）时仍回退本机 Python venv / `uv` 与 `CAMPUS_DESKTOP_CONNECTOR_PYTHON` 等环境变量；侧车未签名，正式发布需代码签名证书。

已在本机验证：`npm run package:dir` 与 `npm run package:win` 成功生成 `win-unpacked/`（`app.asar` 含 `out/main`、`out/preload`、`out/renderer`、`node_modules/zod` 与 `package.json`；`resources/sidecar/` 含连接器与 agent-runtime 侧车、示例 profile 与 fixture）、NSIS 安装包与便携版 exe（未签名）。

## 内置 Python 侧车（P1-P，ADR-0023）

- **构建**：`npm run sidecar:build`（`scripts/build-sidecar.mjs`）使用 `apps/campus-connector/.venv` 与 `apps/agent-runtime/.venv` 中的 PyInstaller 构建单文件可执行程序，并暂存 `sidecar-dist/connector/campus-connector(.exe)`、`sidecar-dist/agent-runtime/campus-agent-runtime(.exe)`、`sidecar-dist/contracts/example-univ.profile.yaml` 与 `sidecar-dist/fixtures/example-univ/*`；中间目录 `.sidecar-build/` 与产物（除 `.gitkeep`）被 `.gitignore` 忽略。
- **打包**：`electron-builder.yml` 的 `extraResources` 将 `sidecar-dist` 映射为 `resources/sidecar`；`npm run package:win` 在 `sidecar-dist` 已构建时自动带入安装包；`npm run package:win:with-sidecar` 一步完成构建与打包。
- **启动优先级**：`resolveSidecarRoot` 依次读取 `CAMPUS_DESKTOP_SIDECAR_DIR`、Electron `process.resourcesPath/sidecar`；存在内置侧车时连接器/agent-runtime 优先使用内置可执行文件（连接器默认 profile/fixture 指向随包 `contracts/` 与 `fixtures/`），显式 `CAMPUS_DESKTOP_CONNECTOR_PYTHON` / `CAMPUS_DESKTOP_CONNECTOR_DIR` / `CAMPUS_DESKTOP_AGENT_RUNTIME_DIR` 仍可覆盖；开发与测试环境没有侧车时行为不变。
- **验证**：`tests/sidecar-launch.test.ts` 覆盖侧车优先级与显式覆盖；`campus-connector.exe` 以 fixture 模式通过 MCP 冒烟（工具列表 8 个、`academic_get_calendar` 返回第 15 周/周四）；`campus-agent-runtime.exe` `/healthz` 返回 `service=agent-runtime`；打包后的应用在真实服务模式下进程路径确认来自 `resources/sidecar/`，助手页提问「补考需要什么手续？」返回控制面知识库检索回答且无控制台错误。

## BYOK 自定义模型（P1-J）

- “我的”页“助手模型（BYOK 自定义模型）”卡片：启用开关、常用预设（OpenAI / DeepSeek / 通义千问兼容 / Ollama 本地 / LM Studio 本地）、自定义 Base URL（仅 http/https、禁止内嵌凭据与查询参数，自动兼容粘贴完整 `/chat/completions`）、模型名称、API Key（留空保持已保存值、支持一键清除）、保存设置与测试连接（优先 `GET /models` 返回模型列表，404/405 回退最小 `/chat/completions` 校验模型名与地址）。
- 存储与安全：非密钥配置写 `userData/model/model-settings.json`；API Key 经 Electron `safeStorage` 加密写 `userData/model/model-secret.json`（开发/测试不可用时退回 `plain:` 演示编码）；渲染层只拿 `apiKeySet` 与 `apiKeyMasked`（如 `••••1234`），不回传明文。
- 直连链路：启用后桌面主进程每次发送消息把 `byokModel` 附带到本机 agent-runtime 运行请求，由 `ByokModelClient` 直连用户配置的 OpenAI 兼容 `/chat/completions`（支持流式 SSE 与非流式 JSON、工具调用与工具结果回传），不经过控制面模型网关；知识库检索仍走控制面，工具桥仍只读。关闭后沿用控制面默认模型网关。
- 错误与提示：401/403 → `MODEL_AUTH_FAILED`；400/404/422 → `MODEL_CONFIG_INVALID`；超时/网络/5xx → `MODEL_UNAVAILABLE`；429 → `RATE_LIMITED`。API Key 不写入日志、事件或错误信封；助手页在启用时显示“自定义模型 · 模型名”徽标。离线演示（mock）模式下设置可保存/测试，对话仍使用本地演示回答。

## 服务与连接（真实模式服务器配置，ADR-0021）

搭子广场、审核、站内通知与账号是多人协作能力：**离线演示模式（默认）的广场数据仅保存在本机，不与其他设备互通；真实多人广场必须配合 `services/control-plane` 服务器**。此前真实模式只能靠启动环境变量配置，安装后的应用无法修改；现新增应用内配置：

- **入口**：「我的 → 服务与连接」卡片：当前模式徽标（离线演示 / 真实服务）、离线演示与真实服务切换、控制面服务器地址、测试连接、保存设置 / 保存并重启应用、配置来源说明；侧栏账户区同步显示 `离线演示` / `真实服务`。
- **配置优先级**：环境变量 `CAMPUS_DESKTOP_BACKEND` / `CAMPUS_DESKTOP_CONTROL_PLANE_URL` 优先（此时应用内只读展示 `envLocked`）；否则读取 `userData/runtime-config.json`；默认 `mock` + `http://127.0.0.1:8000`。
- **地址校验**：仅 http/https，支持反向代理路径前缀（如 `https://open.hhlai.xyz/campus-buddy-api`，去尾斜杠保留路径，路径段仅允许字母/数字/点/下划线/波浪线/连字符）；禁止内嵌凭据、查询串与锚点；本机地址允许 http，非本机地址必须 https；配置损坏时回退默认离线演示。
- **连接测试**：仅请求 `GET {url}/healthz`（5 秒超时），要求 `status=ok` 且 `service=control-plane`，不发送账号或令牌；错误区分超时、网络不可达、HTTP 非 2xx 与非控制面服务。
- **生效方式**：保存后需重启应用（`campus:runtime:set` 返回 `restartRequired=true`，`campus:runtime:relaunch` 调用 `app.relaunch()`）；不热切换，避免半初始化状态。
- **离线提示**：广场页在离线演示模式下显示「帖子、报名与通知仅保存在本机，不会与其他设备互通；多人共享广场需要配合控制面服务器」，并提供「配置服务器」按钮直达「我的 → 服务与连接」。
- **真实服务器不可达恢复**：初始化失败时错误页显示当前服务器地址，并在可编辑时提供「切回离线演示并重启」按钮。
- **IPC 契约**：新增 `campus:runtime:get` / `campus:runtime:set` / `campus:runtime:test` / `campus:runtime:relaunch`，全部经 senderFrame + zod 严格校验；环境变量行为与真实集成测试保持不变。
- **真实服务启动方式**：按下方「真实联调本地启动」启动控制面（本地 SQLite 或 PostgreSQL）并在桌面端填入地址即可；远程部署请使用 HTTPS。课表/成绩等教务查询仍由本机 Python 连接器只读获取，不随真实服务模式自动获得。
- **真实模式启动与登录**：`ControlPlaneClient` 对设备注册与令牌刷新做单飞（single-flight），启动时 `bootstrap` / `status` / 学校列表并发只注册一次设备；退出登录后登录页提供「使用本机设备账号登录」（`provider=device`）直接恢复本机会话，并恢复邮箱验证码登录（需真实服务器已配置 SMTP，验证码发送到绑定邮箱）；「我的」页恢复邮箱绑定表单，真实模式不展示演示固定验证码 `123456`，改为提示验证码将发送到该邮箱；绑定邮箱后服务器产生的站内通知会同步发送邮件提醒。

## 当前限制（M4 范围外）

- 真实学校默认仍为 `example-univ` 虚构 profile + 匿名化 HTML fixture；P1-G 起用户可在桌面端提交即生效添加自己的学校并自助配置只读适配器（仅 https 公网域名），P1-I 起可选择 `jwglxt_v9`/`jwglxt_v9_json` 协议族并可视化配置课表字段映射与学期编码（保存前可先诊断）；P1-J 起连接器支持按 `authMode` 分支（CAS / 教务密码）、正方 v9 RSA 公钥识别加密密码、会话失效自动重登一次、真实表头列映射与 JSON POST 表单；真实学校页面/接口结构差异导致解析失败时仍按 `SCHEMA_CHANGED` 返回而不是伪造数据，真实学校接入仍需授权样例实测（特别是真实正方 RSA 登录页与真实表格字段），见 [docs/pilot/](../../docs/pilot/README.md)。
- `SafeStorage` 编码仅在 Electron 运行时可用；无 Electron 的集成测试使用 `plain:` 编码（临时目录）。真实 Connector 凭据存储默认为 `keyring`，fixture 联调可用 `memory`。
- 桌面端外链白名单当前固定为 `example-univ` 域名；多学校动态域名随控制面学校目录扩展。
- 连接器进程重启后内存会话丢失，但钥匙串保留凭据时会在下次教务查询时自动重登一次；需要验证码/二次验证或密码已变更时会返回 `AUTH_REQUIRED` 并提示重新绑定（错误密码会清除本机凭据，避免重复尝试锁号）。
- 学校目录为控制面返回的学校（seed 的 `example-univ`、管理台新建/编辑/停用学校与 P1-G 用户自建学校）；用户自建学校适配器支持 `jwglxt_v9` / `jwglxt_v9_json`、cas / jw_password 与自定义字段映射/学期编码（桌面端维护者与 P1-J 管理台均可编辑）；平台预审、用户自助下架、知识库管理后台上传、自动静默安装、诊断包导出、离线缓存策略与历史学期切换不在当前切片。
- 隐私 P1-D 边界：不做跨设备导出包推送与邮件发送、不做异步导出队列；用途同意按 `purpose + policyVersion` 记录（当前主要门禁 `privacy_summary@2026-12-17`）；删除账号后到期硬删由运维执行控制面 `python -m app.privacy_purge`。
- 搭子 P1-C 边界：不做失物招领/二手/活动报名/实时 IM/图片上传/跨校社交/作者删除帖子/申请撤回/评论点赞；mock 模式以自动复核模拟管理台（真实模式的新帖先审后发，需由 `apps/console` 管理台处置）；帖子编辑仅支持待审/驳回状态，已发布帖子只能切换联系方式可见性、关闭或删除（不做）。
- 助手 P1-B 边界：默认使用控制面 `mock` 模型回放（确定性规则），不代表真实模型效果；真实云端模型可由部署方在控制面配置 `CAMPUS_CP_AI_PROVIDER=openai_compatible` 与 `CAMPUS_CP_AI_*`，或由用户在桌面端“我的 → 助手模型（BYOK）”配置自己的 OpenAI 兼容模型（自定义 Base URL/模型/API Key，本机加密存储并直连，P1-J）。会话历史仅保存在本地 agent-runtime 内存，重启应用/运行进程即清空；暂不支持跨设备同步与多会话列表。
- 打包产物默认包含桌面端（mock 模式可离线演示）；`sidecar-dist` 已构建时安装包内置连接器与 agent-runtime 侧车，真实模式无需本机安装 Python（未内置侧车时回退本机 Python/`uv`）；侧车为未签名可执行文件，正式发布需代码签名证书。
