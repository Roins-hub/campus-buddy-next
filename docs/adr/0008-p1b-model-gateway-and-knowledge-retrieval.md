# ADR-0008 P1-B 模型接入与知识库检索方案

- 状态：已接受
- 日期：2026-12-17
- 决策者：用户、接手工程师
- 关联：[总体架构](../architecture/ARCHITECTURE.md) §3.3/§3.5/§4.8；[P1-A 计划](../handover/P1-A-PLAN.md)；[能力目录](../../packages/contracts/capabilities/capabilities.yaml)

## 背景

P1-A 已完成账号/校园绑定/教务查询/桌面端与真实三端联调（虚构 `example-univ` + fixture）。P1-B 要落地 `F-KNOWLEDGE-01` 与 `F-ASSISTANT-01/02/03`（产品验收 05-A1～A9）。开工前需确认模型接入路线、默认供应商、P1-B 最小范围与知识库检索实现，避免供应商锁定、数据越界与范围失控。

## 选项

| 维度 | 选项 | 结论 |
| --- | --- | --- |
| 模型接入 | A. 控制面云端 AI 网关 + OpenAI 兼容适配器；B. 本地部署模型（Ollama/vLLM）；C. 云端为主 + 本地降级 | 选 **A**：Key 只在控制面（零留存/计量/限流/学校策略过滤）；`agent-runtime` 只调控制面 `/v1/ai/chat`，不持 provider Key；测试用 mock/回放上游 |
| 默认供应商 | 暂不绑定 / 通义千问 / DeepSeek / 豆包 | 选 **暂不绑定**：只约定 OpenAI 兼容协议与 `base_url/api_key/model` 配置；拿到 Key 后切换，不锁死厂商 |
| P1-B 范围 | 严格按能力表 / 加通知聚合 / 加网办办事查询 | 选 **严格按能力表**：仅 `F-KNOWLEDGE-01` + `F-ASSISTANT-01/02/03`；05-A4 办事类由知识库《办事指南》文档 + 官方入口链接覆盖；不做通知聚合、网办工具、搭子卡片（依赖 P1-C）、多智能体 |
| 知识库检索 | 中文关键词/BM25 优先 + 预留向量 / 直接 pgvector + embedding / BM25+向量混合 | 选 **中文关键词/BM25 优先 + 预留向量接口**：中文字符 bigram + BM25，返回标题/页码/来源；零外部依赖、离线与 SQLite 可测；`EmbeddingProvider` 接口与 `embedding` 字段预留，pgvector 后续按配置增强 |

## 结论

1. **控制面 AI 网关**：实现 `GET /v1/ai/models`（按学校 `policy.modelAllowlist` / `allowCloudOrchestration` 过滤并标 `allowed`）与 `POST /v1/ai/chat`（SSE，OpenAI 兼容字段，支持 `tool_calls` 增量；上游适配器可配置；默认 mock 上游用于本地/CI）。零留存：只记录 `ai_usage`（模型/token/延迟/用途），不存 prompt/response 正文；按用户+设备限流。
2. **控制面知识库**：新增 `knowledge_doc` / `knowledge_chunk`（`school_id` 隔离，RLS 随 P1-D 补齐；P1-B 用仓储层过滤 + 租户测试），CLI/seed 入库（P1-B 不暴露管理写入 HTTP；管理台上传在 P1-D 补契约）；`POST /v1/knowledge/search` 实现 BM25 检索，返回 `KnowledgeChunk`（docId/docTitle/page/snippet/sourceUrl/score）。
3. **agent-runtime**：新增本地契约 `packages/contracts/openapi/agent-runtime.v1.yaml`：`POST /v1/runs`（立即返回 runId）、`GET /v1/runs/{run_id}/events`（SSE）、`POST /v1/runs/{run_id}/cancel`。单 Agent 工具循环（`AgentRuntime` 接口包住编排，默认轻量实现；camel-ai 作为可替换引擎，不启用多智能体）；工具注册表按学校 capabilities 过滤（4 个教务 MCP 工具 + `knowledge_search`）；提示词策略（引用强制、无依据声明、注入防护、写操作拒绝、不索要密码）；脱敏器（学号/姓名/手机号；L2 仅摘要化，L3 永不进入模型）；会话历史仅本地内存（按 `conversationId`，`resetHistory`/换号/切校清空）。
4. **工具连接方式**：桌面端在 P1-A 已持有唯一已绑定的本地连接器会话；P1-B 的 agent-runtime 支持两种只读工具来源：
   - 桌面传入的本机回环 `toolBridge`（复用桌面 `connector` 会话，127.0.0.1 + 每次运行令牌）；
   - 内置 MCP stdio 客户端（独立运行/测试场景，连接器 fixture）。
   两者共用同一工具白名单（4 个教务只读工具），不增加写能力。
5. **桌面端**：助手页（流式回答、工具卡片（中文动作名/摘要/失败下一步）、引用列表、取消/重试、未绑定引导、空态/错误映射）；主进程转发 `campus:chat:*` 到 agent-runtime 并把 SSE 事件转成 `campus:chat:event`；切校/换号/退出登录时更换 `conversationId` 并清空本地会话与事件状态。默认 `mock` 模式提供本地 mock 助手事件流用于离线演示；`real` 模式启动 agent-runtime 子进程。
6. **默认假设**：会话历史仅本机保存、不云同步；首次提问前一次性告知"问题与脱敏后的必要字段会发送给模型"；知识库 P1-B 用 CLI/seed 入库；CI 使用 mock 模型上游与 fixture 制度文档，不依赖外网与 Key。

## 影响

- 契约：新增 `packages/contracts/openapi/agent-runtime.v1.yaml` 并纳入 `validate_contracts.py`；控制面 OpenAPI 的 `/knowledge/search`、`/ai/models`、`/ai/chat` 从契约变为实现；`capabilities.yaml` 能力与功能 ID 不变。
- 控制面新增 knowledge / ai 域、模型与迁移（`0002_p1b_knowledge_ai`）；新增 `scripts/ingest_knowledge.py` 或 `python -m app.knowledge.seed`。
- `agent-runtime` 从占位变为实现；`desktop` 新增助手页与 chat 转发；CI 增加 P1-B 测试（控制面 pytest、agent-runtime pytest、桌面 vitest/集成）。
- 不改变既有红线：凭据不上云、L3 永不进模型、只读校园、kit+profile 多校、不复制 Mote/Eigent。

## 验证

- 契约校验通过（新增 agent-runtime spec 纳入校验）；能力/功能/渠道引用无漂移。
- 控制面：`/knowledge/search` BM25 命中与引用字段、无结果返回空 chunks、跨校隔离；`/ai/models` 按学校策略过滤；`/ai/chat` SSE 透传 mock 上游（含 tool_calls）、零留存（`ai_usage` 无正文）、限流 429。
- agent-runtime：`/v1/runs` SSE 事件顺序与取消；单 Agent 工具循环（调课表/成绩/考试、知识库检索）；引用强制与无依据声明；未绑定/工具失败提示；换会话不串上下文；日志无 L2 原文/无 token。
- 桌面端：助手页流式/工具卡片/引用/取消/换号清空；mock 与 real（agent-runtime HTTP/SSE）路径单测；端到端 05-A1～A9 关键场景（fixture 课表 + fixture 制度文档 + mock 模型上游）。
