# packages/contracts

校园搭子的能力契约包：用语言无关的标准描述控制面 HTTP 接口与校园连接器的 MCP 工具，供 TypeScript 与 Python 各端共同遵守。

## 内容

```
openapi/control-plane.v1.yaml       # 控制面 OpenAPI 3.1 契约
mcp/campus-connector.tools.json     # 校园连接器 MCP 工具 schema
src/index.ts                        # 契约路径与工具名的类型化索引
```

## 使用

```bash
npm install
npm run typecheck
```

修改契约的流程：

1. 先改 OpenAPI / MCP schema。
2. 同步更新 `src/index.ts` 中的工具名与类型。
3. 再实现或调整各端代码，并在 PR 中一起提交。

## 约定

- 破坏性变更升主版本，新文件按 `*.v2.yaml` 命名，旧版本保留。
- MCP 工具名使用小写与下划线，避免点号等特殊字符。
- 契约中不出现真实校园地址、账号或内部字段名。
