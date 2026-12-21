# 校园搭子 · 项目交接文档

| 项 | 内容 |
| --- | --- |
| 交接版本 | v1.0 |
| 日期 | 2026-12-17 |
| 接手对象 | 下一个负责落地的 AI / 工程师 |
| 项目阶段 | 架构与契约完成，仓库骨架可运行，业务实现未开始 |
| 本文位置 | 新项目仓库 `docs/handover/HANDOVER.md` |
| 配套提示词 | 同目录 `HANDOVER-PROMPT.md` |

> **路径说明（必读）**
>
> 本文出现的 `/workspace/campus-buddy-hzucf9m8/...`、`/workspace/campus-buddy-f7dw9rtc/...` 是产出时各 Agent 沙箱内的绝对路径。**下一个 AI 无法直接访问这些路径**，也不应该假设它们存在。
>
> 所有文件必须由用户从对话中下载/上传后转交。下文的「建议入仓路径」是**相对新项目仓库根目录**的路径，不是当前磁盘路径。
>
> 如果你（接手方）缺少本文列出的任何文件，先向用户列缺失清单，不要凭猜测补内容。

---

## 0. 30 秒摘要

- **项目**：面向全国高校的校园生活桌面应用「校园搭子」，不是原型仓库的改造，而是**独立新项目**。
- **首版主张**：助手做入口，搭子做差异。
- **已完成**：产品范围文档、总体架构、能力目录与契约包、6 份 ADR、MVP 能力映射、可运行仓库骨架（commit `b326af9`）。
- **未完成**：远程仓库未建、完整契约包未并入骨架、业务代码未开始。
- **第一件事**：向用户收齐文件 → 解压骨架并核对 commit → 跑通三端 → 把完整契约并入骨架 → 建远程仓库。**不要直接开始写业务功能。**

---

## 1. 项目背景与目标

### 1.1 是什么

「校园搭子」是面向所有高校的校园生活桌面应用：

- **AI 助手做入口**：学校选择 → 校园统一认证绑定 → 校历/课表/成绩/考试查询 → 校内制度检索（带引用）→ 对话式问答。
- **搭子广场做差异**：同校发布搭子帖 → 先审后发 → 浏览/筛选 → 申请/同意 → 站内通知 → 举报与处置。
- **多校园**：学校是租户；新增学校以「协议族 kit + 学校 profile」接入，不 fork 客户端。

### 1.2 不是什么（务必区分）

原型仓库 **campus-buddy**（https://github.com/Roins-hub/campus-buddy）仅服务广东科学技术职业学院，是**参考项目**，不是要改的代码库：

- `desktop/` 基于 Eigent（Apache-2.0）修改；
- `server/` 基于 hughedward/openCreator（Mote）二次开发，**原项目未声明许可证**；
- 原型里的校园域名、教务解析、登录流程都写死在广科院，不能直接复用。

**新项目从零建仓，clean-room 重写。** 原型只用于阅读交互模式与踩坑记录，不作为代码来源。

### 1.3 首版范围（已拍板）

| 包含 | 不包含 |
| --- | --- |
| 账号/设备、学校目录、校园绑定 | 移动端原生 App |
| 校历/课表/成绩/考试（只读） | 校园写操作（选课/评教/请假提交/缴费） |
| 校内知识库检索（带引用） | 跨校社交、跨校数据聚合 |
| 搭子广场：发布/浏览/申请/举报 | 实时 IM、群聊、语音 |
| UGC 先审后发 + 敏感词机审 + 人工复审 | 图片/视频上传与审核 |
| 管理台、隐私中心、站内通知 | 创作工作台（图片/视频） |
| 2–3 所试点学校 | 多智能体协作（Workforce） |

---

## 2. 已拍板的关键决策

以下决策**未经用户重新拍板不得推翻**。需要变更时，先写新 ADR，再改代码。

| # | 决策 | 结论 | 主要理由 | 对交接的影响 |
| --- | --- | --- | --- | --- |
| 1 | 首版价值主张 | **助手做入口，搭子做差异**；两边都做最小切片 | 助手建立使用频次，搭子形成差异化 | 两条闭环都要在 P1 打通，不能只做助手 |
| 2 | UGC 策略 | **先审后发 + 敏感词机审 + 人工复审 + 举报** | 合规与内容安全优先 | 帖子创建后默认 `pending_review`，审核通过才可见 |
| 3 | 创作工作台 | **移出 MVP** | Mote 无许可证，风险不可控 | 不引入 `server/` 代码、素材、提示词 |
| 4 | 桌面端 | **Electron + React，clean-room 重写** | WebView 一致性、SSO/验证码兼容、团队经验 | 不用原型 Electron 代码；从官方模板起 |
| 5 | 执行形态 | **本地执行 + 云端控制面** | 凭据与高敏数据留在设备；目录/知识/模型集中运营 | 本地两个 Python 侧车；云端不直连校园系统 |
| 6 | 校园凭据 | **永不上云** | 最小化泄露面，符合个人信息保护要求 | 云端只存随机 `subject_ref` + 掩码账号 |
| 7 | Next.js | **只做管理台与 BFF** | 业务真相集中在 Python 控制面 | 管理台不直连数据库、不实现业务规则 |
| 8 | 代码来源 | **不复制 Mote / Eigent 代码与素材** | 许可与商标风险 | 新仓库新 git 历史；SCA/SBOM 门禁 |

### 2.1 架构落地后的关键约束

- **本地两个侧车**：`agent-runtime`（编排）+ `campus-connector`（适配器/MCP），均只监听 `127.0.0.1`。
- **云端控制面**：FastAPI + PostgreSQL + Valkey/Redis + 对象存储；负责账号、学校、绑定证明、知识库、模型网关、搭子广场、审核、审计。
- **适配器分层**：协议族 kit（CAS/正方/强智/学工/门户）+ 学校 profile（声明式，不含密钥）+ 签名 manifest。
- **只读校园**：不提交表单、不点删除/支付/选课；需要办理时给官方入口深链。
- **数据分级**：L0 公开 / L1 一般 / L2 敏感 / L3 凭据；L3 永不离开设备，L2 默认不落云。

---

## 3. 已有产出物清单

### 3.1 总表

> 「原路径」是产出方沙箱路径，**接手方无法直接访问**；「建议入仓路径」是相对新项目仓库根目录的位置。

| 产出物 | 原路径（需用户转交） | 内容与用途 | 建议入仓路径 | 当前状态 |
| --- | --- | --- | --- | --- |
| 产品范围文档 | `/workspace/campus-buddy-f7dw9rtc/docs/product/campus-buddy-product-scope-v1.md` | 663 行；11 个页面、10 项功能、60+ 条验收条件；MVP 与 P1 划分 | `docs/product/campus-buddy-product-scope-v1.md` | 已产出，在另一工作区，**必须转交** |
| 总体架构 | `/workspace/campus-buddy-hzucf9m8/docs/architecture/ARCHITECTURE.md` | 技术选型、多校园、隐私边界、模块边界、契约草案、里程碑、许可 | `docs/architecture/ARCHITECTURE.md` | 已产出，未入骨架 |
| 契约包 | `/workspace/campus-buddy-hzucf9m8/packages/contracts/` | 29 个文件：能力目录、profile schema、适配器 manifest/接口、OpenAPI、10 个工具描述符、错误码、IPC、校验脚本 | `packages/contracts/` | 已产出，**未合并进骨架** |
| ADR | `/workspace/campus-buddy-hzucf9m8/docs/architecture/adr/` | 6 份决策 + 索引：Electron、本地+云、凭据不上云、适配器分层、Next.js 管理台、不复制 Mote | `docs/adr/`（骨架用此路径） | 已产出，未入骨架 |
| MVP 能力映射 | `/workspace/campus-buddy-hzucf9m8/docs/product/mvp-capability-map.md` | 28 个功能 ID → CAP-*；P1-A–P1-E；三角色第一批任务与 DoD | `docs/product/mvp-capability-map.md` | 已产出，未入骨架 |
| 仓库骨架 | 用户提供的 zip | `apps/desktop`、`apps/agent-runtime`、`apps/campus-connector`、`services/control-plane`、`packages/contracts`、`docs/adr`；git commit `b326af9` | 解压即仓库根 | 可运行；契约包为精简版 |
| 交接文档 | 本文件 | 背景、决策、产出、骨架、状态、下一步、风险 | `docs/handover/HANDOVER.md` | 本次产出 |
| 交接提示词 | 同目录 | 可直接复制给下一个 AI | `docs/handover/HANDOVER-PROMPT.md` | 本次产出 |

### 3.2 产品范围文档（优先级最高）

- **用途**：定义 11 个页面、10 项功能、60+ 条验收条件，以及 MVP 与 P1 的边界。
- **使用方式**：先读它，再把功能逐条映射到 `packages/contracts/capabilities/capabilities.yaml` 的 `F-*` / `CAP-*`。
- **注意**：架构与契约只定义平台能力，不替代产品文档决定具体交互与文案。产品文档与契约冲突时，先确认是「产品新增能力」还是「契约需要扩展」，不要默默改一端。
- **当前缺口**：本沙箱无法读取该文件，接手方必须让用户上传。

### 3.3 总体架构文档

`ARCHITECTURE.md` 的核心内容：

1. 技术选型：Electron + React；本地 Python agent + connector；云端 FastAPI 控制面；Next.js 仅管理台。
2. 多校园：`school → campus → membership → user → device → binding`；RLS + 仓储层 + 本地分目录。
3. 隐私：L0–L3 数据分级；凭据只在设备；云端零留存模型网关。
4. 适配器：协议族 kit + 学校 profile + manifest；fixture 契约测试；出站白名单；错误分类。
5. 契约：IPC 通道、本地 HTTP/SSE、MCP 工具、控制面 OpenAPI、数据模型。
6. 里程碑：M0 架构/合规 → M1 单校闭环 → M2 多校园 → M3 上线。
7. 许可：Eigent Apache-2.0 的复用边界；Mote 无许可证；Redis 7.4+ 许可风险与 Valkey 替代。

### 3.4 packages/contracts（三端共用真相源）

| 文件/目录 | 内容 | 用途 |
| --- | --- | --- |
| `capabilities/capabilities.yaml` | 15 个 CAP-*：identity、school、campus-auth、academic、knowledge、assistant、social、content、notify、privacy、admin、affairs、portal、creative、im | 能力目录与阶段（mvp/post-mvp/removed） |
| `capabilities/capabilities.schema.json` | 能力目录 JSON Schema | CI 校验 + 代码生成 |
| `capabilities/capabilities.ts` | 类型镜像（仅类型） | 桌面端/控制面类型安全 |
| `school-profile/school-profile.schema.json` | 学校 profile：认证链、系统入口、字段映射、校历、限速、法务标记 | 适配器加载前校验 |
| `school-profile/examples/example-univ.profile.yaml` | 虚构学校示例 | 本地开发与 fixture 基线 |
| `adapter/adapter-manifest.schema.json` | 发布包：平台/架构、sha256、签名、能力、出站白名单 | 客户端校验后启用 |
| `adapter/adapter-interface.ts` / `.py` | 适配器接口，仅类型声明 | 连接器实现对齐 |
| `openapi/campus-buddy.v1.yaml` | 29 个路径、32 个操作 | 控制面实现与管理台 client |
| `tools/tool-descriptor.schema.json` | 工具统一描述符 | campus/app 工具注册 |
| `tools/campus/*.json` | 7 个校园工具：auth_get_status/bind/logout、academic_get_calendar/schedule/grades/exams | MCP 工具契约 |
| `tools/app/*.json` | 3 个云端工具：knowledge_search、community_list_posts、community_get_post | 智能体调用控制面 |
| `errors/error-codes.yaml` | 21 类统一错误 | 三端错误映射 |
| `ipc/channels.yaml` | 20 个 IPC 通道 | preload 白名单与 zod 校验 |
| `scripts/validate_contracts.py` | 校验 schema/示例/OpenAPI | CI 必跑 |

**已验证**：20 项检查通过（4 份 JSON Schema 自检、能力目录、profile、manifest、10 个工具描述符、2 份 YAML 根对象、OpenAPI 3.1）。命令见 §4.3。

### 3.5 首批 6 份 ADR

路径（建议入仓）：`docs/adr/`

1. `0001-desktop-electron-react.md`：Electron + React，clean-room。
2. `0002-local-execution-cloud-control-plane.md`：本地执行 + 云端控制面。
3. `0003-credentials-never-leave-device.md`：凭据不上云，随机 `subject_ref`。
4. `0004-adapter-kit-and-school-profile.md`：协议族 kit + 学校 profile。
5. `0005-nextjs-console-only.md`：Next.js 仅管理台/BFF。
6. `0006-no-mote-code.md`：不复制原型 `server/`，创作工作台移出 MVP。

### 3.6 MVP 能力映射与开工清单

路径（建议入仓）：`docs/product/mvp-capability-map.md`

- 28 个功能 ID（F-*）全部映射到 CAP-*，与能力目录双向核对无遗漏。
- 阶段：P1-A 账号与校园闭环；P1-B 助手闭环；P1-C 搭子与审核；P1-D 管理台与隐私；P1-E 发布硬化。
- 目录树按 `[P1][桌面]`、`[P1][智能体]`、`[P1][全栈]` 标注主责。
- 每个角色有第一批任务与 DoD；联调顺序按「契约 → 控制面认证/学校 → 桌面壳 → 连接器 → agent → 知识库 → 搭子审核 → 管理台 → 发布」。

### 3.7 原型参考（只读，不继承）

当前原型仓库（仅参考）包含：`desktop/`（Electron + Python agent）、`server/`（Next.js + campus-mcp + video-mcp）、`.github/workflows/`（macOS 打包）。原型事实索引见 `ARCHITECTURE.md` 附录 B。

**禁止**：拷贝原型代码、提示词、UI 素材、字体、截图；把原型域名/账号写进新项目；把原型 git 历史导入新仓库。

---

## 4. 仓库骨架情况

### 4.1 目录

用户提供的 zip 解压后应包含：

```
<repo-root>/
├─ apps/
│  ├─ desktop/              # Electron + React + Vite + Tailwind
│  ├─ agent-runtime/        # Python 3.12 + FastAPI，智能体编排
│  └─ campus-connector/     # Python 3.12 + MCP stdio，校园适配器
├─ services/
│  └─ control-plane/        # Python 3.12 + FastAPI 控制面
├─ packages/
│  └─ contracts/            # 精简契约包（待并入完整版）
├─ docs/
│  └─ adr/                  # 精简 ADR（待并入完整 6 份 + 索引）
└─ ...
```

### 4.2 提交与验证证据

骨架**已 git init 并提交**：

- commit：`b326af9`（接手后先 `git log --oneline -1` 核对）。
- 已做验证（由产出方执行）：
  - 桌面端 `typecheck`、`build` 通过；
  - `agent-runtime` 与 `control-plane` 两个 Python 服务 `/healthz` 返回正常；
  - `campus-connector` MCP 冒烟通过；
  - zip 解压后 `git fsck` 正常。
- **注意**：这些结果来自产出方环境，接手后必须在自己的 Windows 环境复跑一次，不能只信记录。

### 4.3 Windows 启动命令

> 以下命令按骨架约定编写。**执行前先读各目录的 `README.md`、`package.json`、`pyproject.toml`**；若脚本名/入口不同，以仓库内文件为准。建议 PowerShell 7。

#### 前置

| 依赖 | 版本/说明 |
| --- | --- |
| Node.js | 22 LTS（桌面端构建；npm 10+） |
| Python | 3.12（三端 Python 服务） |
| uv | 最新稳定版，用于 Python 依赖 |
| Docker Desktop | 控制面依赖 PostgreSQL/Redis 时使用 |
| Git for Windows | 含 `git fsck`/`git log` |

#### 桌面端

```powershell
cd apps\desktop
npm install          # 若仓库含 pnpm-lock.yaml，改用 pnpm install
npm run dev          # 启动 Vite + Electron；若脚本名为 dev:electron，以 package.json 为准
npm run typecheck
npm run build
```

#### agent-runtime

