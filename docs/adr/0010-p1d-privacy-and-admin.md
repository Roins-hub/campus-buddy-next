# ADR-0010 P1-D 隐私中心与管理台学校/审计

- 状态：已接受
- 日期：2026-12-17
- 决策者：项目负责人（P1-D 启动拍板）
- 关联：ADR-0005（Next.js 仅管理台与 BFF）、ADR-0009（P1-C 社区与审核）、产品 09-A1～A5、10-A1/A5、
  `packages/contracts/openapi/campus-buddy.v1.yaml` 0.4.0

## 背景

P1-A/B/C 已完成账号、绑定、知识库、助手、搭子广场与审核闭环。P1-D 要补齐
`F-PRIVACY-01..03`、`F-ADMIN-01`、`F-ADMIN-03`：桌面端隐私中心（用途同意/撤回、数据导出、账号删除与本机清理、
绑定前隐私摘要主动同意门禁），以及管理台学校/profile 管理与审计日志检索/导出。

原 OpenAPI 0.3.0 中 `/consents` 已实现，但 `POST /privacy/export`、`POST /privacy/delete`、
`GET/POST /admin/schools`、`GET /admin/audit-logs` 仅为占位（无导出下载、无学校更新、无操作人过滤与导出）。
按“接口变更先改 contracts，漂移让 CI 失败”的约束，先扩展契约与 IPC 通道，再按契约实现三端。

## 选项

1. **仅补后端占位**：不能满足 09-A1/A3 的桌面端闭环与 10-A1/A5 的学校编辑/审计检索，后续仍需破坏性变更。
2. **一次性对齐可自动化验收项**（采用）：OpenAPI 升至 0.4.0、IPC 新增同意通道、能力目录同步，写本 ADR 后实现。
3. **引入完整 IAM/工单系统**：超出 MVP，不采用。

## 结论

### 1. 数据导出（F-PRIVACY-02，09-A3）

- `POST /privacy/export` 同步生成导出工单与 JSON 导出包，返回 `201`：
  `PrivacyExportResponse { requestId, status: "ready", downloadUrl, expiresAt }`，
  其中 `downloadUrl=/privacy/export/{id}/download`（相对 `/v1`），`expiresAt=创建时间+24 小时`。
- `GET /privacy/export/{id}/download` 仅导出工单所属账号可下载；不存在或非本人返回 404（不泄露存在性），
  超过 `expiresAt` 返回 `410 GONE`。成功返回 `PrivacyExportBundle`（`formatVersion="1.0"`）。
- 导出内容严格限定为本人数据：账号摘要（userId/status/emailMasked/createdAt）、设备（不含公钥与令牌哈希）、
  同意记录、绑定、社区展示资料（昵称/学院）、本人发布的帖子、本人作为申请人的报名申请、本人通知、本人提交的举报。
  **不包含**密码、令牌、各类哈希、设备公钥、他人帖子/申请/通知/举报/资料。
- 每次生成写审计日志（`actorType=user`、`action=privacy.export`、`target=privacy_export:{id}`），
  单账号 24 小时内导出次数受限（默认 10 次，超出 429 并带 `Retry-After`），防止滥用。
- 桌面端「一键导出」调用控制面生成并下载 JSON，保存到本机 `userData/exports/privacy-export-<requestId>.json`，
  IPC 返回 `filePath`；mock 后端生成同等结构的示例 JSON 并写入同一目录。

### 2. 账号删除（F-PRIVACY-03，09-A3）

- `POST /privacy/delete {confirm: true, reason?}` 返回 `202`：`PrivacyDeleteResponse { requestId, status, scheduledAt }`；
  云端**立即**执行，`status="processing"` 表示已完成匿名化等待到期硬删，`scheduledAt=当前时间+30 天`。
