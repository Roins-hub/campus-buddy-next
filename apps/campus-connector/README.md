# apps/campus-connector

校园连接器：把校园门户、教务、学工等系统封装为 MCP 工具，以 **stdio** 方式供本地智能体运行时调用。当前工具均为占位实现，不访问任何真实校园系统。

## 技术栈

- Python 3.11
- MCP Python SDK（`mcp`，FastMCP）
- uv

## 目录

```
src/campus_connector/
├── __init__.py
├── __main__.py   # python -m campus_connector
└── server.py     # MCP 服务与工具定义
```

## 工具（占位）

| 工具 | 说明 |
| --- | --- |
| `portal_search_notices` | 按关键词检索门户通知 |
| `jwxt_get_schedule` | 查询指定教学周课表 |
| `xg_get_leave_balance` | 查询学工请假余额 |

## 开发

```bash
uv sync
uv run campus-connector          # stdio 模式，等待 MCP 客户端
# 或
uv run python -m campus_connector
```

stdio 模式下直接运行会阻塞等待输入，属于预期行为。调试可接入任意 MCP 客户端（例如 MCP Inspector）。

## 配置

当前无需配置。接入真实系统后，账号凭据统一从系统钥匙串或环境变量读取，禁止写入仓库。

## 后续

- 登录态管理：Cookie / Token 加密保存在本机，按校区分策略。
- 为每个工具补充输入校验、超时与错误映射。
- 按 `packages/contracts/mcp/` 的 schema 维护工具签名。
