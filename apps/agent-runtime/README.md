# apps/agent-runtime

校园搭子的本地智能体运行时。仅监听 `127.0.0.1`，由桌面主进程调用；实现 P1-B 的「单 Agent 工具循环 + 流式事件」：

- 模型调用：把脱敏后的对话消息转发到云端控制面 `POST /v1/ai/chat`（SSE），由控制面模型网关统一接入 OpenAI 兼容模型或 mock 模型；模型密钥只在控制面。
- 工具：
  - 教务只读工具（校历/课表/成绩/考试）通过两种来源之一执行：
    - 桌面传入的 `toolBridge`（本机回环 HTTP，复用桌面已绑定的连接器会话，P1-B 桌面端默认）；
    - 内置 MCP stdio 客户端（独立运行/测试用，需配置 `CAMPUS_AGENT_CONNECTOR_COMMAND`）。
  - `knowledge_search` 直接调用控制面 `POST /v1/knowledge/search`（校内制度 BM25 检索，返回引用）。
- 用户访问令牌只在本次运行内用于请求控制面，不落盘、不写入日志；运行历史仅保存在本进程内存（`conversationId` 维度）。

接口契约见 [agent-runtime.v1.yaml](../../packages/contracts/openapi/agent-runtime.v1.yaml)，架构决策见 [ADR-0008](../../docs/adr/0008-p1b-model-gateway-and-knowledge-retrieval.md)。

## 技术栈

- Python 3.12（`requires-python = ">=3.12,<3.13"`）
- FastAPI + Uvicorn + httpx
- camel-ai 保留为可替换编排引擎依赖（P1-B 默认轻量单 Agent 循环，不启用多智能体）
- uv（依赖与虚拟环境管理）

## 目录

```
src/campus_buddy_agent_runtime/
├── __init__.py
├── __main__.py      # 启动入口（uvicorn）
├── config.py        # 环境变量配置（前缀 CAMPUS_AGENT_）
├── errors.py        # AgentError（kind 对齐 contracts/errors/error-codes.yaml）
├── schemas.py       # 请求/响应/事件模型（camelCase）
├── main.py          # FastAPI：/v1/runs、SSE events、cancel、Problem 错误信封
├── runtime.py       # 单 Agent 工具循环、运行事件存储、内存会话历史
├── model_client.py  # 控制面客户端：模型列表、知识检索、SSE 对话流解析
├── tools.py         # 工具白名单、capabilities 过滤、toolBridge HTTP、MCP stdio
└── policy.py        # 提示词策略、工具卡片摘要、引用提取、脱敏
tests/
├── fakes.py                 # 脚本化模型/工具替身、SSE 解析
├── fake_mcp_server.py       # 测试用最小 MCP stdio 服务器
├── test_health.py           # /healthz、/v1/runtime
├── test_runs_api.py         # 事件顺序、工具循环、引用、取消、会话隔离、错误信封
└── test_components.py       # 策略/提示词、toolBridge、MCP、控制面客户端
```

## 开发

```bash
uv sync
uv run python -m campus_buddy_agent_runtime
# 或者使用脚本入口
uv run campus-agent-runtime
uv run pytest -q
uv run ruff check .
```

默认监听 `127.0.0.1:8765`：

```bash
curl http://127.0.0.1:8765/healthz
curl http://127.0.0.1:8765/v1/runtime
```

调用示例（令牌为控制面 access token）：

```bash
curl -X POST http://127.0.0.1:8765/v1/runs \
  -H "Authorization: Bearer <access-token>" \
  -H "Content-Type: application/json" \
  -d '{"runId":"<uuid>","conversationId":"<id>","text":"明天有什么课","schoolId":"<school-uuid>","capabilities":["academic.calendar","academic.schedule"]}'

curl -N http://127.0.0.1:8765/v1/runs/<runId>/events \
  -H "Authorization: Bearer <access-token>"

curl -X POST http://127.0.0.1:8765/v1/runs/<runId>/cancel \
  -H "Authorization: Bearer <access-token>"
```

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CAMPUS_AGENT_HOST` | `127.0.0.1` | 监听地址 |
| `CAMPUS_AGENT_PORT` | `8765` | 监听端口 |
| `CAMPUS_AGENT_LOG_LEVEL` | `info` | 日志级别 |
| `CAMPUS_AGENT_CONTROL_PLANE_URL` | `http://127.0.0.1:8000` | 云端控制面地址 |
| `CAMPUS_AGENT_AI_MODEL` | 空 | 指定模型；为空时向控制面 `/v1/ai/models` 选择第一个 `allowed` 模型 |
| `CAMPUS_AGENT_MAX_TOOL_ROUNDS` | `3` | 单次运行最多工具调用轮次 |
| `CAMPUS_AGENT_MAX_HISTORY_MESSAGES` | `12` | 每个会话保留的历史消息条数（仅内存） |
| `CAMPUS_AGENT_REQUEST_TIMEOUT_SECONDS` | `60` | 控制面请求超时 |
| `CAMPUS_AGENT_CONNECTOR_COMMAND` | 空 | 独立运行时的 MCP 连接器命令（如 `uv run python -m campus_connector`） |
| `CAMPUS_AGENT_CONNECTOR_CWD` | 空 | 连接器子进程工作目录 |

## 运行事件

SSE 每帧带 `id`（递增 seq）与 `event`，`data` 为 `{runId, seq, event, data}`：

| 事件 | data 要点 |
| --- | --- |
| `run.started` | `{conversationId}` |
| `message.delta` | `{delta}` 增量拼接为最终回答 |
| `tool.call` | `{callId, tool, title, argsSummary}`（`title` 为面向用户的中文动作名） |
| `tool.result` | `{callId, tool, title, ok, summary, error?}` |
| `run.completed` | `{content, citations, toolCalls}`，`citations` 含文档标题/页码/来源/摘录 |
| `run.failed` | `{kind, message, retryable}`（取消时为 `CANCELLED`） |

## BYOK 自定义模型（P1-J）

- `POST /v1/runs` 可选字段 `byokModel: { baseUrl, apiKey?, model }`（OpenAPI `agent-runtime.v1.yaml` 已定义并校验 http/https、禁止内嵌凭据/查询参数、自动剥离 `/chat/completions`）。
- 存在 `byokModel` 时本次运行由 `ByokModelClient` 直连 `${baseUrl}/chat/completions`（OpenAI 兼容），不调用控制面 `/v1/ai/chat` 与 `/v1/ai/models`；支持流式 SSE 与非流式 JSON、工具定义下发（`tools` 中白名单工具）、`toolCalls/toolCallId` 与标准 OpenAI 格式互转、`knowledge_search` 仍由原控制面客户端处理。
- 错误映射：401/403 → `MODEL_AUTH_FAILED`；400/404/422 → `MODEL_CONFIG_INVALID`；429 → `RATE_LIMITED`；超时/网络/5xx → `MODEL_UNAVAILABLE`；API Key 仅用于本次请求头，不写日志、不进入事件或错误信封。
- 未提供 `byokModel` 时沿用控制面模型网关（`/v1/ai/chat`），行为不变。

## 安全与隐私边界

- 不接收、不记录校园密码/Cookie/验证码；工具只读（写操作不提供）。
- 不向用户暴露工具英文名与内部标识；回答仅基于当前学校与当前账号的数据和知识库。
- access token 只在内存中使用，日志只记 `run_id`/工具名等元数据；事件与错误信封不回显 token。
- 取消后不再追加事件；终态事件只写一次。
