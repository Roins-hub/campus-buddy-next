# ADR-0022 邮件通道、通知邮件推送、管理员密码找回/TOTP 两步验证与登录限流

- 状态：已接受
- 日期：2026-12-20
- 决策者：项目负责人（补齐邮件通道与账号安全能力拍板）
- 关联：ADR-0007（设备优先账号）、ADR-0010（隐私中心）、ADR-0013（管理员账号与双人复核）、ADR-0021（桌面端服务与连接）

## 背景

真实控制面部署上线后（ADR-0021），账号与通知仍有四项缺口：

1. `email_mode=console` 仅允许 local/dev/test，生产环境未接 SMTP，导致真实服务下邮箱验证码绑定/登录不可用；
2. 通知只有站内通知与桌面端本地通知，没有邮件推送；
3. 管理员账号只有密码登录与 CLI 重置，缺少邮箱找回密码与两步验证（MFA）；
4. 邮箱验证码、设备注册与管理员登录没有滑动窗口限流，存在暴力尝试与刷验证码风险。

## 决策

1. **SMTP 邮件通道**（`app/domains/identity/email.py`）
   - 新增 `CAMPUS_CP_SMTP_HOST/PORT/SECURITY/USERNAME/PASSWORD/FROM/TIMEOUT_SECONDS`，`CAMPUS_CP_EMAIL_MODE` 支持 `console | smtp`；`smtp_security` 支持 `starttls`（默认 587）/`ssl`（465）/`none`。
   - `console` 仍只允许 local/dev/test（日志带掩码邮箱与验证码，便于本地/测试）；`smtp` 使用标准库 `smtplib` + `EmailMessage` 发送纯文本邮件（无新增依赖），失败统一映射 503 `UPSTREAM_DOWN`，不泄露 SMTP 账号、密码、验证码或底层异常细节；发送失败时验证码事务回滚（不落库）。
   - 邮件模板：邮箱绑定/登录验证码、管理员密码重置验证码（纯文本，含有效期与「非本人操作请忽略」提示）。

2. **绑定邮箱密文与通知邮件 outbox**
   - `app_user` 新增 `email_encrypted`（AES-256-GCM，`app/core/crypto.py`，密钥来自 `CAMPUS_CP_DATA_ENCRYPTION_KEY`，为空时由 `email_hmac_secret` 派生；密文格式 `v1:<base64(nonce12+ciphertext)>`，解密失败 fail closed）。`email_hash`（HMAC 检索）与 `email_masked` 保持原样，数据库仍不存明文邮箱；隐私导出不包含密文，账号注销与到期硬删清空密文并删除 outbox 行。
   - `notify()` 在 `email_mode=smtp`、`smtp_host` 已配置且 `email_notifications_enabled=true` 时，与站内通知同事务写入 `email_outbox`（不写联系方式与敏感正文，只含通知标题/正文与「请打开桌面端查看」提示）。
   - `app/main.py` lifespan 在 SMTP 已配置时启动后台 asyncio 轮询任务（`email_outbox_poll_seconds` 默认 5s），调用 `process_email_outbox_once` 解密收件人邮箱并发送；失败按 `email_outbox_max_attempts`（默认 3）重试后置 `failed`，未绑定邮箱/已注销账号置 `canceled`；console 模式不启动后台任务。

3. **管理员密码找回**（`POST /v1/admin/auth/password/forgot`、`POST /v1/admin/auth/password/reset`）
   - `admin_user` 新增 `email`（可空、唯一；掩码展示 `emailMasked`，不返回明文）；`admin_bootstrap` 与 `PATCH /v1/admin/admin-users/{id}` 支持设置/清除邮箱。
   - 忘记密码：无论账号是否存在/绑定邮箱均返回 202 同一提示（防枚举）；存在时生成 6 位一次性验证码（HMAC 摘要入库 `admin_password_reset`，默认 10 分钟、最多 5 次尝试、60 秒冷却）并发送到绑定邮箱；按 IP 与用户名小时级限流；写审计 `admin.password.forgot`（不记录验证码）。
   - 重置密码：校验用户名 + 验证码后更新 PBKDF2 密码哈希，立即撤销该账号全部管理员会话，写审计 `admin.password.reset`；错误验证码按用户名限流。

