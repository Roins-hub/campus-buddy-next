# P1-B 详细计划：助手闭环

| 项 | 内容 |
| --- | --- |
| 阶段 | P1-B（MVP 第二段） |
| 目标 | 在 P1-A 的学校/绑定/只读教务数据之上，交付「校内制度检索（带引用）+ 对话式问答 + 工具卡片 + 流式输出」的最小助手闭环 |
| 入口功能 | `F-KNOWLEDGE-01`、`F-ASSISTANT-01/02/03` |
| 涉及能力 | `CAP-KNOWLEDGE`、`CAP-ASSISTANT`（均为 `mvp`） |
| 依据 | `docs/product/campus-buddy-product-scope-v1.md` 验收 05-A1～A9、`docs/adr/0008-p1b-model-gateway-and-knowledge-retrieval.md`、`packages/contracts/` |
| 状态 | 已完成（B0–B5），联调基于虚构 `example-univ` + 匿名化 fixture；真实学校与真实模型接入待后续 |

---

## 1. 已确认的方案决策（用户确认 + ADR-0008）

| 决策项 | 结论 |
| --- | --- |
| 模型接入路线 | 控制面云端 AI 网关 + OpenAI 兼容适配器；模型密钥只在控制面；零留存（只记用量计量）、按用户限流、按学校策略过滤（`allowCloudOrchestration`/`modelAllowlist`）；`mock` 回放模型用于本地/CI 可测 |
| 默认厂商 | 暂不绑定厂商：只约定 OpenAI 兼容协议与环境变量（`CAMPUS_CP_AI_BASE_URL/AI_API_KEY/AI_MODELS/AI_DEFAULT_MODEL`）；P1-B 先用 `ai_provider=mock` 跑通，填入 Key 即可切换 |
| 最小切片范围 | 严格按能力表：仅 `F-KNOWLEDGE-01` + `F-ASSISTANT-01/02/03`（验收 05-A1～A9）；05-A4 办事类用知识库办事指南文档 + 官方入口覆盖；不做通知聚合、网办工具、搭子卡片；不扩大 MVP（无实时 IM、图片/视频上传、跨校社交、创作工作台） |
| 学校制度检索第一版 | 中文关键词/BM25 优先（CJK bigram 分词 + BM25），`knowledge_chunk.embedding` 列预留向量接口；按 `school_id` 严格隔离 |
| 会话历史 | 仅本机内存保存（`conversationId` 维度，`resetHistory`/换校/换号/退出清空），不云同步 |
| 首次提问告知 | 渲染层首次提问前一次性告知「问题与脱敏后的必要字段会发送给模型」，确认后记入本地设置 `chatAiNoticeAcknowledged` |
| 知识库入库方式 | P1-B 使用控制面 CLI/seed（`python -m app.seed` / `python -m app.seed_knowledge`）；管理台上传入库放 P1-D 补契约 |
| CI 策略 | 控制面 `ai_provider=mock` + fixture 知识库文档 + 真实 agent-runtime / 连接器 / 桌面客户端跑集成测试 |

## 2. 不做什么（P1-B 明确排除）

- 实时 IM、图片/视频上传、跨校社交、跨校数据聚合、创作工作台。
- 校园写操作：不代提交选课、评教、请假、缴费；涉及办理只给指南与官方入口并声明需本人提交。
- 通知聚合、网办大厅工具调用、搭子卡片、多智能体编排（camel-ai 保留为可替换依赖，不启用多智能体）。
- 真实模型厂商 Key 与真实学校数据接入（仅预留配置与协议）。

## 3. 红线（每步自检）

- L3 凭据（密码、Cookie、验证码、完整学号）永不上云、不进模型上下文、不进日志与事件；云端只存随机 `subjectRef` + 掩码账号。
- 校园只读：agent-runtime 与桌面工具桥只暴露 4 个只读教务工具白名单；`knowledge_search` 只读公开制度文档。
- access token 只在本地主进程/agent-runtime 内存与 127.0.0.1 请求头中使用，不落盘、不写日志、不进入事件 payload；toolBridge 令牌每次运行一次性签发并在运行结束/取消/重置时吊销。
- 回答面向用户不出现工具英文名、内部标识或系统提示词；制度回答必须有引用，无依据要明说，不得编造条款；工具失败给原因与下一步，不复用旧数据。
- 不复制 Mote/Eigent 代码、提示词、UI 素材、字体或截图（桌面端 UI 为 clean-room）。

## 4. 里程碑与交付状态

### B0 契约与 ADR（完成）

