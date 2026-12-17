# MVP 能力映射与开工清单

| 项 | 内容 |
| --- | --- |
| 版本 | v0.1（与架构 v0.1、contracts v0.1 对齐） |
| 日期 | 2026-12-17 |
| 状态 | 可开工；产品范围文档产出后只做功能增删，不改模块边界 |
| 关联 | [总体架构](../architecture/ARCHITECTURE.md)、[能力目录](../../packages/contracts/capabilities/capabilities.yaml)、[OpenAPI](../../packages/contracts/openapi/campus-buddy.v1.yaml) |

## 0. 已拍板范围

- **价值主张**：助手做入口，搭子做差异。
- **AI 助手最小切片**：学校选择 → 校园绑定 → 校历/课表/成绩/考试 → 校内知识库检索（带引用）→ 对话式问答。
- **搭子广场最小切片**：同校发布 → 先审后发 → 浏览/筛选/详情 → 申请/同意/拒绝 → 举报。
- **UGC 安全**：先审后发 + 敏感词机审 + 人工复审 + 举报处置；不做实时 IM、不做图片上传。
- **移出 MVP**：创作工作台（CAP-CREATIVE）、实时 IM（CAP-IM）。
- **本期不做**：跨校社交、跨校数据聚合、校园写操作（选课/评教/请假提交/缴费）。
- **通用接入（2026-12-17 用户确认，见 ADR-0007）**：应用账号采用设备优先 + 邮箱可选绑定；校园数据先用虚构学校 profile + 匿名化 fixture 跑通，另提供 ICS/CSV 课表手工导入作为不依赖任何学校系统的兜底（`F-ACADEMIC-05`）。

## 1. 两个价值闭环

```
助手闭环：
选择学校 → 设备注册 → 校园绑定 → 问「明天有什么课」
  → agent 调 academic_get_schedule → 本地连接器查教务
  → 流式回答（可附知识库引用）

搭子闭环：
发布搭子帖 → 敏感词机审 → 人工复审 → 广场可见
  → 他人申请 → 作者同意 → 站内通知 → 联系方式按策略交换
  → 违规举报 → 管理台下架/封禁 → 审计
```

## 2. MVP 功能映射

> 阶段：P1-A 账号与校园闭环；P1-B 助手闭环；P1-C 搭子与审核；P1-D 管理台与隐私；P1-E 发布硬化。P2 为首版后。

