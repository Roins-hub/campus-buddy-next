# P1-E 发布硬化运维手册（签名、灰度、回滚、监控、备份恢复）

> 关联：[ADR-0012](../adr/0012-release-hardening.md)、`docs/handover/P1-E2-PLAN.md`。  
> 原则：**私钥、证书、令牌只放在发布流水线秘密管理或环境变量中，不落仓库、不进日志、不进对话**。

## 1. 外部前置条件（上线前）

| 事项 | 责任方 | 说明 |
| --- | --- | --- |
| Windows 代码签名证书（OV/EV） | 运维 | 环境变量 `CSC_LINK` / `CSC_KEY_PASSWORD`（或 `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`）注入 electron-builder；预算与采购见试点检查单 |
| Apple Developer 账号与公证 | 运维 | 仅 macOS 流水线配置 `CSC_LINK`/`CSC_KEY_PASSWORD`（Developer ID）与 `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` |
| Linux 包签名密钥 | 运维 | GPG 密钥在 Linux 流水线秘密管理；本仓库仅提供打包目标占位 |
| 更新签名密钥（Ed25519） | 发布负责人 | 私钥只存发布流水线秘密 `CAMPUS_RELEASE_SIGNING_KEY`（base64 32 字节种子）；桌面端默认验签公钥内置于 `apps/desktop/src/main/update-public-key.ts`（公开信息），运行时可用环境变量 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY` 覆盖；当前发布密钥种子由运维单独保管，不落仓库 |
| 域名/ICP 备案/等保/算法备案 | 运营 + 法务 | 按评估结论办理，不写入仓库 |
| Python 侧车分发方式 | 运维 | 已支持 PyInstaller 侧车（ADR-0023）：`npm run sidecar:build` 构建连接器与 agent-runtime，`npm run package:win:with-sidecar` 打包进 `resources/sidecar/`；侧车未签名，正式发布需与桌面端一起完成代码签名 |

## 2. 构建与签名发布包（Windows 示例）

```powershell
cd apps\desktop
$env:CSC_LINK = "C:\secrets\campus-buddy.pfx"     # 或 base64
$env:CSC_KEY_PASSWORD = "<from secret store>"
npm ci
npm run package:win:release
# 等价于 npm run build && electron-builder --win nsis portable --x64 --publish never
# 随后执行 release-preflight --require-signing --require-artifacts：
# 校验版本号、release/campus-buddy-<version>-x64-setup.exe 与 -portable.exe 存在、签名环境变量齐全
```

注意：
- `npm run package:win`（未签名）仅用于本地/CI 预览包，**不得作为正式发布包**；
- `npm run release:preflight` 可在构建前校验签名环境变量；未配置会明确失败；
- 若配置了 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY`，预检同时校验其为 base64 32 字节 Ed25519 公钥。

## 3. 生成签名清单并发布

```powershell
cd apps\desktop
$env:CAMPUS_RELEASE_SIGNING_KEY = "<base64 32-byte Ed25519 seed from secret store>"
node scripts/release-manifest.mjs `
  --platform win32 --arch x64 --channel stable --version 0.2.0 `
  --url https://downloads.example.com/campus-buddy-0.2.0-x64-setup.exe `
  --file release/campus-buddy-0.2.0-x64-setup.exe `
  --notes "修复若干问题" `
  --out release\manifest.json --print-public-key
