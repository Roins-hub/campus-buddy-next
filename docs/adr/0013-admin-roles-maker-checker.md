# ADR-0013 管理端角色（platform_admin/school_admin）、双人复核与审计关键词检索

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（P1-F 管理端角色与双人复核拍板）
- 关联：ADR-0009（社区与审核）、ADR-0010（隐私与管理台）、ADR-0012（发布硬化）、
  `docs/handover/HANDOVER.md` §6、`packages/contracts/openapi/campus-buddy.v1.yaml` 0.7.0

## 背景

P1-C 至 P1-E 的管理端统一使用单个 `CAMPUS_CP_ADMIN_TOKEN` 破窗令牌（仅 local/dev/test 可用），
没有管理员账号、角色边界与高风险操作的双人复核；审计检索只能精确匹配操作人/动作/学校，缺少关键词全文检索。
产品要求（F-ADMIN-02 角色与双人复核、F-ADMIN-03 审计检索增强）补齐：

- 管理员按角色最小权限访问：`platform_admin` 全部权限，`school_admin` 仅本校数据；
- 高风险操作（停用/启用学校、回滚桌面发布）须由两名管理员先后确认，且复核人不得为申请人；
- 审计日志支持关键词 `q` 模糊检索（列表与 CSV 导出一致）；
- 现有 86 项控制面测试与既有集成使用 `CAMPUS_CP_ADMIN_TOKEN`，必须保持向后兼容。

## 选项

1. **DB 管理员账号 + 不透明会话令牌 + 保留破窗令牌（采用）**：
   - `admin_user`（用户名唯一、PBKDF2-HMAC-SHA256 加盐密码哈希、角色、绑定学校、状态）；
   - `admin_session`（仅存令牌 sha256、过期时间、撤销时间）；登录签发 32 字节随机 opaque 令牌；
   - `admin_approval`（申请人/复核人/状态/目标/原因）；
   - `CAMPUS_CP_ADMIN_TOKEN` 语义收敛为 local/dev/test 的 break-glass `platform_admin`（`authKind=token`），
     现有测试与集成直通不改。
   不引入第三方认证库（纯标准库 hashlib/hmac/secrets），离线可测，符合零新增依赖约束。
2. **引入 OAuth/OIDC 或第三方 IAM**：增加外部依赖与部署成本，MVP 阶段学校管理员数量有限，不采用。
3. **只用令牌前缀区分角色（如 `token:school:<id>`）**：无法禁用账号、改密码、留登录审计，不满足账号管理要求，不采用。

## 结论

### 1. 管理员账号与会话（契约 0.7.0）

- `POST /v1/admin/auth/login`：`{username, password}` → `{token, expiresAt, admin}`；用户名/密码错误统一 401，
  停用账号 403；写审计 `admin.login`；更新 `lastLoginAt`。密码使用 PBKDF2-HMAC-SHA256（120000 次迭代、16 字节随机盐），
  格式 `pbkdf2_sha256$<iterations>$<salt_b64>$<hash_b64>`；会话令牌 `secrets.token_urlsafe(32)`，服务端仅存 sha256 十六进制，
  默认有效期 `CAMPUS_CP_ADMIN_SESSION_TTL_HOURS=12`。
- `GET /v1/admin/auth/me`：返回 `{actorId, actorType, role, authKind, schoolId?, displayName?, username?}`；
  破窗令牌返回 `actorId="admin"`、`role=platform_admin`、`authKind=token`。
- `POST /v1/admin/auth/logout`：撤销当前会话（204）；破窗令牌无会话状态按成功处理。
- `GET/POST /v1/admin/admin-users`、`PATCH /v1/admin/admin-users/{id}`（仅 `platform_admin`）：
  列表（用户名升序 cursor/limit）、新建（用户名 3～32 位小写字母/数字/`._-`，密码 8～128 位；`school_admin` 必须绑定已存在学校，
  `platform_admin` 不可绑定学校；重复 409）、更新状态/密码/显示名（不能停用自己 409；停用或重置密码立即撤销该账号全部会话；
  角色与学校创建后不可修改）。写审计 `admin.user.create` / `admin.user.update`（仅记录变更字段名，不记录密码）。
- 破窗兼容：`get_admin_context` 依次尝试 `CAMPUS_CP_ADMIN_TOKEN`（仅 local/dev/test 且已配置有效）与 `admin_session` 哈希查找；
  当环境为 local/dev/test、未配置破窗令牌且数据库中尚无管理员账号时保留原 403「管理端未启用」语义，其余无效令牌返回 401。
- 初始引导：新增 `python -m app.admin_bootstrap`（读取 `--username/--password/--role/--school-slug/--display-name` 或环境变量
  `CAMPUS_CP_BOOTSTRAP_ADMIN_USERNAME/PASSWORD/ROLE/SCHOOL_SLUG`），已存在同名账号时只更新密码/启用（不覆盖角色与学校），用于生产首次建号。

### 2. 角色范围（最小权限）

- `AdminContext` 扩展 `role/auth_kind/school_id/display_name/username/session_id`；依赖 helper：
  `require_platform_admin`（school_admin 403）、`ensure_school_access`（跨校 403）、`resolve_school_scope`（列表/审计筛选强制本校，
  显式传别校 403）。
