# ADR-0012 发布硬化：桌面更新通道与回滚、签名清单、可观测性与法务文本

- 状态：已接受
- 日期：2026-12-17
- 决策者：项目负责人（P1-E 发布硬化拍板）
- 关联：ADR-0001（Electron）、ADR-0010（管理台与审计）、ADR-0011（管理台内容配置）、
  `docs/handover/HANDOVER.md` §6 P1-E、`packages/contracts/openapi/campus-buddy.v1.yaml` 0.6.0

## 背景

P1-A–P1-D 与 P1-E1 已交付完整业务闭环，但产品「可安全分发给真实用户」的发布硬化仍缺口：
- 桌面端 `campus:update:check` 固定返回 `{available:false}`；没有发布记录、stable/beta 分渠道、灰度与回滚机制；
- 没有更新清单签名/哈希校验规范；安装包签名与公证仅靠 electron-builder 环境变量，未做发布前预检；
- 控制面只有 `/healthz` 与访问日志，缺少就绪探针与可抓取的监控指标/告警示例；
- 隐私政策/用户协议、发布/回滚/备份恢复/事故演练 runbook 未入仓。

真实 Windows EV 证书、Apple Developer 账号与公证、Linux GPG 签名密钥、ICP/等保/算法备案属于组织外部依赖，
不能也不应写入仓库；本切片把可自动化、可离线验证的部分做成闭环，并用环境变量/运维文档承接外部依赖。

## 选项

1. **自建轻量发布通道 + 纯标准库 Ed25519 清单校验（采用）**：控制面新增 `desktop_release` 表与
   `GET /releases/desktop`、管理端发布/更新/回滚接口；桌面端用 Node `crypto` 校验清单签名与 sha256 格式；
   不新增 npm/Python 依赖，离线可测，签名私钥只在发布流水线环境变量中。
2. **引入 electron-updater + electron-builder publish**：会新增运行时依赖与更新服务器/文件存储，
   离线缓存与许可门禁不可控；且本切片不要求自动下载安装包，不采用。
3. **仅做文档不做代码**：无法形成 release publish → update check → rollout/rollback 的可验证闭环，不采用。

## 结论

### 1. 桌面发布与更新检查（契约 0.6.0）

- 新表 `desktop_release`：`id/platform/arch/channel/version/download_url/sha256/signature/size_bytes/rollout_percent/status/release_notes/published_by/published_at/created_at/updated_at`；
  同一 `platform+arch+channel+version` 唯一（重复发布 409）。
- 语义版本：严格 `MAJOR.MINOR.PATCH(-prerelease)`（≤32 字符）；所有版本比较按 semver 数值 + prerelease 规则。
- `GET /releases/desktop?platform=&arch=&channel=&currentVersion=`（需登录 JWT）：
  - 只考虑 `status=active` 且 `rollout_percent>0` 的发布；
  - 灰度：`sha256(f"{deviceId}:{releaseId}") % 100 < rollout_percent`（deviceId 取自认证上下文，确定性放量）；
  - 选取满足灰度条件的最高版本作为目标版本；目标版本等于当前版本返回 `available=false`；
  - 目标版本高于当前版本 `direction=upgrade`，低于当前版本 `direction=rollback`（例如当前版本已发布后被回滚撤销，
    客户端会收到较低的有效版本，实现回退）；
  - 返回 `release` 含 `downloadUrl/sha256/signature/version/channel/direction/rolloutPercent/publishedAt/releaseNotes?`。
- 管理端（admin 令牌 + 幂等键）：
  - `GET /admin/desktop-releases`：按平台/架构/渠道/状态筛选、cursor/limit 分页；
  - `POST /admin/desktop-releases`：发布记录（校验 semver、sha256 64 位小写十六进制、签名为 base64、下载地址为 https），
    写审计 `release.desktop.publish`；
  - `PATCH /admin/desktop-releases/{id}`：调整 `rolloutPercent`（0～100）、`status`（active/revoked）、`releaseNotes`，
    写审计 `release.desktop.update`；
  - `POST /admin/desktop-releases/{id}/rollback`：把发布置为 `revoked`，写审计 `release.desktop.rollback`。
  审计只记录版本/平台/架构/渠道/灰度/哈希，不记录签名私钥（私钥从不入库）。
- 签名清单规范（桌面端与发布脚本共用）：
  `campus-buddy-desktop-update-v1\n{platform}\n{arch}\n{channel}\n{version}\n{sha256}\n{downloadUrl}\n{releaseNotes}`（无更新说明时最后一行留空；`publishedAt` 由控制面落库生成，不参与签名），
  使用 Ed25519 私钥对 UTF-8 原文签名，`signature` 为 base64。桌面端在 `campus:update:check` 中用构建期配置的
  `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY`（base64 32 字节原始公钥）校验；未配置公钥/签名不匹配/哈希或地址非法时
  一律返回 `{available:false}`（fail closed），不提示更新。
