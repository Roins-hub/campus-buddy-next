# P1-C 搭子与审核 · 计划与验收对照

> 目标：在不扩大 MVP 的前提下落地 `F-SOCIAL-01..04`、`F-CONTENT-01..04`、`F-NOTIFY-01`、`F-ADMIN-02`：
> 同校发布搭子帖 → 先审后发 → 敏感词机审与人工复审 → 浏览/筛选 → 申请/同意/移除/关闭 → 站内通知 → 举报/申诉/审计闭环。
> 依据：产品 `06-A1～A10`、`08-A1～A5`；架构决策见 [ADR-0009](../adr/0009-p1c-community-and-moderation.md)；契约见
> `packages/contracts/openapi/campus-buddy.v1.yaml`（0.3.0）。

## 1. 启动拍板（4 项，全部采用推荐项）

| # | 决策 |
| --- | --- |
| ① | 先扩展 `packages/contracts` 补齐缺口，写 ADR-0009，按产品 06-A1～A10、08-A1～A5 全量落地 |
| ② | F-ADMIN-02 = 控制面 Admin API + 新增轻量 Next.js 管理台 `apps/console`（审核队列筛选/批量处置 + 举报/申诉处置），新增 CI `console` job 与许可门禁 |
| ③ | 发起人展示匿名昵称（自动生成「同学-A1B2」）+「我的」自填学院（可空）；发帖可填联系方式，默认仅报名通过后双方可见，可选公开并可随时改回仅报名后可见 |
| ④ | 帖子类型枚举改为产品五类 `study/sport/team/activity/help`，同步 OpenAPI、IPC 校验、工具描述符、能力目录与桌面端文案 |

## 2. 范围边界

- **做**：搭子帖发布/编辑重提/详情、同校列表（类型/时间/校区/关键词/分页）、报名与名额、作者决定/移除/关闭、
  我的发布/申请/举报、展示资料、先审后发与机审（敏感词/PII 正则/自动打码/可解释规则）、人工审核队列
  （通过/驳回/下架/封禁/批量）、举报防重复与回执、被处置内容申诉、站内通知（未读/单条已读/全部已读）、审计日志、
  管理台（登录/队列/举报/申诉）、发布 24 小时配额。
- **不做**：失物招领、二手交易、活动报名系统、实时 IM/私聊、图片/文件上传、跨校社交、作者删除帖子、申请撤回、
  评论/点赞、管理端学校/profile 管理与审计检索界面（F-ADMIN-01/03 留给 P1-D）、隐私导出/删除（P1-D）。
- **默认机审假设**（已在 ADR-0009 明确）：所有新帖与重提固定 `pending_review` 仅作者可见，**不自动发布**；
  机审扫描标题/正文/标签/联系方式，命中记录 `matched_rules` 与 `risk_score`；标题/正文/标签中手机号/学号/身份证
  自动打码为 `[已打码:规则名]`；联系方式字段允许整段手机号（不视为违规），但学号/身份证/敏感词仍命中；
  管理员驳回必填理由并可展示给作者；高风险项在审核队列按风险分优先。

## 3. 任务拆分与交付

### C0 契约与 ADR
- `openapi/campus-buddy.v1.yaml` 升至 0.3.0：
  - 帖子模型补 `startsAt/location/campusId/capacity/acceptedCount/applicationCount/contact/contactPolicy/rejectionReason/appealStatus`，
    作者补 `college`，类型改五类；新增 `X-School-Id` 租户上下文参数（`SchoolContext`）。
  - 新增端点：`GET /community/posts/mine`、`PATCH /community/posts/{id}`、`PATCH .../contact-policy`、
    `POST .../close`、`POST .../appeal`、`GET .../applications`、`DELETE .../applications/{applicationId}`、
    `GET /community/applications/mine`、`GET /community/reports/mine`、`GET/PATCH /community/me/profile`、
    `GET /community/users/{id}`、`POST /notifications/read-all`、
    `POST /admin/moderation/batch-decision`、`GET /admin/appeals`、`POST /admin/appeals/{id}/decision`。
  - 扩展 `GET /admin/moderation/queue` 筛选（`targetType`/`type`/`from`/`to`）与 `ModerationItem` 快照/处置字段。