- `platform_admin`：全部管理端接口（含管理员账号与双人复核）。
- `school_admin`：仅本校数据
  - `GET /admin/schools` 仅返回绑定学校；`POST /admin/schools` 403；
  - `PATCH /admin/schools/{id}` 仅本校且不得变更 `status`（403）；
  - 校历 `GET/PUT /admin/schools/{id}/calendar`、知识库 `GET/POST/DELETE .../knowledge/docs`、
    审核策略 `GET/PUT .../moderation-policy` 仅本校（跨校 403）；
  - 审核队列/举报队列 `schoolId` 缺省自动限定本校、显式别校 403；审核项/申诉处置跨校 403（批量逐条返回 `FORBIDDEN` 错误项）；
  - 审计列表与 CSV 导出仅本校（`schoolId` 缺省自动限定本校、显式别校 403）；
  - 管理员账号、双人复核、桌面发布管理（含列表）全部 403。
- 破窗令牌与 `platform_admin` 行为一致，不受双人复核限制。

### 3. 双人复核（maker-checker）

- `admin_approval` 表：`id/action/target_id/school_id?/target_status?/reason/status/requested_by/requested_role/requested_at/decided_by?/
  decided_note?/decided_at?/executed_at?/created_at`。
- 动作（仅 `platform_admin` 可提交/复核；`school_admin` 403）：
  - `school.status.change`：修改学校状态；创建时必须提供 `targetStatus`（draft/pilot/active/suspended，且与当前状态不同）；
  - `release.desktop.rollback`：回滚桌面发布（置为 `revoked`）。
- 直接调用拦截（仅 DB 管理员会话 `authKind=session`）：
  - `PATCH /admin/schools/{id}` 变更 `status` → 409 `APPROVAL_REQUIRED`，`details={action:"school.status.change", targetId, targetStatus}`；
  - `POST /admin/desktop-releases/{id}/rollback` → 409 `APPROVAL_REQUIRED`，`details={action:"release.desktop.rollback", targetId}`；
  - 破窗令牌直通原接口（保持既有行为与测试）。
- 端点：
  - `POST /admin/approvals`：校验动作/目标存在/目标状态；同一 `action+targetId` 已有 `pending` 时 409；写审计 `admin.approval.request`；
  - `GET /admin/approvals`：`status`（pending/rejected/executed）、`action` 筛选，时间倒序 cursor/limit；
  - `POST /admin/approvals/{id}/approve`：申请人复核自己 403；非 pending 409；通过后立即执行原动作并写两份审计
    （`admin.approval.approve` + `school.update` 或 `release.desktop.rollback`，detail 带 `viaApproval`），置 `executed`、记录 `executedAt`；
  - `POST /admin/approvals/{id}/reject`：同样的自审/状态校验；置 `rejected` 不执行动作，写审计 `admin.approval.reject`。
- 审计不记录密码与敏感正文；审批原因/说明最长 300 字。

### 4. 审计关键词检索

- `GET /admin/audit-logs` 与 `GET /admin/audit-logs/export` 新增 `q`（≤80 字符）：不区分大小写，模糊匹配
  `actor_id`、`action`、`target` 与 `detail` JSON 文本；与既有筛选（学校/操作人/动作/时间）叠加，先做学校范围约束再做关键词过滤。
- 管理台审计页签新增关键词输入，列表与 CSV 导出沿用同一筛选。

### 5. 明确不做

- 不引入 OAuth/OIDC/SSO、多因素认证、密码找回邮件（由 platform_admin 重置密码）；
- 不支持角色/绑定学校在线变更（创建后不可改，需新建账号）；
- 不做审批超时自动过期/通知（保留 pending 直至处理或被新申请替换前人工驳回）；
- 不新增第三方依赖，不改校园只读与凭据边界。

## 影响

- 契约：OpenAPI 升至 0.7.0（新增 10 个管理端端点、13 个 schema、`APPROVAL_REQUIRED` 错误码与 `ApprovalRequired` 响应）；
  `capabilities.yaml` CAP-ADMIN/CAP-RELEASE 同步；控制台 BFF 白名单扩展。
- 控制面：`admin_user/admin_session/admin_approval` 三表与迁移 `0007_admin_roles_approvals`；`app/domains/admin/auth.py`、
  `users.py`、`approvals.py`；`app/admin_bootstrap.py`；全部管理端路由接入范围校验与高风险拦截；配置 `CAMPUS_CP_ADMIN_SESSION_TTL_HOURS`。
- 管理台：登录支持账号密码与破窗令牌两种方式；新增「双人复核」「管理员」页签（仅 platform_admin 可见）；「发布管理」仅 platform_admin 可见；
  审计关键词 `q`；角色徽标与退出撤销会话。
- 桌面端：无改动（管理端能力不涉及桌面 IPC）；集成新增 `tests/integration-admin-roles.test.ts`。

## 验证

- 契约三项校验（validate/refs/doc links）。
- 控制面 pytest：账号登录/停用/改密/撤销会话/密码哈希与令牌哈希落库、角色范围（学校/内容配置/审核/审计/发布/管理员/复核）、
  破窗兼容、双人复核创建/自审 403/重复 409/通过执行/驳回/越权/审计、审计 `q` 列表与 CSV。
- 管理台 typecheck/build 与真实控制面 + `next start` BFF 验证（账号登录、复核创建与通过、管理员新建/停用、审计 q）。
- 真实集成：新增 `integration-admin-roles.test.ts` 覆盖角色范围、双人复核执行与驳回、审计关键词、退出登录与会话撤销。