```powershell
cd apps\agent-runtime
uv sync
uv run uvicorn app.main:app --reload --port 8001
# 另开一个窗口
curl.exe http://127.0.0.1:8001/healthz
```

若入口是根目录 `main.py`，把 `app.main:app` 换成 `main:app`；以 `README.md`/`pyproject.toml` 为准。

#### campus-connector

MCP 走 stdio，不是 HTTP 服务，浏览器打不开。

```powershell
cd apps\campus-connector
uv sync
uv run python scripts\mcp_smoke.py     # 冒烟脚本；文件名以仓库为准
# 需要手动挂 MCP 时：
# uv run python -m app.mcp_server       # 保持终端打开，等待 JSON-RPC
```

#### control-plane

```powershell
cd services\control-plane
uv sync
docker compose -f deploy\docker-compose.yml up -d   # 若骨架提供 compose；否则手动起 PostgreSQL/Redis
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
# 另开一个窗口
curl.exe http://127.0.0.1:8000/healthz
```

#### 契约校验

```powershell
cd packages\contracts
python -m venv .venv
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python scripts\validate_contracts.py
```

#### 约定端口

| 服务 | 端口 |
| --- | --- |
| control-plane | 8000 |
| agent-runtime | 8001 |
| PostgreSQL | 5432 |
| Redis/Valkey | 6379 |
| Vite dev server | 5173 |
| campus-connector | 无固定端口（stdio；绑定页使用临时回环端口） |

### 4.4 骨架与设计文档的差异（必须处理）

| 事项 | 架构/契约建议 | 骨架实际 | 处理建议 |
| --- | --- | --- | --- |
| Python 服务目录 | `services/agent-runtime`、`services/campus-connector` | `apps/agent-runtime`、`apps/campus-connector` | **以骨架为准**；更新架构文档与引用 |
| ADR 目录 | `docs/architecture/adr/` | `docs/adr/` | 以骨架为准，把 6 份 ADR + 索引并入；**同时修正 ADR 内的相对链接**（见下） |
| ADR 内相对链接 | 按 `docs/architecture/adr/` 编写：`../ARCHITECTURE.md`、`../../../packages/...` | 若落到 `docs/adr/`，需改为 `../architecture/ARCHITECTURE.md`、`../../packages/...` | 合并后跑一遍相对链接检查 |
| 契约包 | 完整 29 文件 | 精简版 | 用完整版覆盖/合并，跑校验 |
| 模块路径 | 文档中的 `services/*` | 骨架中的 `apps/*` | 统一后再写 import |

> 这些差异不影响架构结论，但会影响 import 路径、Dockerfile、README 与 CI。**先统一，再开发。**

---

## 5. 当前状态

| 项 | 状态 |
| --- | --- |
| 产品范围文档 | 已产出（663 行），在另一工作区，需用户转交 |
| 架构文档 | 已产出，未入骨架 |
| 契约包 | 已产出并校验通过，**未合并进骨架** |
| ADR | 6 份 + 索引已产出，未入骨架 |
| MVP 能力映射 | 已产出，未入骨架 |
| 仓库骨架 | 已 git init + commit `b326af9`，三端可跑通 |
| 远程仓库 | **尚未创建/关联** |
| 业务实现 | **尚未开始** |

**一句话**：现在是一个「设计和契约完成、骨架能跑、但还没写业务」的状态。接手后的第一优先级不是写功能，而是**收齐文件、统一目录、合并契约、建远程仓库**。

---

## 6. 下一步建议顺序

> 顺序不要跳。每一步有明确退出条件，未满足不要进入下一步。

### Step 0：建远程仓库

- 在 GitHub/GitLab 新建**空仓库**（不要初始化 README），建议私有。
- 本地骨架 `git remote add origin <url>`，推送 `main`。
- 核对：远程 HEAD 指向 `b326af9` 之后的提交；保护 `main`；开启 PR 流程。
- 产出：远程仓库地址、CI 入口、分支保护截图/说明。

### Step 1：骨架与完整契约入仓

- 把完整 `packages/contracts` 合并进骨架，覆盖精简版。
- 把 6 份 ADR + 索引放入 `docs/adr/`；架构文档放入 `docs/architecture/`；产品文档与 MVP 映射放入 `docs/product/`。
- 统一 `apps/*` 与 `services/*` 的路径引用（以骨架为准）。
- 跑 `validate_contracts.py`；桌面端 typecheck/build；两个 Python 服务 `/healthz`；MCP 冒烟。
- 加 CI：lint/type/test/SCA/SBOM/契约漂移检查。
- 退出条件：`main` 上所有校验绿；远程仓库可克隆；README 写明 Windows 启动命令。

### P1-A：账号与校园闭环

- 目标：用户能登录、选学校、完成校园绑定、查到课表/成绩/考试/校历。
- 入口：`F-IDENTITY-01/02`、`F-ONBOARD-01`、`F-CAMPUS-01/02`、`F-ACADEMIC-01..04`。
- 交付：桌面端 onboarding/绑定/查询 UI；控制面 identity/school/binding；连接器 CAS + 正方 kit；本地钥匙串；错误分类。
- 退出条件：10–20 名内部用户在试点学校完成真实查询；核心能力成功率 ≥95%；云端无 L3 数据；断网/未登录有明确降级。

### P1-B：助手闭环

- 目标：用户能用自然语言问课表/成绩/考试，制度问题有引用。
- 入口：`F-KNOWLEDGE-01`、`F-ASSISTANT-01..03`。
- 交付：agent run API/SSE；工具注册表；MCP client；云端知识检索；引用与边界提示；脱敏与注入防护。
- 退出条件：首 token P95 <3 s；制度回答必须有引用；无依据时明确说明；L2 不落盘。

### P1-C：搭子与审核

- 目标：同校发布/浏览/申请/举报闭环，全部先审后发。
- 入口：`F-SOCIAL-01..04`、`F-CONTENT-01..04`、`F-NOTIFY-01`。
- 交付：帖子/申请/举报 API；敏感词机审 worker；人工队列；站内通知；桌面端广场 UI。
- 退出条件：帖子 100% 先审后发；命中样本全部拦截/转人工；举报可闭环；所有处置写审计。

### P1-D：管理台与隐私

- 目标：运营可管学校/审核/举报/审计，用户可授权/导出/删除。
- 入口：`F-PRIVACY-01..03`、`F-ADMIN-01..03`。
- 交付：Next.js 管理台（只调控制面）；审核队列；审计查询；导出/删除工单。
- 退出条件：管理台无 DB 连接；租户隔离测试通过；导出/删除在 staging 走通。

### P1-E：发布硬化

- 目标：可安全分发给真实用户。
- 交付：Windows 代码签名、macOS 公证、Linux 包签名；stable/beta 灰度；自动更新与回滚；监控告警；隐私政策/用户协议；等保/ICP/算法备案按评估结论。
- 退出条件：签名安装包可安装/升级/回滚；崩溃率 <0.5%；备份恢复与事故演练通过；上线检查单全绿。

---

## 7. 已知风险与待定项

| # | 事项 | 影响 | 当前结论 | 需要谁确认 | 建议动作 |
| --- | --- | --- | --- | --- | --- |
| 1 | 搭子帖类型枚举 | 影响 API 字段、UI 筛选、审核规则 | 暂定 `study/sport/meal/entertainment/travel/other` | 产品 | 产品文档确认后同步 OpenAPI + 工具 schema |
| 2 | 申请通过后联系方式如何交换 | 影响隐私边界、申请流程、通知文案 | 未定；契约预留 `contactPolicy` | 产品 + 法务 | 在 P1-C 前拍板，禁止正文展示手机号/微信号 |
| 3 | 帖子有效期与审核 SLA | 影响状态机、自动关闭、运营人力 | 未定 | 产品 + 运营 | P1-C 前给出默认值与超时策略 |
| 4 | 试点学校测试账号与书面许可 | 无法验证真实教务/登录；有合规风险 | 未落实 | BD + 法务 | Step 0/1 并行推进，至少 2 所 |
| 5 | Mote 授权 | 创作工作台无法进 MVP | 已移出 MVP；授权可并行谈 | 法务 | 授权落地前不引入任何 `server/` 代码/素材 |
| 6 | 骨架与文档目录差异 | import/CI/README 不一致 | 以骨架为准 | 接手方 | Step 1 统一 `apps/*` 与 `docs/adr` |
| 7 | 完整契约未入骨架 | 三端口径漂移 | 待合并 | 接手方 | Step 1 合并并跑校验 |
| 8 | 远程仓库/域名/签名证书/备案 | 无法分发与上线 | 未创建 | 用户 + 运维 | Step 0 建仓库；P1-E 前完成证书/备案 |
| 9 | UGC 合规成本 | 实名、审核、举报、留存、可能需 ICP 许可证 | 已按最小合规格设计 | 法务 | P1-C 前做一次专项评估 |
| 10 | 学校系统形态未知 | 适配器工作量不可控 | 需踏勘 | BD + 架构 | 试点学校先做技术踏勘与 fixture |
| 11 | 许可/SCA | 依赖污染可能阻断商用 | 门禁已写入 ADR | 法务 + 接手方 | CI 加 SCA/SBOM；拒绝 GPL/AGPL/SSPL/RSALv2 |
| 12 | 产品文档未转交 | 无法确认页面/功能/验收 | 文档已产出但不在本沙箱 | 用户 | 接手第一件事索取 |

### 7.1 绝对不能做的事

- 不复制 Mote / Eigent 的任何代码、提示词、UI 素材、字体、截图。
- 不把校园密码、Cookie、验证码、完整学号写进云端、日志、崩溃报告、模型上下文。
- 不在对话里向用户索要密码/验证码。
- 不把原型仓库当新项目改；不导入原型 git 历史。
- 不擅自把「实时 IM、图片上传、跨校社交、创作工作台」加回 MVP。
- 不对校园系统做写操作（选课/评教/请假提交/缴费）。

---

## 8. 接手第一天检查清单

- [ ] 向用户索取：仓库 zip、产品范围文档、架构文档、契约包、6 份 ADR、MVP 映射。
- [ ] 解压 zip，`git log --oneline -1` 确认 `b326af9`；`git fsck` 正常。
- [ ] 读 `HANDOVER.md`（本文）→ 产品范围文档 → `ARCHITECTURE.md` → `capabilities.yaml` → OpenAPI → ADR。
- [ ] 跑桌面端 `npm install && npm run typecheck && npm run build`。
- [ ] 跑 `agent-runtime`、`control-plane` 的 `/healthz`。
- [ ] 跑 `campus-connector` MCP 冒烟。
- [ ] 跑 `packages/contracts/scripts/validate_contracts.py`。
- [ ] 输出「接手核对清单」：哪些文件缺失、哪些路径不一致、哪些命令跑不通。
- [ ] 完成 Step 0 远程仓库 + Step 1 契约入仓，再开始 P1-A。
- [ ] 未收齐产品文档前，不实现具体页面与文案；可以先做骨架与契约。

---

## 9. 关键约束（红线速查）

1. **新项目独立**：原型仅参考，不改原型仓库。
2. **Clean-room**：不复制 Mote/Eigent 代码与素材。
3. **凭据不上云**：L3 只在设备；云端只有随机 `subject_ref` + 掩码。
4. **只读校园**：不写校园系统；需要办理给官方入口。
5. **多校可插拔**：新增学校加 profile/kit，不 fork 客户端。
6. **UGC 先审后发**：机审 + 人审 + 举报 + 审计。
7. **Next.js 只做管理台**：不直连 DB，不实现业务规则。
8. **契约先行**：改接口先改 `packages/contracts`，再改实现。
9. **重大变更写 ADR**：问题、选项、结论、影响、验证。
10. **不扩大范围**：MVP 之外的功能需用户重新拍板。

---

## 10. 附录

### A. 术语

| 术语 | 含义 |
| --- | --- |
| CAP-* | 平台能力编号，产品功能与架构的映射单位 |
| F-* | MVP 功能编号 |
| profile | 某学校的声明式接入配置，不含密钥 |
| kit | 某类校园系统的协议实现代码 |
| `subject_ref` | 连接器随机生成的绑定标识，不是学号或其哈希 |
| 侧车（sidecar） | 由 Electron 主进程监管的本地独立进程 |
| RLS | PostgreSQL Row Level Security |
| 零留存 | 模型网关不保存 prompt/response 正文 |

### B. 路径映射

| 场景 | 路径 | 说明 |
| --- | --- | --- |
| 原型参考仓库 | `/workspace/campus-buddy-hzucf9m8/` | **不是新项目**；只读参考 |
| 产品文档来源 | `/workspace/campus-buddy-f7dw9rtc/docs/product/campus-buddy-product-scope-v1.md` | 另一工作区；需用户转交 |
| 新项目骨架 | 用户提供的 zip | 解压即仓库根；commit `b326af9` |
| 本文建议入仓位置 | `docs/handover/HANDOVER.md` | 相对新项目仓库根 |

### C. 交接文件清单（给用户）

请用户从对话中下载并转交以下内容：

1. 新项目仓库 zip（含 `b326af9`）。
2. `campus-buddy-product-scope-v1.md`（663 行）。
3. `ARCHITECTURE.md`。
4. `packages/contracts/` 完整目录。
5. `docs/architecture/adr/` 6 份 ADR + 索引。
6. `mvp-capability-map.md`。
7. 本目录两份交接文档（`HANDOVER.md`、`HANDOVER-PROMPT.md`）。

> 如果只能转交一个压缩包，建议把 2–7 一起打包，避免遗漏。

---

## 11. 接手进展（2026-12-17 更新）

- **Step 0 完成**：远程仓库 `https://github.com/Roins-hub/campus-buddy-next`，基线 `b326af9` 已推送并可干净 clone；`main` 已开启分支保护（要求 PR、禁 force push/删除；`enforce_admins=true`）。原建议私有，因个人账号私有仓库无法启用分支保护，经用户确认改为 public。
- **Step 1 完成**：完整契约包（29 文件）、6 份 ADR + 索引、ARCHITECTURE、产品范围文档、MVP 能力映射、交接文档已入仓；目录统一为 `apps/agent-runtime`、`apps/campus-connector`、`services/control-plane`、`docs/adr`；补 `.github/workflows/ci.yml`（契约校验/漂移检查、桌面端 typecheck/build、三个 Python 项目 lint/test、SCA 许可门禁、CycloneDX SBOM）。
- **需要知道的最小契约修正**：并入时修正工具 `outputSchema`（`required` 仅保留 `ok`；`academic_get_calendar`、`auth_get_status` 补 `error` 属性）与 `tools/README.md` 返回信封示例，使其与错误码和信封约定一致，详见 `TAKEOVER-CHECKLIST.md` §6。
- **核对清单**：`docs/handover/TAKEOVER-CHECKLIST.md`（收件、验仓、复跑验证、路径差异、契约与产品差异）；**P1-A 计划**：`docs/handover/P1-A-PLAN.md`。
- **启动与验证命令**已更新到根 `README.md`（Windows PowerShell 7）。
- **仍待处理**：§7 风险表全部有效；其中 P1-A 开工前需先补契约（手机号/邮箱登录端点、设备挑战端点、绑定签名原文、学校搜索字段、绑定页错误回传），见 `P1-A-PLAN.md` §3。

## 12. P1-A / P1-B 落地进展（2026-12-17 更新）

