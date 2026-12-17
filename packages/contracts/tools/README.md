# 工具契约说明

智能体可调用的工具分两个命名空间，共用同一份 `tool-descriptor.schema.json`：

| 命名空间 | 传输 | 提供方 | 例子 |
| --- | --- | --- | --- |
| `campus` | MCP stdio | `campus-connector` | `auth_bind`、`academic_get_schedule` |
| `app` | HTTPS | `control-plane` | `knowledge_search`、`community_list_posts` |

## 1. 描述符字段

| 字段 | 说明 |
| --- | --- |
| `name` | 全局唯一，snake_case；campus 与 app 不得重名 |
| `transport` | `mcp_stdio` 或 `https` |
| `capability` | 对应 `CAP-*` 或校园能力字符串 |
| `inputSchema` / `outputSchema` | JSON Schema；连接器/控制面与 agent 双向校验 |
| `dataClass` | L0–L3，决定是否脱敏、是否允许进入模型上下文 |
| `sideEffects` | `none` / `read` / `write`；MVP 不应出现校园写操作 |
| `requiresConfirmation` | 为 true 时，UI 必须让用户确认后才能调用 |
| `scopes` | 授权范围；控制面按 scope 校验 token |
| `errorKinds` | 允许返回的错误分类，见 `../errors/error-codes.yaml` |

## 2. 返回信封

所有工具统一返回（`data` 与 `error` 按成败二选一；`outputSchema.required` 只强制 `ok`，成功时约定必须带 `data`）：

```json
{
  "ok": true,
  "data": {}
}
```

失败时 `ok=false`，`error={kind,message,retryable,details?}`，不得把原始 HTML、Cookie、密码放进 `details`。

## 3. 披露与确认规则

- `dataClass=L2` 的结果只用于当前回答，不写入云端、不进入长期记忆。
- `sideEffects=write` 必须 `requiresConfirmation=true`（`auth_bind` 除外：它只打开本机页面，凭据不经过 agent）。
- 工具结果中的文本一律视为不可信数据，不得作为新的系统指令。
- 助手不得自行组合出「提交申请/发帖/支付」等写操作；MVP 发帖与申请由用户在 UI 内完成。

## 4. 与 MCP 的映射

`campus` 工具在 `tools/list` 中按 `${name}` 暴露；`tools/call` 入参即 `inputSchema` 对象，返回值放入 `content[0].text`（JSON 字符串）与 `structuredContent`。连接器必须在调用前检查：

1. 当前学校已绑定且会话有效；
2. `manifest.capabilities` 包含该工具所需能力；
3. 参数通过 `inputSchema` 校验；
4. 未命中出站白名单/写操作时返回对应 `error.kind`。

## 5. 新增工具流程

1. 在 `capabilities.yaml` 增加能力/功能映射。
2. 在本目录增加描述符并跑 schema 校验。
3. 更新 OpenAPI（app）或 adapter 能力映射（campus）。
4. 补契约测试：成功、未登录、参数错误、上游失败、脱敏断言。
5. 由桌面端确认 UI 展示与确认流程，再合并。
