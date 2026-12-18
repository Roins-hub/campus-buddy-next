# ADR-0019 连接器真实登录/解析补齐、桌面端 BYOK 自定义模型与管理台适配器编辑

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（用户要求完成三项并选择桌面端 BYOK 自定义模型）
- 关联：ADR-0002（本地执行 + 云端控制面）、ADR-0004（kit 协议族）、ADR-0008（模型网关）、
  ADR-0014（用户自建学校与自助适配器）、ADR-0016（kit/字段映射/学期编码）、ADR-0017（桌面端体验）

## 背景

P1-I 之后仍有三项影响真实可用性的缺口：

1. 连接器 `cas.py` 只有通用 HTML 表单登录，未按 `authMode` 区分 `cas` / `jw_password`，也不识别正方 v9
   登录页的 RSA 公钥；会话过期需用户重新绑定；真实 HTML 表格（表头/列顺序）与正方 JSON POST 表单未覆盖。
2. 控制面模型网关默认 `mock`，真实 OpenAI 兼容模型只能由部署方在控制面 `.env` 配置；
   用户希望能在桌面端自行配置自定义模型（自定义 Base URL / 模型名 / API Key，BYOK）。
3. 自建学校适配器只能在桌面端由创建者修改，管理台 `school_admin` / `platform_admin` 无法维护。

## 选项

- 连接器真实登录：新增第三方加密库 vs 纯标准库实现 PKCS#1 v1.5；采用**纯标准库**（零新增依赖，无许可门禁变化），
  只做加密不做解密，公钥来源支持内联 PEM / 内联 `modulus+exponent` / 正方 `login_getPublicKey.html`。
- 静默重登：每次请求无限重试 vs **仅一次**从钥匙串读取凭据重登；验证码/MFA 挂起不绕过；错误密码立即清除本机凭据防锁号。
- 真实解析：要求用户配置 CSS 选择器 vs **表头别名列映射**（内建中文别名 + 自定义字段名）与 JSON 优先 POST 表单、
  404/405 回退 GET；不暴露 DOM 选择器给普通用户，避免配置负担与误配。
- 桌面端模型配置：仅控制面统一配置 vs 管理台配置 vs **桌面端 BYOK（用户拍板）**：
  - 非密钥配置写 `userData/model/model-settings.json`，API Key 经 `safeStorage`（不可用时退回 `plain:` 演示编码）
    加密写 `model-secret.json`，渲染层只拿 `apiKeySet/apiKeyMasked`；
  - 每次运行由桌面主进程把 `byokModel` 附带到本机回环的 agent-runtime 运行请求，agent-runtime 用
    `ByokModelClient` 直连用户配置的 `OpenAI 兼容 /chat/completions`（支持 SSE 与非流式 JSON、工具调用），
    知识库检索仍走控制面；API Key 只在内存与本次请求头，不落盘、不写日志、不出现在事件中；
  - 未启用时完全沿用控制面模型网关（`/v1/ai/chat`）。
- 管理台适配器编辑：复用控制面自助适配器校验/生成逻辑，新增管理端
  `GET/PUT /v1/admin/schools/{school_id}/adapter`，按 `platform_admin` / 本校 `school_admin` 做范围隔离，
  审计 `actor_type=admin`；管理台 BFF 白名单放行并在 `SchoolsPanel` 增加“适配器配置”面板。

## 结论

- **连接器**：
  - `cas.py` 按 `profile.auth.primary/methods` 分支 `cas` / `jw_password`；
  - 新增 `rsa_util.py`：解析 `{modulus, exponent}`（base64/hex）与 PEM SubjectPublicKeyInfo（最小 DER 解析），
    PKCS#1 v1.5 随机非零填充加密密码后再提交；无法获取/解析公钥时返回 `SCHEMA_CHANGED` 且不 POST 密码；
  - 验证码缺失仍抛 `CAPTCHA_REQUIRED`、MFA 抛 `MFA_REQUIRED`、错误密码只 POST 一次（`loginFailureLimit=1`）；
  - `runtime.py` 会话失效（未绑定、Cookie 清空、服务端 401/403/登录页）时读取钥匙串凭据自动重登**一次**并重试一次；
    验证码/MFA 阻断时返回 `AUTH_REQUIRED` 并提示重新绑定；`AUTH_FAILED` 清除本机凭据避免后续重复尝试锁号；
  - `jwglxt.py` 真实表格解析增加表头别名 → 列下标映射（课表/成绩/考试，支持非默认列序与无 `data-role` 的真实页面
    按表头/`id` 识别），保留 `data-*` 属性优先；`jwglxt_v9_json` 优先 POST 表单 `xnm/xqm`，404/405 回退 GET，
    未传学期时按 profile 校历与当前日期推断当前学期。
