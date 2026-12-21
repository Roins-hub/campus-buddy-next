# apps/campus-connector

校园连接器：把校园统一认证 / 教务系统封装为 MCP 工具，以 **stdio** 方式供本地智能体运行时与桌面端调用。

当前实现 **P1-A M2 + P1-H 自助适配器诊断 + P1-I 协议族可配置**：按「协议族 kit + 学校 profile」接入，代码不写死任何学校；已实现 profile 加载校验、出站白名单、限速、本机回环一次性绑定页、OS 钥匙串存储、内存 Cookie、CAS 登录与正方 v9 只读解析（`jwglxt_v9` HTML 页面模式 + `jwglxt_v9_json` JSON 接口模式，课表/成绩/考试）、按 profile `fieldMap` 映射课表字段、按 `termEncoding` 在显式学期查询时拼接 `xnm`/`xqm` 参数、不依赖登录的校历/教学周计算，以及只读连接诊断工具 `adapter_diagnose`（登录页表单/验证码/二次验证检测、课表/成绩/考试路径可达性、校历与只读安全检查；不登录、不提交凭据、不返回页面原文）。**默认不访问任何真实学校系统**：开发与测试使用契约里的虚构 `example-univ` profile 与匿名化 HTML fixture；真实学校需在取得书面授权后提供 profile（必要时补 kit）或由用户在桌面端自助配置后先做本地诊断。

## 技术栈

- Python 3.12（`requires-python = ">=3.12,<3.13"`）
- MCP Python SDK（`mcp`，FastMCP）
- PyYAML（profile 解析）、httpx（实时 HTTP 传输）、keyring（OS 钥匙串）
- uv

## 目录

```
src/campus_connector/
├── server.py         # MCP 服务与 8 个契约工具（签名/输出信封以 tools/campus/*.json 为准）
├── runtime.py        # ConnectorRuntime：profile 状态、内存会话、工具实现（含 adapter_diagnose）、环境变量工厂
├── diagnostics.py    # P1-H 自助适配器只读诊断：profile/字段/登录页/三条教务路径/校历/只读安全检查
├── profile.py        # 学校 profile 加载与约束校验（kit / 只读 / 白名单 / 主机）
├── errors.py         # ConnectorError 与统一错误信封
├── egress.py         # 出站域名白名单 + DNS/IP 公网校验
├── http_client.py    # FixtureTransport / LiveHttpTransport / HttpClient（每跳重定向校验、限速、Cookie、审计）
├── cas.py            # 协议族 kit：CAS 登录（验证码/MFA 挂起；密码错误一次即停，不自动重试）
├── jwglxt.py         # 协议族 kit：正方 v9 只读解析（HTML fieldMap 映射 + JSON 接口模式；termEncoding 查询参数；解析失败返回 SCHEMA_CHANGED）
├── binding.py        # 本机回环一次性绑定页（127.0.0.1 随机端口、5 分钟令牌、CSP、同源校验）
├── vault.py          # SecretStore（OS 钥匙串 / 测试内存实现）与仅内存 CookieJar
├── ratelimit.py      # 速率限制（默认 1 rps）
└── audit.py          # 本地脱敏审计（动作/能力/结果/耗时；不含正文与凭据）
scripts/mcp_smoke.py  # MCP stdio 冒烟（默认 / --fixture）
tests/
├── fixtures/example-univ/  # 匿名化 HTML fixture + routes.json
├── test_contract.py        # 工具名/入参/输出信封与契约一致性
├── test_profile.py         # profile 加载与非法配置拒绝
├── test_egress.py          # 出站白名单与 DNS/IP 限制
├── test_http_vault_ratelimit.py
├── test_parsers.py         # 周次过滤、课表/成绩/考试解析、字段映射覆盖、JSON kit 解析、学期编码查询参数、SCHEMA_CHANGED
├── test_cas_runtime.py     # CAS 错误分类 + 运行时全链路（错误分支、日志脱敏）
├── test_binding_page.py    # 绑定页安全与成功/失败流程
└── test_diagnostics.py     # P1-H 只读诊断（fixture 全通过/失败分类/空校历告警/未配置 profile/不泄露原文）
```

## 8 个 MCP 工具（契约见 `packages/contracts/tools/campus/`）

