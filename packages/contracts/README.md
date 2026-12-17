# @campus-buddy/contracts

三端（桌面端 / 智能体后端 / 全栈控制面）共用的契约与 schema。**本目录不放业务实现**；类型、schema、示例是唯一职责。

## 目录

| 路径 | 内容 | 主要使用方 |
| --- | --- | --- |
| `capabilities/` | CAP-* 能力目录、JSON Schema、TS 类型镜像 | 产品、三端 |
| `school-profile/` | 学校 profile JSON Schema 与示例 | 适配器、控制面、桌面端 |
| `adapter/` | 适配器 manifest schema、接口契约（TS/Python 仅类型） | 连接器、桌面端 |
| `openapi/` | 控制面 OpenAPI 3.1 | 全栈、桌面端、智能体 |
| `tools/` | 工具描述符 schema 与 campus/app 示例 | 智能体、连接器、全栈 |
| `errors/` | 统一错误分类 | 三端 |
| `ipc/` | Electron 主进程/渲染进程通道契约 | 桌面端 |
| `scripts/` | 契约校验与交叉引用漂移检查脚本 | CI、三端 |

## 真相源与变更规则

1. `capabilities/capabilities.yaml` 是能力目录真相源；`capabilities.ts` 是类型镜像，后续由脚本生成。
2. `openapi/campus-buddy.v1.yaml` 是云端接口真相源；控制面实现必须与它一致。
3. `tools/**/*.json` 是工具真相源；MCP 暴露与 agent 提示词都从描述符生成。
4. 任何契约变更必须：
   - 改 schema/示例；
   - 跑 `scripts/validate_contracts.py`；
   - 在 PR 描述里标注影响的 CAP-* 与端；
   - 破坏性变更升主版本并提前公告。
5. 不允许在端内手写重复 DTO；从本目录生成或直接引用。

## 校验

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements-dev.txt
python scripts/validate_contracts.py
python scripts/check_contract_refs.py
```

校验内容：

- `validate_contracts.py`：JSON Schema 自检、能力目录、profile 示例、manifest 示例、工具描述符、OpenAPI 3.1、YAML 语法。
- `check_contract_refs.py`：契约漂移门禁 —— 能力目录 ↔ OpenAPI ↔ 工具描述符 ↔ IPC 通道 ↔ 错误码 ↔ 产品功能映射（`docs/product/mvp-capability-map.md`）的交叉引用；post-mvp 能力暂未落地的工具描述符按能力阶段放行并打印提示，其余任何缺失/多余/不一致都会让 CI 失败。

## 版本

| 契约 | 版本字段 | 兼容策略 |
| --- | --- | --- |
| 能力目录 | `catalog_version` | 只增不删；删除能力需走产品变更 |
| profile | `profileVersion` + `adapter.apiVersion` | 次版本加法；主版本破坏性 |
| OpenAPI | `/v1` + `info.version` | v1 内加法；废弃字段提前 90 天 |
| 工具描述符 | `name` + schema | 同名不兼容变更需新工具名 |
| IPC | `campus:<domain>:<action>` | 主进程与 preload 同版本发布 |

## 三角色怎么用

- **桌面端**：用 `ipc/channels.yaml` 生成 preload 白名单与 zod 校验；用 `capabilities.yaml` 控制入口显隐；用 `openapi` 生成 API client。
- **智能体后端**：用 `tools/` 生成工具注册表与提示词片段；用 `openapi` 生成控制面 client；用 `errors/` 做错误映射。
- **全栈**：用 `openapi` 做 FastAPI 路由与响应模型；用 `school-profile` 做 profile 校验；用 `tools/app` 做工具端点；用 `capabilities.yaml` 做功能开关。

## 不做的事

- 不放业务逻辑、数据库模型、UI 组件。
- 不放密钥、真实学校账号、真实学生数据。
- 不复制原型 `server/`（Mote）的任何代码、提示词或素材。
