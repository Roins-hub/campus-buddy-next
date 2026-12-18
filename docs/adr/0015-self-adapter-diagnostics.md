# ADR-0015 自助适配器连接自测与诊断

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（P1-H 自助适配器自测与配置完善拍板）
- 关联：ADR-0003（凭据永不上云）、ADR-0004（适配器 kit 与学校 profile）、
  ADR-0014（用户自建学校与自助适配器配置）、`docs/handover/HANDOVER.md` §6、
  `packages/contracts/openapi/campus-buddy.v1.yaml` 0.9.0

## 背景

P1-G 允许用户在桌面端自由添加学校并填写简化适配器配置，但存在两个使用痛点：

- 配置写错（认证入口打不开、登录页不是账号密码表单、课表/成绩/考试路径 404、域名无法解析）时，
  用户要到“绑定/查询课表”阶段才收到笼统错误，不知道是哪一项配置出了问题；
- 添加学校表单内没有“先测一下再提交”的能力，高级配置的默认路径、字段映射、能力与出站白名单缺少说明。

约束：校园系统通常只在校内网/VPN 可达，云端控制面不应主动请求用户填写的任意 URL（SSRF 风险且网络不通）；
诊断必须保持只读、不登录、不提交凭据、不返回页面原文，也不能把校园凭据/HTML 写入日志或云端。

## 选项

1. **控制面预览 profile + 本机连接器只读诊断（采用）**：
   - 控制面新增 `POST /v1/schools/adapter/preview`：复用与创建/更新相同的校验规则生成预览 profile，
     不落库、不写审计、不发起任何外部请求；供桌面端在不保存学校的情况下测试草稿配置；
   - 连接器新增 MCP 工具 `adapter_diagnose`：在用户本机按当前/预览 profile 做只读探测（登录页 GET、
     课表/成绩/考试路径 GET、字段与安全配置检查），返回结构化 `checks` 列表（`pass|warn|fail` + 可读原因）；
   - 桌面端在主进程用独立临时连接器子进程执行诊断，避免打断当前学校的绑定会话；结果在表单/学校卡片展示。
2. **控制面代替客户端探测学校系统**：会把用户填写的任意 URL 暴露给云端请求（SSRF/内网探测面），
   且校内系统云端通常不可达，不采用。
3. **只在绑定/查询失败时展示错误**：无法提前定位路径/登录页/域名问题，不采用。

## 结论

### 1. 控制面预览（契约 0.9.0）

- `POST /v1/schools/adapter/preview`（用户 JWT）：请求 `SchoolAdapterPreview { name?, shortName?, config }`，
  `config` 校验规则与创建/更新完全一致（https 公网域名、拒绝 IP/localhost/私有域/非 443 端口/查询片段、路径安全字符且禁 `..`/`//`）。
- 响应 `SchoolAdapterOut`：`available=true`、能力 = 所选认证方式 + `academic.calendar/schedule/grades/exams`、
  `config` 规范化值、`profile` 为连接器可加载的完整 profile；占位学校标识 `preview-school`、
  预览版本 `YYYY.MM.0`、空校历（terms 为空、anchor 当日第 1 周），不写数据库、不写审计、不访问外网。

### 2. 连接器只读诊断工具 `adapter_diagnose`

- 契约工具描述符 `packages/contracts/tools/campus/adapter_diagnose.json`，输出 `{ok, data?: {overall, checks[]}, error?}`；
  未配置 profile 时返回 `NOT_CONFIGURED`（不返回伪数据）；有 profile 时 MCP 调用本身返回 `ok=true`，
  由 `overall`（任一项 `fail` 则 `fail`，否则任一项 `warn` 则 `warn`，否则 `pass`）与 `checks` 表达结果。
- 检查项（顺序固定，`id` 稳定）：
  1. `profile`：profile 已加载、kit 受支持、egressAllowlist 非空；
  2. `profile_fields`：认证入口/教务根地址为 https、三条路径非空且以 `/` 开头、默认字段映射
     （`courseName/teacher/weekday/periods/weeks`）齐全；
  3. `auth_page`：按 egress 白名单 GET 认证入口，解析 HTML 是否包含密码登录表单；检测到表单 `pass`，
     登录页有验证码/滑块时在消息中提示，检测到二次验证标记时 `warn`，未检测到密码表单（前端渲染/单点跳转/结构变化）
     `warn`，维护页或不可达/超时/HTTP 错误 `fail`；
  4. `academic_schedule` / `academic_grades` / `academic_exams`：GET 对应页面路径，2xx `pass`（提示未登录仅检查可达，
     内容结构需绑定后验证），4xx `fail`（提示检查页面路径），超时/连接失败/5xx `fail`（提示学校系统不可用）；
  5. `calendar`：profile 已配置学期校历 `pass`（显示当前学期与教学周），未配置 `warn`（提示在管理台维护校历，
     避免课表教学周按第 1 周猜测）；
  6. `security`：`legal.readOnly=true` 且 `loginFailureLimit=1` 为 `pass`，否则 `fail`。
