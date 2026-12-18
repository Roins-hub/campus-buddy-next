# 匿名化 HTML fixture 指南

目的：在没有真实学校授权/网络访问的日常开发与 CI 中，用**匿名化页面结构**回归连接器的 CAS 登录、正方 v9 解析与错误分支；真实联调时也用同一批场景做对照。

> 严禁提交真实 Cookie、学号、姓名、成绩、课表、带个人信息的截图或 HAR；所有值必须是虚构占位（如 `20230134`、`示例课程`、`张老师`）。

## 目录与 `routes.json`

参考基线：[apps/campus-connector/tests/fixtures/example-univ/routes.json](../../apps/campus-connector/tests/fixtures/example-univ/routes.json)。新学校放到 `apps/campus-connector/tests/fixtures/<school-slug>/`：

```json
{
  "routes": [
    {
      "method": "GET",
      "url": "https://ids.new-univ.example.edu/authserver",
      "status": 200,
      "headers": { "Content-Type": "text/html; charset=utf-8" },
      "file": "cas_login.html"
    },
    {
      "method": "POST",
      "url": "https://ids.new-univ.example.edu/authserver/login",
      "match_body_contains": ["password=wrong-password"],
      "status": 200,
      "file": "cas_login_error.html"
    },
    {
      "method": "GET",
      "url": "https://jw.new-univ.example.edu/jwglxt/kbcx/xskbcx_cxXsKb.html",
      "status": 200,
      "file": "jw_schedule.html"
    },
    {
      "method": "GET",
      "url": "https://jw.new-univ.example.edu/jwglxt/cjcx/cjcx_cxDgXscj.html",
      "status": 200,
      "error": "timeout"
    }
  ]
}
```

字段：`method`、`url`（精确匹配，含查询串）、`status`、`headers`、`file` 或 `body`、`match_body_contains`（表单体匹配，用于区分密码错误/MFA 场景）、`error`（`timeout` / `connection` 用于模拟网络异常）。`FixtureTransport` 不会发起真实网络请求，只按路由表返回预置响应。

## 页面结构与解析约定

当前 `jwglxt_v9`（HTML）与 `jwglxt_v9_json`（JSON 接口）解析器按以下约定读取（接入真实学校时按真实 HTML/JSON 扩展解析器，并保持"解析失败 → `SCHEMA_CHANGED`，不得返回空数组冒充成功"）：

- 课表（HTML）：`<table data-role="schedule">`，每行按 profile `fieldMap` 读取 `data-kcmc / data-xm / data-xqj(1-7) / data-jcs / data-zcd / data-cdmc`（默认映射，可在控制面/桌面端覆盖为合法字段标识符），属性缺失时回退逻辑名（`data-course` 等）与列顺序。
- 课表（JSON）：`jwglxt_v9_json` 接口返回 `{"kbList":[...]}` 或 `{"items":[...]}`/列表，每项按 `fieldMap` 读取同名字段（如 `kcmc/xm/xqj/jcs/zcd/cdmc`）；显式传入学期时按 `termEncoding` 追加 `xnm`/`xqm` 查询参数（fixture `routes.json` 需精确匹配含查询串的 URL）。
- 成绩：HTML `<table data-role="grades">` 每行 `data-course / data-credit / data-score / data-gradepoint / data-nature`；JSON 模式 `{"items":[...]}` 每项 `kcmc / xf / cj / jd / kcxzmc`。
- 考试：HTML `<table data-role="exams">` 每行 `data-course / data-time / data-location / data-seat`；JSON 模式 `{"items":[...]}` 每项 `kcmc / kssj / cdmc / zwh`；表格/列表存在但无数据行是**合法空结果**，缺少表格或非法 JSON/缺列表字段才是改版。
- CAS 登录页：包含密码输入框（`<input type="password">`）的表单；若含验证码字段（`captcha/vcode/verifyCode` 或 `captcha` 图片）或提示文案（滑块/图形验证码/安全验证），连接器要求本机输入后才会 POST。
- CAS 错误/MFA 标记：`data-auth-error="credentials"` 或文案「账号或密码错误」→ `AUTH_FAILED`；`data-cas-mfa="required"` / `data-marker="mfa"` → `MFA_REQUIRED`；`data-marker="maintenance"` → `UPSTREAM_DOWN`。

## 必须覆盖的场景

| 场景 | 期待结果 |
| --- | --- |
| 正确凭据 + 表单 POST → 302 带 ticket → 教务页 Set-Cookie | `auth_bind` 成功，仅返回掩码账号、能力与随机 `subjectRef`；Cookie 仅内存 |
| 密码错误 | `AUTH_FAILED`，只发一次 POST、不重新绑定；不保存凭据 |
| 缺少/错误验证码 | `CAPTCHA_REQUIRED`，不发起带密码的 POST（错误验证码不消耗令牌） |
| 学校要求 MFA | `MFA_REQUIRED`，不绕过 |
| 页面结构变化 | `SCHEMA_CHANGED`（不返回空数据） |
| 超时 / 5xx | `UPSTREAM_DOWN`（retryable） |
| 429 | `RATE_LIMITED`（retryable） |
| 登录后跳转非白名单域名 | `NOT_CONFIGURED`，且不向非白名单主机发请求 |
| 空考试表 | `ok=true, items=[]` |

## 采集与脱敏流程（授权后）

1. 仅从学校提供的测试账号会话中保存**页面 HTML**；不保存 Cookie/Authorization/CSRF token 值（隐藏字段值用 `placeholder` 替换）。
2. 用脚本/手工把姓名、学号、课程、成绩、时间等替换为虚构值；保持 DOM 结构、属性名与表格层级不变。
3. 检查 `routes.json` 的 URL 主机全部在 profile `egressAllowlist` 中；`Set-Cookie` 值使用 `fixture-session-value` 之类占位。
4. 运行 `uv run python scripts/validate_profile.py <profile> --fixture tests/fixtures/<school-slug>` 与 `uv run pytest -q`。

## 验证命令

```powershell
cd apps\campus-connector
uv run pytest -q
uv run python scripts\mcp_smoke.py --fixture
```

桌面端真实三端集成见 [apps/desktop/README.md](../../apps/desktop/README.md) 的集成测试章节（当前使用 `example-univ` fixture；接入新学校时可用其 profile/fixture 运行同一链路）。
