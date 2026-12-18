# P1-F 管理端角色、双人复核与审计检索增强 · 计划与验收对照

> 目标：补齐 `F-ADMIN-02` 管理端角色与双人复核、`F-ADMIN-03` 审计关键词检索：
> DB 管理员账号（platform_admin / school_admin）与会话令牌、按角色最小权限与学校范围隔离、
> 高风险操作（学校状态变更、桌面发布回滚）双人复核、审计 `q` 关键词模糊检索；
> `CAMPUS_CP_ADMIN_TOKEN` 收敛为 local/dev/test 破窗 platform_admin 保持既有测试/集成兼容。
> 架构决策见 [ADR-0013](../adr/0013-admin-roles-maker-checker.md)，契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.7.0）。

## 1. 范围与口径

- **管理员账号与会话**：`admin_user`（用户名唯一、PBKDF2-HMAC-SHA256 加盐密码、角色、绑定学校、状态）、
  `admin_session`（仅存令牌 sha256、过期与撤销）；`POST /admin/auth/login`、`GET /admin/auth/me`、`POST /admin/auth/logout`；
  `GET/POST /admin/admin-users`、`PATCH /admin/admin-users/{id}`（仅 platform_admin；不能停用自己；停用/改密撤销会话）；
  写审计 `admin.login`/`admin.user.create`/`admin.user.update`（不记录密码）。
- **角色范围**：platform_admin 全部；school_admin 仅本校：学校列表/编辑（不可改状态）、校历、知识库、审核策略、
  审核队列/举报/申诉、审计列表与 CSV 导出（缺省自动限定本校，显式别校 403）；发布管理、管理员账号、双人复核 403。
- **双人复核**：`admin_approval` + `POST/GET /admin/approvals`、`POST /admin/approvals/{id}/approve|reject`（仅 platform_admin）；
  动作 `school.status.change`（需 targetStatus）与 `release.desktop.rollback`；申请人不得复核自己（403）；
  同一动作+目标仅一条 pending（409）；通过即执行并双写审计（`admin.approval.approve` + `school.update`/`release.desktop.rollback`），
  驳回不执行；DB 会话直调 `PATCH /admin/schools/{id}` 改状态或 `POST /admin/desktop-releases/{id}/rollback` 返回
  409 `APPROVAL_REQUIRED`；破窗令牌直通。
- **审计检索增强**：`GET /admin/audit-logs` 与 `/export` 新增 `q`（≤80 字符，不区分大小写，模糊匹配 actor_id/action/target/detail JSON）。
- **管理台**：登录支持账号密码与破窗令牌；新增「双人复核」「管理员」页签（仅 platform_admin 可见）；
  「发布管理」仅 platform_admin 可见；顶栏展示角色/身份徽标；退出撤销服务端会话；审计页签新增关键词 `q`；
  高风险 409 提示到双人复核页签提交申请。
- **必要配套**：`python -m app.admin_bootstrap` 首次建号 CLI；配置 `CAMPUS_CP_ADMIN_SESSION_TTL_HOURS`；
  迁移 `0007_admin_roles_approvals`。
- **不做**：OAuth/OIDC/SSO、MFA、密码找回邮件、角色/学校在线变更、审批超时自动过期/通知、第三方依赖；
  桌面端无改动。

## 2. 任务拆分与交付

### F0 契约与 ADR
- OpenAPI 0.7.0：新增 `/admin/auth/login|me|logout`、`/admin/admin-users`（GET/POST）、`/admin/admin-users/{id}`（PATCH）、
  `/admin/approvals`（GET/POST）、`/admin/approvals/{id}/approve|reject` 与 13 个 schema；更新角色范围与双人复核描述；
  审计列表/导出新增 `q`；`error-codes.yaml` 新增 `APPROVAL_REQUIRED`（409）；
  `capabilities.yaml` CAP-ADMIN/CAP-RELEASE 同步；`test_openapi_contract.py` 预期端点集更新；
  新增 ADR-0013、本计划与 ADR 索引；契约校验通过。

### F1 控制面
- 模型 `AdminUser/AdminSession/AdminApproval` + 迁移 `0007_admin_roles_approvals`；
- `security.py` 新增 `hash_password/verify_password`；`deps.py` 扩展 `AdminContext`、会话/破窗认证与范围 helper；
- `app/domains/admin/` 新增 `auth.py`（login/me/logout）、`users.py`（管理员账号）、`approvals.py`（双人复核与执行）；
- 既有管理端路由接入角色范围与高风险拦截（admin/router、calendar、knowledge、policy、community/admin_router、release/admin_router）；
- 审计 `q` 关键词检索（列表与 CSV）；`app/admin_bootstrap.py`；配置项。

### F1-T 控制面测试
- 新增 `test_admin_roles.py`、`test_admin_approvals.py`；`test_admin_schools.py` 补充 `q` 检索/CSV 用例；
  ruff + pytest 全绿。

### F2 管理台
- `/api/session` 支持 `{username,password}` 与 `{token}`；DELETE 时调用控制面撤销会话；BFF 白名单扩展；
- 新增 `ApprovalsPanel.tsx`、`AdminUsersPanel.tsx`；`ConsoleClient` 读取 `/admin/auth/me` 按角色展示页签与身份；
  `LoginForm` 双模式；`AuditPanel` 关键词 `q`；`SchoolsPanel`/`ReleasePanel` 兼容高风险 409 提示；
- typecheck/build/许可门禁；真实控制面 + `next start` BFF HTTP 验证。

### F3 真实集成
- 新增 `apps/desktop/tests/integration-admin-roles.test.ts`（加入 `test:integration`）：管理员建档/登录/me、
  school_admin 范围与 403、平台会话高风险 409、双人复核创建/自审 403/他人通过执行与审计、驳回流程、
  发布回滚复核、审计 q 与 CSV、退出登录撤销会话、停用账号；真实端到端通过。

### F4 验收收尾
- 文档：根 README、控制面/管理台 README、`.env.example`、HANDOVER §17；
  全量校验；分支 `feat/p1-f-admin-roles-approvals` → PR → CI 9/9 全绿 → merge main。
