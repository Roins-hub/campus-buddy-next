# P1-D 隐私中心与管理台 · 计划与验收对照

> 目标：在不扩大 MVP 的前提下落地 `F-PRIVACY-01..03`、`F-ADMIN-01`、`F-ADMIN-03`：
> 桌面端隐私中心（用途同意/撤回、数据导出下载、删除账号与本地立即清除、绑定前隐私摘要主动同意门禁），
> 管理台学校/profile 管理（列表/新建/编辑/停用启用/profile 版本可见）、审计日志检索与脱敏 CSV 导出。
> 依据：产品 `09-A1～A5`（可自动化部分：A1/A3/A5）、`10-A1/A5`；架构决策见
> [ADR-0010](../adr/0010-p1d-privacy-and-admin.md)；契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.4.0）。

## 1. 启动拍板（4 项，全部采用推荐项）

| # | 决策 |
| --- | --- |
| ① | 全量 P1-D：管理台补全（学校/profile 管理与停用、审计检索与导出）+ 隐私中心（桌面端同意/导出/删除 + 控制面导出下载与删除工单/清理）；不做 F-ADMIN-02、不扩大到失物/二手/活动/创作/P1-E |
| ② | 账号删除：立即撤销全部会话/设备、本地清除；云端立即匿名化（昵称改「已注销用户」、清空学院与联系方式、删除待审/驳回帖、关闭已发布帖、删除个人申请/通知/举报/资料），记录 `deletion_scheduled_at=+30 天`；提供清理 CLI（到期硬删残留，`python -m app.privacy_purge`）；账号之后不可登录 |
| ③ | 数据导出：`POST /privacy/export` 同步生成 JSON 工单并可直接下载（`GET /privacy/export/{id}/download`）；内容含账号、设备、同意、绑定、资料、帖子、申请、通知、举报（不含密码/令牌/他人信息）；桌面端一键导出保存到本机文件 |
| ④ | 管理台认证沿用单一平台令牌 `CAMPUS_CP_ADMIN_TOKEN`（仅 local/dev/test）；新增学校列表/新建/编辑（名称、简称、城市、域名、校区、状态、策略、能力列表/profile 版本可见）、停用/启用、审计检索（按操作人/动作/学校/时间 + CSV 导出）；写操作写审计；角色/双人复核不实现 |

## 2. 范围边界

- **做**：OpenAPI 0.4.0 + IPC 隐私通道 + 能力目录；控制面 privacy 领域（导出工单/下载/过期 410/频率限制、
  删除立即匿名化与不可登录、删除工单、清理 CLI）、admin 学校列表/新建/编辑（校区/策略/profile 能力与版本）/
  停用启用、审计按 actorType/actorId/action/schoolId/from/to 检索与 CSV 导出；管理台「学校管理」「审计日志」
  页签 + BFF 白名单与 CSV 透传；桌面端隐私中心（同意/撤回、一键导出保存、删除二次确认与本地清理、30 天说明）、
  绑定前隐私摘要主动同意门禁、mock/real 双后端；迁移 0004；真实集成测试与文档。
- **不做**：管理台角色模型与双人复核、F-ADMIN-02 审核工作台（P1-C 已有）、异步导出队列/对象存储、
  导出邮件发送、失物招领/二手/活动报名/创作/P1-E、原型仓库改动、引入新运行时依赖。

## 3. 关键口径

- **导出**：`POST /privacy/export` → `201 { requestId, status:"ready", downloadUrl:"/privacy/export/{id}/download", expiresAt }`；
  `GET /privacy/export/{id}/download` → `200 PrivacyExportBundle`（非本人/不存在 404，过期 410）；单账号 24h 最多 10 次（429）。
- **删除**：`POST /privacy/delete {confirm:true, reason?}` → `202 { requestId, status:"processing", scheduledAt:+30d }`；
  账号 `status=deleted` 后 `get_auth_context`、设备换令牌、刷新令牌、邮箱登录均失败（401）；
  邮箱哈希清空允许原邮箱重新注册；社区昵称改「已注销用户」、学院置空；待审/驳回帖删除，已发布/已关闭帖关闭并清空联系方式，
  移除帖清空联系方式；删除本人申请/通知/举报；写删除工单与审计。
- **清理 CLI**：`python -m app.privacy_purge [--now ISO] [--dry-run]`，处理 `scheduled_at <= now` 且未完成工单，
  硬删残留并把工单置 `completed`、写系统审计 `privacy.purge`，可重复执行。
- **同意门禁**：用途 `privacy_summary`、策略版本 `2026-12-17`；绑定前未授权当前版本则引导同意后继续绑定；
  撤回后再次绑定需重新同意。
- **学校管理**：`GET/POST /admin/schools`、`PATCH /admin/schools/{id}`；返回 `AdminSchool`（含 profile 版本/能力/策略）；
  slug 重复 409；写审计 `school.create` / `school.update`；停用后学校租户上下文返回 403。