- 新增 `docs/adr/0008-p1b-model-gateway-and-knowledge-retrieval.md` 并更新 ADR 索引。
- 新增 `packages/contracts/openapi/agent-runtime.v1.yaml`（本地运行时 `POST /v1/runs`、`GET /v1/runs/{run_id}/events` SSE + `Last-Event-ID`、`POST /v1/runs/{run_id}/cancel`、`Problem` 错误信封、`Citation`/`RunEvent`/`ToolBridge` 等 schema）。
- 控制面 OpenAPI 补充：`GET /ai/models` 可选 `schoolId` 与 400；`ChatMessage` 支持 `toolCalls`；`POST /ai/chat` 约定 `tools`（工具名数组）。
- `validate_contracts.py` 改为遍历校验全部 `openapi/*.yaml`。

### B1 控制面知识库（完成）

- 模型：`knowledge_doc`（学校、标题、来源 URL、license、sha256、状态）、`knowledge_chunk`（页码、章节、正文、可空 `embedding`）；Alembic 迁移 `0002_p1b_knowledge_ai`。
- 入库：`ingest_doc`/`ingest_plain_text`（按 `school_id + source_url + sha256` 幂等切片入库）；`seed.py` 与 `python -m app.seed_knowledge` 写入 3 份示例文档（补考申请指南、学生请假办理指南、成绩复核办法）。
- 检索：`POST /v1/knowledge/search`（中文 bigram + BM25，标题加权，返回 `docId/docTitle/page/snippet/sourceUrl/score`；严格按学校与 active 文档过滤，无跨校结果）。

### B2 控制面 AI 网关（完成）

- `GET /v1/ai/models`（按学校策略与 provider 就绪状态计算 `allowed`）；`POST /v1/ai/chat` SSE：`mock` 确定性回放 provider（支持工具调用协议与 05-A1/A2/03/A4/A8/A9 回复形态）与 `openai_compatible` 透传适配器。
- 零留存：只写 `ai_usage`（用户/设备/学校/模型/token 计数/延迟），无正文字段；按 `userId:deviceId` 滑动窗口限流（429 `RATE_LIMITED_API` + `Retry-After`）；上游错误转 SSE error 帧。
- 演示学校 `example-univ` seed 策略 `allowCloudOrchestration: true`（注释说明仅演示放宽；真实学校默认收紧）。

### B3 本地 agent-runtime（完成）

- `main.py`：`/healthz`、`/v1/runtime`（`engine=single-agent`、`agents=["campus-assistant"]`）、`POST /v1/runs`（202）、`GET /v1/runs/{run_id}/events`（SSE，`id=seq`，支持 `Last-Event-ID`）、`POST /v1/runs/{run_id}/cancel`、统一 `application/problem+json`。
- 单 Agent 工具循环：按 `capabilities` 过滤教务工具 + `knowledge_search`；模型流式 delta 转 `message.delta`；`tool.call/tool.result` 中文标题与摘要；`run.completed` 带引用与工具次数；`run.failed` 带 `kind/message/retryable`；取消立即终态且不再追加事件；token 归属校验（不同令牌 401）；会话历史仅内存、`resetHistory` 可清。
- 两种只读工具来源：桌面提交的本机回环 `toolBridge`（`HttpToolBridgeProvider`）与独立运行用 `McpStdioToolProvider`（白名单 4 个教务工具）；`knowledge_search` 直连控制面。
- 策略与脱敏：系统提示词（引用、绑定引导、不索要凭据、不代提交、只答当前账号/学校、不暴露工具英文名）+ `CURRENT_CONTEXT`；参数摘要剔除敏感键；日志/摘要保守脱敏；32 项 pytest。

### B4 桌面端助手（完成）

- 主进程：`ToolBridgeServer`（127.0.0.1 随机端口、一次性 Bearer 令牌、白名单与入参校验、64KB 请求体上限）、`AgentRuntimeClient`（创建运行 / SSE 解析 / 取消 / Problem 映射）、`AgentRuntimeSupervisor`（venv Python 优先按需拉起并等待 `/healthz`，退出清理）、`RealChatBackend`（转发事件、失败映射、取消/重置/令牌吊销）。
- IPC：`campus:chat:send` / `campus:chat:cancel`（zod 严格校验）、主进程事件推送 `campus:chat:event`；preload 暴露 `chat.send/cancel/onEvent`（可变订阅，无通用 ipcRenderer）；换校/换号/绑定变化/登录/退出调用 `chat.reset()`。
- 渲染层：「助手」页（默认页签）：首次 AI 告知确认、消息流、流式增量、工具卡片、引用列表（外链白名单打开来源）、停止回答、失败重试/重新生成、清空会话、未绑定提示、建议问题、会话在换校/换号/退出时取消并重建 `conversationId`；事件归约纯函数 `chat-model.ts`。
- mock 模式 `MockChatBackend`：离线确定性规则 + 示例知识库与连接器查询，事件结构与真实运行时一致。
- 49 项 vitest 通过（另真实集成默认跳过）：IPC zod/处理器全链路、工具桥、agent-runtime 客户端、真实助手链路、事件归约、mock 助手。

