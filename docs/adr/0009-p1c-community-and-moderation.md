# ADR-0009 P1-C 搭子广场、内容审核与管理台

- 状态：已接受
- 日期：2026-12-17
- 决策者：项目负责人（P1-C 启动拍板）
- 关联：ADR-0005（Next.js 仅管理台与 BFF）、产品 06-A1～A10、08-A1～A5、`packages/contracts/openapi/campus-buddy.v1.yaml` 0.3.0

## 背景

P1-A/P1-B 已完成账号、校园绑定、知识库与助手闭环。P1-C 要在不扩大 MVP 的前提下落地
`F-SOCIAL-01..04`、`F-CONTENT-01..04`、`F-NOTIFY-01`、`F-ADMIN-02`：同校发布搭子帖、先审后发、
敏感词机审与人工复审、举报与申诉、站内通知，以及管理台审核工作台。

原 OpenAPI 里搭子/审核端点只是占位（类型枚举为旧的 6 类、缺少时间/地点/人数/联系方式/学院字段，
缺少我的发布/申请、报名列表、关闭/移除、资料、举报回执、申诉、批量处置等）。按既有约束
“接口变更先改 contracts，漂移让 CI 失败”，需要先补契约并记录决策。

## 选项

1. **保持旧契约做最小补齐**：只实现占位端点，不能覆盖 06-A1～A10 / 08-A1～A5，需要后续多次破坏性变更。
2. **一次性全量对齐产品验收项**（采用）：扩展 `packages/contracts`（OpenAPI/IPC/能力目录/工具描述符），
   记录本 ADR，再按契约实现控制面、管理台与桌面端。
3. **先建独立社区服务**：超出 MVP 规模，增加部署与运维成本，不采用。

## 结论

### 1. 帖子模型与类型

- 帖子类型统一为产品五类：`study`（学习）/ `sport`（运动）/ `team`（组队）/ `activity`（活动）/ `help`（求助），
  同步 OpenAPI、IPC 校验、工具描述符与桌面端文案；不做失物招领、二手、活动报名、实时 IM、图片上传、跨校社交。
- 发布必填字段（06-A1）：`type`、`title`（2～60）、`body`（4～1000）、`startsAt`（活动时间）、
  `location`（地点或校区，1～80）、`capacity`（人数上限 1～100）、`contact`（联系方式 2～80）。
- 可选字段：`tags`（≤5×16）、`campusId`（取自学校 `campuses`，必须属于当前学校，可为空）、
  `contactPolicy`（`on_accept` 默认 / `public`）。
- 帖子返回补充：`acceptedCount`（已报名/已通过人数）、`applicationCount`（申请总数）、
  `myApplicationStatus`（none/pending/accepted/rejected/removed）、`rejectionReason`（仅作者，驳回理由）、
  `appealStatus`（仅作者，最近一次申诉状态）、`campusId`、`contact`（按可见性省略）。
- 状态机：创建 → `pending_review`；人工通过 → `published`；驳回 → `rejected`（作者可修改重提回 `pending_review`）；
  下架/封禁 → `removed`（作者可申诉，申诉通过恢复 `published`）；作者关闭 → `closed`（列表可见并标记已结束）。
  作者删除不做；列表只返回同校 `published`/`closed`。

### 2. 学校租户上下文

- 社区接口统一要求请求头 `X-School-Id`（学校 UUID），服务端校验学校存在并按 `schoolId` 强制过滤；
  缺失返回 400、学校不存在返回 404。非作者访问非公开状态或跨校资源一律返回 404，避免泄露存在性。
- 说明：MVP 以客户端所选学校作为租户上下文（与桌面端本地选择的学校一致）；
  真正的“校园身份成员校验”依赖后续学校策略决定是否要求有效绑定，本切片不强制绑定即可浏览/发帖。

### 3. 先审后发与机审（F-CONTENT-01/02，06-A10，08-A3）

- 所有新帖与修改重提固定进入 `pending_review`，**不自动发布**；同时写入 `moderation_item`（targetType=post），
  进入人工审核队列。高风险或命中规则的队列项按风险分优先展示。