- **P1-A（账号与校园闭环）完成**：控制面 M1（设备优先账号、邮箱可选、学校目录、绑定证明、同意记录）、连接器 M2（fixture 基线：profile 校验、出站白名单、限速、回环绑定页、钥匙串/内存 Cookie、CAS + 正方 v9 只读解析、7 个 MCP 工具）、桌面端 M3–M4（mock 离线闭环 + 真实三端联调：`BIND_URL` 绑定页、绑定证明签名上传、解绑）；试点准备（`docs/pilot/`、profile 模板与 `validate_profile.py`、`electron-builder` 打包与 CI `package-windows`）。计划与状态见 `docs/handover/P1-A-PLAN.md`。
- **P1-B（助手闭环）完成**：按 ADR-0008 实现「控制面云端 AI 网关 + OpenAI 兼容适配器 + 暂不绑定厂商 + 中文 BM25 知识库优先 + 本地单 Agent 工具循环 + 桌面 toolBridge」：控制面知识库（入库/检索/引用）与 AI 网关（mock/OpenAI 兼容、零留存用量、限流、学校策略）、`agent-runtime`（`/v1/runs` SSE、取消、会话隔离、脱敏）、桌面端「助手」页与主进程链路（首次 AI 告知、流式、工具卡片、引用、取消/重试、换校/换号清空会话、mock/real 双后端）。CI `integration` 覆盖 05-A1～A9 可自动化验收（真实控制面 mock 模型 + 真实 agent-runtime + fixture 连接器 + 桌面真实客户端）。计划、验收对照见 `docs/handover/P1-B-PLAN.md`。
- **验证基线**：控制面 39 pytest、agent-runtime 32 pytest、连接器 42 pytest、桌面端 49 vitest（真实集成默认跳过、CI 运行）、契约校验/漂移/文档链接/许可门禁全绿；`integration` job 同时运行三端闭环与助手闭环集成测试。
- **下一步**：P1-C 搭子与审核（待产品确认）、P1-D 管理台/隐私/知识库后台上传入库、P1-E 发布硬化（正式签名、自动更新、侧车打包）；真实学校授权与真实模型接入见根 `README.md` 当前状态。

## 13. P1-C 搭子与审核落地进展（2026-12-17 更新）

- **范围与拍板**：按产品 `06-A1～A10`、`08-A1～A5` 落地 `F-SOCIAL-01..04`、`F-CONTENT-01..04`、`F-NOTIFY-01`、`F-ADMIN-02`；
  用户拍板四项全部采用推荐项（先扩展契约并写 ADR-0009；管理台 = Admin API + 轻量 Next.js `apps/console`；匿名昵称
  「同学-XXXX」+ 自填学院 + 联系方式默认仅报名通过后可见/可公开/可改回；帖子类型五类 `study/sport/team/activity/help`）。
  计划与验收对照见 `docs/handover/P1-C-PLAN.md`，架构决策见 `docs/adr/0009-p1c-community-and-moderation.md`。
- **契约（C0）**：OpenAPI 升至 0.3.0：五类帖模型与时间/地点/校区/人数/联系方式可见性字段、`X-School-Id` 租户头、
  我的发布/申请、报名列表/移除、关闭、申诉、举报回执、展示资料、通知全部已读、管理端队列筛选/批量处置/申诉/审计；
  `ipc/channels.yaml` 新增 20 个通道；能力目录与工具描述符同步。契约校验 21 checks、交叉引用 227 checks、文档链接全绿。
- **控制面（C1）**：新领域 `app/domains/community/`（机审纯函数：敏感词 + 手机号/学号/身份证正则 + 自动打码 + 可解释
  `matched_rules`/`riskScore`；所有新帖固定先审后发；人工审核通过/驳回（必填理由）/下架/封禁/批量；举报防重复与
  24h 配额；申诉；通知；审计不含正文全文与联系方式；发布 24h 默认 5 条限额；管理端 `CAMPUS_CP_ADMIN_TOKEN` 仅
  local/dev/test）+ 迁移 `0003_p1c_community_moderation`；**54 pytest**（ruff 通过）。
- **管理台（C2）**：新增 `apps/console`（Next.js 16 + TypeScript，无额外 UI/状态库）：登录、审核队列筛选与批量处置、
  举报处置、申诉处置；BFF 白名单代理 Admin API，管理员令牌保存于服务端 `httpOnly + SameSite=Strict` Cookie；
  已通过 `typecheck`/`build` 与 npm 许可门禁；CI 新增 `console` job 并在 `sca-sbom` 增加 console 许可门禁。
  许可：Next.js 可选依赖 sharp/libvips 的 `LGPL-3.0-or-later` 已在 `license_policy.json` 列为逐案审查提示（管理台未使用
  `next/image`、运行时不加载，需法务书面确认）。
- **桌面端（C3）**：新增「广场」「通知」页签：同校列表（类型/时间/校区/关键词/分页）、发布/修改重提表单、详情
  （匿名昵称+学院、已报名/剩余名额、联系方式可见性、报名按钮状态）、作者报名列表/同意拒绝/移除/关闭、举报与申诉、
  我的发布/申请/举报/资料、通知未读徽标/点击定位/全部已读；mock（内存社区 + 模拟机审）与 real（控制面 HTTP +
  `X-School-Id` + 幂等键）双后端；切换学校重置广场上下文。**58 vitest**（typecheck/build 通过）。
- **验收（C4）**：新增 `tests/integration-community.test.ts`（真实控制面 + 两个桌面客户端 + 管理端 HTTP），与三端闭环、
  助手闭环一起在本地真实集成 3/3 通过；CI `integration` 注入 `CAMPUS_CP_ADMIN_TOKEN` / `CAMPUS_INTEGRATION_ADMIN_TOKEN`。
- **下一步**：P1-D 管理端学校/profile（F-ADMIN-01）与审计检索界面（F-ADMIN-03）、隐私导出/删除、知识库后台上传、
  角色与双人复核、学校成员校验策略；随后 P1-E 发布硬化（正式签名、自动更新、侧车打包）与真实学校/模型接入。

## 14. P1-D 隐私中心与管理台落地进展（2026-12-17 更新）

- **范围与拍板**：按产品 `09-A1～A5`（可自动化：A1/A3/A5）、`10-A1/A5` 落地 `F-PRIVACY-01..03`、`F-ADMIN-01`、`F-ADMIN-03`；
  用户拍板四项全部采用推荐项（全量 P1-D 不扩大到失物/二手/活动/创作；账号删除立即撤销会话/设备并匿名化云端、
  记录 30 天硬删时间 + 清理 CLI；导出同步生成 JSON 工单并可直接下载/桌面端保存本机；管理台沿用单令牌 +
  学校列表/新建/编辑/停用启用 + 审计检索/CSV，角色与双人复核不实现）。计划见 `docs/handover/P1-D-PLAN.md`，
  架构决策见 `docs/adr/0010-p1d-privacy-and-admin.md`。
- **契约（D0）**：OpenAPI 升至 0.4.0：隐私导出改为同步 201 + `GET /privacy/export/{id}/download`（410 `GONE`）+
  `PrivacyExportBundle` 等 schema；管理端 `AdminSchool`/`SchoolUpdate`、`PATCH /admin/schools/{id}`、学校筛选、
  `AuditLog.schoolId`、`GET /admin/audit-logs/export`（text/csv）；`ipc/channels.yaml` 新增
  `campus:privacy:consents`/`campus:privacy:setConsent` 并补充导出/删除响应；能力目录同步 CAP-PRIVACY/CAP-ADMIN；
  错误码新增 `GONE`。契约校验 21 checks、交叉引用 232 checks、文档链接 76 条全绿。
- **控制面（D1）**：新增 `app/domains/privacy/`（导出包仅本人数据、24h 过期 410、单账号 24h 10 次限流 429、
  删除立即撤销会话/设备/邮箱与身份、社区昵称改「已注销用户」、待审/驳回帖删除、已发布/已关闭帖关闭并清空联系方式、
  移除帖清空联系方式、删除本人申请/通知/举报、收口举报/申诉/审核项、删除工单与审计）、
  `app/privacy_purge.py`（到期硬删残留，保留最小墓碑与系统审计，支持 `--now`/`--dry-run`，幂等）、
  `app/domains/admin/`（学校列表/新建/编辑/停用启用与 profile 版本管理、审计按 actorType/actorId/action/schoolId/from/to
  检索与 CSV 导出含 BOM/公式注入转义），迁移 `0004_p1d_privacy_admin`；**65 pytest**（ruff 通过）。
- **管理台（D2）**：`apps/console` 新增「学校管理」「审计日志」页签：学校搜索/状态筛选、新建/编辑表单
  （名称/简称/城市/域名/校区/状态/策略/保留天数/模型白名单/profile 版本/最低客户端/能力列表/签名要求/下载地址）、
  停用/启用；审计多条件筛选、详情摘要与 CSV 下载（BFF 透传 `Content-Type`/`Content-Disposition` 与字节流，
  白名单扩展 schools/audit-logs/audit-logs/export 与 PATCH）；`npm run typecheck`/`build`/许可门禁通过，
  并已用真实控制面 + `next start` 验证 BFF 登录 Cookie、学校新建/编辑、审计查询与 CSV 导出（含未登录 401、非白名单 404）。
- **桌面端（D3）**：新增「隐私」页签（隐私摘要四问口径、用途同意/撤回、一键导出导出包 JSON 落盘到
  `userData/exports/privacy-export-<工单号>.json`、删除账号二次确认 → 云端注销 → 清空连接器/助手/课表/设置/
  控制面设备与会话 → 删除回执展示工单与 30 天硬删时间）、绑定前隐私摘要主动同意门禁（渲染层弹窗 + 主进程
  `CONSENT_REQUIRED` 双重校验）、`campus:privacy:*` 4 个 IPC 通道与 mock/real 双后端；**64 vitest**（typecheck/build 通过）。
- **验收（D4）**：新增 `tests/integration-privacy.test.ts`（真实控制面 + 桌面真实客户端 + 管理端 HTTP），覆盖
  09-A1/A3/A5、10-A1/A5 可自动化部分；`npm run test:integration` 四组（三端闭环、助手闭环、广场与审核、
  隐私与管理台）本地 4/4 通过；CI `integration` 沿用已有环境变量；文档（根 README、控制面/管理台/桌面端 README、
  `.env.example`、本手记）已更新。
- **下一步**：知识库后台上传入库、管理端角色/双人复核与审计全文检索、学校成员校验策略、异步导出队列与定时清理任务；
  随后 P1-E 发布硬化（正式签名、自动更新、侧车打包）与真实学校/真实模型接入。

## 15. P1-E1 管理台内容配置落地进展（2026-12-17 更新）

- **范围与拍板**：按产品 `10-A2`（校历与学期维护）、`10-A3`（学校规章知识库上传）、`10-A4`（审核策略配置）补齐
  管理台内容配置，并让校历与先发后审在桌面端生效；不扩大到 PDF OCR/扫描件、docx/xlsx、向量检索、文档在线编辑/版本回滚、
  角色/双人复核与 P1-E 发布硬化，不新增第三方依赖。计划与验收对照见 `docs/handover/P1-E1-PLAN.md`，
  架构决策见 `docs/adr/0011-admin-calendar-knowledge-moderation-policy.md`。
- **契约（E0）**：OpenAPI 升至 0.5.0：新增公共 `GET /schools/{slug}/calendar`；管理端 `GET/PUT /admin/schools/{id}/calendar`、
  `GET/POST /admin/schools/{id}/knowledge/docs`、`DELETE /admin/schools/{id}/knowledge/docs/{docId}`、
  `GET/PUT /admin/schools/{id}/moderation-policy`；新增 `SchoolTerm/SchoolCalendar/SchoolCalendarUpdate`、
  `KnowledgeDocSummary/KnowledgeDocList/KnowledgeDocUpload`、`SchoolModerationPolicy/SchoolModerationPolicyUpdate` schema；
  `capabilities.yaml` CAP-SCHOOL/CAP-KNOWLEDGE/CAP-CONTENT/CAP-ADMIN 同步、ADR 索引更新；契约校验 21 checks、交叉引用 240 checks、
  文档链接全绿。
- **控制面（E1）**：新增 `school_calendar`（一校一条，学期 ≤30、假期 ≤200 去重排序、备注 ≤300；写审计
  `school.calendar.update` 仅记数量/备注长度）、`school_moderation_policy`（reviewMode pre/post、敏感词 1～24 字 ≤200 去重、
  postDailyLimit 覆盖 0～100 或 null；写审计 `school.moderation_policy.update` 不落词表全文）；
  `knowledge_doc` 增加 `source_type/filename/content_type/uploaded_by`；迁移 `0005_admin_content_config`；
  `knowledge/extract.py` 纯标准库解析 txt/md/csv 与 PDF（FlateDecode、内容流文本操作符、ToUnicode CMap bfchar/bfrange、按页提取），
  上传 JSON Base64（解码 ≤2MB、切片 ≤2000、同校同 sha256 409、无文本/非法 422、不落正文审计）；
  `community` 机审支持学校敏感词（权重 0.7）、先发后审新帖/重提打码后直接 `published` 并仍进待复核队列
  （`content.reviewMode=post`；approve 关闭队列项并通知复核通过、reject 转 `rejected` 可重提）、发布上限优先学校覆盖并按校统计；
  seed 为 `example-univ` 写入与桌面 fixture 一致的示例校历（2026-2027 两学期 + 国庆假期）；配置
  `CAMPUS_CP_KNOWLEDGE_UPLOAD_MAX_BYTES/MAX_CHUNKS`；**80 pytest**（ruff 通过），新增
  `test_admin_calendar.py` / `test_knowledge_admin.py` / `test_moderation_policy.py`。
- **管理台（E2）**：新增「校历」「知识库」「审核策略」页签（学校选择器；学期/假期/备注编辑、文档列表/搜索/上传/删除、
  审核模式/敏感词/发布上限与生效上限展示）；BFF `ForwardMethod` 支持 PUT/DELETE、白名单扩展校历/知识库文档/审核策略路径、
  DELETE 返回 204；审核队列快照展示 `reviewMode`；`typecheck`/`build`/npm 许可门禁通过，并用真实控制面 + `next start`
  实测 BFF 登录 Cookie、GET/PUT 校历、知识库上传/列表/删除、GET/PUT 审核策略。
- **桌面端（E3）**：`shared/ipc-types.ts` 增加 `SchoolTerm/SchoolCalendarConfig`；`ControlPlaneClient.getSchoolCalendar(slug)`
  （未配置/404/异常返回 undefined）；`main/calendar.ts` 纯函数按控制面校历计算今天卡片与课表周次覆盖；
  `campus:academic:calendar` real 模式优先控制面校历（未配置回退连接器），`campus:academic:schedule` 绑定后按控制面校历传 `week`
  并覆盖 `term/teachingWeek`（手工导入仍按导入学期起始周）；「今天」卡片增加「刷新校历」；发布表单与广场文案兼容先发后审并按返回状态提示；
  **67 vitest**（含 `calendar.test.ts` 与 `getSchoolCalendar` 用例；typecheck/build 通过）。
- **验收（E4）**：新增 `tests/integration-admin-config.test.ts`（独立新建学校避免干扰并发用例），覆盖 10-A2/A3/A4 可自动化部分：
  校历保存/校验/公共读取/桌面 real 客户端读取并计算周次与修改后刷新生效、txt 与两页中文 PDF 上传后 `/knowledge/search`
  命中并带页码/出处、删除后不可检索、重复 409、审计不含正文；先发后审新帖立即可见并进队列、学校敏感词命中、学校发布上限 1 生效、
  复核通过/驳回、切回先审后发清除覆盖恢复默认、审计可查、权限 401；`npm run test:integration` 五组（三端闭环、助手闭环、
  广场与审核、隐私与管理台、管理台内容配置）本地 5/5 通过；CI 9/9 全绿后合并 main。
- **下一步**：管理端角色/双人复核、审计全文检索、异步导出队列与定时清理任务；随后 P1-E 发布硬化（正式签名、自动更新、
  侧车打包）与真实学校/真实模型接入。

## 16. P1-E 发布硬化落地进展（2026-12-17 更新）

- **范围与拍板**：落实 HANDOVER §6 P1-E 中可自动化部分：桌面发布通道（stable/beta、灰度、回滚）、Ed25519 签名更新清单校验、
  管理台发布管理、`/readyz` 就绪探针与 Prometheus `/metrics`、发布预检/签名清单脚本、法务草案与发布/备份恢复/告警运维文档；
  真实 Windows EV 证书、Apple 公证、Linux 包签名、ICP/等保/算法备案与生产监控后端作为组织外部依赖由环境变量与
  `docs/ops/RELEASE-RUNBOOK.md` 承接，不落仓库。不引入 electron-updater/Prometheus 客户端等第三方依赖；不做自动静默安装与真实崩溃上报后端。
  计划见 `docs/handover/P1-E2-PLAN.md`，架构决策见 `docs/adr/0012-release-hardening.md`。
