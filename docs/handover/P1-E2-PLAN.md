# P1-E2 发布硬化（可自动化部分）· 计划与验收对照

> 目标：按 P1-E 交付发布通道（stable/beta + 灰度 + 回滚）、签名更新清单校验、发布管理台、可观测性（就绪探针 + Prometheus 指标）、
> 法务文本与发布/备份恢复 runbook；真实证书/公证/备案作为外部依赖由环境变量与运维流程承接。
> 架构决策见 [ADR-0012](../adr/0012-release-hardening.md)，契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.6.0）。

## 1. 范围与口径

- **发布与更新（控制面）**：`desktop_release` 表（平台/架构/渠道/版本/下载地址/sha256/签名/灰度/状态/说明）；
  公共 `GET /releases/desktop`（登录设备按平台/架构/渠道/当前版本查询，灰度按 `sha256(deviceId:releaseId)%100 < rolloutPercent`
  确定性放量；目标版本=满足灰度条件的最高 active 版本；高于当前版本 `upgrade`，低于当前版本 `rollback`，相等不可用）；
  管理端 `GET/POST /admin/desktop-releases`、`PATCH /admin/desktop-releases/{id}`、`POST .../{id}/rollback`；
  写审计 `release.desktop.publish/update/rollback`；同平台/架构/渠道/版本重复发布 409。
- **签名清单**：规范原文（UTF-8）
  `campus-buddy-desktop-update-v1\n{platform}\n{arch}\n{channel}\n{version}\n{sha256}\n{downloadUrl}\n{releaseNotes}`（无更新说明时为空行；`publishedAt` 由控制面生成不参与签名），
  Ed25519 签名（base64）。桌面端用 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY` 校验，未配置/签名不匹配/地址非 https/哈希非法
  一律 fail closed 返回不可用。发布脚本 `scripts/release-manifest.mjs` 生成签名清单 JSON。
- **管理台**：新增「发布管理」页签（列表筛选/分页、发布表单、调整灰度/启停、回滚）；BFF 白名单扩展 4 类路径。
- **桌面端**：`campus:update:check` 真实实现（调用控制面、校验签名、通道默认 stable 可由 `CAMPUS_DESKTOP_UPDATE_CHANNEL` 指定）；
  「我的」页新增「检查更新」入口展示版本/渠道/方向/说明。
- **可观测性**：`GET /readyz` 数据库探针；`GET /metrics` Prometheus 文本（HTTP 请求计数与耗时、更新检查计数、构建信息），
  `CAMPUS_CP_METRICS_TOKEN` 可选 Bearer，未配置时仅 local/dev/test 可访问。
- **发布预检与打包**：`apps/desktop/scripts/release-preflight.mjs` 校验版本/产物/Windows 签名环境变量；
  electron-builder 配置补充 mac/linux 占位说明与发布预检脚本说明；不执行真实签名/公证。
- **法务与运维文档**：`docs/legal/PRIVACY-POLICY.md`、`docs/legal/USER-AGREEMENT.md`、`docs/ops/RELEASE-RUNBOOK.md`、
  `docs/ops/prometheus-alerts.example.yml`。
- **不做**：electron-updater/自动静默安装、真实崩溃上报后端、真实证书申请/公证/备案、角色/双人复核、新增第三方依赖。

## 2. 任务拆分与交付

### E0 契约与 ADR
- OpenAPI 0.6.0：`GET /releases/desktop`、管理端 `desktop-releases` 4 个端点与 `DesktopRelease/DesktopReleaseCreate/DesktopReleaseUpdate/DesktopReleaseList/DesktopUpdateRelease/DesktopUpdateCheck` schema；
  `capabilities.yaml` 新增 `CAP-RELEASE`；`ipc/channels.yaml` 扩展 `campus:update:check` 响应字段；更新契约漂移预期端点集；
  新增 ADR-0012、本计划、ADR 索引；契约校验通过。

### E1 控制面
- 模型 `DesktopRelease`、迁移 `0006_release_hardening`；`app/domains/release/`（schemas/service/router/admin_router）；
- `app/core/metrics.py` + 中间件接入 + `/readyz` `/metrics` + `CAMPUS_CP_METRICS_TOKEN` 配置；
- 测试 `test_release.py`、`test_ops_metrics.py`；ruff + pytest 全绿。

### E2 管理台
- 新增「发布管理」页签；BFF 白名单 PUT/DELETE 之外增加 desktop-releases 路径；审计动作下拉补充；
- typecheck/build/许可门禁；真实控制面 + `next start` BFF HTTP 验证。

### E3 桌面端与发布脚本
- `shared/ipc-types.ts` 扩展 `UpdateCheckResult`；`main/update.ts`（semver 比较、清单签名校验、结果裁剪）；
  `control-plane/client.ts` 新增 `checkDesktopUpdate` 与真实响应解析；`ipc.ts` 实现 `campus:update:check`；
  `AccountPage.tsx` 增加检查更新卡片与渠道选择；
- `scripts/release-manifest.mjs`、`scripts/release-preflight.mjs` 与 `package.json` 脚本；electron-builder 注释/mac/linux 占位；
- 测试 `update.test.ts`、`control-plane-client.test.ts` 用例；typecheck/test/build 全绿。

### E4 验收收尾
- 真实集成 `tests/integration-release.test.ts`（加入 `test:integration`）：管理端发布签名清单 → 灰度 0 不可见 / 调至 100 可见 →
  桌面 real 客户端校验签名并得到 upgrade → 发布更高版本后回滚得到 rollback → 审计 `release.desktop.*` → 权限 401 →
  `/readyz` 与 `/metrics` 可抓取且含更新检查计数。
- 文档：根 README、控制面/管理台/桌面端 README、`.env.example`、HANDOVER §16、试点检查单与运维/法务文档；
  全量校验；分支 `feat/p1-e-release-hardening` → PR → CI 9/9 全绿 → merge main。