- `ipc/channels.yaml` 新增/更新 20 个通道并同步响应 schema；`capabilities.yaml` 同步 CAP-SOCIAL / CAP-CONTENT /
  CAP-NOTIFY / CAP-ADMIN 的 OpenAPI/IPC 引用与验收；`tools/app/community_*.json` 同步五类枚举与新增字段。
- 新增 `docs/adr/0009-p1c-community-and-moderation.md` 并更新 ADR 索引。

### C1 控制面（`services/control-plane`）
- 新领域 `app/domains/community/`：`models.py`（8 张新表 + `app_user.banned_at`）、`moderation.py`（纯函数机审）、
  `schemas.py`（camelCase 契约模型）、`service.py`（可见性/分页/机审落库/通知/审计/处置/申诉）、`router.py`（社区）、
  `notify_router.py`（通知）、`admin_router.py`（管理端）。
- `deps.py` 新增 `get_school_context`（`X-School-Id`）与 `get_admin_context`（`CAMPUS_CP_ADMIN_TOKEN`，仅
  local/dev/test）。`config.py` 新增管理令牌、时区、发布/举报限额与追加敏感词配置。
- Alembic `0003_p1c_community_moderation`（新表 + 索引 + `banned_at`，支持 downgrade）。
- 测试：新增 `test_community.py`、`test_moderation.py`、`test_notifications.py`，更新契约漂移测试；共 54 项通过。

### C2 管理台（`apps/console`）
- Next.js 16 App Router + TypeScript（无额外 UI 依赖）；登录页、审核工作台（审核队列 / 举报处置 / 申诉处置）。
- BFF：`POST/DELETE /api/session` 校验令牌后写 `httpOnly + SameSite=Strict` Cookie；`/api/admin/[...path]`
  白名单代理 Admin API（服务端注入 Authorization 与 Idempotency-Key），浏览器不可读令牌。
- CI 新增 `console` job（`npm ci`、`typecheck`、`build`）；`sca-sbom` 增加 console npm 许可门禁。
- 许可：Next.js 可选依赖 sharp/libvips 的 `LGPL-3.0-or-later` 列入 `license_policy.json` 的 `review`（管理台不使用
  `next/image`，运行时不加载，需法务确认）。

### C3 桌面端（`apps/desktop`）
- 共享层：`ipc-types.ts` 社区/通知类型；`ipc-schemas.ts` zod 校验（五类枚举、必填、长度、UUID、原因枚举）；
  `bridge.ts` / `preload/index.ts` 具名 API 扩展。
- 主进程：`ipc.ts` 新增 20 个通道处理器（按当前学校注入 `X-School-Id` 上下文）；`backend/types.ts` 扩展
  `ControlPlaneBackend`；`control-plane/client.ts` 实现全部 real 方法（`X-School-Id` + `Idempotency-Key`）；
  新增 `mock/mock-community.ts`（内存数据 + 模拟机审）并接入 `MockControlPlane`。
- 渲染层：`community-model.ts`（文案/表单校验/报名按钮状态/通知 link 解析纯函数）；`CommunityPage.tsx`
  （广场筛选与卡片、我的发布/申请/举报、资料编辑）、`community/PostForm.tsx`（发布/修改重提）、
  `community/PostDetail.tsx`（详情/作者资料/报名/报名管理/移除/关闭/可见性/申诉/举报）、`NotificationsPage.tsx`
  （列表/已读/全部已读/点击定位帖子）；`App.tsx` 新增「广场」「通知」页签、未读徽标、跨页定位、切校 remount 清空上下文。
- 测试：`community-model.test.ts`、`community-client.test.ts`、IPC zod/处理器与 mock 社区流程测试；共 58 项通过。