- **契约（E0）**：OpenAPI 升至 0.6.0：新增 `GET /v1/releases/desktop`、管理端 `GET/POST /v1/admin/desktop-releases`、
  `PATCH /v1/admin/desktop-releases/{id}`、`POST /v1/admin/desktop-releases/{id}/rollback` 及
  `DesktopRelease/DesktopReleaseCreate/DesktopReleaseUpdate/DesktopReleaseList/DesktopUpdateRelease/DesktopUpdateCheck` schema；
  `capabilities.yaml` 新增 `CAP-RELEASE`；`ipc/channels.yaml` 扩展 `campus:update:check` 响应字段；契约校验 21 checks、交叉引用 248 checks。
- **控制面（E1）**：新增 `desktop_release` 表与迁移 `0006_release_hardening`；`app/domains/release/` 实现 semver 比较、
  确定性灰度分桶 `sha256("<deviceId>:<releaseId>") % 100 < rolloutPercent`、最高 active 版本选择（高于当前 `upgrade`、
  低于当前 `rollback`）、发布/调整/回滚与审计 `release.desktop.publish/update/rollback`（不落签名私钥）；
  `app/core/metrics.py` 零依赖进程内指标 + 中间件按路由模板聚合；`/readyz` 数据库探针（503 degraded 不泄露细节）；
  `/metrics` 支持 `CAMPUS_CP_METRICS_TOKEN`（未配置仅 local/dev/test 可访问）；**86 pytest**（ruff 通过），新增
  `test_release.py`、`test_ops_metrics.py`。
- **管理台（E2）**：新增「发布管理」页签（筛选/分页、发布表单、调整灰度、撤销/启用、回滚二次确认），BFF 白名单扩展
  desktop-releases 路径，审计动作下拉补充；`typecheck`/`build` 通过，并用真实控制面 + `next start` 实测 BFF 登录 Cookie、
  发布记录创建/列表/调灰度/回滚（回滚请求携带 JSON 空体以通过 BFF 解析）。
- **桌面端（E3）**：`shared/ipc-types.ts` 扩展 `UpdateCheckResult`；新增 `main/update.ts`（semver 比较、签名规范原文、
  Ed25519 验签 fail closed、平台/渠道/方向一致性校验）；`ControlPlaneClient.checkDesktopUpdate`；`campus:update:check` 真实实现；
  「我的」页新增「检查更新」卡片（stable/beta、版本/回滚/说明展示）；新增 `scripts/release-manifest.mjs`（生成签名清单）
  与 `scripts/release-preflight.mjs`（版本/Windows 签名环境变量/产物预检），`package:win:release` 强制预检；
  electron-builder 补充 mac/linux 目标占位与签名/公证说明；**73 vitest**（含 `update.test.ts`、客户端更新用例与脚本自测；typecheck/build 通过）。
- **验收（E4）**：新增 `tests/integration-release.test.ts`（发布灰度 0→100 → 桌面 real 客户端读取并验签 → 高版本发布后回滚得到
  rollback → beta 渠道隔离 → 审计不含签名 → `/readyz` `/metrics` 抓取）；`npm run test:integration` 六组（三端闭环、助手闭环、
  广场与审核、隐私与管理台、管理台内容配置、发布硬化）本地 6/6 通过；新增 `docs/legal/PRIVACY-POLICY.md`、
  `docs/legal/USER-AGREEMENT.md`、`docs/ops/RELEASE-RUNBOOK.md`、`docs/ops/prometheus-alerts.example.yml`；
  根 README、控制面/管理台/桌面端 README、`.env.example` 与试点检查单已更新；CI 9/9 全绿后合并 main。
- **下一步**：管理端角色/双人复核、审计全文检索、异步导出队列与定时清理任务；真实证书签名/公证/备案与生产监控后端接入；
  自动静默更新安装器、真实崩溃上报与 Python 侧车分发的正式方案；真实学校授权与真实模型接入。

## 17. P1-F 管理端角色、双人复核与审计关键词检索落地进展（2026-12-18 更新）

- **范围与拍板**：补齐 `F-ADMIN-02` 角色与双人复核、`F-ADMIN-03` 审计检索增强：DB 管理员账号（platform_admin/school_admin）、
  opaque 会话令牌、按角色最小权限与学校范围隔离、高风险操作（学校状态变更、桌面发布回滚）双人复核、审计关键词 `q`；
  `CAMPUS_CP_ADMIN_TOKEN` 收敛为 `local/dev/test` 破窗 platform_admin 保持既有测试/集成兼容；不引入 OAuth/OIDC/SSO、MFA、
  第三方依赖，不做角色/学校在线变更与审批超时通知，桌面端无改动。计划见 `docs/handover/P1-F-PLAN.md`，架构决策见
  `docs/adr/0013-admin-roles-maker-checker.md`。
- **契约（F0）**：OpenAPI 升至 0.7.0：新增 `/admin/auth/login|me|logout`、`/admin/admin-users`（GET/POST）、
  `/admin/admin-users/{id}`（PATCH）、`/admin/approvals`（GET/POST）、`/admin/approvals/{id}/approve|reject` 与
  AdminLogin/AdminPrincipal/AdminUser/AdminUserCreate/AdminUserUpdate/AdminUserList/AdminSession/AdminApproval/
  AdminApprovalCreate/AdminApprovalDecision/AdminApprovalList 等 13 个 schema；审计列表/导出新增 `q`；
  错误码新增 `APPROVAL_REQUIRED`（409）与 `ApprovalRequired` 响应；`capabilities.yaml` CAP-ADMIN/CAP-RELEASE 同步；
  契约校验 21 checks、交叉引用 258 checks、文档链接通过。
- **控制面（F1）**：新增 `admin_user`/`admin_session`/`admin_approval` 三表与迁移 `0007_admin_roles_approvals`；
  `app/core/security.py` 新增 PBKDF2-HMAC-SHA256 密码哈希（120000 次迭代+随机盐）与校验；`deps.py` 扩展 AdminContext
  （role/auth_kind/school_id/display_name/username/session_id）与 `require_platform_admin`/`ensure_school_access`/
  `resolve_school_scope`；新增 `admin/auth.py`（login/me/logout，登录审计 `admin.login`，会话仅存 sha256，TTL 默认 12 小时）、
  `admin/users.py`（仅 platform_admin：列表/新建/更新状态密码显示名；不能停用自己；停用/改密撤销会话；审计不记密码）、
  `admin/approvals.py`（创建/列表/通过执行/驳回；自审 403、重复 409、动作执行并双写审计）；既有全部管理端路由接入
  school_admin 范围隔离（学校/校历/知识库/审核策略/审核队列与申诉/审计/CSV；发布、管理员账号、双人复核 403）与
  高风险拦截（DB 会话改学校状态或回滚发布返回 409 `APPROVAL_REQUIRED`，details 含 action/targetId/targetStatus；
  破窗令牌直通）；审计列表/导出新增 `q`（不区分大小写模糊匹配 actorId/action/target/detail JSON）；
  新增 `app/admin_bootstrap.py` 引导建号 CLI 与配置 `CAMPUS_CP_ADMIN_SESSION_TTL_HOURS`；**93 pytest**（ruff 通过），
  新增 `test_admin_roles.py` / `test_admin_approvals.py` 与 `test_admin_schools.py` 的审计 `q` 用例。
- **管理台（F2）**：`/api/session` 支持 `{username,password}` 与 `{token}` 双登录，DELETE 调控制面撤销会话；
  BFF 白名单扩展 `auth/me`、`auth/logout`、`admin-users`、`approvals` 与 approve/reject；新增「双人复核」「管理员」页签
  （仅 platform_admin 可见）与 `ApprovalsPanel`/`AdminUsersPanel`；`ConsoleClient` 读取 `/admin/auth/me` 展示身份并控制页签；
  `SchoolsPanel` 对 school_admin 隐藏新建与状态操作；`ReleasePanel`/`SchoolsPanel` 对 409 提示到「双人复核」提交申请；
  `AuditPanel` 新增关键词 `q` 与审计动作下拉补充；`typecheck`/`build` 通过，并用真实控制面 + `next start` 实测账号登录、
  me、管理员列表、复核创建与破窗通过执行、审计 q、退出撤销会话、未登录/非白名单 401/404。
- **真实集成（F3）**：新增 `apps/desktop/tests/integration-admin-roles.test.ts`（加入 `test:integration`），真实控制面端到端覆盖
  建档/登录/me、school_admin 范围与 403、会话高风险 409、双人复核通过执行/自审 403/重复 409/驳回不执行/重新提交、
  发布回滚复核、审计 q 列表与 CSV/学校范围、退出撤销会话、停用撤销会话且登录 403；本地真实集成 1/1 通过。
- **收尾（F4）**：根 README、控制面/管理台/桌面端 README、`.env.example`、ADR 索引与本手记更新；CI 9/9 全绿后合并 main。
- **下一步**：真实学校授权与真实模型接入、真实证书签名/公证/备案与生产监控后端接入；自动静默更新安装器、真实崩溃上报与
  Python 侧车分发正式方案；异步导出队列/定时清理任务；独立审计全文搜索引擎与审批超时提醒（当前子串匹配与人工处理）。

## 18. P1-G 用户自建学校与自助适配器配置落地进展（2026-12-18 更新）

- **范围与拍板**：学校接入不再依赖平台预置/预设列表：用户可在桌面端自由添加自己的学校，提交即生效进入公共目录
  （无需平台预审，写查重/配额/审计/`source=user` 标识）；创建者自动成为该校维护者并获得绑定本校的 `school_admin`
  控制台账号（初始密码仅响应返回一次，可维护校历/知识库/审核策略/审核队列/审计）；可选自助填写简化适配器配置
  （cas/jw_password、认证入口与教务根地址、验证码类型、可选路径，仅允许 https 公网域名），服务端自动派生
  egressAllowlist 并生成 `jwglxt_v9` 只读连接器 profile（`YYYY.MM.N` 版本递增）；未配置适配器时回退 ICS/CSV 手工导入 +
  知识库/助手。不做平台预审/举报下架工作流、自定义字段映射/学期编码、任意脚本或非 https 地址、代理/存储校园密码、
  新增第三方依赖。计划见 `docs/handover/P1-G-PLAN.md`，架构决策见 `docs/adr/0014-user-created-schools-and-self-adapter.md`。
- **契约（G0）**：OpenAPI 升至 0.8.0：新增 `POST /v1/schools`、`GET /v1/schools/mine`、`GET/PUT /v1/schools/{slug}/adapter`
  与 `SchoolSelfAdapterConfig/SchoolSelfCreate/SchoolMaintainerCredential/SchoolSelfCreateOut/SchoolMineList/SchoolAdapterOut`
  6 个 schema；`School/AdminSchool` 增加 `source`；`ipc/channels.yaml` 新增 `campus:school:create`；
  `capabilities.yaml` CAP-SCHOOL 同步；契约校验 21 checks、交叉引用 263 checks、文档链接通过。
- **控制面（G1）**：新增迁移 `0008_user_created_schools`（`school.source` 默认 platform、`school_profile.adapter_config`
  可空 JSON、`school_maintainer` 复合主键表）；`app/domains/school/self_service.py` 实现提交即生效建校（slug 自动生成、
  名称去空白不区分大小写/域名交集/slug 查重 409、每用户维护数上限 `CAMPUS_CP_USER_SCHOOL_LIMIT=5` 409、封禁 403）、
  自动写维护者与随机 `school_admin` 账号（用户名 `owner-<8hex>`、PBKDF2 密码哈希、审计 `school.self_create` 不含密码）、
  自助适配器校验（https 公网域名、拒绝 IP/localhost/私有域/非 443 端口/查询片段，路径安全字符且禁 `..`/`//`）、
  profile 生成（能力 = 所选认证 + academic.*、egressAllowlist 仅两个 URL 主机、legal.readOnly=true/
  authorizationRef=USER-SELF-DECLARED、calendar 同步 `SchoolCalendar` 未配置时 terms 为空不编造学期、默认限速）；
  `GET /schools/{slug}/adapter` 任意登录用户可读，`PUT` 仅维护者（其他用户 403、版本补丁号递增、审计
  `school.adapter.update`）；公共/管理端学校视图返回 `source`；**97 pytest**（ruff 通过），新增 `test_user_schools.py`
  与 `test_openapi_contract.py` 端点集更新。
- **桌面端 / 管理台（G2）**：`SchoolSelect` 新增「添加我的学校」表单（基础信息 + 可选高级适配器配置），创建成功一次性展示
  控制台维护者用户名/初始密码（提示立即保存）后再进入学校；`source=user` 卡片显示「用户自建」；IPC/类型/bridge/preload/
  zod/mock/`ControlPlaneClient` 扩展 `createSchool`/`getSchoolAdapter`；`connector/launch.ts` 支持按学校 profile 覆盖与
  禁用 fixture，新增 `connector/profile-files.ts`（写入 `userData/profiles/<slug>.profile.json` 并按校解析启动配置）；
  `McpConnectorClient.reconfigure` 切校/切适配器版本时重启子进程（修复旧子进程退出误伤新进程 pending 请求）；
  真实主进程在选校/连接器/教务 IPC 前按校准备连接器；管理台学校列表展示来源标签。桌面 **81 vitest**（新增
  `connector-profile.test.ts`、MCP reconfigure、控制面客户端自建学校/适配器、IPC 全链路自建学校用例）；
  typecheck/build 与管理台 typecheck/build 通过。
- **真实集成（G3）**：新增 `apps/desktop/tests/integration-user-school.test.ts` 并加入 `test:integration`（八组），
  真实控制面下覆盖用户 JWT 建校（含适配器）→ 公共目录/搜索可见 → `/schools/mine` 隔离 → adapter profile 写入本机 →
  自动 `school_admin` 登录管理本校校历/知识库上传与检索/审核策略/审核队列 → 校历同步 profile → school_admin 越权 403 →
  其他用户更新适配器 403、维护者更新刷新能力/白名单/版本 → 重复名称 409 → 审计可查且不含初始密码；本地真实集成 1/1 通过。
- **收尾（G4）**：根 README、控制面/管理台/桌面端 README、`.env.example`、ADR 索引与本手记更新；
  全量校验通过后分支 `feat/p1-g-user-created-schools` → PR → CI 9/9 全绿 → merge main。
- **下一步**：真实学校网页结构差异下的适配器扩展（更多 kit、字段映射/学期编码可视化配置）、违规学校用户侧举报与平台处置联动、
  真实学校授权与真实模型接入、真实证书签名/公证/备案与生产监控后端接入、自动静默更新安装器与崩溃上报、异步导出/清理定时任务。

## 19. P1-H 自助适配器连接自测与配置完善落地进展（2026-12-18 更新）

- **范围与拍板**：延续 P1-G，让用户添加/维护自己的学校时即可验证适配器配置：控制面提供不落库的 profile 预览、
  本机连接器提供只读诊断工具 `adapter_diagnose`、桌面端在添加学校表单与已保存学校卡片展示结构化诊断报告并补全
  高级配置说明。诊断只做只读页面可达性与配置检查（不登录、不提交凭据、不返回页面原文、不上云、不加入智能体工具白名单）；
  不自定义字段映射/新增协议族 kit、不新增第三方依赖。计划见 `docs/handover/P1-H-PLAN.md`，架构决策见
  `docs/adr/0015-self-adapter-diagnostics.md`。
- **契约（H0）**：OpenAPI 升至 0.9.0：新增 `POST /v1/schools/adapter/preview`（`SchoolAdapterPreview`）；
  新增工具描述符 `packages/contracts/tools/campus/adapter_diagnose.json`（`overall/checks` 输出约束）；
  `ipc/channels.yaml` 新增 `campus:school:diagnoseAdapter`；`capabilities.yaml` CAP-SCHOOL 同步
  （openapi/ipc/tools/events/acceptance）；契约校验 22 checks、交叉引用 272 checks、文档链接 108 条通过。
