# 适配器契约说明

本目录定义 `campus-connector` 如何加载、校验、调用一个学校的适配器。目标：**新增学校只加 profile，必要时加 kit，不改客户端主干**。

## 1. 文件

| 文件 | 作用 |
| --- | --- |
| `adapter-manifest.schema.json` | 发布包清单：平台/架构、版本、哈希、签名、能力、出站白名单 |
| `examples/example-univ.manifest.json` | 可校验的示例清单 |
| `adapter-interface.ts` | 适配器接口的 TypeScript 类型视图（仅类型） |
| `adapter-interface.py` | 适配器接口的 Python Protocol（仅类型） |

学校配置本身见 `../school-profile/school-profile.schema.json`；清单描述「这个包是什么」，profile 描述「这个学校怎么接」。

## 2. 生命周期

```
控制面登记学校/profile
  → staging 用匿名化 fixture 跑契约测试
  → 发布 connector_release（含 manifest、sha256、签名）
  → 客户端拉取 manifest，校验签名/平台/架构/minClient
  → 下载并校验 sha256
  → 加载 kit + profile，创建适配器实例
  → probe 各能力
  → 用户在本机绑定页完成认证
  → 按能力调用 invoke
  → 学校改版：更新 fixture/profile → 回归 → 新版本
```

## 3. 凭据边界（硬约束）

- 适配器**不得**把密码、Cookie、验证码、完整学号写入日志、异常、遥测、返回值。
- `SecretStore` 只由宿主注入，落到 OS 钥匙串；适配器不得自行写文件保存凭据。
- `startAuth` 只返回本机回环 URL；用户在页面里输入凭据，凭据直接提交给适配器宿主，不经过 Electron 渲染层、agent-runtime 或云端。
- `completeAuth` 只返回 `maskedSubject` 与随机 `subjectRef`；`subjectRef` 不得由学号哈希/编码推导。
- 会话 Cookie 只存在内存；`logout` 必须清空会话并删除钥匙串条目。

## 4. 网络与限速

- 所有请求经宿主注入的 `HttpTransport`；实现必须校验 URL 主机在 `egressAllowlist` 内，并拒绝 30x 跳到白名单外。
- 默认 `rps=1`、`concurrency=1`、`maxRetries<=2`，指数退避。
- **密码错误一次即停止**（`loginFailureLimit=1`），返回 `AUTH_FAILED`，不自动重试，避免锁号。
- 仅允许 GET/登录 POST；遇到提交、删除、支付、选课类页面返回 `WRITE_NOT_SUPPORTED`。

## 5. 能力与错误

能力字符串（`manifest.capabilities` / `profile.adapter.capabilities`）：

```
auth.cas | auth.saml2 | auth.oauth2 | auth.jw_password | auth.xg_password
academic.calendar | academic.schedule | academic.grades | academic.exams
affairs.evaluation | affairs.warnings | affairs.awards
portal.services | portal.messages | portal.tasks
```

错误 `kind` 固定为：

```
NOT_CONFIGURED | AUTH_REQUIRED | AUTH_FAILED | CAPTCHA_REQUIRED | MFA_REQUIRED
RATE_LIMITED | UPSTREAM_DOWN | SCHEMA_CHANGED | WRITE_NOT_SUPPORTED
UNSUPPORTED_CAPABILITY | CONSENT_REQUIRED | INTERNAL
```

约定：

- 未登录 → `AUTH_REQUIRED`；凭据错误 → `AUTH_FAILED`；需要用户操作验证码/ MFA → `CAPTCHA_REQUIRED` / `MFA_REQUIRED`。
- 页面结构变化、选择器全不命中 → `SCHEMA_CHANGED`，不得返回空数组冒充成功。
- 上游 5xx/超时 → `UPSTREAM_DOWN`，`retryable=true`；认证失败 `retryable=false`。
- 任何未预期异常 → `INTERNAL`，附 `traceId`，不附原始 HTML。

## 6. 与 MCP 的映射

适配器的每个能力由连接器的 MCP 工具暴露，映射固定：

| 能力 | MCP 工具 |
| --- | --- |
| `auth.*` | `auth_get_status` / `auth_bind` / `auth_logout` |
| `academic.calendar` | `academic_get_calendar` |
| `academic.schedule` | `academic_get_schedule` |
| `academic.grades` | `academic_get_grades` |
| `academic.exams` | `academic_get_exams` |
| `affairs.evaluation` | `affairs_get_evaluation` |
| `affairs.warnings` | `affairs_get_warnings` |
| `affairs.awards` | `affairs_get_awards` |
| `portal.services` | `portal_list_services` |
| `portal.messages` | `portal_get_messages` |
| `portal.tasks` | `portal_get_tasks` |

工具定义见 `../tools/campus/`；工具名、输入/输出 schema 必须与 `adapter-interface` 的 `invoke` 入参/出参一致。

## 7. 版本与兼容

- `adapterApi` 采用 `主.次`；次版本只做加法。破坏性变更升主版本，并保留旧版加载器至少一个大版本。
- `release.minClient` 强制最低客户端版本；客户端低于该版本时提示升级。
- profile 与 manifest 的 `kit`、`capabilities` 必须匹配；不匹配拒绝加载并上报 `NOT_CONFIGURED`。
- 每个 kit 必须提供匿名化 fixture 与契约测试：登录成功、未登录、密码错误、验证码、改版、超时、限流。

## 8. 安全审查清单

- [ ] 无凭据进入日志/异常/返回值。
- [ ] 出站域名全部在 allowlist 内，重定向有二次校验。
- [ ] 无写操作、无文件上传、无任意代码执行。
- [ ] 解析结果经结构化模型校验。
- [ ] 失败路径有明确 `kind`，不吞异常。
- [ ] 发布包有 sha256 与 ed25519 签名，SBOM 可追溯。
