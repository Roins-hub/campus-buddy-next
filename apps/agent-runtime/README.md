# apps/agent-runtime

校园搭子的本地智能体运行时。规划中用 camel-ai 编排多智能体并调用校园连接器工具；当前仅为可启动的 FastAPI 骨架。

## 技术栈

- Python 3.12（`requires-python = ">=3.12,<3.13"`）
- camel-ai（多智能体编排）
- FastAPI + Uvicorn
- uv（依赖与虚拟环境管理）

## 目录

```
src/campus_buddy_agent_runtime/
├── __init__.py
├── __main__.py   # 启动入口（uvicorn）
├── config.py     # 环境变量配置
└── main.py       # FastAPI 应用与占位接口
```

## 开发

```bash
uv sync
uv run python -m campus_buddy_agent_runtime
# 或者使用脚本入口
uv run campus-agent-runtime
uv run pytest -q      # 冒烟测试（/healthz）
uv run ruff check .   # lint
```

默认监听 `127.0.0.1:8765`：

```bash
curl http://127.0.0.1:8765/healthz
curl http://127.0.0.1:8765/v1/runtime
```

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CAMPUS_AGENT_HOST` | `127.0.0.1` | 监听地址 |
| `CAMPUS_AGENT_PORT` | `8765` | 监听端口 |
| `CAMPUS_AGENT_LOG_LEVEL` | `info` | 日志级别 |
| `CAMPUS_AGENT_CONTROL_PLANE_URL` | `http://127.0.0.1:8000` | 云端控制面地址 |

## 后续

- 接入 camel-ai：定义学生画像、日程、校园问答等角色与工具集。
- 通过 stdio 拉起 `apps/campus-connector`，把 MCP 工具注册为智能体工具。
- 补充基于 `packages/contracts` 的接口测试。