- **控制面（H1）**：`app/domains/school/` 新增 `SchoolAdapterPreviewIn`、`self_service.preview_adapter` 与
  `POST /schools/adapter/preview`：复用创建/更新相同的 https 公网域名与安全路径校验，返回 `available=true`、
  能力列表、规范化 config 与完整连接器 profile（占位学校 `preview-school`、预览版本 `YYYY.MM.0`、空校历），
  不落库、不写审计、不发起外部请求；补齐未认证 401/校验失败 422/缺省名称/白名单/不落库断言；**98 pytest**（ruff 通过）。
- **连接器（H2）**：新增 `diagnostics.py` 与 `cas.inspect_login_page`，`ConnectorRuntime.adapter_diagnose` 与
  `server.py` 工具 `adapter_diagnose`（8 个契约工具）：检查 `profile`、`profile_fields`（https/路径/默认字段映射）、
  `auth_page`（登录表单/验证码/二次验证/维护页/不可达分类）、`academic_schedule/grades/exams`（2xx/4xx/超时/5xx 分类）、
  `calendar`（未配置学期校历给出 warn，不编造）、`security`（readOnly + loginFailureLimit=1）；
  所有请求经既有 HttpClient（每跳 egress 白名单、限速、超时、审计）；**49 pytest**（新增 `test_diagnostics.py` 7 项，
  工具契约桩更新）。
- **桌面端（H3）**：类型/bridge/preload/zod/backend types/mock/`ControlPlaneClient.previewSchoolAdapter`/
  `RealConnectorAdapter.diagnoseAdapter`/`MockConnector.diagnoseAdapter`/`ConnectorBackend` 扩展；
  IPC `campus:school:diagnoseAdapter`（`schoolSlug` 与 `adapter` 二选一，草稿先预览再诊断、已保存学校读 adapter，
  未配置适配器直接返回可读 fail 报告）；真实主进程用独立临时 `McpConnectorClient`（写入 `profiles/<slug>.profile.json`
  或 `diagnose-preview.profile.json`、禁用默认 fixture）执行诊断后关闭，不打断当前学校绑定会话；
  `SchoolSelect.tsx` 高级配置说明（默认路径/字段映射/能力/白名单/只读声明）、“测试配置并诊断连接”按钮、内联
  `DiagnosisPanel`（总体徽标/逐项检查/能力标签/白名单/profile 版本）、用户自建学校卡片“诊断适配器”复测；
  **82 vitest**（新增 IPC 草稿/已保存/无适配器/未知学校/二选一校验、控制面客户端预览解析、MCP/真实连接器诊断映射）；
  typecheck/build 通过。
- **真实集成（H4）**：`integration-user-school.test.ts` 增加预览接口断言（占位学校/预览版本/能力/白名单/不落库）；
  `integration-real.test.ts` 增加真实 Python 连接器对 example-univ fixture 的 `adapter_diagnose` 断言（`overall=pass`、
  8 项检查顺序稳定）；本地真实端到端 2/2 通过。
- **收尾（H5）**：根 README、控制面/连接器/桌面端 README、ADR 索引与本手记更新；全量校验通过后
  分支 `feat/p1-h-adapter-diagnostics` → PR → CI 9/9 全绿 → merge main。
- **下一步**：更多真实校园教务协议族 kit 与字段映射/学期编码可视化配置；基于诊断结果的一键修复建议；
  用户自建学校适配器在线编辑（PUT 已有但桌面端暂未提供表单）；真实学校账号实测与真实模型接入。

## 20. P1-I 桌面端适配器在线编辑、协议族可配置与体验完善落地进展（2026-12-18 更新）

- **范围与拍板**：把桌面端推进为完整可交付应用——① 桌面端编辑已保存自建学校的适配器配置（预填/保存/先测后存）；
  ② 自助适配器新增协议族 `kit`（`jwglxt_v9` HTML 页面 / `jwglxt_v9_json` JSON 接口）与课表字段映射/学期编码可视化配置，
  服务端校验后与默认值合并写入 profile，连接器实际使用映射/编码；③ 体验打磨：课表排序与按周分组、成绩概览与着色/排序、
  考试时间排序与最近一场提示、主进程桌面通知轮询（基线防补弹/开关/点击跳转）、更新安装包流式下载 sha256 复核与限定目录启动安装、
  Windows 打包产物。**不做**：未经验证的第三厂商 kit（强智/学工等，待授权样例后按 ADR-0004 扩展）、任意选择器/脚本映射、
  非 https 下载地址、updates 目录外安装包、静默自动安装（无签名证书）。计划见 `docs/handover/P1-I-PLAN.md`，
  架构决策见 `docs/adr/0016-adapter-config-and-kits.md` 与 `docs/adr/0017-desktop-experience-and-update-install.md`。
- **契约（I0）**：OpenAPI 升至 0.10.0：`SchoolSelfAdapterConfig` 新增 `kit`（`jwglxt_v9`/`jwglxt_v9_json`）、
  `fieldMap`（仅 6 个课表字段键，值为合法标识符）与 `termEncoding`（仅学期键 `1/2/3`，值为 1～3 位数字）；
  `ipc/channels.yaml` 新增 `campus:school:mine`/`getAdapter`/`updateAdapter`、`campus:update:download`/`install` 与主→渲染事件
  `campus:notify:open`；`school-profile.schema.json` 增加 `jwglxt_v9_json` 并允许空学期列表；
  `capabilities.yaml` CAP-SCHOOL/CAP-NOTIFY/CAP-RELEASE 同步；契约校验 22 checks、交叉引用 277 checks、文档链接 114 条通过。
- **控制面（I1）**：`app/domains/school/schemas.py` 新增默认值常量与 `fieldMap`/`termEncoding` 校验（非法键/值/kit 422）；
  `self_service.build_profile_payload` 按 key 合并默认值输出 `fieldMap`/`termEncoding` 并写入 `adapter.kit`/`systems.academic.protocol`，
  创建/更新/预览一致，更新审计 `changed` 含覆盖项键；**99 pytest**（ruff 通过；新增 kit/覆盖项/非法 422/预览合并不落库用例）。
- **连接器（I2）**：`profile.py` 支持两 kit 并校验字段映射/学期编码格式；`jwglxt.py` HTML 解析按 `fieldMap` 读取
  `data-<字段名>`（缺失回退逻辑名/列序）、新增 JSON 接口解析（课表 `kbList/items/courses`，成绩 `xf/cj/jd/kcxzmc`，
  考试 `kssj/cdmc/zwh`，非法 JSON/缺列表/字段失败 `SCHEMA_CHANGED`）、显式学期按 `termEncoding` 追加 `xnm`/`xqm` 查询参数；
  `runtime.py` 透传 `term`；`diagnostics.py` 补充学期编码缺失告警与 kit 展示；example-univ fixture 课表属性更新为
  `data-kcmc/xm/xqj/jcs/zcd/cdmc`；**52 pytest**（ruff 通过；新增自定义字段映射、JSON kit 解析与失败、JSON kit + 学期编码查询参数端到端用例）。
- **桌面端主进程/共享（I3）**：类型/bridge/preload/zod/backend types 扩展；新增 `shared/adapter-config.ts`（默认值/标签/合并）
  与 `shared/adapter-form.ts`（表单状态→配置转换，仅提交与默认不同的覆盖项）；`ControlPlaneClient` 新增
  `listMySchools`/`getSchoolAdapterResult`/`updateSchoolAdapter`；`MockControlPlane` 等价实现（版本补丁递增、非维护者 403、不存在 404、
  profile 合并覆盖项）；IPC 新增学校编辑三通道与更新下载/安装两通道；`update-download.ts`（https/sha256/版本校验、流式写盘、
  512MB 上限、sha256 复核不匹配删除、安全文件名）、`update-install.ts`（updates 目录前缀/存在非空/平台扩展名校验 + `shell.openPath`）、
  `notify-poller.ts`（基线防补弹、开关关闭记录已见、单轮最多 3 条、并发防重入）；settings 白名单增加 `desktopNotifyEnabled`；
  `main/index.ts` 装配下载/安装服务与 30s 通知轮询，点击通知聚焦窗口并推送 `campus:notify:open`。
- **桌面端界面（I4）**：`AdapterConfigFields.tsx` + `SchoolSelect.tsx`（维护者校卡“我维护的”徽标/「编辑适配器」卡片/预填/保存/
  草稿诊断/取消/错误提示，添加表单同步支持 kit 与可视化字段映射/学期编码/恢复默认）；`SchedulePage.tsx` 排序与按周分组；
  `GradesExamsPage.tsx` 概览卡片/成绩着色/排序/考试最近一场；`AccountPage.tsx` 桌面通知开关与更新下载→校验→启动安装流程；
  `App.tsx` 订阅通知点击事件；`ui.tsx` Badge 增加 sky 色调；**98 vitest**（新增 `update-download`/`update-install`/`notify-poller`/
  `desktop-ui-helpers` 4 个文件 14 项，扩展 IPC 编辑闭环/控制面客户端/zod 校验用例；8 组真实集成默认跳过）；typecheck/build 通过。
- **真实集成（I5）**：`integration-user-school.test.ts` 扩展：客户端维护学校列表与带错误语义读取（含不存在 404）、
  预览与更新合并 `kit=jwglxt_v9_json` 与 `fieldMap`/`termEncoding` 覆盖项（默认值补齐/不落库）、维护者更新后版本递增、
  非维护者 403 与非法覆盖 422；本地真实端到端 **8/8 通过**（三端闭环、助手、广场审核、隐私管理台、管理台内容配置、
  用户自建学校、发布硬化、管理端角色与双人复核）。
- **打包（I5）**：`npm run package:win` 成功产出 `apps/desktop/release/campus-buddy-0.1.0-x64-setup.exe`
  （123,071,102 bytes，sha256 `9C41A80DDAB45C599C1578BF332CC476993369A78E85E77F15480E816A34CA69`）与
  `campus-buddy-0.1.0-x64-portable.exe`（111,582,577 bytes，sha256 `C977D531422DF4A559CCA41A50ECFEF50D574D6FF0653ACA0B01913C75C85C20`）
  及 `release/win-unpacked/`；未配置代码签名证书（未签名预览包，正式发布需外部证书并走 `package:win:release` 预检）；
  `win-unpacked/campus-buddy.exe` 启动冒烟存活 4 秒后清理。
- **收尾（I6）**：根/控制面/连接器/桌面端 README、`docs/pilot/SCHOOL-ONBOARDING.md` 与 `FIXTURE-GUIDE.md`、ADR 索引与本手记更新；
  全量校验通过后分支 `feat/p1-i-desktop-adapter-edit` → PR → CI 9/9 全绿 → merge main。
- **下一步**：真实学校授权样例下实测 HTML/JSON 两种协议族并补充真实 fixture；取得样例后按 ADR-0004 扩展第三厂商 kit；
  代码签名证书与正式签名发布、Python 连接器侧车打包分发、静默自动更新与真实模型接入。

## 21. 桌面端界面对齐原项目设计系统并补齐动效（2026-12-18 更新）

- **范围与拍板**：用户反馈界面简陋、下拉框未适配（原生 `<select>` 在深色/浅色主题下弹出系统白底菜单）且缺少原项目丰富的动效过渡；
  拍板参考原项目 `https://github.com/Roins-hub/campus-buddy`（Eigent 派生设计系统）重建桌面端视觉与动效，零新增第三方依赖。
  架构决策见 `docs/adr/0018-desktop-original-design-system-and-motion.md`。
- **设计令牌（暖中性单色）**：`src/renderer/src/assets/main.css` 建立浅色（白底 `#ffffff` + 墨色 `#1f201d`）与深色
  （暖黑 `#141413` + 暖白 `#f2f2f0`）令牌及「跟随系统」媒体查询；accent 为单色墨/暖白（对齐原项目 `eigent` seed），
  语义成功/警告/危险/信息使用原项目固定锚点；控件圆角 12px、卡片/弹层 16px、胶囊按钮、hairline 边框与柔和投影；
  旧页面残留 slate/white/emerald 工具类通过非分层兼容映射层统一到令牌。
- **自定义下拉框**：新增 `components/Select.tsx`（Portal 弹层、圆角 16px、hairline、浮层投影、选中对勾、
  键盘 ↑/↓/Home/End/Enter/Space/Escape/Tab、点击外部关闭、滚动/缩放重定位、上下空间自适应），替换全部 14 处原生
  `<select>`（AdapterConfigFields 认证方式/验证码/kit、CommunityPage 三筛选、PostForm 类型/校区/可见性、PostDetail 可见性与举报原因、
  GradesExamsPage 排序、ImportPage 格式、AccountPage 更新渠道）；浅色/深色主题截图核对通过。
- **壳层与页面**：`App.tsx` 重构为圆角面板侧边栏（分组「校园/账户」、32px 导航行、线性图标悬停缩放、选中填充块滑动切换、
  外观切换按钮「跟随系统/浅色/深色」+ View Transitions 主题过渡）、页面切换进入动效、弹窗遮罩/面板进入动效；
  使用原项目 `campus_icon.svg` 品牌图标；`ui.tsx` 重写按钮/卡片/徽章/输入/提示/空态基础样式；
  `LoginPage`、`ChatPage`（消息气泡与输入卡片）、`CommunityPage`（圆润子页签）、`SchoolSelect`/`AdapterConfigFields`
  （诊断面板、编辑/添加卡片、学校卡片悬停上浮）等页面细节对齐。
- **动效体系**：按原项目 motion 令牌（control 200ms / enter 280ms / exit 180ms / page 420ms / press 120ms / slide 360ms /
  stagger 45ms；ease-out `cubic-bezier(.25,.8,.25,1)` 与 travel `cubic-bezier(.32,.72,0,1)`）实现：页面进入、列表错峰
  （`ds-stagger`：学校卡片/诊断项/课表/成绩/考试/广场/通知/账户卡片）、消息进入、弹层与遮罩、提示条、下拉与对勾、
  骨架微光、按钮按压缩放与卡片悬停上浮、导航图标缩放、主题 View Transitions 过渡；`prefers-reduced-motion` 自动降级。
- **验证**：`npm run typecheck`、`npm test`（**98 vitest 通过**）、`npm run build` 通过；通过 Electron + CDP 实际截图核对
  浅色/深色主题（助手、广场、成绩、账户、切换学校弹窗）与自定义下拉展开/选中态；`npm run package:win` 重新打包成功：
  `release/campus-buddy-0.1.0-x64-setup.exe`（123,097,539 bytes，sha256 `BC6DD40F6E649C1A5246DBA6A511DBC4993E92E16BC5CB8A3D6BCD9A766F6B47`）与
  `release/campus-buddy-0.1.0-x64-portable.exe`（111,611,482 bytes，sha256 `00748FEC96748B6EBF8F54D30AAF6DD218F2683DB156430E9CF12949DA4942E0`）。
- **收尾**：新增 ADR-0018、ADR 索引、桌面端 README 与根 README 更新；分支 `feat/p1-j-ui-original-style-motion` → PR → CI 9/9 → merge main。

## 22. 真实登录/解析补齐、桌面端 BYOK 自定义模型与管理台适配器编辑（2026-12-18 更新）