| ID | 功能 | 能力 | 模块 | 负责 | 阶段 | 验收要点 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F-IDENTITY-01 | 账号登录（设备优先，邮箱可选） | CAP-IDENTITY | 桌面端 + 控制面 | 全栈/桌面 | P1-A | 设备匿名注册/签名换令牌/轮换/登出可用；绑定邮箱后支持跨设备登录与找回（ADR-0007） | — |
| F-IDENTITY-02 | 设备注册与撤销 | CAP-IDENTITY | 桌面端 + 控制面 | 全栈/桌面 | P1-A | 设备公钥注册；撤销后 1 分钟内失效 | F-IDENTITY-01 |
| F-ONBOARD-01 | 学校选择与引导 | CAP-SCHOOL | 桌面端 onboarding | 桌面/全栈 | P1-A | 搜索、选择、显示能力与开通状态 | F-IDENTITY-01 |
| F-CAMPUS-01 | 校园统一认证绑定 | CAP-CAMPUS-AUTH | 连接器 + 桌面端 | 桌面/智能体 | P1-A | 本机页面完成 CAS/验证码；凭据不出设备 | F-ONBOARD-01 |
| F-CAMPUS-02 | 解绑/切换账号 | CAP-CAMPUS-AUTH | 连接器 + 桌面端 | 桌面 | P1-A | 清钥匙串、内存会话、本地缓存 | F-CAMPUS-01 |
| F-ACADEMIC-01 | 校历/教学周 | CAP-ACADEMIC | 连接器工具 | 智能体 | P1-A | 今天第几周、本周/下周范围正确 | F-CAMPUS-01 |
| F-ACADEMIC-02 | 课表查询 | CAP-ACADEMIC | 连接器工具 + 助手 | 智能体/桌面 | P1-A | 今天/明天/本周/下周；单双周过滤 | F-ACADEMIC-01 |
| F-ACADEMIC-03 | 成绩查询 | CAP-ACADEMIC | 连接器工具 + 助手 | 智能体 | P1-A | 学分加权 GPA；标注以教务处为准 | F-CAMPUS-01 |
| F-ACADEMIC-04 | 考试安排 | CAP-ACADEMIC | 连接器工具 + 助手 | 智能体 | P1-A | 时间/考场/座位；空结果不冒充成功 | F-CAMPUS-01 |
| F-ACADEMIC-05 | 手工导入课表（ICS/CSV） | CAP-ACADEMIC | 桌面端本地解析与存储 | 桌面 | P1-A | 解析 ICS/CSV 为标准课表并标注数据来源；无校历配置时不猜测教学周（ADR-0007） | — |
| F-KNOWLEDGE-01 | 校内制度检索 | CAP-KNOWLEDGE | 控制面 + 助手 | 全栈/智能体 | P1-B | 返回标题/页码/来源；无结果明确说明 | F-ONBOARD-01 |
| F-ASSISTANT-01 | 对话问答 | CAP-ASSISTANT | 桌面端 + agent | 智能体/桌面 | P1-B | 流式输出；首 token P95 < 3 s | F-IDENTITY-01 |
| F-ASSISTANT-02 | 工具调用与结果展示 | CAP-ASSISTANT | agent + 桌面端 | 智能体/桌面 | P1-B | 工具卡片、参数/结果摘要、失败可操作 | F-ACADEMIC-02 |
| F-ASSISTANT-03 | 引用与边界提示 | CAP-ASSISTANT | agent + 桌面端 | 智能体 | P1-B | 制度回答必须有引用；无依据要明说 | F-KNOWLEDGE-01 |
| F-SOCIAL-01 | 发布搭子帖 | CAP-SOCIAL | 控制面 + 桌面端 | 全栈/桌面 | P1-C | 进入 pending_review；作者可见状态 | F-IDENTITY-01 |
| F-SOCIAL-02 | 广场列表/筛选/详情 | CAP-SOCIAL | 控制面 + 桌面端 | 全栈/桌面 | P1-C | 仅同校已发布；类型/关键词/分页 | F-SOCIAL-01 |
| F-SOCIAL-03 | 申请/同意/拒绝 | CAP-SOCIAL | 控制面 + 桌面端 | 全栈/桌面 | P1-C | 不可重复申请；仅作者可决定 | F-SOCIAL-02 |
| F-SOCIAL-04 | 我的发布/申请 | CAP-SOCIAL | 桌面端 | 桌面/全栈 | P1-C | 待审/驳回/已发布、申请状态 | F-SOCIAL-01 |
| F-CONTENT-01 | 敏感词机审 | CAP-CONTENT | 控制面 worker | 全栈 | P1-C | 标题/正文/标签/联系方式全跑；命中可解释 | F-SOCIAL-01 |
| F-CONTENT-02 | 先审后发队列 | CAP-CONTENT | 控制面 + 管理台 | 全栈 | P1-C | 未审核不出现在广场；人工复审可批量 | F-CONTENT-01 |
| F-CONTENT-03 | 举报 | CAP-CONTENT | 控制面 + 桌面端 | 全栈/桌面 | P1-C | 可举报帖子/用户；防重复刷举报 | F-SOCIAL-02 |
| F-CONTENT-04 | 处置与申诉 | CAP-CONTENT | 控制面 + 管理台 | 全栈 | P1-C | 下架/驳回/封禁/申诉；写审计 | F-CONTENT-03 |
| F-NOTIFY-01 | 站内通知 | CAP-NOTIFY | 控制面 + 桌面端 | 全栈/桌面 | P1-C | 申请/审核/举报结果；未读数 | F-SOCIAL-03 |
| F-PRIVACY-01 | 同意管理 | CAP-PRIVACY | 控制面 + 桌面端 | 全栈/桌面 | P1-D | 按用途授权/撤回；版本化 | F-IDENTITY-01 |
| F-PRIVACY-02 | 数据导出 | CAP-PRIVACY | 控制面 + 桌面端 | 全栈 | P1-D | 账号/绑定/帖子/申请；24h 内可下载 | F-PRIVACY-01 |
| F-PRIVACY-03 | 账号删除 | CAP-PRIVACY | 控制面 + 桌面端 | 全栈 | P1-D | 云端 30 天内删除；本地立即清除 | F-PRIVACY-01 |
| F-ADMIN-01 | 学校/profile 管理 | CAP-ADMIN | 管理台 | 全栈 | P1-D | 新建/停用；profile 版本可见 | F-ONBOARD-01 |
| F-ADMIN-02 | 审核/举报工作台 | CAP-ADMIN | 管理台 | 全栈 | P1-C | 队列筛选、处置、申诉闭环 | F-CONTENT-02 |
| F-ADMIN-03 | 审计日志 | CAP-ADMIN | 控制面 + 管理台 | 全栈 | P1-D | 主体/动作/时间可检索；脱敏 | F-ADMIN-02 |

### P2（首版后）

| 能力 | 内容 | 触发条件 |
| --- | --- | --- |
| CAP-AFFAIRS | 综测/预警/奖助 | 试点学校开通 + 适配器验证 |
| CAP-PORTAL | 服务目录/消息/待办 | 同上 |
| 多校区/多学校切换 | 学校目录扩展 | 第二、三所学校接入 |
| 离线缓存 | 课表/校历本地缓存 | 弱网反馈达到阈值 |