- 机审规则对标题、正文、标签、联系方式全部运行，计算结果可解释：
  - 敏感词词库（内置最小词库 + 可配置追加）：命中记录 `sensitive_word:<词>`，按词条严重级别累计风险；
  - 正则：手机号 `pii.phone`、学号 `pii.student_id`、身份证 `pii.id_card`（记录字段与规则名，不记录明文取值）；
  - 风险分 `riskScore` 归一化到 0..1；`matchedRules` 返回给管理台用于复核解释，
    不向用户回传命中词库细节（驳回只展示管理员给出的理由）。
- 自动打码：标题/正文/标签中命中手机号、学号、身份证的片段替换为 `[已打码:规则名]` 后再落库与展示；
  联系电话是结构化字段，`contact` 整段为手机号/微信号/QQ 号时视为合法联系方式不打码，
  但 `contact` 中出现敏感词、学号或身份证号仍命中规则并按同一策略打码/标记高风险。
- 管理员处置（F-CONTENT-04，08-A1/A4/A5）：
  - `approve` 通过并发布（通知作者 `post_approved`）；`reject` 驳回，理由必填，作者可见并可修改重提；
  - `takedown` 下架（作者可申诉）；`ban` 下架并封禁作者（封禁账号不能再发帖/申请/举报）；
  - 支持批量处置（最多 50 条，逐条返回成功项与失败原因）；
  - 所有处置写 `audit_log`（操作人、时间、动作、对象、理由/备注、命中规则摘要），**不落正文全文与联系方式**。
- 举报（F-CONTENT-03，08-A2）：每条帖子、作者资料与申请提供举报入口；必填原因（spam/abuse/fraud/privacy/
  inappropriate/other），可补充说明；不能举报自己；同校目标才可举报；同一举报人对同一目标已有 open/accepted
  举报返回 409；单账号 24 小时举报超过默认 20 次返回 429。举报写入 `report` 并同步生成
  `moderation_item`（targetType=report，风险分由原因权重与同目标重复举报数计算），进入审核队列；
  处置结果写 `report.resolution` 并通知举报人 `report_decided`。
- 申诉（08-A4）：仅作者可对 `rejected`/`removed` 帖子提交一次待处理申诉；管理台 `GET /admin/appeals` 查看，
  `accept` 恢复发布并通知作者，`reject` 维持原处置；写审计并通知 `appeal_decided`。
- 发布频率（06-A8）：同一账号 24 小时内创建帖子超过默认 5 条返回 429（`Retry-After`、`details` 给出限额）。

### 4. 联系方式可见性（06-A9）

- `contact` 不进入 `body`，列表/详情默认省略；仅以下三类查看者可见：
  帖子作者本人；`contactPolicy=public` 时的同校登录用户；报名申请状态为 `accepted` 的申请人。
- 作者可随时通过 `PATCH /community/posts/{id}/contact-policy` 在 `on_accept` 与 `public` 间切换，无需重新审核；
  已发布帖子的正文等内容不可直接编辑（需重提审核），联系方式字段随内容修改一并重审。
- 管理台快照包含 `contact` 供人工复核，审计日志与通知不包含联系方式。

### 5. 报名与名额（06-A3～A6）

- 仅同校 `published` 帖子可申请；不可申请自己的帖子；同一用户对同一帖子只允许一条申请（不可重复申请，409）；
  已接受人数达到 `capacity` 或帖子关闭/下架时返回 409。
- 仅帖子作者可查看报名列表、同意/拒绝（仅 `pending` 可决定，同意时校验名额）与移除报名者（`pending`/`accepted`
  → `removed`，重复移除幂等 204）；作者可关闭 `published` 帖子（`closed`），待处理申请自动拒绝，
  已通过/待处理者收到站内通知。
- 「我的申请」返回申请状态、备注与关联帖子摘要（含可见联系方式规则）。

### 6. 展示资料与匿名昵称（拍板 ③）