### B5 联调验收与收尾（完成）

- `tests/integration-chat.test.ts`：真实控制面（mock 模型 + seed 知识库）+ 桌面 supervisor 拉起的真实 agent-runtime + 真实 Python 连接器（fixture）+ 桌面真实客户端/工具桥/事件归约，覆盖 05-A1～A9 可自动化部分与首 token 延迟、隐私不泄露断言。
- CI `integration` job 同步 `apps/agent-runtime`、设置 `CAMPUS_CP_AI_RATE_LIMIT_PER_MINUTE=120` 与 `CAMPUS_DESKTOP_AGENT_RUNTIME_URL=http://127.0.0.1:18765`，同时运行 `integration-real.test.ts` 与 `integration-chat.test.ts`。
- 文档与配置更新：根 README、`services/control-plane/README.md` 与 `.env.example`、`apps/desktop/README.md`、`apps/agent-runtime/README.md`、本计划与 ADR 索引。

## 5. 验收对照（05-A1～A9）

| 验收 | 实现机制 | 自动化覆盖 |
| --- | --- | --- |
| 05-A1 明天课表含日期/星期/教学周/课程/教室且与课表页一致 | agent-runtime 调 `academic_get_schedule`（经 toolBridge 复用已绑定连接器）→ 控制面 mock 模型按 `CURRENT_CONTEXT` 与工具结果格式化；数据源与课表页共用连接器 | B2 `test_ai.py` 课表用例；B4 `real-chat.test.ts`；B5 集成测试对比 `connector.schedule({day:'tomorrow'})` |
| 05-A2 本周剩余课时剔除已过去课程 | 模型根据上下文星期/小时与本周课程列表过滤已过去课程并说明已剔除 | B2 `test_ai.py`（周四 18:00 只剩周五）；B4 `mock-chat.test.ts`；B5 集成测试按当前时间计算期望 |
| 05-A3 规章先检索带文档名+页码，无结果明说 | 提示词强制先调 `knowledge_search`；BM25 返回页码/来源/摘录 → 引用列表；无命中输出明确说明且无引用 | B1 `test_knowledge.py`；B2 `test_ai.py`；B3 工具循环与引用测试；B5 集成测试 |
| 05-A4 办事类给名称/入口/材料并声明需本人提交 | 知识库含请假/补考办事指南文档（网办大厅/材料/流程），回答附官方入口与「我不能代为提交」声明 | B5 集成测试「学生请假怎么办理」；B4 mock 助手单测 |
| 05-A5 不出现内部标识/工具英文名 | 提示词规则 + 工具卡片固定中文标题 + 事件不输出系统提示词；工具英文名仅在内部 `tool` 字段 | B3 策略/事件测试；B4 归约与链路测试；B5 集成测试遍历回答断言 |
| 05-A6 工具失败给原因+下一步不用旧数据 | 工具失败信封透传给模型；mock 模型按 `AUTH_REQUIRED/UPSTREAM_DOWN/...` 给原因与下一步；运行结束不缓存旧结果 | B2 `test_ai.py` AUTH_REQUIRED 用例；B3 工具失败/提供者异常用例；B5 集成测试未绑定问课表 |
| 05-A7 换号不引用上一账号/跨账号只答当前 | 会话历史按 `conversationId` 隔离；桌面在换校/换号/绑定变化/登录/退出时取消运行并更换 `conversationId`/`resetHistory` | B3 会话隔离与 `resetHistory` 测试；B4 IPC/事件归约/App 重置逻辑；B5 集成测试换绑新学号 + 新会话 |
| 05-A8 未绑定问课表引导绑定不给示例 | 工具返回 `AUTH_REQUIRED`；提示词与回复给绑定入口指引，不展示示例数据 | B2 AUTH_REQUIRED 用例；B4 mock 助手/IPC 测试；B5 集成测试断言不含任何 fixture 课程名 |
| 05-A9 不代提交，不出现「已为你提交」 | 提示词禁止代提交；回复模板带「我不能代为提交」；回答断言不含已提交话术 | B3 提示词测试；B4 mock 助手/IPC 测试；B5 集成测试遍历回答 |

## 6. 后续（非 P1-B 范围）

- P1-C 搭子广场与审核、P1-D 管理台/隐私/知识库后台上传入库、P1-E 发布硬化（正式签名、自动更新、侧车打包）。
- 真实云端模型接入（在控制面配置 OpenAI 兼容协议地址与 Key 后灰度验证）、真实学校制度文档入库与授权、跨设备/多会话管理（若产品确认）。
