# 0002 以 OpenAPI 与 MCP schema 作为跨端契约

- 状态：已接受
- 日期：2026-12-17

## 背景

桌面端、本地运行时、校园连接器与云端控制面分属 TypeScript 与 Python 两种语言、四个进程。若各端各自定义请求与工具参数，升级时容易出现字段漂移。

## 决策

- `packages/contracts/openapi/` 存放控制面 OpenAPI 文档，作为 HTTP 接口的唯一定义。
- `packages/contracts/mcp/` 存放 MCP 工具 schema（名称、描述、输入 / 输出 JSON Schema）。
- 任何接口或工具变更，先改契约，再改实现，并在 PR 中同时更新。
- 契约文件按主版本分文件（如 `control-plane.v1.yaml`），破坏性变更升版本号。

## 理由

- OpenAPI 与 JSON Schema 都是语言无关的标准，TypeScript 与 Python 均可生成类型或校验。
- 契约先行使前后端可以并行开发，也便于为连接器编写基于 schema 的测试。

## 影响

- 需要维护契约与实际实现的一致性，后续引入生成代码或契约测试。
- 契约评审成为接口评审的必经环节。

## 备选方案

- 以某一端的代码生成另一端的类型：会绑定实现语言，且跨进程边界仍然缺少显式文档。