- **范围与拍板**：用户要求补齐三项：① 连接器真实登录能力（`authMode` 分支、正方 v9 RSA 公钥加密、验证码/MFA/失败即停、会话失效单次静默重登、真实 HTML 表格/JSON POST 解析）；② 模型接入，明确选择**桌面端 BYOK 自定义模型（自定义 Base URL/模型/API Key）**；③ 管理台自建学校适配器编辑界面。架构决策见 `docs/adr/0019-real-login-byok-and-admin-adapter-editor.md`。
- **连接器（P1-J）**：
  - `cas.py` 按 `profile.auth.primary/methods` 分支 `cas` / `jw_password`；`jw_password` 走教务登录页并识别内联 PEM / `modulus+exponent` / 正方 `login_getPublicKey.html` 公钥，使用新增 `rsa_util.py`（纯标准库、零新增依赖）做 PKCS#1 v1.5 随机填充加密后提交；无法获取/解析公钥返回 `SCHEMA_CHANGED` 且不 POST 密码；验证码缺失 `CAPTCHA_REQUIRED`、MFA `MFA_REQUIRED`、错误密码只 POST 一次。
  - `runtime.py` 会话失效（未绑定、Cookie 清空、401/403/登录页）时读取钥匙串凭据自动重登**一次**并重试一次；验证码/MFA 阻断返回 `AUTH_REQUIRED` 并提示重绑；`AUTH_FAILED` 同时清除本机凭据防止重复尝试锁号。
  - `jwglxt.py`：真实 HTML 表格支持表头别名→列下标映射（课表/成绩/考试，非默认列序与无 `data-role` 按表头/`id` 识别，`data-*` 属性保持优先）；`jwglxt_v9_json` 优先 POST 表单 `xnm/xqm`，404/405 回退 GET，未传学期时按 profile 校历与当前日期推断当前学期。
  - 新增 `tests/test_real_login_and_parsing.py`（15 项）覆盖 RSA 加密可解密、内联公钥、验证码/MFA/错误密码/公钥失败、401 与 Cookie 清空重登、错误密码清凭据不重试、验证码重登重绑、真实表头列序、JSON POST 与推断学期；连接器全量 **67 pytest + ruff**。
- **桌面端 BYOK 自定义模型**：
  - 新增 IPC `campus:model:get/set/test`（channels.yaml + zod + preload/bridge/ipc 全链路）与 `ModelConfigService`：非密钥配置写 `userData/model/model-settings.json`，API Key 经 `safeStorage` 加密写 `model-secret.json`（不可用时 `plain:` 演示编码），渲染层只拿 `apiKeySet/apiKeyMasked`；校验 http/https、禁止内嵌凭据/查询参数、兼容粘贴完整 `/chat/completions`；测试连接优先 `GET /models`（返回模型列表），404/405 回退最小 `/chat/completions`，映射 401/403、400/404/422、429、网络失败。
  - “我的”页新增“助手模型（BYOK 自定义模型）”卡片：启用开关、常用预设（OpenAI/DeepSeek/通义千问兼容/Ollama/LM Studio）、Base URL、模型名称、API Key（留空保持/清除已保存 Key）、保存与测试连接；助手页启用时显示“自定义模型 · 模型名”徽标；mock 模式说明仍使用本地演示回答。
  - `RealChatBackend` 在启用时把 `byokModel` 附带到本机 agent-runtime 运行载荷；agent-runtime `RunCreateRequest` 新增 `byokModel`（OpenAPI 已更新），新增 `ByokModelClient` 直连用户配置的 OpenAI 兼容 `/chat/completions`（SSE 与非流式 JSON、工具定义与 `toolCalls/toolCallId` 转换、`knowledge_search` 仍走控制面），错误映射 `MODEL_AUTH_FAILED/MODEL_CONFIG_INVALID/MODEL_UNAVAILABLE/RATE_LIMITED`，API Key 只用于请求头、不进事件/日志/错误信封；未启用时沿用控制面模型网关。
  - 新增 `tests/model-config.test.ts`（5 项）、`tests/model-byok-chat.test.ts`（2 项）、IPC 用例与 agent-runtime `tests/test_byok.py`（5 项）。
- **管理台适配器编辑**：控制面新增 `GET/PUT /v1/admin/schools/{school_id}/adapter`（`platform_admin` 任意学校 / `school_admin` 仅本校，沿用自助适配器校验与 profile 生成，审计 `school.adapter.update` actor_type=admin，OpenAPI 与契约操作集更新）；BFF 白名单放行 `schools/{uuid}/adapter`；`SchoolsPanel` 每校新增“适配器配置”面板（认证方式/验证码/kit/URL/三条路径/6 字段映射/3 学期编码、profile 版本与能力展示）；控制面新增 `test_admin_adapter.py`（2 项）全量 **101 pytest + ruff**，console `typecheck` + `build` 通过。
- **验证**：控制面 101 pytest；连接器 67 pytest；agent-runtime 37 pytest；桌面端 106 vitest（8 组真实集成默认跳过）+ typecheck + build；真实端到端集成 **8/8 通过**（修复 `integration-chat` 令牌吊销断言的既有竞态：先等待运行清理再断言 `activeTokenCount=0`）；契约 `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项、文档链接检查通过。
- **打包产物**（未签名预览包，重新生成）：`release/campus-buddy-0.1.0-x64-setup.exe`（123,101,159 bytes，sha256 `EEBFA0BDAFFCCAE30B65CE7DBE26EB68A8D5AC9593135596E1830881CB42F098`）与 `release/campus-buddy-0.1.0-x64-portable.exe`（111,612,597 bytes，sha256 `F286F95F5E2C19716068D9A08466245FB3F06DC23B6A396BF814EB6B088BA791`）。
- **仍依赖外部条件**：真实正方 v9 登录页可能存在额外 JS 加密变体（盐值/滑块等）与页面结构差异，需学校书面授权与真实样例联调；BYOK 真实模型效果与可用模型列表取决于用户配置的模型服务网络与密钥；安装包仍未签名，Python 连接器/运行时侧车未随包分发，mock 模式离线可演示、真实模式需本机控制面与 Python 环境。

## 23. 桌面端全局布局重构（2026-12-18 更新）

- **范围与拍板**：用户反馈页面布局简陋、窄单栏堆叠且大量留白，要求使用 `design-taste-frontend` 原则重新设计应用全局布局，并保持原项目暖中性风格；随后明确要求去掉主内容区顶部、助手输入区与右侧栏之间「很丑」的分界。架构决策见 `docs/adr/0020-desktop-global-layout-redesign.md`。
- **布局基础**：`main.css` 增加 `--shell-bg`（浅色 `#e8e8e4` / 深色 `#0d0d0c`）、反色焦点面板 `.ds-hero`（浅色墨黑、深色自动反转暖白，带网格与径向高光）、`.ds-lift` 悬浮反馈与壳层投影；`ui.tsx` 的 `PageHeading` 支持 eyebrow/actions 与 28px 标题，`Card` 支持 `padding` 档位，`EmptyState` 支持图标/说明/操作，正文基准 14px。
- **壳层**：`App.tsx` 改为无缝工作台壳层：外层 `bg-shell` + 248px 圆角侧栏（品牌、学校空间卡与绑定状态、「切换学校」、分组导航滑动选中、账户卡与主题切换）+ 圆角内容面板；面板顶部 52px 全局上下文条（面包屑、日期、校园绑定状态快捷入口），**移除顶栏下边框**；主内容宽度放宽至 `max-w-[1200px]`，助手页全高常驻挂载，其余页面独立滚动。
- **页面编排**：助手页为全高工作区（欢迎 hero + 2×2 建议卡 + 无顶部分隔线/底色差的输入区 + 右侧上下文栏，右栏也无竖线/底色差；空会话不再自动滚动）；今天页为反色日期 hero + 今日课程时间线 + 绑定/概览与快捷入口右栏；课表页为分段控件 + 三格概览条 + 自适应卡片网格/骨架屏；成绩页为 GPA 反色卡 + 学期概览 + 成绩表，考试页为最近一场 hero + 双列考试卡，未绑定态为「绑定卡 + 视图预览」；社区页为频道导航 + 筛选工具条 + 双列卡片；我的页为账户卡/设置导航 + 分区卡片；通知页为未读概览/筛选 + 收件箱列表；导入页为编辑卡 + 格式说明/深色示例侧栏；隐私页为摘要/同意主栏 + 导出/删除侧栏；登录页为分屏品牌反色面板 + 登录卡；首次选校页为分步引导壳层与三列学校卡片；`BindingCard` 重新设计为状态/能力/隐私说明分区卡。
- **兼容性**：导航标签、按钮文案、IPC/API 契约、BYOK/绑定/隐私/社区/更新等全部逻辑与测试契约保持不变；未新增任何依赖。
- **验证**：`npm run typecheck`、`npm test`（**106 vitest 通过**，8 组真实集成默认跳过）、`npm run build` 通过；Electron + CDP 实际截图核对浅色/深色主题的助手、今天、课表、广场、通知、导入、我的、隐私与首次选校页面，控制台无错误；确认顶部/输入区/右侧栏已无可见分界横竖线。
- **打包产物**（未签名预览包，重新生成）：`release/campus-buddy-0.1.0-x64-setup.exe`（123,112,805 bytes，sha256 `61394F0B42A38ACEB883A913B603CF1BD6F64A4775C44957BB07732FD9C10905`）与 `release/campus-buddy-0.1.0-x64-portable.exe`（111,632,361 bytes，sha256 `ABBE4954C15005B84E3EE641BB58FB4F17D6DADF4A8A48296AA43DD91E225CFF`）。
- **收尾**：新增 ADR-0020、ADR 索引、桌面端 README 与根 README 同步；分支 `feat/p1-k-desktop-global-layout` → PR → CI 9/9 → merge main。

## 24. 桌面端去网页感二次优化（2026-12-18 更新）

- **用户反馈**：首版重构后仍像网页、布局紧凑、卡片边框像网页嵌入元素，且顶部多了一条横栏；要求参考 Trae 桌面布局，采用大留白、不要挤在一起，并明确「这里不要有个横着栏」。
- **壳层**：`App.tsx` 改为全幅双栏——外层无 `bg-shell` 留边、无圆角/边框/壳层阴影；侧栏 252px，`--sidebar-bg` 略深于 `--app-bg` 画布（浅色 `#f0efec` / `#f7f6f4`，深色 `#121211` / `#1a1a18`），侧栏学校卡改用浅色 `bg-app/70` 无边框块；**删除主内容区顶部横栏**（面包屑、日期、绑定状态条），页面直接从内容开始；`main/index.ts` 设置 `autoHideMenuBar: true` 并 `Menu.setApplicationMenu(null)` 移除 Electron 原生 File/Edit/View/Window 菜单栏，顶部只保留系统标题栏。
- **设计基础**：`ui.tsx` 的 `Card` 改为无边框 `rounded-[24px] bg-surface shadow-ds-elevated`（`padding` sm/md/lg = p-5/p-6/p-8）；`Badge` 去边框纯底色；`PageHeading` 移除 `eyebrow`，标题 32px；`EmptyState` 去虚线框与背景，改为无边框居中大留白空态；`btnPrimary/btnSecondary/btnDanger` 40px 高、`btnGhost` 36px；`inputCls` 与 `Select` 触发器改为浅填充无边框、聚焦显现边线；`ErrorNotice/SuccessNotice` 无边框；`--shadow-card` 调整为更柔和的扩散投影。
- **页面**：全站移除 `eyebrow` 与大写宽字距小标签；根间距提升到 `gap-8`、栅格 `gap-6~12`；今天/课表课程改为无边框 22px 软卡片 + 开放式统计大数字；成绩/考试去内嵌边框，GPA/最近考试 hero 加大；社区频道与筛选去边框并加宽间距；我的分区卡/输入/预设/模型列表去边框；导入编辑卡与格式说明/深色示例侧栏去边框并放大内边距；隐私摘要/同意/导出/删除区去边框并拉大间距；登录分屏与首次选校去浮窗壳层和大写标签；`BindingCard` 重排为无边框大留白分区卡。
- **助手与通知**：助手页压缩欢迎 hero 与建议卡纵向占用，默认 1240×840 窗口内完整显示 hero、2×2 建议卡与无边框输入卡；右栏三步去边框、子项 `shrink-0` 避免裁切，隐私文案缩短至 3 行内；通知页改为「左侧反色未读概览 + 胶囊筛选 + 说明文字 / 右侧无边框列表或 460px 大留白空态」。
- **助手右侧栏对齐修正**：用户预览反馈右侧布局贴边；将主体改为统一 `px-9 xl:px-12` 外页边距与 `gap-8/10` 双列网格，右侧栏 268px 去掉 `pr-0`/内部滚动，卡片与按钮右缘与页面右边距对齐，去除误用的主题图标；`typecheck`、`build`、106 项单测与明暗截图复核通过。
- **本机绑定弹窗适配（PR #23）**：用户反馈绑定界面 UI 未适配（连接器绑定页裸 HTML、黑字深蓝底、默认控件）。在 `apps/campus-connector/src/campus_connector/binding.py` 与 `apps/desktop/src/main/mock/mock-connector.ts` 同步新增 `_BIND_CSS` / `BIND_CSS` 并新增 `/bind/bind.css` 同源静态路由（CSP 仍为 `default-src 'self'`，页面 HTML 内无 http(s) 外链）；绑定页改为暖中性品牌页头 + 26px 软卡片 + 浅暖提示条 + 浅填充无边框输入框 + 反色胶囊按钮 + 隐私脚注，成功/失败为状态卡片，支持 `prefers-color-scheme: dark`。`main/index.ts` 绑定窗口改为 560×700、标题「校园搭子 · 校园账号绑定」，主窗口与绑定窗口底色改为随系统明暗的 `#f7f6f4` / `#1a1a18`；表单在默认窗口内完整显示无滚动条。测试新增 `/bind/bind.css` 200/CSS/dark 断言；`typecheck`、`build`、106 项桌面单测、绑定页 pytest 与 ruff 通过；CDP 核对浅色/深色/错误态。

## 25. 桌面端服务与连接配置（遗漏功能补齐，ADR-0021，PR #24）