- 立即执行动作（同一事务）：
  1. 该账号全部 `auth_session.revoked_at=now`、全部 `device.status="revoked"`、`device.revoked_at=now`；
  2. `app_user.status="deleted"`、`deleted_at=now`、`email_hash=null`、`email_masked=null`，并清空 `user_identity`；
  3. 匿名化社区资料：昵称改为「已注销用户」、学院置空；不删除资料行以保持历史帖子作者展示稳定；
  4. 本人帖子：`pending_review`/`rejected` 直接删除；`published`/`closed` 置为 `closed` 并清空联系方式
     （正文保留用于广场上下文，作者仅显示「已注销用户」）；`removed` 保留原状态但联系方式清空；
     关联待审 `moderation_item` 标记为 `rejected`（说明账号注销），关联 pending 申诉置为 `rejected`；
  5. 删除该用户作为申请人的全部报名申请、其通知、其提交的举报、其社区资料外的个人数据行；
     他人帖子下该用户的待审/已通过报名删除后释放名额；
  6. `privacy_delete_request` 工单记录 `request_id/user_id/status/scheduled_at/completed_at/reason`；
  7. 写审计日志（`actorType=user`、`action=privacy.delete`、`target=privacy_delete:{request_id}`）。
- 删除后 `app_user.status != "active"`：`get_auth_context` 立即 401，`/auth/device/token`、`/auth/refresh`、
  邮箱登录（`purpose=login` 匹配到已删除账号时返回 401，不重建账号）均不可用；已删除账号的邮箱哈希已清空，
  原邮箱可重新注册新账号。
- 到期硬删：`python -m app.privacy_purge [--now ISO时间] [--dry-run]` 扫描
  `privacy_delete_request.scheduled_at <= now` 且未完成的工单，硬删账号残留（用户行保留为墓碑：仅 id/status/deleted_at，
  或按外键约束清理可从属表）、设备/会话/资料/申请/通知/举报/工单明细，并置工单 `completed_at`、写审计
  （`actorType=system`、`action=privacy.purge`）。CLI 可重复执行（幂等），支持 `--dry-run` 预览。
- 桌面端二次确认后调用删除：成功后立即清理本机数据（连接器登出与本地会话清除、聊天记录重置、课表缓存清空、
  设置清理、云端绑定与会话清除、本地控制面令牌清除），回到未登录/未选择学校状态并展示删除工单与 30 天说明。

### 3. 用途同意与绑定前门禁（F-PRIVACY-01，09-A1）

- 复用既有 `GET /consents` 与 `POST /consents`（按 `purpose` + `policyVersion` 唯一，授权/撤回记录时间）；
  不新增控制面端点。IPC 新增 `campus:privacy:consents`（列出）与 `campus:privacy:setConsent`（授权/撤回）。
- 隐私摘要用途固定为 `purpose="privacy_summary"`、`policyVersion="2026-12-17"`（与桌面端常量一致），
  其他用途（如 `analytics_telemetry`、`cloud_orchestration`）可按同一机制扩展；撤回即时生效并保留历史记录行。
- 09-A1 门禁：桌面端绑定校园账号前检查当前账号是否已授权 `privacy_summary` 当前版本；
  未同意时绑定按钮引导到隐私中心/弹层展示隐私摘要（采集什么、存在哪、给谁看、怎么删）并需主动点击同意，
  同意后自动继续绑定；mock 与 real 后端行为一致。用户主动撤回后再次绑定同样需要重新同意。
- 隐私摘要文案固定口径：教务数据默认只存本机与短期缓存、服务端不落库（09-A2）；退出登录/删除账号后清除本机凭据（09-A5）。

### 4. 管理台学校与审计（F-ADMIN-01/03，10-A1/A5）

- 沿用单一平台管理员令牌 `CAMPUS_CP_ADMIN_TOKEN`（仅 local/dev/test 启用，常量时间比较，生产未配置返回 403）；
  角色模型与双人复核不在本切片实现。所有管理端写操作写审计日志，非管理员访问返回 401/403（10-A5）。