- **桌面端 BYOK**：
  - 新增 IPC `campus:model:get` / `set` / `test`（zod 校验 + channels.yaml 契约），
    `ModelConfigService` 负责校验、加密保存、掩码与连通性测试（优先 `GET /models`，404/405 回退最小
    `/chat/completions`，区分 401/403、400/404/422、429、网络失败）；
  - “我的”页新增“助手模型（BYOK 自定义模型）”卡片：启用开关、常用预设（OpenAI/DeepSeek/通义千问兼容/Ollama/LM Studio）、
    自定义 Base URL（仅 http/https、禁止内嵌凭据与查询参数，自动剥离/拼接 `/chat/completions`）、模型名称、API Key
    （留空保持、支持清除）、保存、测试连接与模型列表；助手页在启用时显示“自定义模型 · 模型名”徽标；
  - agent-runtime `RunCreateRequest` 增加可选 `byokModel`（OpenAPI 已更新），`ByokModelClient` 负责 OpenAI 工具定义与
    `toolCalls/toolCallId` 转换、SSE/JSON 解析与错误映射（`MODEL_AUTH_FAILED` / `MODEL_CONFIG_INVALID` /
    `MODEL_UNAVAILABLE` / `RATE_LIMITED`），API Key 不进入事件或错误信封。
- **管理台适配器编辑**：控制面新增管理端适配器读写接口并审计；BFF 放行；`SchoolsPanel` 每所学校提供
  “适配器配置”按钮，面板支持认证方式/验证码类型/kit/认证入口/教务根地址/三条路径/6 个字段映射/3 个学期编码，
  保存后刷新 profile 版本与能力展示。

## 影响

- 连接器无新增第三方依赖；`AUTH_FAILED` 后清除本机凭据属于安全行为变化（需重新绑定）。
- BYOK 下模型调用不再经过控制面模型网关：回答内容与工具查询结果直接发往用户配置的模型地址，界面明确提示；
  知识库检索仍由控制面提供（需要控制面可用），工具桥仍只读。
- 离线演示（mock）模式下 BYOK 设置可保存/测试，但对话仍使用本地演示回答（界面已说明）；真实模式生效。
- 管理台新增接口遵循既有管理员范围隔离与审计，不改变高风险操作双人复核范围。

## 验证

- 连接器：新增 `tests/test_real_login_and_parsing.py`（RSA 加密可解密校验、内联公钥、验证码/错误密码/MFA/公钥失败、
  401 与会话失效单次静默重登、错误密码清凭据不重试、验证码重登需重绑、真实表头列序解析、JSON POST 推断学期），
  全量 **67 pytest + ruff** 通过。
- agent-runtime：新增 `tests/test_byok.py`（直连自定义 URL/Key、工具调用转换、401 映射且不泄露 Key、非流式 JSON、
  URL 校验），全量 **37 pytest + ruff** 通过。
- 桌面端：新增 `model-config.test.ts`、`model-byok-chat.test.ts` 与 IPC 设置用例，全量 **106 vitest**（8 组真实集成
  默认跳过）+ typecheck + build 通过。
- 控制面：新增 `test_admin_adapter.py`（平台管理员/本校 school_admin 可改、跨校 403、422 校验、审计），
  全量 **101 pytest + ruff** 通过；OpenAPI 契约操作集更新并通过。
- 管理台：`npm run typecheck` 与 `next build` 通过。
- 契约：`validate_contracts.py` 22 项、`check_contract_refs.py` 277 项、文档相对链接检查通过。