- **背景与盘点**：用户要求盘点遗漏功能并补上，同时询问广场是否需要服务器配合。结论：搭子广场、审核、站内通知与账号是多人协作能力，真实模式必须由 `services/control-plane` 提供；桌面端默认 `mock` 的广场是本机内存演示数据，不与其他设备互通。此前真实模式只能靠启动环境变量配置，安装后的应用无法切换或填写服务器地址，且服务器不可达时无应用内恢复出口。
- **主进程**：新增 `apps/desktop/src/main/runtime-config.ts`（`RuntimeConfigService`、`normalizeControlPlaneUrl`、`DEFAULT_CONTROL_PLANE_URL`）：优先级 环境变量 > `userData/runtime-config.json` > 默认 mock + `http://127.0.0.1:8000`；环境变量指定时 `editable=false / envLocked=true`；地址仅允许 http/https 根地址，禁止内嵌凭据/查询串/锚点/子路径，非本机强制 https；临时文件 + 重命名原子写入，损坏配置回退默认；`test()` 仅请求 `GET {url}/healthz`（5 秒超时）并校验 `status=ok && service=control-plane`，区分超时/网络不可达/HTTP 非 2xx/非控制面服务。`buildServices()` 按运行配置选择 mock/real 后端，环境变量路径保持兼容。
- **契约与 IPC**：`packages/contracts/ipc/channels.yaml`、`shared/ipc-types.ts`、`shared/bridge.ts`、preload、`shared/ipc-schemas.ts`、`main/ipc.ts` 新增 `campus:runtime:get` / `campus:runtime:set` / `campus:runtime:test` / `campus:runtime:relaunch`；`relaunch` 通过 `IpcDeps.relaunchApp` 调用 `app.relaunch()` 并退出当前进程。
- **界面**：`AccountPage` 设置导航新增「服务与连接」并新增卡片（模式徽标、离线演示/真实服务分段切换、服务器地址、测试连接、保存设置 / 保存并重启应用、来源说明；环境变量锁定只读）；`App` 侧栏账户区显示 `离线演示 / 真实服务`；`CommunityPage` 离线演示时显示「数据仅保存在本机、多人共享需要控制面服务器」提示条与「配置服务器」按钮直达设置；真实服务器不可达导致初始化失败时，错误页显示当前地址并在可编辑时提供「切回离线演示并重启」。
- **验证**：桌面端 `typecheck`、`build` 通过；**113 vitest 通过**（新增 `runtime-config.test.ts` 6 项、IPC 运行配置用例与 zod 校验；8 组真实集成默认跳过）；契约 `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项通过；CDP 截图核对广场离线提示、我的页服务与连接（锁定/可编辑）与测试连接失败提示。文档新增 ADR-0021 并同步 ADR 索引、根/桌面端/控制面 README。
- **打包产物**（未签名预览包）：`release/campus-buddy-0.1.0-x64-setup.exe`（123,116,022 bytes，sha256 `5AEC70CC5B634D8039F40B4D269BB89BB0D16D4FE2AAA6CBD622959258274F99`）与 `release/campus-buddy-0.1.0-x64-portable.exe`（111,636,229 bytes，sha256 `8E29EE4A09648CEC98915E3424F116438544D1DE6567F46AC2A3335E87284EE0`）。
- **后续待办（本次未纳入）**：真实 SMTP 发送、登录/绑定限流与 PostgreSQL RLS、广场评论/点赞/图片上传、作者删除帖子、申请撤回、失物招领/二手/实时 IM（ADR-0009 明确不做或列 P2）；桌面端 Python 连接器/agent-runtime 侧车随包分发。
- **验证**：`npm run typecheck`、`npm test -- --run`（**106 通过**，8 组真实集成默认跳过）、`npm run build` 通过；Electron + CDP 截图核对浅色/深色助手、通知、今天、广场、我的、导入，控制台无错误；确认顶部横栏与菜单栏移除、助手默认窗口完整显示、无虚线框。
- **打包产物**（未签名预览包，重新生成）：`release/campus-buddy-0.1.0-x64-setup.exe`（123,111,402 bytes，sha256 `3D5DAE7677C376F0BAA44B380CE175A763F15910CB4B67C07768E82ABBE4676F`）与 `release/campus-buddy-0.1.0-x64-portable.exe`（111,624,570 bytes，sha256 `F9A57DDD73D77EFF6DDF15D01F4D8EE894642D67E40D2625A2D87C82861F9A0C`）。
- **收尾**：更新 ADR-0020 补充、ADR 索引、桌面端 README、HANDOVER §24；分支 `feat/p1-l-desktop-native-whitespace` → PR → CI → merge main。

## 26. 控制面生产部署与桌面端真实模式接入（2026-12-20）

- **目标**：用户提供服务器（Ubuntu 24.04 x64，公网 `103.236.71.89`，已有 `open.hhlai.xyz` 站点与 nginx/Let's Encrypt 证书），要求把 `services/control-plane` 部署上线，让桌面端真实模式接入多人广场，同时不影响服务器现有站点与服务。
- **服务器方案**：
  - 复用现有 `https://open.hhlai.xyz` 443/TLS，通过路径前缀 `/campus-buddy-api/` 反代到新控制面 `127.0.0.1:8000`（`proxy_pass http://127.0.0.1:8000/;` 去掉前缀；`location = /campus-buddy-api` 301 到带斜杠）。nginx 配置备份为 `/root/open.hhlai.xyz.bak-20261220-campus-buddy`；现有 `/api/v1/`（`campus-account`）、`/`（`campus-agent`）、`/download/`、`/updates/` 均未改动。
  - 控制面目录 `/opt/campus-control-plane`（`app/`、`alembic/`、`alembic.ini`、`venv/`），专用系统用户 `campus-cp`，systemd 单元 `campus-control-plane.service`（`--host 127.0.0.1 --port 8000 --loop asyncio --http h11 --proxy-headers --forwarded-allow-ips 127.0.0.1 --workers 1`，`NoNewPrivileges/PrivateTmp/ProtectSystem=strict/ProtectHome`，`MemoryMax=600M`）。
  - 服务器无外网 DNS，Python 3.12 Linux 依赖（`uv.lock` 运行时锁定版本，移除未导入的 boto3/botocore/redis）在本地 `uv pip install --target ... --python-version 3.12 --python-platform x86_64-manylinux_2_28 --only-binary :all:` 下载后打 tar.gz 上传，拷入 `python3 -m venv --without-pip` 创建的 venv 的 `site-packages`。
  - 数据库：PostgreSQL 16 独立库 `campus_buddy_cp` 与独立账号 `campus_cp`；`/etc/campus-control-plane.env`（`0600 root:root`）：`CAMPUS_CP_ENVIRONMENT=prod`、随机 `JWT_SECRET` / `EMAIL_HMAC_SECRET` / `METRICS_TOKEN`、`CAMPUS_CP_ADMIN_TOKEN` 留空、`CAMPUS_CP_AI_PROVIDER=mock`、`CAMPUS_CP_EMAIL_MODE=console`（prod 下未接 SMTP 时发送验证码返回 INTERNAL，不泄露验证码）。
  - 初始化：`python -m alembic upgrade head`（0008 head）、`python -m app.seed`（`example-univ` + 3 篇示例知识库）、`python -m app.admin_bootstrap --username admin --role platform_admin` 创建平台管理员（密码仅交付用户，不入仓库/文档，建议用户妥善保管并修改）；通过管理端接口把 `example-univ` 审核策略设为 `reviewMode=post`（先发后审，机审打码后立即发布并进入复核队列）。
- **桌面端代码**：
  - `normalizeControlPlaneUrl` 支持反向代理路径前缀（去尾斜杠保留路径，路径段限字母/数字/点/下划线/波浪线/连字符；仍禁凭据/查询串/锚点，非本机强制 https）；`AccountPage` 地址提示与 placeholder 同步；`channels.yaml` 描述更新。
  - 修复真实模式启动竞态：`ControlPlaneClient` 对设备注册（`devicePromise`）与令牌刷新（`tokenPromise`）做单飞，`bootstrap` / `status` / 学校列表并发时只注册一次设备并共享令牌。
  - `campus:auth:login` 新增 `provider=device`（契约/类型/zod 同步）：真实模式退出登录后可用本机已注册设备账号重新换取令牌；`LoginPage` 在真实模式显示「使用本机设备账号登录」且不再显示演示固定验证码 `123456`；`AccountPage` 在真实模式未接 SMTP 时以说明替代演示邮箱绑定表单。
  - 新增单测：`runtime-config.test.ts` 路径前缀与带前缀 `/healthz` 断言；`control-plane-client.test.ts` 并发启动只注册一次设备 + 退出后设备账号重新登录。
- **验证**：
  - 服务端：`https://open.hhlai.xyz/campus-buddy-api/healthz` 返回 `{"status":"ok","service":"control-plane","version":"0.1.0","environment":"prod"}`、`/readyz` 数据库 ok；原站点 `/` 200，旧 `/api/v1/user/login` 仍 404；管理端登录与审核策略修改成功；经公开 API 设备注册→发帖→`published`→广场列表可见→详情作者可见联系方式，验证后由管理端下架测试帖。
  - 桌面端：真实模式（`CAMPUS_DESKTOP_BACKEND=real` + `CAMPUS_DESKTOP_CONTROL_PLANE_URL=https://open.hhlai.xyz/campus-buddy-api`）删除本地会话后首启自动注册并直接进入工作台（不落登录页）；「广场」无离线演示提示并显示服务器帖子；「我的 → 服务与连接」显示真实地址；退出登录→真实模式登录页（无 123456）→「使用本机设备账号登录」成功恢复工作台；CDP 截图无控制台错误。
  - 本地质量门禁：桌面端 `typecheck`、`build`、`npm test -- --run` **114 通过**（8 组真实集成默认跳过）；契约 `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项与文档链接检查通过。
- **后续建议**：部署后修改服务器 root 密码；为 `campus_buddy_cp` 配置定期备份与 `python -m app.privacy_purge` 定时任务；如需邮箱验证码登录/找回，接入 SMTP 后再开放；如需可视化管理台，可部署 `apps/console` 并指向 `https://open.hhlai.xyz/campus-buddy-api`。

## 27. 邮件通道、通知邮件推送、管理员密码找回/MFA 与登录限流（P1-N，ADR-0022）

- **背景**：用户选中「邮件通道未接 SMTP / 没有密码找回、MFA、登录限流 / 通知没有邮件推送」并要求补齐。移动端推送不在范围（当前产品仅有桌面端，无移动端 App 与推送服务）。
- **控制面**：
  - 配置 `app/core/config.py` 新增 SMTP（`CAMPUS_CP_EMAIL_MODE=smtp` + `CAMPUS_CP_SMTP_HOST/PORT/SECURITY/USERNAME/PASSWORD/FROM/TIMEOUT_SECONDS`）、敏感字段加密密钥 `CAMPUS_CP_DATA_ENCRYPTION_KEY`、通知邮件（`EMAIL_NOTIFICATIONS_ENABLED` / `OUTBOX_POLL_SECONDS` / `OUTBOX_MAX_ATTEMPTS`）与限流阈值；`.env.example` 同步。
  - `app/core/crypto.py`：AES-256-GCM 敏感字段加密（`v1:` 前缀，解密失败 fail closed）；`app/core/totp.py`：纯标准库 RFC 6238 TOTP（HMAC-SHA1/30s/6 位/±1 窗口）与 otpauth URI；`app/core/ratelimit.py`：数据库滑动窗口表 `rate_limit_event`，提供 `enforce_rate_limit` / `ensure_not_locked` / `record_event` / `clear_events`。
  - `app/domains/identity/email.py`：`email_mode=console`（仅 local/dev/test，日志格式保持兼容）与 `smtp`（STARTTLS/SSL/明文，`smtplib` + `EmailMessage`，失败 503 `UPSTREAM_DOWN` 且验证码事务回滚）双通道；新增验证码模板与管理员密码重置验证码邮件。
  - 邮箱密文与通知邮件：`app_user.email_encrypted` 在绑定/登录校验成功时写入（注销与硬删清空）；`notify()` 在 SMTP 已配置时与站内通知同事务写入 `email_outbox`；`app/domains/community/email_outbox.py` 的 `process_email_outbox_once` 解密收件人邮箱并发送，失败重试至上限置 `failed`、未绑定/已注销置 `canceled`；`app/main.py` lifespan 在 SMTP 配置后启动后台 asyncio 轮询任务；账号注销删除 outbox 行。
  - 管理员安全：`AdminUser` 新增 `email`、`totp_secret_encrypted`、`totp_enabled`、`totp_confirmed_at`，新增 `AdminPasswordReset` 表；`admin/auth.py` 增加登录失败限流（用户名 5 次/15 分钟、IP 20 次/15 分钟，429 + `Retry-After`）、TOTP 登录校验（缺码 401 + `details.mfaRequired=true`）、`POST /admin/auth/password/forgot|reset`（202 统一提示防枚举、60 秒冷却、10 分钟/5 次尝试、重置撤销全部会话）、`POST /admin/auth/mfa/setup|enable|disable`（仅账号会话，破窗令牌 403）；`admin/users.py` 与 `admin_bootstrap` 支持邮箱（`--email`）与 `--disable-mfa`。
  - 迁移 `0009_p1n_email_mfa_hardening`（`app_user.email_encrypted`、`admin_user.email/totp_*`、`admin_password_reset`、`email_outbox`、`rate_limit_event`）；`app/models.py` 汇总新模型。
- **契约**：OpenAPI 新增 5 个管理端端点与 schema（`AdminLogin.totpCode`、`AdminUser.emailMasked/mfaEnabled`、`AdminUserCreate/Update.email`、`AdminMessage`、`AdminPasswordForgot/Reset`、`AdminMfaSetupIn/Result/EnableIn/DisableIn/Status`、`ServiceUnavailable` 响应）；`test_openapi_contract.py` 预期端点集同步。
- **桌面端与管理台**：
  - 桌面端真实模式登录页恢复邮箱验证码登录（与「使用本机设备账号登录」并列），「我的」页恢复邮箱绑定表单（真实模式提示需服务器配置 SMTP）；不再显示演示固定验证码 `123456`。
  - 管理台登录页在登录响应 `details.mfaRequired` 时补填两步验证动态码；新增「忘记密码」模式（发送重置验证码 → 验证码 + 新密码），BFF 新增 `/api/session/password/forgot` 与 `/api/session/password/reset` 路由；`loginAdmin` 支持 `totpCode`。
- **部署**：上传更新后的 `app/`、`alembic/`、`alembic.ini`（备份 `/root/campus-control-plane-code-bak-20261220-p1n.tar.gz`），`alembic upgrade head` 升至 `0009_p1n_email_mfa_hardening (head)`，向 `/etc/campus-control-plane.env` 追加随机 `CAMPUS_CP_DATA_ENCRYPTION_KEY`，重启 `campus-control-plane.service` 正常；公网验证 `/healthz`、`/readyz` 200，`POST /v1/admin/auth/password/forgot`（未知账号）返回 202 统一提示，`/v1/admin/auth/mfa/setup` 未认证返回 401，管理员登录与 `/admin/auth/me` 返回 `mfaEnabled=false`。
- **待配置**：真实发信需用户提供 SMTP 服务器/端口/安全模式/账号/授权码/发件人地址与管理员邮箱；拿到后在 `/etc/campus-control-plane.env` 设置 `CAMPUS_CP_EMAIL_MODE=smtp` 与 `CAMPUS_CP_SMTP_*`、执行 `admin_bootstrap --username admin --email <邮箱>` 并重启服务，再验证真实验证码/找回邮件与通知邮件投递。
- **验证**：控制面 `ruff check .` 通过、`pytest -q` **113 通过**（新增 `tests/test_email_mfa_hardening.py` 12 项）；契约 `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项、文档链接 119 条通过；桌面端 `typecheck`、`build`、**114 vitest 通过**；管理台 `typecheck`、`next build` 通过。
- **打包产物**（未签名预览包，重新生成）：`release/campus-buddy-0.1.0-x64-setup.exe`（123,116,454 bytes，sha256 `574514BB3ECB165938F292A9A08AEFD6249CAB76176D41FBC2532A9EFE9683D0`）与 `release/campus-buddy-0.1.0-x64-portable.exe`（111,636,021 bytes，sha256 `FB5EB9000B037C88359134522ABDC5CFC3A3E088E9D76C5DC3C1FCB666AC7CD3`）。

## 28. 管理台上线、服务器加固备份与管理员 MFA 启用（2026-12-20）

- **管理台部署（`apps/console`）**：
  - 支持反向代理路径前缀：`next.config.ts` 读取 `NEXT_PUBLIC_BASE_PATH` 作为 `basePath` 并启用 `output: 'standalone'`；新增 `src/lib/base-path.ts`（`BASE_PATH`/`withBasePath`）与 `lib/client.ts` 的 `apiFetch`；11 个客户端组件/钩子统一改用 `apiFetch`，`window.location` 与 401 跳转统一走 `withBasePath('/login'|'/queue')`；`redirect()` 由 Next 自动加 basePath。
  - 构建：`NEXT_PUBLIC_BASE_PATH=/campus-buddy-admin npm run build`，上传 `.next/standalone`（含 `.next/static`，tar.gz 3.3MB）到服务器 `/opt/campus-buddy-console`；systemd `campus-buddy-console.service`（用户 `campus-cp`，`node server.js`，`PORT=3100`、`HOSTNAME=127.0.0.1`、`CAMPUS_CONSOLE_CONTROL_PLANE_URL=https://open.hhlai.xyz/campus-buddy-api`，`ProtectSystem=strict` + `ReadWritePaths=.next/cache`）。
  - nginx 新增 `/campus-buddy-admin` → `127.0.0.1:3100`（`proxy_pass` 不带末尾斜杠保留前缀；备份 `/root/open.hhlai.xyz.bak-20261220-console`）；公网 `https://open.hhlai.xyz/campus-buddy-admin/` 已验证登录页 200、BFF 登录/会话/队列/学校列表/退出与 TOTP 登录全部正常。
- **服务器加固与备份**：
  - 修改服务器 root 密码为新的强随机密码（旧截图密码失效，新密码只保存在交付给用户的部署信息文件中）；启用 `ufw`（默认拒绝入站，仅放行 22/80/443）。
  - 新增 `/usr/local/sbin/campus-cp-backup.sh` 与 `/etc/cron.d/campus-buddy-backup`：每日 03:30 以 `pg_dump | gzip` 备份 `campus_buddy_cp` 到 `/var/backups/campus-buddy/`（保留 14 天、权限 600），已执行首次备份并 `gzip -t` 通过。
  - 新增 `/usr/local/sbin/campus-cp-privacy-purge.sh` 与 `/etc/cron.d/campus-buddy-privacy-purge`：每日 04:00 执行 `python -m app.privacy_purge`；已 `--dry-run` 验证。
  - 确认 `certbot.timer` 为 active（证书自动续期）。