| 工具 | 行为 |
| --- | --- |
| `auth_get_status` | 返回 `bound`、`maskedAccount`、`capabilities`、`loginPending`（未配置 profile 时 `bound=false`、能力为空） |
| `auth_bind` | 启动本机回环绑定页并等待用户完成（默认最多 85 秒，可用 `CAMPUS_CONNECTOR_BIND_WAIT_SECONDS` 调整）；成功返回 `maskedAccount`、`capabilities` 与随机 `subjectRef`；开始绑定时向 stderr 输出 `BIND_URL=http://127.0.0.1:<port>/bind?t=...`（stdout 仅承载 MCP JSON-RPC），供桌面端打开绑定页模态窗口；未配置 profile 返回 `NOT_CONFIGURED` |
| `auth_logout` | 关闭绑定页、删除钥匙串条目、清空内存会话与 Cookie，返回 `{"ok": true}` |
| `academic_get_calendar` | 按 profile 校历计算日期/星期/学期/教学周（无需登录）；未配置 profile 返回 `NOT_CONFIGURED` |
| `academic_get_schedule` | 课表查询：今天/明天/本周/下周、单双周过滤、指定周次；未绑定返回 `AUTH_REQUIRED` |
| `academic_get_grades` | 成绩查询：学分加权 GPA（仅供参考，以教务处为准） |
| `academic_get_exams` | 考试安排；空结果返回 `ok=true, items=[]`，页面结构变化返回 `SCHEMA_CHANGED` |
| `adapter_diagnose` | P1-H 只读连接诊断：依次输出 `checks`（`profile` / `profile_fields` / `auth_page` / `academic_schedule` / `academic_grades` / `academic_exams` / `calendar` / `security`）与 `overall`（`pass/warn/fail`）；登录页只检测表单/验证码/二次验证标记，路径返回 HTTP 状态分类；不登录、不提交凭据、不返回 HTML 原文；未配置 profile 返回 `NOT_CONFIGURED`；不加入智能体工具白名单 |

统一返回信封 `{ok, data?, error?}`；失败时 `error = {kind, message, retryable}`，`kind` 见 `packages/contracts/errors/error-codes.yaml`。

## 配置（环境变量）

| 变量 | 说明 |
| --- | --- |
| `CAMPUS_CONNECTOR_PROFILE` | 学校 profile YAML 路径（如 `packages/contracts/school-profile/examples/example-univ.profile.yaml`）；为空表示未配置 |
| `CAMPUS_CONNECTOR_FIXTURE_DIR` | fixture 路由目录（含 `routes.json` 与 HTML 文件）；设置后使用 `FixtureTransport`，不发真实网络请求 |
| `CAMPUS_CONNECTOR_SECRET_BACKEND` | `keyring`（默认，OS 钥匙串）或 `memory`（仅测试/冒烟） |
| `CAMPUS_CONNECTOR_BIND_WAIT_SECONDS` | `auth_bind` 等待用户在本机页面完成绑定的最大秒数（默认 85） |

## 新学校接入工具（试点准备）

- 模板：`templates/school-profile.template.yaml`（虚构 `new-univ` 占位，复制后按真实学校填写；不得包含密钥/账号/Cookie）
- 校验：`uv run python scripts/validate_profile.py <profile.yaml> [--fixture tests/fixtures/<school-slug>]`
  - 与运行时同一套 `load_profile` 规则：schemaVersion、kit 支持、`legal.readOnly=true`、白名单非空、入口/教务主机在白名单内
  - 指定 `--fixture` 时额外校验 `routes.json` 可解析、响应文件存在、所有路由主机在白名单内
- 接入流程与脱敏规范见 [docs/pilot/SCHOOL-ONBOARDING.md](../../docs/pilot/SCHOOL-ONBOARDING.md) 与 [docs/pilot/FIXTURE-GUIDE.md](../../docs/pilot/FIXTURE-GUIDE.md)

## 本地运行与验证（Windows PowerShell 7，在 `apps/campus-connector` 目录）

```powershell
uv sync
uv run ruff check .
uv run pytest -q
uv run python scripts/mcp_smoke.py            # 未配置 profile：8 工具 + calendar NOT_CONFIGURED
uv run python scripts/mcp_smoke.py --fixture  # 虚构 example-univ + fixture：calendar 教学周/未绑定 AUTH_REQUIRED
```

带 fixture profile 手动启动 MCP stdio（供 MCP 客户端接入）：