- **审计**：`AuditLog` 补 `schoolId`；列表新增 `actorType/actorId` 过滤；`GET /admin/audit-logs/export` 返回 UTF-8 BOM CSV 附件，
  最多 5000 条，不含正文全文/联系方式/凭据；管理台 BFF 透传 CSV 与 `Content-Disposition`。

## 4. 任务拆分与交付

### D0 契约与 ADR
- OpenAPI 升级 0.4.0：隐私导出同步 201 + 下载端点（410 Gone）、删除说明与响应、`PrivacyExportBundle` 等 schema；
  管理端 `AdminSchool`/`SchoolUpdate`/学校筛选、`PATCH /admin/schools/{id}`、审计 `actorType/actorId/schoolId` 与 CSV 导出；
- `ipc/channels.yaml` 新增 `campus:privacy:consents`、`campus:privacy:setConsent`，补充导出/删除响应字段；
- `capabilities.yaml` CAP-PRIVACY / CAP-ADMIN 引用与验收更新；新增 ADR-0010、本计划并更新 ADR 索引。

### D1 控制面（`services/control-plane`）
- `app/domains/privacy/`：`models.py`（`PrivacyExportRequest`、`PrivacyDeleteRequest`）、`service.py`（导出包构建/删除匿名化/清理）、
  `router.py`（导出、下载、删除）、`app/privacy_purge.py` CLI；`app_user.deleted_at`；迁移 `0004_p1d_privacy_admin`。
- `app/domains/admin/`：`router.py` + `schemas.py`，学校列表/新建/编辑（校验 slug/域名/校区/状态/策略/能力，写审计），
  审计过滤与 CSV 导出；复用 `community.service.write_audit` 与审计序列化（补充 `schoolId`）。
- 身份接口适配注销账号：`get_auth_context`、设备换令牌、刷新、邮箱登录拒绝 `status != active`；邮箱哈希清空后允许重注册。
- 测试：`test_privacy.py`、`test_admin_schools.py`，更新 `test_openapi_contract.py` 端点集合；ruff + pytest 全绿。

### D2 管理台（`apps/console`）
- 新增「学校管理」「审计日志」页签/页面：学校列表/搜索/状态筛选、新建/编辑表单（名称/简称/城市/域名/校区/状态/策略/
  profile 版本与能力列表）、停用/启用；审计按操作人类型/操作人/动作/学校/时间筛选与 CSV 下载（保留文件名）。
- BFF 白名单扩展：`GET/POST schools`、`PATCH schools/{uuid}`、`GET audit-logs`、`GET audit-logs/export`，CSV 流式透传。
- `npm run typecheck` / `npm run build` / npm 许可门禁通过；更新 README。

### D3 桌面端（`apps/desktop`）
- 共享层：`ipc-types.ts` 同意/导出/删除类型，`ipc-schemas.ts` zod 校验，`bridge.ts` / `preload/index.ts` 具名 API。
- 主进程：`ipc.ts` 新增同意/导出/删除处理器；`backend/types.ts`、`control-plane/client.ts`（real：consents、export+download 保存到
  `userData/exports/`、delete）与 `mock/mock-control-plane.ts`（mock 同等行为：本地 JSON 示例导出、删除清空内存与本地状态）；
  删除成功后本地清理：连接器登出、聊天重置、课表清理、设置清理、控制面会话/绑定清除。
- 渲染层：新增「隐私中心」（我的页内或独立页签）：隐私摘要（采集什么/存在哪/给谁看/怎么删）、用途同意列表与授权/撤回、
  一键导出显示保存路径、删除账号二次确认与删除工单/30 天说明；绑定前检查 `privacy_summary` 当前版本同意，
  未同意时引导先同意再自动继续绑定。
- 测试：ipc-schemas、ipc-handlers、control-plane-client、privacy-model 等新增用例；typecheck + vitest + build 全绿。

### D4 验收与收尾
- 真实集成：隐私导出下载内容与脱敏（不含密码/令牌/他人信息）、过期 410、删除后 401 不可登录且 UGC 匿名化/帖子关闭、
  清理 CLI 到期硬删；管理台学校新建/编辑/停用 + 审计检索/CSV 导出与权限校验；更新 `npm run test:integration`。
- CI：确认 `integration`/`console`/`sca-sbom` 覆盖新链路（如需补环境变量则更新 `ci.yml`）。
- 文档：根 README、`services/control-plane/README.md`、`.env.example`、`apps/console/README.md`、`apps/desktop/README.md`、
  `docs/handover/HANDOVER.md` 追加 §14。
- 全量校验：契约×3、控制面 ruff+pytest、桌面端/管理台 typecheck+test+build、许可门禁×5、管理台 BFF HTTP 验证；
  提交分支 `feat/p1-d-privacy-admin` → push → PR → CI 9/9 全绿 → merge main。
