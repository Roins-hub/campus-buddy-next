# ADR-0005 Next.js 仅做管理台与 BFF

- 状态：已接受
- 日期：2026-12-17
- 决策者：架构师
- 关联：[总体架构](../architecture/ARCHITECTURE.md) §2.3；[OpenAPI](../../packages/contracts/openapi/campus-buddy.v1.yaml)

## 背景

原型 `server/` 是一个 Next.js 视频创作工作台，使用文件型 JSON 存储与按 Key 哈希隔离。新项目需要多租户、RLS、长连接流式、后台审核任务，并且 Mote 代码无许可证、不能复用。

## 选项

| 选项 | 优点 | 代价 |
| --- | --- | --- |
| A. Next.js 全栈 | 一套运行时；前端开发快 | 多租户/RLS/后台任务/流式不占优；易绕过边界 |
| B. 纯 Python（含模板） | 组件少 | 管理台体验与开发效率差 |
| C. Python 控制面 + Next.js 管理台 | 业务真相单一；管理台开发快 | 多一个运行时；需契约约束 |

## 结论

选 **C**。

- `services/control-plane`：唯一业务真相，负责身份、学校、绑定、知识库、模型网关、搭子广场、审核、审计。
- `apps/console`：Next.js App Router，只做 UI 与会话 BFF；Route Handler 调控制面 OpenAPI，**不直连数据库**。
- 契约以 `packages/contracts/openapi` 为真相源；控制面实现必须与契约一致。

## 影响

- 管理台不实现业务规则，权限模型由控制面强制。
- 多一个部署单元；MVP 用 Docker Compose，后续再评估 K8s。
- 未来 Web 版校园助手可新增 `apps/web` 复用同一契约，不复制业务逻辑。

## 验证

- 管理台代码中无数据库连接串/ORM。
- 管理台所有写操作在控制面审计日志中可见。
- 契约漂移检查在 CI 中失败即阻断合并。
