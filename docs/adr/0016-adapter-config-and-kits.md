# ADR-0016 自助适配器可配置协议族 kit、字段映射与学期编码，并支持桌面端在线编辑

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（P1-I 桌面端适配器编辑与可配置化拍板）
- 关联：ADR-0003（凭据永不上云）、ADR-0004（适配器 kit 与学校 profile）、
  ADR-0014（用户自建学校与自助适配器配置）、ADR-0015（自助适配器连接自测与诊断）、
  `packages/contracts/openapi/campus-buddy.v1.yaml` 0.10.0

## 背景

P1-G/P1-H 已支持用户自建学校、自助填写简化适配器配置、预览 profile 与只读连接诊断，但仍有两个缺口：

- 已保存的自建学校适配器只能在添加时填写一次，桌面端没有编辑入口（控制面 `PUT /schools/{slug}/adapter` 已存在）；
- 不同学校/版本的正方 v9 页面字段名、学期编码（xqm）存在差异，且部分学校提供 JSON 接口而非 HTML 页面；
  原实现把字段映射与学期编码写死为默认值，连接器解析器也未真正读取 `fieldMap`/`termEncoding`。

约束：不破坏已有安全边界（https 公网域名、只读 profile、凭据不上云、不写学校特例代码）；
覆盖项必须是可校验的声明式配置，不能允许任意脚本/选择器注入；不能伪造未经验证的协议实现。

## 选项

1. **在既有 `jwglxt_v9` 协议族内增加受控配置与 JSON 模式 kit + 桌面端在线编辑（采用）**
   - `SchoolSelfAdapterConfig` 新增可选 `kit`（`jwglxt_v9` HTML 页面模式 / `jwglxt_v9_json` JSON 接口模式）、
     `fieldMap`（仅允许 `courseName/teacher/weekday/periods/weeks/location` 六个键，值为字母/下划线开头的 1～32 位标识符）、
     `termEncoding`（仅允许学期键 `1/2/3`，值为 1～3 位数字）；
   - 服务端校验后与默认值按 key 合并写入 profile（`adapter.kit`、`systems.academic.protocol`、
     `fieldMap`、`termEncoding`），创建、更新、预览共用同一校验与合并逻辑；
   - 连接器加载 profile 时校验 kit/映射/编码格式；HTML 解析按 `fieldMap` 读取 `data-<字段名>` 属性
     （缺失回退逻辑名/列序）；JSON 模式解析正方 v9 标准 JSON 列表（`kbList/items/courses`、
     `items/cjList/grades`、`items/ksList/exams`）；显式传入学期时按 `termEncoding` 拼接 `xnm`/`xqm` 查询参数；
   - 桌面端新增 `campus:school:mine` / `getAdapter` / `updateAdapter` IPC；学校卡片对维护者显示「编辑适配器」，
     表单预填当前配置，支持可视化编辑 kit、字段映射与学期编码，“保存适配器”与“测试配置并诊断连接”（草稿先预览再诊断）。
2. **新增大量未验证的第三方教务协议族 kit（强智/学工等）**：没有真实授权样例与 fixture，容易变成伪实现，不采用；
   后续有真实样例时按 ADR-0004 的「新增 kit + fixture + 测试」流程扩展。
3. **允许任意 CSS 选择器/脚本映射**：注入面与维护成本高，且与只读安全边界冲突，不采用。

## 结论

### 1. 控制面（OpenAPI 0.10.0）

- `SchoolSelfAdapterConfig` 扩展可选字段：
  - `kit: jwglxt_v9 | jwglxt_v9_json`（默认 `jwglxt_v9`）；
  - `fieldMap`：仅 6 个课表标准字段键；值需匹配 `^[A-Za-z_][A-Za-z0-9_]{0,31}$`；空字符串/空对象归一化为缺省；
  - `termEncoding`：仅 `1/2/3` 键；值需匹配 `^[0-9]{1,3}$`。
