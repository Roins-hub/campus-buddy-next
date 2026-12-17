# 校园搭子 · 接手核对清单

| 项 | 内容 |
| --- | --- |
| 日期 | 2026-12-17 |
| 接手人 | 接手工程师（AI） |
| 核对基线 | 骨架 commit `b326af9` + 设计产出物 zip（`campus-buddy-design-v1.zip`，58 文件） |
| 远程仓库 | https://github.com/Roins-hub/campus-buddy-next （public，见 §2 说明） |

---

## 1. 收件清单与缺口

| # | 产出物 | 核对点 | 结果 |
| --- | --- | --- | --- |
| 1 | 新项目仓库 zip | `apps/desktop`、`apps/agent-runtime`、`apps/campus-connector`、`services/control-plane`、`packages/contracts`、`docs/adr`；`git log -1` = `b326af9`；`git fsck` 正常 | ✅ 已收到 / 通过 |
| 2 | 产品范围文档 | `campus-buddy-product-scope-v1.md`，663 行，11 页面 / 10 功能 / 60+ 验收条件 | ✅ 已收到 |
| 3 | 总体架构 | `ARCHITECTURE.md`，1023 行 | ✅ 已收到 |
| 4 | 完整契约包 | 29 文件：15 个 `CAP-*`、10 个工具描述符、OpenAPI **29 路径 / 32 操作**、20 个 IPC、21 个错误码、`validate_contracts.py` | ✅ 已收到；`validate_contracts.py` → `OK: 20 check(s) passed` |
| 5 | 6 份 ADR + 索引 | `0001`–`0006` + `README.md` | ✅ 已收到 |
| 6 | MVP 能力映射 | `mvp-capability-map.md`，239 行，28 个 `F-*` 与 `capabilities.yaml` 双向核对无差 | ✅ 已收到 |
| 7 | 交接文档 | `HANDOVER.md`（与附件 SHA-256 一致）+ `HANDOVER-PROMPT.md` | ✅ 已收到 |

**结论：文件无缺口，全部收齐。**

## 2. 仓库与远程（Step 0）

| 项 | 结果 |
| --- | --- |
| 基线校验 | `HEAD = b326af980ba0dfc7ae8e601a3bd8fd49cb0111a0`（`chore: 初始化校园搭子仓库骨架`），分支 `main`；`git fsck --full` 退出码 0 |
| 远程仓库 | `https://github.com/Roins-hub/campus-buddy-next`，空仓创建后推送 `main`，基线保持 `b326af9`；干净 clone 验证 HEAD 一致 |
| 可见性变更 | 原按建议建为私有；GitHub 对个人账号私有仓库拒绝 branch protection / ruleset（403：需 GitHub Pro）。经用户确认改为 **public** 后开启保护 |
| `main` 保护 | ✅ `enforce_admins=true`、要求 PR（`required_approving_review_count=0`）、`allow_force_pushes=false`、`allow_deletions=false`；CI 状态检查在 CI 首跑通过后追加为必需项 |
| 网络备注 | 本机全局 `git http.proxy=http://127.0.0.1:7897` 不可用（端口未监听），推送/克隆时用 `git -c http.proxy= -c https.proxy=` 直连完成；未修改全局 git 配置 |

## 3. 本机复跑验证结果

环境：Windows / PowerShell 7；Git 2.56.1；Node **v26.14.0** / npm 11.21.3；Python 3.12.6；uv 0.13.13；gh 2.106.1；**Docker 未安装**。