### C4 验收与 CI
- `tests/integration-community.test.ts` 真实控制面 + 两个桌面真实客户端 + 管理端 HTTP，覆盖 06-A1～A10、08-A1～A5
  可自动化部分；`npm run test:integration` 同时运行三端闭环、助手闭环与广场/审核集成（本地 3/3 通过）。
- CI：`integration` 注入 `CAMPUS_CP_ADMIN_TOKEN` / `CAMPUS_INTEGRATION_ADMIN_TOKEN`；新增 `console` job；
  `sca-sbom` 增加 console 许可门禁。
- 文档：根 README、`services/control-plane/README.md`、`.env.example`、`apps/desktop/README.md`、
  `apps/console/README.md`、HANDOVER §13、本计划。

## 4. 验收对照

### 4.1 搭子广场（06-A1～A10）

| 编号 | 验收项 | 实现/验证 |
| --- | --- | --- |
| 06-A1 | 发布字段（五类/标题/说明/时间/地点或校区/人数上限/联系方式可见性），必填缺失不可提交 | 契约 `CommunityPostCreate` + 控制面 Pydantic 校验 + 桌面 `validatePostForm`；`test_community.py::test_create_post_validation_visibility_and_school_isolation`、`community-model.test.ts` |
| 06-A2 | 列表按类型/时间（今天/本周/全部）/校区/关键词筛选，结果即时更新 | `GET /community/posts`（`type/time/campusId/q/cursor/limit`）；桌面筛选变更即刷新；`test_list_filters_time_campus_keyword_and_pagination`、`ipc-handlers.test.ts` |
| 06-A3 | 详情展示发起人昵称与学院（不展示学号）、已报名人数、剩余名额、报名按钮状态 | `CommunityPost` + `applyState()`；`test_publish_contact_visibility_and_application_capacity`、`community-model.test.ts` |
| 06-A4 | 报名成功后发起人可见报名列表；名额满按钮变「已满」并禁止新报名 | `GET .../applications`、`decision` 名额校验、`remainingSlots`/`applyState`；控制面与真实集成测试均覆盖 |
| 06-A5 | 发起人可移除报名者、关闭帖子；关闭后列表标记「已结束」，不可再报名 | `DELETE .../applications/{id}`、`POST .../close`、`status=closed` 保留列表展示；`test_remove_applicant_close_post_and_notifications`、真实集成 |
| 06-A6 | 报名者可在「我的」查看报名的帖子与状态；被移除时收到站内通知 | `GET /community/applications/mine` + `application_removed` 通知；桌面「我的申请」；控制面/真实集成 |
| 06-A7 | 按学校隔离；切换学校后不出现其他学校帖子 | `X-School-Id` 强制过滤 + 跨校 404；桌面切校 remount + mock 按学校隔离；`test_create_post_...school_isolation`、`ipc-handlers.test.ts`、`test_moderation.py` |
| 06-A8 | 同一账号 24 小时发布超过默认 5 条提示稍后再发 | `CAMPUS_CP_POST_DAILY_LIMIT` → 429 `RATE_LIMITED_API` + `Retry-After` + `details`；`test_post_daily_rate_limit`、真实集成第 12 步 |
| 06-A9 | 默认不展示手机号；选择公开才在详情展示，并可随时改回仅报名后可见 | 可见性规则（作者/公开/报名通过）+ `PATCH .../contact-policy`；`test_contact_policy_can_toggle_public_and_back`、真实集成 |
| 06-A10 | 先审后发：新帖「审核中」仅本人可见；驳回给出理由并可修改重提 | 固定 `pending_review`、仅作者可见、`rejectionReason`、`PATCH /community/posts/{id}` 重提并重新机审；`test_rejected_post_resubmit_and_appeal_flows`、真实集成 |

### 4.2 内容安全与管理台（08-A1～A5）