- `build_profile_payload` 按 key 合并默认值输出 `fieldMap`/`termEncoding`，`adapter.kit` 与
  `systems.academic.protocol` 取所选 kit；创建/更新/预览一致，更新时变更键写入审计 `changed`。
- 非法 kit/键/值统一返回 422 `VALIDATION_FAILED`；权限规则不变（仅维护者可 PUT，其他用户 403）。

### 2. 连接器

- `profile.py`：`SUPPORTED_KITS = {jwglxt_v9, jwglxt_v9_json}`；加载时校验 `fieldMap`/`termEncoding` 格式。
- `jwglxt.py`：
  - HTML 模式：`parse_schedule(html, field_map)` 按映射读取 `data-<mapped>` 属性，缺失回退逻辑属性名（`data-course` 等）与列序；
    example-univ fixture 更新为 `data-kcmc/xm/xqj/jcs/zcd/cdmc`；
  - JSON 模式：`parse_json_schedule/grades/exams` 解析正方 v9 标准 JSON 字段（课表使用 `fieldMap` 映射，成绩固定 `kcmc/xf/cj/jd/kcxzmc`，
    考试固定 `kcmc/kssj/cdmc/zwh`）；非法 JSON/缺列表/字段解析失败抛 `SCHEMA_CHANGED`；
  - `AcademicClient` 按 `adapter.kit` 选择解析器；显式传入 `term` 时按 `termEncoding` 追加 `xnm`（学年）与 `xqm`（学期代码）查询参数。
- `diagnostics.py`：`profile_fields` 检查补充学期编码缺失告警，并在通过消息中标注 kit；其余检查不变。

### 3. 桌面端在线编辑

- 新增 IPC（`channels.yaml`）：
  - `campus:school:mine`（`GET /schools/mine`）：返回当前用户维护的学校，用于展示「我维护的」徽标与「编辑适配器」按钮；
  - `campus:school:getAdapter`（`GET /schools/{slug}/adapter`）：带错误语义读取已保存配置/版本/能力/profile，供编辑表单预填；
  - `campus:school:updateAdapter`（`PUT /schools/{slug}/adapter` + `Idempotency-Key`）：保存更新并返回新版本与 profile。
- 新增 `src/shared/adapter-config.ts` 默认值/标签/合并工具，`AdapterConfigFields` 组件复用于添加与编辑表单：
  选择 kit、填写路径、可视化编辑 6 个字段映射与 3 个学期编码（默认值预填，仅与默认不同的项作为覆盖提交），
  支持“恢复默认映射与编码”；“测试配置并诊断连接”直接使用表单草稿经预览接口 + 临时连接器诊断。
- Mock 模式同步支持维护列表、读取与更新（版本补丁号递增、非维护者 403、不存在 404、profile 合并默认值）。

### 4. 明确不做

- 不新增未经验证的第三方教务厂商 kit；不开放任意选择器/脚本；不允许非 https 域名或内网地址；
- 不在桌面端缓存或展示校园凭据；不改变诊断的只读/不登录边界。

## 影响

- 契约：OpenAPI 升至 0.10.0（`SchoolSelfAdapterConfig` 扩展 kit/fieldMap/termEncoding）；
  `school-profile.schema.json` 增加 `jwglxt_v9_json` 协议族并允许空学期列表；`ipc/channels.yaml` 新增 3 个学校通道；
  `capabilities.yaml` CAP-SCHOOL 同步。
- 控制面：`schemas.py` 校验/默认值常量、`self_service.py` 合并逻辑；新增 pytest 用例。
- 连接器：`profile.py`、`jwglxt.py`、`runtime.py`、`diagnostics.py` 与 fixture/测试更新。
- 桌面端：类型/bridge/preload/zod/backend types/mock/control-plane client/ipc.ts/SchoolSelect/AdapterConfigFields。

## 验证

- 契约与文档链接校验通过；控制面、连接器 pytest 全绿；桌面 vitest、typecheck、build 通过。
- 真实控制面集成：自建学校 → 列表/读取 → 更新 kit/映射/编码 → 预览合并 → 越权 403 与非法 422。
