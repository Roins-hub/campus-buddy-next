# apps/campus-connector

校园连接器：把校园门户、教务、学工等系统封装为 MCP 工具，以 **stdio** 方式供本地智能体运行时调用。当前为骨架占位实现，**不访问任何真实校园系统，也不接收或保存任何凭据**；工具名与入参以 `packages/contracts/tools/campus/` 为准。

## 技术栈

- Python 3.12（`requires-python = ">=3.12,<3.13"`）
- MCP Python SDK（`mcp`，FastMCP）
- uv

## 目录

```
src/campus_connector/
├── __init__.py
├── __main__.py   # python -m campus_connector
└── server.py     # MCP 服务与 7 个契约占位工具
scripts/
└── mcp_smoke.py  # MCP stdio 冒烟（initialize → tools/list → tools/call → 契约校验）
tests/
└── test_contract.py  # 工具名/入参/输出信封与契约一致性测试
```

## 工具（与契约一致，占位实现）

| 工具 | 说明 | 占位行为 |
| --- | --- | --- |
| `auth_get_status` | 查看是否已绑定、掩码账号与可用能力 | 返回未绑定、无可用能力 |
| `auth_bind` | 打开本机一次性登录页完成校园认证 | 返回 `NOT_CONFIGURED` |
| `auth_logout` | 清除本机钥匙串条目、内存会话与缓存 | 返回 `ok: true` |
| `academic_get_calendar` | 按学校校历返回日期、学期与教学周 | 返回 `NOT_CONFIGURED` |
| `academic_get_schedule` | 查询本人课表 | 返回 `NOT_CONFIGURED` |
| `academic_get_grades` | 查询本人成绩 | 返回 `NOT_CONFIGURED` |
| `academic_get_exams` | 查询本人考试安排 | 返回 `NOT_CONFIGURED` |

统一返回信封 `{ok, data?, error?}`，错误 `kind` 见 `packages/contracts/errors/error-codes.yaml`。校园只读：除打开本机绑定页（`auth_bind`）与清除本地会话（`auth_logout`）外，不允许任何写操作。

## 开发

```bash
uv sync
uv run python scripts/mcp_smoke.py     # MCP stdio 冒烟（推荐）
uv run pytest -q                       # 契约测试
uv run ruff check .                    # lint
uv run campus-connector                # stdio 模式等待 MCP 客户端（阻塞属预期）
# 或
uv run python -m campus_connector
```

## 配置

当前无需配置。接入真实系统后：学校差异只通过 `packages/contracts/school-profile` 定义的 profile 与协议族 kit 注入；凭据统一走系统钥匙串或注入的 `SecretStore`，禁止写入仓库、日志或返回给 agent。