| 编号 | 验收项 | 实现/验证 |
| --- | --- | --- |
| 08-A1 | 审核队列按学校/类型/时间筛选；支持通过、驳回（必填理由）、下架；批量处置 | `GET /admin/moderation/queue`（schoolId/targetType/type/status/minRisk/from/to）+ 单条/批量 decision + 管理台；`test_moderation_queue_filters_and_ordering`、`test_batch_decision_audit_and_ban` |
| 08-A2 | 举报入口在每条帖子与用户主页；需选原因；处理结果回执举报人 | 帖子详情举报帖子/举报作者 + 原因/补充；`report_decided` 通知 + `report.resolution` + 我的举报；`test_report_validation_and_repeat_scoring`、真实集成 |
| 08-A3 | 命中敏感词或含学号/身份证/手机号被拦截或自动打码并进入人工复核 | `moderation.py`：敏感词/手机号/学号/身份证正则，正文类自动打码，`matched_rules` 可解释，全部进入人工队列；`test_machine_moderation_masks_pii_and_explains_rules`、真实集成 |
| 08-A4 | 被处置内容在用户侧有明确状态与申诉入口 | 状态 `rejected/removed` + 驳回理由 + 作者申诉表单 + 管理台申诉处置 + `appeal_decided`；`test_rejected_post_resubmit_and_appeal_flows`、真实集成 |
| 08-A5 | 所有审核与举报操作留痕（操作人/时间/理由），可导出 | `audit_log`（actor/action/target/detail/createdAt），不含正文全文与联系方式；`GET /admin/audit-logs`；`test_batch_decision_audit_and_ban`、真实集成（审计导出/完整检索界面在 P1-D 补齐） |

### 4.3 能力与通知
- `F-SOCIAL-01..04`：发帖/列表/详情、申请/同意/拒绝、我的发布/申请均已完成。
- `F-CONTENT-01..04`：机审、先审后发队列与批量、举报防刷、处置/封禁/申诉/审计均已完成。
- `F-NOTIFY-01`：申请/审核/下架/关闭/移除/举报/申诉通知 + 未读数 + 单条/全部已读 + 点击定位。
- `F-ADMIN-02`：管理台审核队列筛选/批量处置、举报处置、申诉处置（`apps/console`）。

## 5. 验证基线（2026-12-17）

- 契约：`validate_contracts.py` 21 checks；`check_contract_refs.py` 227 checks；`check_doc_links.py` 通过。
- 控制面：`ruff check .` 通过；`pytest -q` **54 passed**（含契约漂移、迁移 upgrade/downgrade、社区/审核/通知/管理端）。
- 桌面端：`npm run typecheck`、`npm run build` 通过；`npm test` **58 passed | 2 skipped**；三端真实集成 3/3 通过。
- 管理台：`npm run typecheck`、`npm run build` 通过；`node scripts/check_npm_licenses.mjs apps/console` 通过（72 依赖，15 项 review）。
- 许可：三个 Python 项目许可门禁通过；桌面端与 console npm 许可门禁通过（`LGPL-3.0-or-later` 已加 review 说明，待法务确认）。

## 6. 已知边界与后续

- 管理员认证为 MVP 单一平台令牌（`CAMPUS_CP_ADMIN_TOKEN` 仅 local/dev/test），角色（school_admin/platform_admin）与
  双人复核留待后续；生产部署前必须补齐正式管理员身份与 HTTPS。
- 校园身份成员校验：MVP 以 `X-School-Id` 作为租户上下文，不强制社区发帖/浏览前必须完成校园绑定；
  是否要求绑定由试点学校策略决定，后续切片可加学校策略开关。
- 机审词库为内置最小词库 + 环境变量追加；更完整词库/模型审核与申诉 SLA 属运营配置，后续接入。
- 管理台暂无学校/profile 管理（`GET/POST /admin/schools` 契约保留未实现，F-ADMIN-01）与审计全文检索界面（F-ADMIN-03），
  与隐私导出/删除、知识库后台上传一并归入 P1-D。
- `Idempotency-Key` 仍仅校验格式（与既有切片一致），未做重放缓存；重复提交由唯一约束与冲突处理兜底。