```

清单包含 `platform/arch/channel/version/sha256/downloadUrl/releaseNotes/publishedAt/signature/sizeBytes`；签名原文规范见 ADR-0012
（`publishedAt` 由控制面生成，不参与签名）。

发布到控制面（管理员令牌；管理台「发布管理」页签等价）：

```powershell
$headers = @{ Authorization = "Bearer $env:CAMPUS_CP_ADMIN_TOKEN"; "Idempotency-Key" = "release-$(Get-Random)" }
$manifest = Get-Content release\manifest.json -Raw | ConvertFrom-Json
$body = @{
  platform = $manifest.platform; arch = $manifest.arch; channel = $manifest.channel
  version = $manifest.version; downloadUrl = $manifest.downloadUrl
  sha256 = $manifest.sha256; signature = $manifest.signature
  sizeBytes = $manifest.sizeBytes; rolloutPercent = 5; releaseNotes = $manifest.releaseNotes
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$env:CP_URL/v1/admin/desktop-releases" -Headers $headers -ContentType "application/json" -Body $body
```

同 `platform+arch+channel+version` 重复发布返回 409。

## 4. 灰度与回滚

- 灰度：`PATCH /v1/admin/desktop-releases/{id}` body `{rolloutPercent: 25}`；灰度按设备确定性分桶
  `sha256("<deviceId>:<releaseId>") % 100 < rolloutPercent`，同一设备重试结果稳定；0 表示暂停放量，100 表示全量。
- 观察后逐步提升至 100；beta 渠道发布使用 `channel=beta`，与 stable 隔离。
- 回滚：`POST /v1/admin/desktop-releases/{id}/rollback`（管理台「回滚」二次确认），发布状态置 `revoked` 并写审计
  `release.desktop.rollback`。客户端下次检查更新时选最高 active 版本；当前版本高于该版本时返回 `direction=rollback`，
  自动提示回退到较低有效版本。
- 所有发布/调整/回滚写审计 `release.desktop.publish` / `release.desktop.update` / `release.desktop.rollback`
  （仅记录版本/平台/架构/渠道/灰度/哈希，不记录签名私钥）。

## 5. 监控与告警

- `GET /readyz`：数据库连通性探针（200 `ok`，503 `degraded`，不含底层错误详情），用于负载均衡/编排就绪检查。
- `GET /metrics`：Prometheus 文本。生产环境设置 `CAMPUS_CP_METRICS_TOKEN`，抓取时带
  `Authorization: Bearer <token>`；未配置令牌时仅 `local/dev/test` 可访问，其他环境返回 403。
- 指标：`campus_cp_http_requests_total{method,route,status}`、`campus_cp_http_request_duration_seconds_sum/count`、
  `campus_cp_update_checks_total{result}`、`campus_cp_build_info{version,environment}`；只含路由模板聚合，不含正文/查询参数。
- 告警规则示例见 [prometheus-alerts.example.yml](prometheus-alerts.example.yml)（5xx 比例、就绪失败、更新检查异常等）。

## 6. 备份与恢复

### PostgreSQL（生产）

```bash
# 备份（每日 + 变更前）
pg_dump "$CAMPUS_CP_DATABASE_URL" -Fc -f backup-$(date +%Y%m%d%H%M).dump
# 恢复演练（隔离实例；恢复后执行迁移检查与 /readyz）
pg_restore --clean --if-exists -d "$RESTORE_DATABASE_URL" backup-YYYYMMDDHHMM.dump
uv run alembic upgrade head
```

### SQLite（本地/测试）

直接复制 `campus-dev.db` 文件并保留一份只读副本；恢复后重启控制面并检查 `/readyz`。

### 恢复演练清单（每季度至少一次）

1. 从最近备份恢复到隔离环境，确认 Alembic 版本为 head；
2. 抽样核对账号/学校/审计/发布记录数量与关键表；
3. 启动控制面验证 `/healthz`、`/readyz`、`/metrics` 与一次更新检查；
4. 记录 RTO/RPO、遗留问题与修复项，演练结果归档（不记录密钥与真实凭据）。

## 7. 事故演练清单

- 发布异常：通过管理台/接口回滚发布记录，确认客户端检查更新返回 `rollback`；审计可查；
- 更新清单被篡改：桌面端签名校验 fail closed（返回不可用），日志只记录通用错误，不提示安装；
- 控制面不可用：`/readyz` 503 触发告警；桌面端离线/未登录/上游错误有明确 UI（沿用既有降级）；
- 密钥泄露：立即轮换 `CAMPUS_RELEASE_SIGNING_KEY` 并重新发布新版本公钥到桌面端构建配置；撤销受影响发布记录；
- 注销与删除：执行 `python -m app.privacy_purge --dry-run` 检查到期工单，再执行正式清理并核对审计。

## 8. 服务器健康检查与邮件告警（常驻脚本）

脚本位于仓库 `scripts/ops/healthcheck.sh` 与 `scripts/ops/alert-mail.py`，部署到服务器 `/usr/local/sbin/campus-cp-healthcheck.sh` 与 `/usr/local/sbin/campus-cp-alert-mail.py`，由 `/etc/cron.d/campus-buddy-healthcheck` 每 5 分钟执行一次（日志 `/var/log/campus-buddy-healthcheck.log`，状态目录 `/var/lib/campus-buddy-healthcheck/`）。

检查项（任一失败即告警）：

| 检查项 | 判定 |
| --- | --- |
| 控制面 `/healthz`、`/readyz` | HTTP 200 且响应包含 `"status":"ok"` |
| 控制面 `/metrics` | 携带 `CAMPUS_CP_METRICS_TOKEN` 返回 HTTP 200 |
| 管理台登录页 | `127.0.0.1:3100/campus-buddy-admin/login` 返回 200 且包含「校园搭子」 |
| 公网入口（源站解析） | `https://open.hhlai.xyz/`、`/campus-buddy-api/healthz`、`/campus-buddy-admin/login` 返回 200 |
| 磁盘 | 根分区使用率 ≤ 90% |
| 备份新鲜度 | `/var/backups/campus-buddy/` 最新 `campus_buddy_cp-*.sql.gz` 距今 ≤ 26 小时 |
| TLS 证书 | `openssl x509 -checkend 604800` 通过（剩余 ≥ 7 天） |

- 告警收件人：`CAMPUS_CP_ALERT_EMAIL`（写入 `/etc/campus-control-plane.env`，缺省为 SMTP 发件人）；SMTP 配置复用控制面 `CAMPUS_CP_SMTP_*`。
- 去重：同一故障首次告警后每小时最多提醒一次；恢复后发送「服务健康检查已恢复」邮件。
- 手动验证：`/usr/local/sbin/campus-cp-healthcheck.sh`（正常应输出 `OK` 且退出码 0）；`/usr/local/sbin/campus-cp-healthcheck.sh --test-alert`（发送测试告警邮件，验证 SMTP 告警通道）。
- 完整指标告警：`docs/ops/prometheus-alerts.example.yml` 仍作为接入 Prometheus 后的规则模板；当前未部署 Prometheus，由上述健康检查脚本承担可用性与备份/证书告警。
- 日志轮转：服务器 `/etc/logrotate.d/campus-buddy` 对 `/var/log/campus-buddy-*.log` 每周轮转、保留 8 份、压缩（`su root root` + `copytruncate`），`logrotate -d` 校验通过。

### 生产已执行记录（2026-12-21）

- 数据库恢复演练：从 `/var/backups/campus-buddy/campus_buddy_cp-20261220-100226.sql.gz` 恢复到临时库 `campus_buddy_cp_restore_check`，恢复后 `alembic_version=0009_p1n_email_mfa_hardening`、public 表 36 张，与生产库一致；演练后删除临时库。
- 发布演练（0.2.0，releaseId `11b360d4-5064-4c8b-b256-ab552272fe84`）：`rolloutPercent 100 → 10`（0.1.0 设备检查更新 `available=false`，验证灰度分流）→ `100`（`available=true`、`direction=upgrade`）；`status active → revoked`（`available=false`，验证回滚停流）→ `active`（恢复可用）。`audit_logs` 记录 4 条 `release.desktop.update`（`rolloutPercent`/`status` 变更，含时间与管理员 actor）。
- 健康检查脚本首次运行 `OK`（退出码 0）；`--test-alert` 成功向告警邮箱发送测试邮件。

## 9. 0.2.1 发布与真实模式绑定修复（2026-12-21）

- **修复**：Electron/Chromium 在绑定页 `Referrer-Policy: no-referrer` 下提交表单会发送 `Origin: null` 且不带 `Referer`，被连接器同源校验拒绝（页面提示「请求来源不被允许」）；响应头改为 `same-origin`，并新增回归断言（`Referrer-Policy` 必须为 `same-origin`，`Origin: null` 仍返回 403）。
- **发布**：0.2.1（stable 100%，releaseId `45e2b120-fb93-497e-b358-42f33a5125f2`，安装包 sha256 `57716a92dcc76c8572a32242ef0a47cf793d853698527fc36e26b7dca5add59c`）；旧 0.2.0 发布记录（`11b360d4-5064-4c8b-b256-ab552272fe84`）置为 `revoked`。
- **验证**：打包 0.2.1 真实模式完成 同意隐私摘要 → 本机绑定页提交 → 已绑定（20****01）→ 钥匙串写入 → 成绩/课表查询 → 退出绑定 → 钥匙串清除，Cookie 未落盘；0.1.0/0.2.0 设备检查更新均返回 0.2.1 且验签通过，0.2.1 设备返回 `available=false`；旧 0.1.0 应用界面显示「发现新版本 v0.2.1」。