```powershell
$env:CAMPUS_CONNECTOR_PROFILE = "..\..\packages\contracts\school-profile\examples\example-univ.profile.yaml"
$env:CAMPUS_CONNECTOR_FIXTURE_DIR = "tests\fixtures\example-univ"
$env:CAMPUS_CONNECTOR_SECRET_BACKEND = "memory"
uv run python -m campus_connector
```

## 安全与隐私边界（已落实）

- **凭据不出设备**：学号/密码只经本机回环页提交给本机连接器；密码写入 OS 钥匙串（`keyring`，键为 `<school_id>:<adapter_id>:credentials`）；Cookie 只在内存（`CookieJar`）；`auth_logout` 全部清除；云端、日志、返回值、审计与绑定页响应中均不出现密码、Cookie、完整学号。
- **绑定页**：只监听 `127.0.0.1` 随机端口；一次性令牌 5 分钟有效，成功即失效并关闭监听；`CSP: default-src 'self'`、`Cache-Control: no-store`、`Referrer-Policy: same-origin`（Chromium/Electron 在 `no-referrer` 下提交表单会发送 `Origin: null`，导致同源校验误拒；`same-origin` 仅在同源内保留来源、不向外部泄露令牌），页面无任何外部资源；校验 `Origin/Referer` 同源（`Origin: null` 同样拒绝）；验证码/滑块/MFA 由用户在本机完成，不自动绕过；密码错误（`AUTH_FAILED`）一次即停止并让令牌失效，不自动重试。
- **只读校园**：连接器仅发 GET、登录 POST 与 JSON 协议族的只读查询 POST 表单（不写数据）；写操作无工具、无实现（后续如遇写操作返回 `WRITE_NOT_SUPPORTED` 并给官方入口）。
- **出站限制**：每次请求（含每一跳重定向）校验 `profile.egressAllowlist`；实时传输额外要求域名解析结果全部为公网地址；`30x` 不自动信任；POST 遇到 301/302/303 转 GET 并丢弃请求体（避免密码被带到下一跳）。
- **限速与失败保护**：默认 1 rps；`loginFailureLimit=1`；429 → `RATE_LIMITED`，超时/连接失败 → `UPSTREAM_DOWN`，解析失败 → `SCHEMA_CHANGED`（不返回空数据冒充成功）。
- **审计脱敏**：只记录动作、能力、结果与耗时；`http_client` 只记录 method+url（不回显请求体）。

## 当前限制（M2 范围外，后续切片）

- 实时 HTTP 传输（`LiveHttpTransport`）已实现但未对任何真实学校验证；真实学校接入前需完成书面授权、profile 编写与 fixture/在线联调；目前内置正方 v9 两个协议族模式 `jwglxt_v9`（HTML 页面）与 `jwglxt_v9_json`（JSON 接口），未经验证的第三厂商 kit（强智/学工等）待真实样例后再按 ADR-0004 扩展。
- `auth_bind` 工具调用会阻塞等待用户在本机页面完成；桌面端已通过 stderr 的 `BIND_URL=` 事件打开本机绑定页模态窗口（M4 联调已接通）。
- P1-J 登录与解析补齐（均用匿名 fixture / 合成页面测试）：按 `profile.auth.primary/methods` 分支 `cas` / `jw_password`；`jw_password` 走教务登录页，识别内联 PEM / `modulus+exponent` / 正方 `login_getPublicKey.html` 公钥并以 PKCS#1 v1.5 加密密码后提交，无法获取公钥时返回 `SCHEMA_CHANGED` 且不 POST 密码；验证码/MFA 缺失仍挂起不绕过，错误密码只 POST 一次；会话失效（未绑定、Cookie 清空、401/403/登录页）时从钥匙串读取凭据自动重登**一次**并重试一次，验证码/MFA 阻断或密码错误时返回 `AUTH_REQUIRED`（错误密码同时清除本机凭据防锁号）。
- 真实页面解析扩展：HTML 表格支持表头别名 → 列下标映射（课表/成绩/考试，支持非默认列序与按表头/`id` 识别无 `data-role` 的真实页面），`data-*` 属性仍优先；`jwglxt_v9_json` 优先 POST 表单 `xnm/xqm`（404/405 回退 GET），未传学期时按 profile 校历与当前日期推断当前学期。真实学校仍可能有个性化 HTML/JS 加密变体（如额外盐值/验证码类型），接入前必须取得授权样例做在线联调并补充 fixture，不以 fixture 通过等同于真实学校可用。
- 生产 SMTP/控制面绑定证明上传不在此进程职责内。