- 桌面端 `UpdateCheckResult` 扩展为 `{available, version?, channel?, direction?, downloadUrl?, sha256?, releaseNotes?, publishedAt?}`；
  IPC 通道不新增。实际下载安装包与静默安装不在本切片（需真实签名证书与安装器验证）；发布脚本输出可直接提交给
  管理端发布接口的签名清单 JSON。

### 2. 管理台

- 新增「发布管理」页签：列表筛选/分页、发布表单（平台/架构/渠道/版本/下载地址/sha256/签名/大小/灰度/说明）、
  调整灰度/启停、回滚（二次确认）。
- BFF 白名单新增 `GET/POST desktop-releases`、`PATCH desktop-releases/{uuid}`、`POST desktop-releases/{uuid}/rollback`。

### 3. 可观测性与运维

- 控制面新增 `GET /readyz`：检查数据库 `SELECT 1`，正常 200 `{status:"ok",checks:{database:"ok"}}`，
  异常 503 `{status:"degraded",checks:{database:"error"}}`（不泄露错误详情）。
- 控制面新增 `GET /metrics`（Prometheus 文本）：进程内计数器 `campus_cp_http_requests_total{method,route,status}`、
  `campus_cp_http_request_duration_seconds_sum/count`、`campus_cp_update_checks_total{result}`、`campus_cp_build_info`；
  `CAMPUS_CP_METRICS_TOKEN` 配置时要求 Bearer；未配置时仅 `local/dev/test` 可访问（其他环境 403）。
- 不引入 Prometheus 客户端依赖；进程重启后计数器归零（单实例/MVP 可接受，后续接 Valkey/托管监控）。
- 发布/回滚/签名/备份恢复/事故演练 runbook 与告警规则示例写入 `docs/ops/`。

### 4. 签名与打包预检

- `electron-builder.yml` 保持环境变量注入签名（`CSC_LINK/CSC_KEY_PASSWORD` 或 `WIN_CSC_LINK/WIN_CSC_KEY_PASSWORD`）；
  新增 `apps/desktop/scripts/release-preflight.mjs`：发布前校验版本号、构建产物存在、Windows 签名环境变量齐全，
  缺失时明确失败（阻止未签名包被当作正式发布包）；新增 `scripts/release-manifest.mjs` 计算 sha256 并生成 Ed25519 签名清单。
- macOS 公证（Apple ID/App-specific password/Team ID）与 Linux 包签名、真实证书与备案不在本切片自动执行，
  在 runbook 与试点检查单中列出外部前置条件。

### 5. 法务文本

- 新增 `docs/legal/PRIVACY-POLICY.md`（隐私政策草案）与 `docs/legal/USER-AGREEMENT.md`（用户协议草案），
  内容与现有实现一致（本地凭据、云端最小化、导出/删除、审核与举报、只读声明），标注上线前需法务定稿。

### 6. 明确不做

- 不接入 electron-updater/自动静默安装、不做真实崩溃上报后端（仅预留脱敏日志边界）；
- 不申请/托管真实代码签名证书、Apple 公证、ICP/等保/算法备案；
- 不新增第三方依赖，不改校园只读与凭据边界。

## 影响

- 契约：OpenAPI 升至 0.6.0（新增 1 个公共端点 + 4 个管理端端点与 5 个 schema）；IPC `campus:update:check` 响应扩展字段；
  `capabilities.yaml` 新增 `CAP-RELEASE`；控制台 BFF 白名单扩展。
- 控制面：新增 `app/domains/release/`、`app/core/metrics.py`、迁移 `0006_release_hardening`、配置 `CAMPUS_CP_METRICS_TOKEN`。
- 管理台：新增「发布管理」页签；桌面端：`main/update.ts`、`campus:update:check` 真实实现与「我的」页更新检查入口；
  新增签名/预检脚本；新增运维/法务文档。
- 外部依赖：真实证书、公证、备案、生产监控后端由运维在发布前配置，不落仓库。

## 验证

- 契约三项校验（validate/refs/doc links）。
- 控制面 pytest：发布管理 CRUD/校验/重复 409/审计、更新检查 semver/灰度/回滚方向/401、`/readyz`、`/metrics` 与令牌鉴权。
- 管理台 typecheck/build 与 BFF 真实控制面 HTTP 验证；桌面端 typecheck/vitest/build（semver/签名校验/IPC 更新检查）。
- 真实集成：新增 `integration-release.test.ts` 覆盖发布→灰度→更新检查→回滚→审计与监控端点。
