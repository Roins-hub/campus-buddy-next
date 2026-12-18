# P1-H 自助适配器连接自测与配置完善 · 计划与验收对照

> 目标：延续 P1-G，让用户在添加/维护自己的学校时就能验证适配器配置是否正确：
> 控制面提供不落库的 profile 预览、连接器提供只读诊断工具、桌面端在添加学校表单与学校卡片上展示诊断报告，
> 并补齐高级配置说明。架构决策见 [ADR-0015](../adr/0015-self-adapter-diagnostics.md)，
> 契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.9.0）。

## 1. 范围与口径

- **控制面预览**：`POST /v1/schools/adapter/preview`（用户 JWT，不落库/不写审计/不发外部请求）：
  复用创建/更新相同的 URL/路径校验，返回占位学校标识 `preview-school`、预览版本 `YYYY.MM.0`、空校历的预览 profile。
- **连接器只读诊断**：MCP 工具 `adapter_diagnose`（不加入助手工具白名单）：
  - 检查 profile/字段完整性、认证入口登录表单检测（含验证码/二次验证提示）、课表/成绩/考试路径可达性、
    校历配置情况、只读与登录失败保护；
  - 输出 `{overall: pass|warn|fail, checks: [{id,label,status,message}]}`；未配置 profile 返回 `NOT_CONFIGURED`；
  - 经既有 HttpClient（每跳 egress 白名单、限速、超时、审计），不登录、不提交凭据、不返回 HTML 原文。
- **桌面端**：
  - IPC `campus:school:diagnoseAdapter`（`schoolSlug` 与 `adapter` 二选一）；草稿先经控制面预览，再用独立临时连接器子进程诊断并关闭，
    不打断当前学校绑定会话；已保存学校走 `GET /schools/{slug}/adapter`，未配置时直接返回可读报告；
  - 添加学校表单高级配置区：默认路径/字段映射/能力/出站白名单/只读声明说明 + “测试配置并诊断连接”按钮 + 内联诊断报告；
  - 用户自建且具备 academic 能力的学校卡片：显示“诊断适配器”按钮与同一报告面板；
  - Mock 模式返回同结构模拟报告（离线演示）。
- **不做**：不登录验证账号密码、不验证登录后解析结构、不自定义字段映射/新增协议族 kit、云端主动探测学校 URL、新增第三方依赖。

## 2. 任务拆分与交付

### H0 契约与文档
- OpenAPI 0.9.0：`POST /schools/adapter/preview` + `SchoolAdapterPreview`；
- 工具描述符 `packages/contracts/tools/campus/adapter_diagnose.json`；
- `ipc/channels.yaml` 新增 `campus:school:diagnoseAdapter`；`capabilities.yaml` CAP-SCHOOL 同步；
- 新增 ADR-0015、本计划、ADR 索引；契约三项校验通过。

### H1 控制面
- `SchoolAdapterPreviewIn`、`self_service.preview_adapter`、`POST /schools/adapter/preview`；
- 测试：认证、不落库、校验失败 422、能力/白名单/预览版本格式。

### H2 连接器
- `cas.inspect_login_page`、`diagnostics.py`（run_adapter_diagnostics）、`ConnectorRuntime.adapter_diagnose`、
  `server.py` 暴露 `adapter_diagnose`；
- 测试：example-univ fixture 全通过且不泄露 HTML、路径 404/超时/认证入口 404 分类、空校历 warn、
  未配置 profile `NOT_CONFIGURED`；tools 契约测试更新。

### H3 桌面端
- 类型/bridge/preload/ipc-schemas/backend types/control-plane client（`previewSchoolAdapter`）/
  RealConnectorAdapter 与 MockConnector（`diagnoseAdapter`）/ipc.ts（`campus:school:diagnoseAdapter`）/
  main/index.ts（临时诊断连接器）/SchoolSelect.tsx（测试按钮、诊断面板、已保存学校诊断、高级配置说明）；
- 单测更新：控制面客户端预览解析、IPC 诊断草稿与已保存学校、参数二选一校验、mock 诊断、真实连接器映射。

### H4 真实集成
- 扩展 `tests/integration-user-school.test.ts`：`POST /schools/adapter/preview` 生成 profile 且不落库；
- 扩展 `tests/integration-real.test.ts`：真实 Python 连接器执行 `adapter_diagnose` 对 example-univ fixture 返回 `overall=pass`。

### H5 验收收尾
- 文档：根/控制面/连接器/桌面端 README、HANDOVER §19；全量校验与真实集成；
- 分支 `feat/p1-h-adapter-diagnostics` → PR → CI 9/9 全绿 → merge main。