## 3. 第一期模块与目录

标记：`[P1]` 首版必做；`[P2]` 首版后；`[OUT]` 明确不做。`[桌面]` `[智能体]` `[全栈]` 表示主责角色。

```
campus-buddy/
├─ apps/
│  ├─ desktop/                                   [P1][桌面]
│  │  ├─ electron/main/                          # 窗口、IPC、supervisor、更新
│  │  ├─ electron/preload/                       # 白名单 API（无通用 ipcRenderer）
│  │  ├─ src/features/onboarding/                # 学校选择、引导
│  │  ├─ src/features/auth/                      # 登录、设备
│  │  ├─ src/features/campus/                    # 绑定状态、能力、账号
│  │  ├─ src/features/chat/                      # 对话、流式、工具卡片、引用
│  │  ├─ src/features/community/                 # 广场、发布、申请、我的
│  │  ├─ src/features/notifications/             # 站内通知
│  │  ├─ src/features/privacy/                   # 同意、导出、删除
│  │  └─ src/lib/ipc/                            # 生成的 IPC client + zod
│  ├─ agent-runtime/                             [P1][智能体]
│  │  ├─ app/api/runs.py                         # /v1/runs、SSE、cancel
│  │  ├─ app/agent/                              # 单 Agent 循环、提示词
│  │  ├─ app/tools/registry.py                   # 从 contracts 生成工具注册表
│  │  ├─ app/tools/mcp_client.py                 # campus MCP stdio
│  │  ├─ app/tools/cloud_client.py               # knowledge/community HTTPS
│  │  ├─ app/prompt/policy.py                    # 引用、边界、注入防护
│  │  └─ app/telemetry/redaction.py              # 数据分级与脱敏
│  ├─ campus-connector/                          [P1][智能体]
│  │  ├─ app/mcp/                                # MCP server、tools/list、call
│  │  ├─ app/binding/                            # 本机回环绑定页、一次性令牌
│  │  ├─ app/vault/                              # OS 钥匙串、内存会话
│  │  ├─ app/kits/cas/                           # CAS/SAML/OAuth2
│  │  ├─ app/kits/jwglxt_v9/                     # 正方教务解析
│  │  ├─ app/egress/                             # 域名白名单、重定向校验
│  │  └─ app/audit/                              # 本地审计（脱敏）
│  └─ console/                                   [P1][全栈]
│     ├─ app/(auth)/                             # 管理员登录
│     ├─ app/schools/                            # 学校/profile
│     ├─ app/moderation/                         # 审核队列、举报处置
│     └─ app/audit/                              # 审计查询
├─ services/
│  └─ control-plane/                             [P1][全栈]
│     ├─ app/domains/identity/                   # 账号、设备、token
│     ├─ app/domains/school/                     # 学校、profile、适配器
│     ├─ app/domains/binding/                    # 绑定证明、同意
│     ├─ app/domains/knowledge/                  # 文档、切片、检索
│     ├─ app/domains/ai/                         # 模型网关、用量
│     ├─ app/domains/community/                  # 帖子、申请、举报
│     ├─ app/domains/moderation/                 # 机审、人审、处置
│     ├─ app/domains/notification/               # 站内通知
│     ├─ app/domains/privacy/                    # 导出、删除
│     ├─ app/domains/admin/                      # 管理台 API、审计
│     └─ alembic/                                # 迁移
├─ packages/
│  ├─ contracts/                                 [P1][三端]
│  ├─ school-profiles/                           [P1][智能体/全栈]
│  └─ ui/                                        [P1][桌面]
└─ docs/
   ├─ architecture/                              [P1]
   └─ product/                                   [P1]
```

> 说明：已存在的骨架使用 `apps/agent-runtime/src/campus_buddy_agent_runtime/`、`apps/campus-connector/src/campus_connector/` 与 `apps/desktop/src/{main,preload,renderer}/` 包布局（npm + uv）；P1 新增模块沿用现有布局，上表是目标功能目录规划。

首版不建：`services/video-*`、`services/creative-*`、`apps/web`、`apps/mobile`、`infra/k8s`。

## 4. 三角色开工清单

### 4.1 桌面端（Electron + React）

**第一批任务**：

1. 官方模板起壳；开启 `contextIsolation/sandbox`；配置三端打包与签名占位。
2. 用 `packages/contracts/ipc/channels.yaml` 生成 preload API 与 zod 校验；主进程注册所有 handler（先返回 mock）。
3. 引导页：登录 → 学校搜索/选择 → 能力展示 → 绑定入口。
4. 绑定页：`BrowserWindow` 打开连接器回环页；处理成功/失败/验证码/过期；不读取页面凭据。
5. 对话页：发送、SSE 增量、工具调用卡片、引用列表、取消/重试、错误映射。
6. 搭子广场：列表/筛选/详情/发布/申请/我的；发布后显示「审核中」。
7. 通知中心、举报弹窗、隐私中心、诊断包导出。
8. 自动更新（stable/beta）与崩溃上报（脱敏）。