- 首次访问 `/community/me/profile` 自动生成匿名昵称「同学-XXXX」（4 位大写随机字母数字），
  用户可修改昵称（2～16）与自填学院（≤40，空字符串清空）；任何接口不展示学号或邮箱。
- 帖子作者与 `/community/users/{id}` 仅展示昵称与学院；桌面端可从帖子详情查看作者资料与举报入口。

### 7. 通知（F-NOTIFY-01）

- 站内通知类型：`application_created`（通知作者）、`application_decided`、`application_removed`、
  `post_approved`、`post_rejected`、`post_takedown`、`post_closed`、`report_decided`、`appeal_decided`。
- 提供列表（unreadOnly、cursor、limit、未读数）、单条已读与全部已读；通知正文不包含联系方式与敏感正文，
  `link` 仅包含站内相对路径（如 `/community/posts/{id}`），由桌面端映射到本地页面。

### 8. 管理认证与管理台（拍板 ②）

- 控制面新增 `CAMPUS_CP_ADMIN_TOKEN` 配置：仅在 `local/dev/test` 环境启用，管理端接口校验
  `Authorization: Bearer <token>`（常量时间比较）；生产环境未配置令牌时管理端接口返回 503，避免匿名/弱口令暴露。
  MVP 以单一平台管理员令牌闭环审核工作台；角色模型（school_admin/platform_admin）与双人复核留待后续切片。
- 新增 `apps/console`（Next.js App Router，遵循 ADR-0005 仅做管理台与 BFF）：
  - 页面：登录（录入管理员令牌）、审核队列（按学校/目标类型/帖子类型/状态/最低风险/时间筛选、批量处置、
    单条处置）、举报处置（在队列中以 targetType=report 展示举报详情并受理/驳回/下架/封禁）、申诉处置；
  - BFF Route Handler 在服务端注入 `Authorization` 并调用控制面 Admin API；管理员令牌保存在 httpOnly、
    SameSite=Strict Cookie 中，浏览器端 JS 不可读；不直连数据库、不保存正文；
  - 仅使用 MIT/Apache-2.0/BSD 等许可依赖，接受许可门禁与 CI 构建检查。

### 9. 数据模型与迁移

- 新增表（Alembic `0003_p1c_community_moderation`）：`community_user_profile`、`community_post`、
  `post_application`、`community_report`、`community_appeal`、`notification`、`moderation_item`、`audit_log`；
  `app_user` 增加 `banned_at` 字段（封禁）。
- 不新增第三方 Python/Node 运行时依赖（控制面沿用 SQLModel/FastAPI；管理台仅 Next.js/React/TypeScript）。

### 10. 明确不做（不扩大 MVP）

- 不做失物招领、二手交易、活动报名系统、实时 IM/私聊、图片/文件上传、跨校社交、作者删除帖子、
  评论/点赞、复杂信用体系；不做管理台学校/profile 编辑与审计全文检索界面（F-ADMIN-01/03 留给 P1-D）。

## 影响

- 契约：OpenAPI 升至 0.3.0；`ipc/channels.yaml` 新增 20 个社区/通知通道；
  `capabilities.yaml` 的 CAP-SOCIAL / CAP-CONTENT / CAP-NOTIFY / CAP-ADMIN 引用同步；
  `tools/app/community_*.json` 枚举与字段同步。任何端实现漂移都会被 CI 契约校验拦截。
- 控制面：新增 community、moderation、notifications 领域与 admin 路由；测试覆盖 06-A1～A10、08-A1～A5。
- 桌面端：新增「广场」「通知」标签页（我的发布/申请、报名管理、举报、申诉、资料设置），mock 与 real 双后端。
- CI：新增 console 构建与许可门禁检查；集成测试补充社区/审核链路。

## 验证

- `uv run --offline --no-project --with pyyaml --with jsonschema --with openapi-spec-validator python scripts/validate_contracts.py`
- `uv run --offline --no-project --with pyyaml python scripts/check_contract_refs.py`
- 控制面 pytest（契约漂移 + 社区/审核/通知/管理/迁移）；桌面端 typecheck/vitest/integration；
  管理台 `npm run build` 与 npm 许可门禁。