- **管理员 TOTP 两步验证启用**：通过 `/v1/admin/auth/mfa/setup` 生成密钥并 `/v1/admin/auth/mfa/enable` 启用 `admin` 账号；验证无动态码登录返回 401 + `details.mfaRequired=true`，带动态码登录 200；管理台 BFF 无动态码 401、带动态码 200；密钥/otpauth 链接与 `--disable-mfa` 恢复方式保存在交付给用户的部署信息文件中（不入仓库）。
- **验证**：管理台 `npm run typecheck`、`NEXT_PUBLIC_BASE_PATH=/campus-buddy-admin npm run build` 通过；公网管理台登录页、BFF 登录/me/queue/schools/logout 200；控制面 `/healthz`、`/readyz` 200；ufw 状态 active；备份文件 14610 bytes 且 gzip 校验通过；privacy_purge dry-run 输出 `due: 0`。
- **仍未完成的外部依赖**：正式安装包代码签名证书与自动更新通道、Python 连接器/agent-runtime 侧车随包分发、真实学校适配器实测（需授权样例）、控制面 AI 网关真实模型密钥、ICP/等保/算法备案与法务定稿。

## 29. 安装包内置 Python 侧车（P1-P，ADR-0023）

- **背景**：继续完成剩余任务；此前真实模式连接器与 agent-runtime 依赖本机 Python venv/`uv`，安装后的桌面应用在未装 Python 的机器上无法使用真实教务查询与助手。
- **实现**：
  - 新增 PyInstaller 入口 `apps/campus-connector/scripts/pyinstaller_entry.py` 与 `apps/agent-runtime/scripts/pyinstaller_entry.py`；两个应用 `.venv` 安装 `pyinstaller 6.22.3` 构建单文件可执行程序（连接器 20.2MB，收集 `mcp.server`/`keyring`/`anyio` 子模块，避免 `--collect-all mcp` 触发缺失可选 CLI 依赖的 `mcp.cli`；agent-runtime 31.2MB，收集 `uvicorn`/`fastapi`/`starlette`/`pydantic`/`pydantic_settings` 与本地包子模块）。
  - 新增 `apps/desktop/scripts/build-sidecar.mjs`（`npm run sidecar:build`）构建并暂存到 `apps/desktop/sidecar-dist/`：`connector/campus-connector.exe`、`agent-runtime/campus-agent-runtime.exe`、`contracts/example-univ.profile.yaml`、`fixtures/example-univ/*`；`sidecar-dist/*`（除 `.gitkeep`）与 `.sidecar-build/` 加入 `.gitignore`。
  - `electron-builder.yml` 增加 `extraResources: sidecar-dist → sidecar`；`package.json` 增加 `sidecar:build` 与 `package:win:with-sidecar`（CI 预览包仍可不带侧车快速构建）。
  - `launch.ts` 新增 `resolveSidecarRoot`（`CAMPUS_DESKTOP_SIDECAR_DIR` > `process.resourcesPath/sidecar`）；连接器与 agent-runtime 启动优先级：显式 Python/目录环境变量 > 内置侧车 > 源码 venv > `uv`；内置侧车默认 profile/fixture 指向随包 `contracts/` 与 `fixtures/`，自建学校仍使用本机生成 profile 并禁用 fixture。
  - 新增 `tests/sidecar-launch.test.ts` 4 项（内置侧车优先、自建学校 profile、显式覆盖、无侧车回退）。
- **验证**：
  - `npm run typecheck`、`npm test -- --run` **118 通过**（8 组真实集成默认跳过）。
  - 侧车独立验证：`campus-connector.exe` fixture 模式 MCP 冒烟（8 个工具、`auth_get_status` bound=false、`academic_get_calendar` 2026-12-17 第 15 周/周四）；`campus-agent-runtime.exe` `/healthz` 返回 `{"status":"ok","service":"agent-runtime","version":"0.1.0"}`。
  - 打包验证：`npm run package:win` 后 `release/win-unpacked/resources/sidecar/` 含两个 exe、profile 与 10 个 fixture 文件；启动打包后的应用（真实服务模式），进程路径确认 `campus-connector.exe` 来自 `resources/sidecar/connector/`；助手页提问「补考需要什么手续？」收到控制面知识库检索回答（《补考申请指南》第 1/2 页引用），控制台无错误。
- **打包产物**（未签名预览包，内置侧车）：`release/campus-buddy-0.1.0-x64-setup.exe`（175,246,428 bytes，sha256 `072FD246D30A4A6E994516F554E60699988923614E184CB8DA9A569D0506B636`）与 `release/campus-buddy-0.1.0-x64-portable.exe`（148,501,705 bytes，sha256 `D9C72A13B4AA02DA6D63C6E191392394658B2729DD7F22778253314D1D298802`）。
- **仍未完成的外部依赖**：正式代码签名证书与自动更新发布通道、真实学校适配器实测（需授权样例）、控制面 AI 网关真实模型密钥（或用户 BYOK）、ICP/等保/算法备案与隐私政策/用户协议法务定稿。

## 30. 自动更新发布通道打通（0.2.0 发布，2026-12-20）

- **验签公钥内置**：新增 `apps/desktop/src/main/update-public-key.ts`（`DEFAULT_UPDATE_PUBLIC_KEY`，Ed25519 32 字节原始公钥 base64，公开信息可入仓库）；`ipc.ts` 的 `campus:update:check` 优先读环境变量 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY`，未设置时回退内置公钥，安装后的应用无需额外配置即可校验更新清单签名。对应私钥种子（`CAMPUS_RELEASE_SIGNING_KEY`）只保存在交付给用户的部署信息文件中，不入仓库。
- **版本与产物**：桌面端 `package.json` 升至 `0.2.0`（内置侧车 + 默认验签公钥）；`npm run package:win` 生成 `campus-buddy-0.2.0-x64-setup.exe`（175,246,458 bytes，sha256 `f557720fc495de1c5565a177a1a59e437db43e51ca0fb03d88b1ff8667a80caa`）与 `campus-buddy-0.2.0-x64-portable.exe`（148,503,946 bytes，sha256 `99e35cc2e7f4c006361060360048cb39350414d273c3de1b29e00be73d27ccee`）。
- **托管与发布**：安装包上传到服务器 `/var/www/campus-updates/campus-buddy-0.2.0-x64-setup.exe`（现有 nginx `/updates/` 静态路由，HEAD 200 且 Content-Length 与产物一致）；用 `node scripts/release-manifest.mjs` 生成并签名清单（下载地址 `https://open.hhlai.xyz/updates/campus-buddy-0.2.0-x64-setup.exe`），通过管理员账号（含 TOTP 动态码）调用 `POST /v1/admin/desktop-releases` 发布 stable 100% 灰度记录（releaseId `11b360d4-5064-4c8b-b256-ab552272fe84`，status=active）。
- **验证**：
  - 以 0.1.0 设备身份调用 `GET /v1/releases/desktop?platform=win32&arch=x64&channel=stable&currentVersion=0.1.0` 返回 `available=true`、`release.version=0.2.0`、`direction=upgrade`，使用内置公钥本地验签通过。
  - 启动旧 0.1.0 打包应用（设置 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY` 覆盖）进入「我的 → 检查更新」，界面显示「发现新版本 v0.2.0（stable，sha256 f557720fc495…）：内置连接器与 agent-runtime 侧车；管理台与账号安全增强」与「下载更新包」按钮，控制台无错误。
- **说明**：自动更新链路（签名清单、灰度、下载复核、安装入口）已打通，但安装包仍为未签名预览包；正式对外发布仍需采购代码签名证书（OV/EV）并在 `npm run package:win:release` 中注入 `CSC_LINK`/`CSC_KEY_PASSWORD` 后重新发布版本。

## 31. 运维可观测性补强：恢复演练、健康检查告警与发布回滚演练（2026-12-21）

- **数据库恢复演练**：从服务器最新备份 `/var/backups/campus-buddy/campus_buddy_cp-20261220-100226.sql.gz` 解压恢复到临时库 `campus_buddy_cp_restore_check`，`alembic_version=0009_p1n_email_mfa_hardening`、public 表 36 张，与生产库一致；验证后删除临时库，证明每日 03:30 备份可用。
- **健康检查与邮件告警**：新增仓库脚本 `scripts/ops/healthcheck.sh` 与 `scripts/ops/alert-mail.py`（仅标准库），部署到服务器 `/usr/local/sbin/` 并由 `/etc/cron.d/campus-buddy-healthcheck` 每 5 分钟执行：
  - 检查控制面 `/healthz`、`/readyz`、带令牌 `/metrics`、管理台登录页、公网源站 `/`、`/campus-buddy-api/healthz`、`/campus-buddy-admin/login`、根分区磁盘 ≤ 90%、最新备份距今 ≤ 26 小时、TLS 证书剩余 ≥ 7 天；
  - 异常通过复用控制面 SMTP 配置发送邮件到 `CAMPUS_CP_ALERT_EMAIL`（已加入 `/etc/campus-control-plane.env`），同一故障每小时最多提醒一次，恢复时发送恢复通知；
  - 验证：首次运行输出 `OK`、退出码 0、状态 `ok`；`--test-alert` 成功向管理员邮箱发送测试告警邮件。
- **发布灰度与回滚演练**（0.2.0，releaseId `11b360d4-5064-4c8b-b256-ab552272fe84`）：`rolloutPercent 100→10` 时 0.1.0 设备检查更新 `available=false`（验证灰度分流），恢复 `100` 后 `available=true`、`direction=upgrade`；`status active→revoked` 时 `available=false`（验证回滚停流），恢复 `active` 后重新可用；`GET /v1/admin/audit-logs?action=release.desktop.update` 返回 4 条审计记录（`rolloutPercent`/`status` 变更）。
- **文档**：`docs/ops/RELEASE-RUNBOOK.md` 新增第 8 节（健康检查与邮件告警、生产执行记录）。
- **仍未完成的外部依赖**（与 §30 相同）：正式代码签名证书、真实学校适配器实测（需授权样例）、控制面 AI 网关真实模型密钥（或用户 BYOK）、ICP/等保/算法备案与隐私政策/用户协议法务定稿。

## 32. 法务草案与实现对齐、服务器日志轮转（2026-12-21）

- **隐私政策更新**（`docs/legal/PRIVACY-POLICY.md`）：
  - 状态更新为「实现对齐更新草案（2026-12-21）」，明确仍需法务定稿与补充运营主体/正式联系方式；
  - 邮箱绑定由旧的「仅 HMAC 摘要与掩码」更正为实际实现：邮箱以 AES-256-GCM 密文保存（仅用于验证码/通知邮件）、界面仅展示掩码、验证码仅保存带有效期的校验值且不在响应返回；
  - 新增通知邮件与发件箱说明（第三方 SMTP 投递、收件邮箱密文、正文不含联系方式与敏感正文）；
  - 新增 BYOK 说明（模型地址与密钥仅存本机安全存储，请求直连用户配置的模型服务）与管理端账号数据（密码哈希、邮箱密文、TOTP 密钥、登录限流）；
  - 安全措施补充绑定邮箱密文、管理员 TOTP/限流、服务器防火墙与访问控制、每日数据库备份（600 权限、14 天）与注销到期硬删；将「发布安装包使用代码签名」限定为「正式发布」。
- **用户协议更新**（`docs/legal/USER-AGREEMENT.md`）：状态对齐；账号与设备条款补充邮箱验证码登录、通知邮件提醒与频率限制；联系方式占位改为明确的运营主体待填项（不写入个人邮箱，避免公开仓库泄露）。
- **服务器日志轮转**：新增 `/etc/logrotate.d/campus-buddy`（`su root root`、weekly、rotate 8、compress、delaycompress、copytruncate，覆盖 `/var/log/campus-buddy-*.log`），`logrotate -d` 校验通过；并同步 `docs/ops/RELEASE-RUNBOOK.md` 第 8 节。
- **仍未完成的外部依赖**：同上（代码签名证书、真实学校授权样例、模型 API Key、ICP/等保/算法备案与法务定稿）。

## 33. 修复真实模式绑定页同源校验并发布 0.2.1（2026-12-21）

- **问题定位**：用打包后的应用做真实模式（`CAMPUS_DESKTOP_BACKEND=real`）完整绑定验证时，在本机回环绑定页提交表单被拒绝，页面提示「请求来源不被允许」。抓取请求头确认 Electron/Chromium 在页面响应头 `Referrer-Policy: no-referrer` 下提交表单会发送 `Origin: null` 且不带 `Referer`，被连接器 `_same_origin` 同源校验拒绝（此前绑定页仅在 mock 模式下截图验证，真实连接器链路未覆盖）。
- **修复**：
  - `apps/campus-connector/src/campus_connector/binding.py`：绑定页响应头 `Referrer-Policy` 由 `no-referrer` 改为 `same-origin`（仅在同源 127.0.0.1 内保留来源、不向外部泄露一次性令牌）；`_same_origin` 仍严格拒绝跨源与 `Origin: null`。
  - `apps/campus-connector/tests/test_binding_page.py`：新增回归断言（`Referrer-Policy` 必须为 `same-origin`；`Origin: null` 返回 403 且不绑定）。
  - `apps/campus-connector/README.md` 安全边界同步说明；`apps/desktop/package.json` 版本升至 `0.2.1`。
- **侧车与打包**：重新 `npm run sidecar:build` 构建内置侧车（连接器 20.2MB、agent-runtime 31.2MB），`npm run package:win` 生成未签名预览包：
  - `campus-buddy-0.2.1-x64-setup.exe`（175,247,392 bytes，sha256 `57716a92dcc76c8572a32242ef0a47cf793d853698527fc36e26b7dca5add59c`）
  - `campus-buddy-0.2.1-x64-portable.exe`（148,500,897 bytes，sha256 `b43b3888e9933638ea61d42d08a471faedc9da8a2ee2242475fde00678219c67`）
- **真实模式端到端验证（打包应用 win-unpacked 0.2.1，真实控制面 + 内置侧车 + keyring）**：
  - 首次启动匿名设备自动注册进入工作台；「我的 → 校园账号绑定 → 绑定学校账号」弹出隐私摘要确认，同意后打开本机回环绑定页；
  - 填写 fixture 凭据提交 → 绑定成功并自动关闭弹窗，主界面显示「绑定成功：20****01」「已绑定」；Windows 凭据管理器 `campus-buddy-connector` 条目写入（长度 52）；
  - 进程确认连接器来自 `resources/sidecar/connector/campus-connector.exe`；
  - 「成绩」页渲染 fixture 成绩（GPA 3.97、高等数学 92、大学英语 85），「课表」页渲染第 16 教学周周一高等数学（A101）；
  - 「退出绑定」后界面回到「未绑定」，Windows 凭据管理器条目被删除；
  - 扫描用户数据目录与 `%TEMP%` 启动后修改文件未发现 fixture 会话 Cookie 值（Cookie 仅内存），控制台无错误；
  - 独立验证打包侧车 exe 在 `keyring` 后端下的 `auth_bind` → 成绩/课表查询 → `auth_logout` 同样通过。
- **更新通道发布**：0.2.1 安装包上传 `/var/www/campus-updates/`（HEAD 200、长度一致），签名清单经 `release-manifest.mjs` 生成并发布为 stable 100%（releaseId `45e2b120-fb93-497e-b358-42f33a5125f2`）；旧 0.2.0 记录（`11b360d4-5064-4c8b-b256-ab552272fe84`）置为 `revoked`。验证：`currentVersion=0.1.0`、`0.2.0` 均返回 `available=true, version=0.2.1, direction=upgrade` 且验签通过，`currentVersion=0.2.1` 返回 `available=false`；旧 0.1.0 打包应用「检查更新」显示「发现新版本 v0.2.1」及更新说明，控制台无错误。
- **验证**：连接器 `pytest -q` **67 通过**；桌面端 `npm run build`（含 typecheck）通过；上述打包应用真实模式端到端与更新通道验证全部通过。
- **仍未完成的外部依赖**：正式代码签名证书、真实学校授权测试账号/样例、控制面 AI 网关真实模型 API Key（或桌面端 BYOK）、ICP/等保/算法备案与隐私政策/用户协议法务定稿。