- 所有探测经既有 `HttpClient`（每跳 egress 白名单、限速、超时、审计）发起；不登录、不提交表单、不持久化 Cookie；
  检查消息不包含 HTML 原文、完整 URL 查询参数或任何凭据；诊断审计仅记录动作/能力/成功与否/耗时。
- 诊断工具不加入 agent-runtime 的助手工具白名单（`ALLOWED_CAMPUS_TOOLS`），仅由桌面端直接调用，避免对话中触发网络探测。

### 3. 桌面端行为

- 新增 IPC `campus:school:diagnoseAdapter`：请求 `{schoolSlug}` 或 `{adapter, name?, shortName?}` 二选一；
  - 草稿配置：先调控制面预览接口拿到 profile，再写入 `userData/profiles/diagnose-preview.profile.json`，
    用独立临时 `McpConnectorClient`（禁用默认 fixture，按生成 profile 出站）执行 `adapter_diagnose`，完成后关闭子进程，
    不干扰当前已选学校连接器与绑定会话；
  - 已保存学校：读取 `GET /schools/{slug}/adapter`，`available=false` 时直接返回“未配置自助适配器”报告，
    否则写入 `userData/profiles/<slug>.profile.json` 后同样用临时连接器诊断。
  - 响应 `{ok, report?: {overall, checks, capabilities?, hosts?, profileVersion?}, error?}`；
    `hosts` 取预览/保存 profile 的 egressAllowlist，`capabilities` 取适配器能力列表，便于界面展示“将开通能力/出站白名单”。
- 学校选择页：
  - 添加学校表单高级配置区域补充默认路径、字段映射、能力、出站白名单、只读声明说明，并新增“测试配置并诊断连接”按钮；
    诊断结果以内联面板展示（总体状态、逐项检查、能力/白名单摘要；失败项给出可读修复建议），不影响表单提交；
  - 学校卡片对 `source=user` 且具备 academic 能力的学校显示“诊断适配器”按钮，可随时复测并展示同一报告面板。
- Mock 模式返回与真实结构一致的模拟诊断报告（不访问网络），便于离线演示与 UI 测试。

### 4. 明确不做

- 不登录、不提交任何表单/凭据、不抓取页面正文或课表数据；诊断不等于“验证账号密码正确”或“验证登录后解析结构”；
- 不新增协议族 kit/字段映射自定义编辑（继续使用 jwglxt_v9 默认映射与学期编码）；
- 不让云端控制面主动请求学校 URL；不新增第三方依赖。

## 影响

- 契约：OpenAPI 升至 0.9.0（新增 `POST /schools/adapter/preview` 与 `SchoolAdapterPreview`）；
  新增工具描述符 `tools/campus/adapter_diagnose.json`；`channels.yaml` 新增 `campus:school:diagnoseAdapter`；
  `capabilities.yaml` CAP-SCHOOL 同步（openapi/ipc/tools/events/acceptance）。
- 控制面：`app/domains/school/schemas.py` 新增 `SchoolAdapterPreviewIn`，`self_service.py` 新增 `preview_adapter`，
  `router.py` 新增预览路由；新增测试用例（不落库/校验/能力/白名单/预览版本）。
- 连接器：新增 `diagnostics.py` 与 `cas.inspect_login_page`，`ConnectorRuntime.adapter_diagnose`，
  `server.py` 暴露 `adapter_diagnose`；新增 `tests/test_diagnostics.py` 与契约桩用例更新。
- 桌面端：类型/bridge/preload/zod/backend types/mock/control-plane client（`previewSchoolAdapter`）/
  `RealConnectorAdapter.diagnoseAdapter`/`MockConnector.diagnoseAdapter`/`ipc.ts`/`main/index.ts`
  （临时诊断连接器）/`SchoolSelect.tsx`（测试按钮、诊断面板、已保存学校诊断、高级配置说明）。
- 管理台：无改动；集成：扩展 `integration-user-school.test.ts`（预览接口）与 `integration-real.test.ts`（真实连接器 fixture 诊断）。

## 验证

- 契约三项校验（validate/refs/doc links）与工具契约测试。
- 控制面 pytest：预览不落库、认证、校验失败、能力与 egress 白名单、预览版本格式。
- 连接器 pytest：示例 fixture 全通过、登录页/路径失败与超时分类、空校历告警、未配置 profile 返回 `NOT_CONFIGURED`、不泄露 HTML。
- 桌面 vitest：控制面客户端预览/诊断解析、IPC 草稿/已保存学校诊断与参数校验、mock 诊断、真实连接器诊断映射。
- 真实集成：预览接口生成 profile 且不落库；真实 Python 连接器对 example-univ fixture 诊断 `overall=pass`。