4. **管理员 TOTP 两步验证**（`app/core/totp.py`，纯标准库 RFC 6238 HMAC-SHA1/30s/6 位，±1 窗口）
   - `admin_user` 新增 `totp_secret_encrypted`（AES-GCM 加密）、`totp_enabled`、`totp_confirmed_at`；`AdminUserOut` / `AdminPrincipalOut` 增加 `mfaEnabled`。
   - 接口：`POST /v1/admin/auth/mfa/setup`（仅账号会话，校验当前密码，返回 `secret` + `otpauthUri`，密钥加密落库但未启用）、`POST /v1/admin/auth/mfa/enable`（校验动态码后启用）、`POST /v1/admin/auth/mfa/disable`（密码 + 动态码）；破窗令牌不可管理 MFA（403）。
   - 登录：已启用账号必须提供 `totpCode`；缺少时返回 401 且 `details.mfaRequired=true`（不记为失败），动态码错误计入失败次数。
   - 管理员丢失认证器时由运维执行 `python -m app.admin_bootstrap --username <账号> --disable-mfa` 强制关闭。

5. **登录与验证码限流**（`app/core/ratelimit.py`，数据库滑动窗口表 `rate_limit_event`）
   - 邮箱验证码：同邮箱/同账号/同 IP 每小时上限（默认 10/10/20），保留原 60 秒冷却；邮箱验证失败按邮箱 15 分钟最多 10 次（超过返回 429），校验请求按 IP 每小时 60 次。
   - 设备注册：同 IP 每小时 30 次。
   - 管理员登录：同用户名 15 分钟最多 5 次失败、同 IP 15 分钟最多 20 次失败（失败记一次、成功清空用户名桶）；超限 429 `RATE_LIMITED_API` 并带 `Retry-After`。
   - 找回/重置：找回按用户名每小时 5 次、IP 每小时 10 次 + 60 秒冷却；重置失败按用户名 15 分钟最多 10 次。
   - 所有限流参数通过 `CAMPUS_CP_*` 配置，`CAMPUS_CP_RATE_LIMIT_ENABLED=false` 可整体关闭（仅排障/测试）。

6. **桌面端与管理台**
   - 桌面端真实模式登录页恢复邮箱验证码登录（与「使用本机设备账号登录」并列），「我的」页恢复邮箱绑定表单（真实模式提示需服务器已配置 SMTP）；不再显示演示固定验证码。
   - 管理台登录页支持 `details.mfaRequired` 时补填两步验证动态码；新增「忘记密码」模式（发送重置验证码 → 验证码 + 新密码重置），BFF 新增 `/api/session/password/forgot` 与 `/api/session/password/reset` 转发路由。

## 影响

- 迁移 `0009_p1n_email_mfa_hardening`：`app_user.email_encrypted`、`admin_user.email/totp_secret_encrypted/totp_enabled/totp_confirmed_at`、`admin_password_reset`、`email_outbox`、`rate_limit_event`。
- 契约：OpenAPI 新增 5 个管理端端点与相关 schema（`AdminLogin.totpCode`、`AdminUser.emailMasked/mfaEnabled`、`AdminUserCreate/Update.email`、`AdminMfa*`、`AdminPasswordForgot/Reset`、`AdminMessage`），新增 `ServiceUnavailable` 响应组件；未新增错误 kind（MFA 缺码复用 `UNAUTHORIZED` + `details.mfaRequired`）。
- 生产环境启用邮件需配置 SMTP 环境变量并重启服务；未配置时设备账号、广场与管理员登录不受影响，验证码接口返回明确错误。
- 通知邮件与站内通知同源同事务，不额外暴露联系方式与敏感正文；邮件正文不含站内链接域名以外的用户信息。
- 移动端推送不在本次范围（当前产品仅有桌面端，无移动端 App 与推送服务）。

## 验证

- 控制面 `ruff check .` 通过；`pytest -q` 全部通过（新增 `tests/test_email_mfa_hardening.py` 12 项：SMTP 发送/失败回滚/生产 console 拦截、邮箱密文落库、通知 outbox 发送/重试/未绑定取消、注销清理、管理员登录锁定、密码找回重置与会话撤销、TOTP RFC 向量与绑定/登录/关闭/CLI 重置、验证码与设备注册限流）。
- 契约 `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项通过；`test_openapi_contract.py` 预期端点集合同步更新。
- 桌面端 `typecheck`、`build`、`npm test -- --run` 通过；管理台 `typecheck`、`build` 通过。
