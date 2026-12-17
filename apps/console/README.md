# 校园搭子管理台（console）

最小 Next.js 管理台（ADR-0005 / ADR-0009）：只做 P1-C 的 **审核队列、举报处置、申诉处置** 与 BFF，
不直连数据库、不保存正文、不承载学生端功能。完整学校/审计界面留待 P1-D（F-ADMIN-01/03）。

## 功能

- 登录：录入控制面配置的 `CAMPUS_CP_ADMIN_TOKEN`；BFF 先调用控制面验证，再写入
  `httpOnly + SameSite=Strict` Cookie（`campus_admin_token`），浏览器 JS 无法读取。
- 审核队列：按学校 ID、目标类型（帖子/举报）、帖子类型（五类）、状态、最低风险分、创建时间筛选；
  展示脱敏预览、风险分、可解释 `matchedRules` 与复核快照（含联系方式，仅管理台可见）；
  支持通过、驳回（必填理由）、下架、封禁，以及勾选后批量处置（最多 50 条，逐条返回成功/失败）。
- 举报处置：以 `targetType=report` 展示举报原因、补充说明、被举报对象摘要；支持受理、驳回、
  下架被举报内容、封禁相关账号；处理结果回执举报人并写审计日志。
- 申诉处置：查看被驳回/下架帖子的申诉，支持通过（恢复发布并通知作者）或驳回。

## 本地运行

先启动控制面（需在 local/dev/test 环境并配置管理员令牌）：

```powershell
$env:CAMPUS_CP_DATABASE_URL = "sqlite:///D:/Document/Trae-CN/temp_20261217_01/_incoming/_verify/console.db"
$env:CAMPUS_CP_ENVIRONMENT = "test"
$env:CAMPUS_CP_EMAIL_MODE = "console"
$env:CAMPUS_CP_SEED_DEMO_SCHOOL = "true"
$env:CAMPUS_CP_ADMIN_TOKEN = "local-admin-token-change-me"
cd services/control-plane
uv run python -m app.seed
uv run uvicorn app.main:app --host 127.0.0.1 --port 18000
```

再启动管理台：

```powershell
cd apps/console
npm install
$env:CAMPUS_CONSOLE_CONTROL_PLANE_URL = "http://127.0.0.1:18000"   # 默认值
npm run dev   # http://127.0.0.1:3100
```

浏览器打开 `http://127.0.0.1:3100`，输入与 `CAMPUS_CP_ADMIN_TOKEN` 相同的令牌登录。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CAMPUS_CONSOLE_CONTROL_PLANE_URL` | `http://127.0.0.1:18000` | 控制面地址（仅服务端使用） |

## 安全边界

- 管理端接口需要 `Authorization: Bearer <CAMPUS_CP_ADMIN_TOKEN>`；未配置令牌或非 local/dev/test 环境时
  控制面返回 403，令牌缺失/错误返回 401。
- BFF 仅代理白名单内的 Admin API 路径（`moderation/queue`、`moderation/{id}/decision`、
  `moderation/batch-decision`、`appeals`、`appeals/{id}/decision`），不会成为任意管理端代理。
- 管理员令牌不写入前端状态、日志或 URL；审计日志由控制面写入，不含正文全文与联系方式。

## 脚本与 CI

```powershell
npm run typecheck
npm run build
node ../../scripts/check_npm_licenses.mjs apps/console   # 在仓库根目录运行
```

CI 的 `console` job 执行 `npm ci`、`npm run typecheck`、`npm run build`；`sca-sbom` job 同时检查
`apps/console` 的 npm 许可门禁。