- 学校管理（`GET/POST /admin/schools`、`PATCH /admin/schools/{id}`）：
  - 列表返回 `AdminSchool`（在公开 `School` 字段上补充 `profileVersion`/`minClient`/`capabilities`/
    `signatureRequired`/`profilePublishedAt`/`createdAt`/`updatedAt`），支持 `q`/`city`/`status` 筛选与 cursor 分页；
  - 新建：`slug` 唯一（重复 409），可同时提供 `status`、`policy`、`campuses`、`domains` 与 profile 字段
    （`profileVersion` 默认 `0.1.0`、`minClient` 默认 `1.0.0`、`capabilities` 默认空、`signatureRequired` 默认 true）；
    写审计 `school.create`；
  - 编辑：局部更新名称、简称、城市（空串清空）、域名、校区（整体替换）、策略（校验已知字段后与现有策略合并）、
    状态（`draft/pilot/active/suspended`，停用/启用分别置 `suspended`/`active`）、profile 字段
    （`profileVersion` 变化时新增一条 profile 记录，否则更新最新一条）；写审计 `school.update`（detail 记录变更前后摘要）；
  - 停用后的学校在社区租户上下文（`get_school_context`）返回 403，客户端学校目录照常显示状态。
- 审计检索与导出（`GET /admin/audit-logs`、`GET /admin/audit-logs/export`）：
  - `AuditLog` 补充可选 `schoolId`（平台级操作为空）；
  - 列表支持 `schoolId`、`actorType(user/admin/system)`、`actorId`、`action`（精确匹配）、`from`/`to` 与 cursor 分页；
  - 导出返回 `text/csv; charset=utf-8` 附件（UTF-8 BOM 便于 Excel 打开），文件头
    `id,createdAt,schoolId,actorType,actorId,action,target,detail`，`detail` 为 JSON 摘要；
    沿用列表筛选，最多 5000 条，按时间倒序；审计本身不落正文全文、联系方式与凭据，导出不额外脱敏字段。
  - 管理台新增「学校管理」「审计日志」页签；BFF 代理扩展白名单（`GET/POST schools`、`PATCH schools/{uuid}`、
    `GET audit-logs`、`GET audit-logs/export`），CSV 以流式透传并保留 `Content-Disposition`。

### 5. 数据模型与迁移

- 新增表（Alembic `0004_p1d_privacy_admin`）：
  - `privacy_export_request`：`id, user_id, status, format_version, payload(JSON), created_at, expires_at`；
  - `privacy_delete_request`：`id, user_id, status, reason, scheduled_at, completed_at, created_at`；
  - `app_user` 增加 `deleted_at` 字段。
- 不新增第三方 Python/Node 运行时依赖（控制面沿用 SQLModel/FastAPI/标准库 csv；管理台与桌面端不新增依赖）。

### 6. 明确不做

- 不做管理台角色/双人复核、审计全文搜索引擎、学校 profile 签名签发与上传 UI、品牌图片管理；
- 不做跨设备导出包推送、异步导出队列/对象存储、邮件发送导出文件；
- 不扩大到失物招领/二手/活动报名/创作；不改原型仓库；不引入 GPL/AGPL/SSPL/RSALv2 许可依赖。

## 影响

- 契约：OpenAPI 升至 0.4.0（新增 `GET /privacy/export/{id}/download`、`PATCH /admin/schools/{id}`、
  `GET /admin/audit-logs/export` 与 `AdminSchool/SchoolUpdate/PrivacyExportBundle` 等 schema，
  扩展 `SchoolCreate/AuditLog/PrivacyExportResponse`）；`ipc/channels.yaml` 新增 `campus:privacy:consents`、
  `campus:privacy:setConsent` 并补充导出/删除响应字段；`capabilities.yaml` 的 CAP-PRIVACY/CAP-ADMIN 同步。
- 控制面：新增 `app/domains/privacy/`（模型/服务/路由 + `app/privacy_purge.py` CLI）、`app/domains/admin/`
  （学校管理、审计检索/导出路由）与迁移 0004；补齐测试。
- 管理台：新增学校管理、审计日志页签与 CSV 导出；桌面端：新增隐私中心、绑定前同意门禁与本地清理。

## 验证

- 契约三项校验（`validate_contracts.py`、`check_contract_refs.py`、`check_doc_links.py`）。
- 控制面 pytest（隐私导出/下载/过期/越权、删除立即匿名化与不可登录、清理 CLI、学校管理、审计筛选/CSV、迁移 0004）。
- 管理台 `npm run typecheck` / `npm run build`；桌面端 typecheck / vitest / build；
  真实集成测试覆盖隐私导出下载与脱敏、删除后 401 与 UGC 匿名化/关闭、学校新建/编辑/停用、审计检索/CSV 与权限校验。