| 验证项 | 复跑结果 | 备注 |
| --- | --- | --- |
| 骨架桌面端 `npm install` | ✅ 通过 | `EBADENGINE` 警告：本机 Node 26，`engines` 要求 `>=22.12 <23`；npm 11 对 `package-lock.json` 的 3 行改动已还原，未混入基线 |
| 骨架桌面端 `npm run typecheck` | ✅ 通过 | — |
| 骨架桌面端 `npm run build` | ✅ 通过 | `out/main`、`out/preload`、`out/renderer` |
| 骨架 `agent-runtime` `uv sync` + `/healthz` | ✅ HTTP 200 | `{"status":"ok","service":"agent-runtime","version":"0.1.0"}`；默认端口 8765 |
| 骨架 `control-plane` `uv sync` + `/healthz` | ✅ HTTP 200 | `{"status":"ok","service":"control-plane","version":"0.1.0","environment":"local"}`；默认端口 8000；`docker compose up -d` 因本机无 Docker 未验证（`/healthz` 不依赖） |
| 骨架 `campus-connector` MCP 冒烟 | ✅ 通过（临时 stdio 客户端） | 骨架**没有** HANDOVER 提到的 `scripts/mcp_smoke.py`；已用临时客户端完成 `initialize` → `tools/list` → `tools/call`；Step 1 已补正式脚本 `apps/campus-connector/scripts/mcp_smoke.py` |
| 完整契约包 `validate_contracts.py` | ✅ `OK: 20 check(s) passed` | Step 1 入仓后在仓库内复跑一致 |
| 新增契约交叉引用检查 `check_contract_refs.py` | ✅ `OK: 177 check(s) passed` | 6 项 `PENDING` 为 post-mvp 能力（`affairs_*`、`portal_*`）工具描述符待补齐 |
| 骨架 `ruff check` | ⚠️ 修复后通过 | 原 `campus-connector` 有 `I001`、`F401` 2 个错误；Step 1 重写占位工具时已修复，三个 Python 项目均通过 |
| 依赖许可盘点（SCA 预检） | ⚠️ 无拒绝项，有逐案审查项 | 无 GPL/AGPL/SSPL/RSALv2/UNKNOWN；review：`certifi`（MPL-2.0，三端）、`psycopg` + `psycopg-binary`（LGPL-3.0-only，control-plane）、桌面端 `lightningcss` 系列（MPL-2.0）与 `caniuse-lite`（CC-BY-4.0）；策略见 `scripts/license_policy.json` |
| 文档相对链接检查 | ✅ 20 条通过 | 新增 `scripts/check_doc_links.py` 并接入 CI |

## 4. 路径与目录不一致（Step 1 已统一）

| 事项 | 原设计文档 | 骨架实际 | 处理结果 |
| --- | --- | --- | --- |
| 本地 Python 服务目录 | `services/agent-runtime`、`services/campus-connector` | `apps/agent-runtime`、`apps/campus-connector` | 以骨架为准；已更新 `ARCHITECTURE.md` 与 `mvp-capability-map.md` |
| ADR 目录与链接 | `docs/architecture/adr/`，链接 `../ARCHITECTURE.md`、`../../../packages/...` | `docs/adr/` | 6 份 ADR + 索引入 `docs/adr/`，链接改为 `../architecture/ARCHITECTURE.md`、`../../packages/...`；ARCHITECTURE §8 改指 `../adr/README.md` |
| ADR 编号冲突 | 完整 6 份为 0001–0006 | 骨架自带 2 份占位 ADR（`0001-three-tier-local-first-architecture`、`0002-contract-first-with-openapi-and-mcp`） | 按用户确认，用完整 6 份 + 索引替换占位版（旧文件保留在 `b326af9` 历史中） |
| 契约包结构 | `openapi/campus-buddy.v1.yaml`、`tools/{campus,app}/`、`capabilities/`、`school-profile/`、`adapter/`、`errors/`、`ipc/`、`scripts/` | 精简版：`openapi/control-plane.v1.yaml`（2 路径 `/healthz`、`/v1/sessions`）、`mcp/campus-connector.tools.json`（3 占位工具，含契约外的 `xg_get_leave_balance` 请假额度）、`src/index.ts` | 按用户确认，用完整 29 文件覆盖并删除精简版文件 |
| `campus-connector` 占位工具 | 契约 7 个 campus 工具：`auth_get_status/bind/logout`、`academic_get_calendar/schedule/grades/exams` | `portal_search_notices`、`jwxt_get_schedule`、`xg_get_leave_balance` | 已对齐为契约 7 个工具名与入参（仍为 stub，不接真实系统、不返回伪数据）；`README`、测试、冒烟脚本同步更新 |
| 文档 §5 目录结构 | `apps/desktop/electron/`、`services/*`、`pnpm workspace`、`Makefile` | `apps/desktop/src/{main,preload,renderer}`、npm + uv、无 Makefile | 已按骨架重写 ARCHITECTURE §5 与根 README |
| `campus:diagnostics:export` | ARCHITECTURE §4.2 与 MVP 映射桌面任务提到诊断包导出 | `ipc/channels.yaml` 20 通道中无该通道 | 记为契约缺口，待 P1-D/诊断包前按契约先行补齐 |
| OpenAPI 路径前缀写法 | `capabilities.yaml` 引用写 `POST /v1/...` | OpenAPI `paths` 键无 `/v1`（`/v1` 在 `servers`） | 在 `check_contract_refs.py` 中做规范化校验，避免误报；后续统一写法 |
| 契约引用缺口 | `CAP-AFFAIRS`/`CAP-PORTAL`（post-mvp）引用 6 个工具描述符不存在；`POST /telemetry/events` 未被任何能力引用 | 已知缺口 | 漂移检查按 post-mvp 放行并打印 `PENDING`；不擅自扩契约 |
| Python 版本写法 | HANDOVER/ARCHITECTURE 写 3.12；骨架 README 写 3.11 | `pyproject` 原为 `>=3.11,<3.13`，`uv` 实际解析 3.12.16 | 三个 `pyproject.toml` 统一为 `>=3.12,<3.13`，README 统一为 3.12 |
| Valkey 版本 | ARCHITECTURE §2.1 写 Valkey 8（BSD）或 Redis ≤7.2.4 | `docker-compose.yml` 用 `valkey/valkey:7-alpine` | Valkey 7 亦为 BSD-3，许可无风险；版本描述差异待后续统一（本机无 Docker 未改 compose） |
| 原型痕迹 | 产品文档 §3.3 示例含原型真实学校标识/域名（`gdit` 等），属原型分析章节 | 契约示例为虚构 `example-univ`，无 `gdit` | 代码/契约无写死学校；文档是否脱敏待产品确认 |