**DoD**：

- 渲染层与日志中无密码/Cookie/完整学号。
- 所有 IPC 有 zod 校验与 sender 校验。
- 断网/未登录/审核中/被驳回都有明确 UI。
- 与 mock 控制面/连接器跑通端到端。

### 4.2 智能体后端（Python + camel-ai + MCP）

**第一批任务**：

1. `agent-runtime` 骨架：`/health`、`/v1/runs`、SSE、取消、能力令牌校验。
2. `AgentRuntime` 接口 + camel-ai 单 Agent 循环；不启用多智能体。
3. 工具注册表：从 `packages/contracts/tools/` 生成；按学校能力过滤。
4. MCP 客户端：连接 `campus-connector`，处理 `tools/call`、超时、取消。
5. 云端工具客户端：`knowledge_search`、`community_list_posts`、`community_get_post`。
6. 提示词与策略：引用、无依据声明、不索要密码、注入防护、写操作拒绝。
7. 脱敏：L2 不落盘、不进日志；工具结果只给摘要与引用。
8. 错误映射：`packages/contracts/errors/error-codes.yaml` → 用户可操作提示。
9. `campus-connector`：CAS + 正方 kit、绑定页、钥匙串、白名单、限速、错误分类。

**DoD**：

- 契约测试：成功、未登录、密码错误、验证码、超时、改版。
- 首 token P95 < 3 s；单次运行工具轮次可配置。
- 云端抓包无 L3 数据；本地日志无 L2 原文。
- 连接器崩溃可重启，agent 返回可重试错误。

### 4.3 全栈（FastAPI 控制面 + Next.js 管理台）

**第一批任务**：

1. 控制面骨架：FastAPI + SQLModel + Alembic + PostgreSQL；RLS 会话依赖；Problem 错误。
2. 身份/设备：注册、挑战签名、token 轮换、撤销。
3. 学校/profile/适配器：目录、详情、profile 摘要、release 列表、管理端 CRUD。
4. 绑定/同意：attest、列表、解绑、consent upsert。
5. 知识库：文档入库、切片、pgvector 检索、引用返回；按学校隔离。
6. AI 网关：模型列表、SSE 代理、零留存、用量计量、限流。
7. 搭子广场：帖子 CRUD、列表筛选、申请/决定、举报；全部带 `school_id`。
8. 审核：敏感词/正则机审 worker、人工队列、处置、申诉、审计。
9. 通知：申请/审核/举报事件 → 站内通知。
10. 隐私：导出任务、删除工单、保留期。
11. 管理台：学校、审核队列、举报、审计；Route Handler 只调控制面。
12. 租户隔离测试：A 校 token 访问 B 校资源必须 404。

**DoD**：

- OpenAPI 契约测试通过；无未文档化端点。
- RLS 生效；管理台无 DB 连接。
- 帖子 100% 先审后发；审核处置全部写审计。
- 导出/删除可在 staging 走通。

## 5. 联调顺序（按依赖）

```
1. contracts 冻结（本目录）
2. 控制面 /auth + /schools
3. 桌面端壳 + 登录 + 学校选择
4. 连接器绑定页 + 教务课表
5. agent runs + MCP 工具 + 课表问答
6. 知识库检索 + 引用
7. 搭子广场 + 机审 + 人工队列
8. 管理台 + 通知 + 隐私
9. 发布硬化：签名、自动更新、监控、回滚
```

**联调基线**：每个环节先跑 mock（OpenAPI mock server + MCP fixture），再接真实服务；避免三端互相等待。

## 6. 首版明确不做

- 创作工作台（图片/视频）、实时 IM/群聊/语音。
- 跨校社交、跨校搜索、跨校推荐。
- 图片/视频上传与审核（本期只做文本）。
- 校园写操作（选课、评教、请假提交、缴费）。
- 移动端原生 App、Web 版校园助手。
- 多智能体协作（Workforce）。

## 7. 待产品文档确认

1. 搭子帖类型枚举与字段是否就是 `study/sport/meal/entertainment/travel/other`。
2. 申请通过后联系方式交换方式：系统代发、双方可见，还是仅站内留言。
3. 帖子的有效期/自动关闭策略。
4. 审核 SLA 与驳回原因文案。
5. 是否需要「活动」独立于「搭子帖」。
6. 助手是否需要在回答里直接展示搭子卡片（本期先做文本 + 深链）。