## 5. 契约与产品文档差异（未擅自改产品范围，待产品确认）

| # | 事项 | 产品文档 v1.0 | 契约 / 已拍板 | 影响与建议 |
| --- | --- | --- | --- | --- |
| 1 | 搭子帖类型枚举 | 06-A1：学习/运动/组队/活动/求助 | 契约/IPC/工具统一为 `study/sport/meal/entertainment/travel/other` | P1-C 前确认（HANDOVER 风险 #1） |
| 2 | 失物招领 | P0-07 + 第 8 页面，含图片 ≤3 张、30 天归档 | 已拍板 MVP 切片与契约均无失物对象、无图片/视频上传 | 确认移出 MVP 还是补契约 |
| 3 | 校园通知聚合 | P0-04 + 第 5 页面 | 已拍板 MVP 切片、能力目录、工具均无校园通知 | 确认移出 MVP 还是补契约 |
| 4 | 成绩 / 考试 | P1-01（后置） | HANDOVER、MVP 映射、能力目录均纳入 **P1-A** | 以已拍板和 MVP 映射为准，产品文档需更新 |
| 5 | 搭子帖字段 | 06-A1：时间、地点或校区、人数上限、联系方式可见性 | `CommunityPostCreate` 仅 `type/title/body/tags/contactPolicy/expiresAt` | P1-C 前补齐 |
| 6 | 联系方式交换 | 06-A9：默认不展示手机号，可选公开并可随时改回 | `contactPolicy` 仅 `on_accept` 单值，帖子无联系方式字段 | P1-C 前拍板（风险 #2） |
| 7 | 满员 / 关闭 / 移除报名者 | 06-A4/A5 要求 | OpenAPI 无关闭帖、移除报名者、撤回申请端点 | P1-C 前补契约 |
| 8 | 驳回理由与修改重提 | 06-A10 要求 | `CommunityPost` 无驳回理由字段，无更新/重提端点 | P1-C 前补契约 |
| 9 | 申诉 | 06/08 要求被处置内容有申诉入口 | 无申诉端点；通知类型无申诉 | P1-C/D 前补契约 |
| 10 | 学校后台能力 | 10-A1..A5：编辑学校、校历维护、知识库上传、审核策略/敏感词配置 | OpenAPI admin 仅学校列表/新建、审核队列/处置、审计日志 | P1-D 前补契约 |
| 11 | 手机号/邮箱登录 | P0-02、`F-IDENTITY-01`、`CAP-IDENTITY` 要求登录/登出/令牌轮换 | OpenAPI 仅有设备注册/令牌/刷新/登出，**无手机号/邮箱登录端点**；`/auth/device/token` 请求含 `challenge` 但无获取 challenge 的端点 | **P1-A 开工前补契约**（见 P1-A 计划 §3） |
| 12 | 办事类问答 | 05-A4 要求返回可办服务/入口/材料 | `CAP-PORTAL` 为 post-mvp，无 `portal_*` 工具描述符 | MVP 内只能基于知识库回答，需确认降级口径 |
| 13 | 知识库引用 | 05-A3 要求文档名 + 页码/章节 | `KnowledgeChunk` 只有 `page`，无章节/锚点 | 可加法扩展 |
| 14 | 发布频率限制 | 06-A8：24h 默认 5 条 | 契约只有 429，无策略字段 | 可由服务端策略实现 |
| 15 | 隐私摘要 | 09-A1 首次使用展示隐私摘要、主动同意后才能绑定 | 有 `consents` 与 `CONSENT_REQUIRED`，无隐私摘要端点 | 可前端静态 + 版本号 |
| 16 | 学校搜索字段 | 01-A1：按名称、城市、域名搜索 | OpenAPI `GET /schools` 仅有 `q` 参数 | P1-A 前补 `city`/`domain` 过滤或明确 `q` 语义 |

## 6. Step 1 中的契约一致性修正（已记录，待评审确认）

完整契约包并入时发现工具输出信封与 `tools/README.md` 约定不一致，做了最小修正：

1. `packages/contracts/tools/*/*.json`（10 个）：`outputSchema.required` 由 `["ok", "data"]` 改为 `["ok"]`（与 README「失败时 `ok=false`，`error={...}`」一致，避免失败时无法返回合法错误信封；成功时仍约定必须带 `data`）。
2. `academic_get_calendar.json`、`auth_get_status.json`：`outputSchema.properties` 补 `error` 对象定义（这两个工具声明了 `errorKinds` 却无法返回 `error`）。
3. `packages/contracts/tools/README.md`：返回信封示例去掉 schema 中不存在的 `meta` 字段，并说明 `required` 只强制 `ok`。
4. 新增 `packages/contracts/scripts/check_contract_refs.py` 作为契约漂移门禁（177 项检查通过），并在 `package.json` 的 `validate` 脚本与 CI 中接入。

> 以上不改变任何工具语义、错误码与业务流程；`validate_contracts.py` 20 项检查仍通过。

## 7. 工程缺口与后续待办

- ~~无 CI~~ → 已加 `.github/workflows/ci.yml`（contracts / desktop / python 矩阵 / sca-sbom）。
- ~~无测试~~ → 已加最小冒烟与契约测试（agent-runtime 2 项、campus-connector 3 项、control-plane 1 项）。
- CI 状态检查在首次 PR 跑通后，需追加为 `main` 保护的必需检查（`contracts`、`desktop`、`python (…)`、`sca-sbom`）。
- 无 `LICENSE` / `THIRD_PARTY_NOTICES.md` / `SBOM/` 归档：许可结论（ADR-0006：专有许可 / `LicenseRef-Proprietary`，`packages/contracts` 是否 Apache-2.0）待法务确认后再落文件；SBOM 已由 CI 生成 artifact。
- 本机无 Docker：`services/control-plane/docker-compose.yml` 未实跑；CI 的 control-plane 测试目前只测 `/healthz`（不依赖 DB）。
- 本机 Node 为 26（项目要求 22 LTS）：本地构建有引擎警告但通过；CI 固定 Node 22。
- 产品/法务待确认项见 §5 与 `HANDOVER.md` §7；其中 **§5 #11（登录端点与 challenge）** 是 P1-A 开工前必须解决的契约缺口。

## 8. 交接结论

- Step 0（远程仓库 + `main` 保护）完成（可见性经用户确认由私有改为 public）。
- Step 1（完整契约/文档/ADR/MVP 映射入仓、统一路径、补 CI、重新验证）完成。
- 未修改原型仓库，未引入 Mote/Eigent 代码或素材，未写入任何凭据。
- 下一步：评审并实施 [P1-A 详细计划](P1-A-PLAN.md)。
