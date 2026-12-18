# P1-G 用户自建学校与自助适配器配置 · 计划与验收对照

> 目标：学校接入不再依赖平台预置；用户可在桌面端自由添加自己的学校，提交即生效进入公共目录，
> 创建者自动成为该校维护者并获得绑定本校的 `school_admin` 控制台账号（初始密码仅返回一次）；
> 可选自助填写简化适配器参数（认证入口/教务根地址等），服务端校验（仅 https 公网域名）并生成
> 只读连接器 profile 与能力列表；未配置适配器时回退 ICS/CSV 手工导入 + 知识库/助手。
> 架构决策见 [ADR-0014](../adr/0014-user-created-schools-and-self-adapter.md)，
> 契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.8.0）。

## 1. 范围与口径

- **提交即生效**：`POST /v1/schools` 创建 `status=active`、`source=user` 学校，无需平台预审；
  平台管理员仍可通过既有管理台停用违规学校（高风险双人复核保留）。
- **查重/限流/审计/标识**：
  - slug（显式提供时）唯一 409；名称去空白不区分大小写重复 409；domains 与既有学校存在交集 409；
  - 每用户维护学校数上限 `CAMPUS_CP_USER_SCHOOL_LIMIT`（默认 5）409；
  - 写审计 `school.self_create` / `school.adapter.update`（不含初始密码/凭据）；
  - 公共学校视图与列表增加 `source: platform | user`，桌面卡片显示“用户自建”。
- **自动成为维护者**：创建成功自动写 `school_maintainer(owner)` 并创建 `admin_user`
  （`role=school_admin`、绑定本校、用户名 `owner-<8hex>`、随机初始密码）；响应 `maintainer.consoleUsername/
  consolePassword` 仅本次返回一次；该账号可登录管理台维护本校校历、知识库、审核策略、审核队列/申诉与本校审计。
- **自助适配器配置**：
  - `SchoolSelfAdapterConfig`：`authMode(cas|jw_password)`、`authEntryUrl`、`academicBaseUrl`、
    可选 `captchaType(none|image|slider|sms)`、可选 `schedulePath/gradesPath/examsPath`；
  - URL 必须 https 且主机为公网域名（拒绝 IP/localhost/私有域/非 443 端口）；路径以 `/` 开头、
    安全字符、禁止 `..` 与 `//`；`egressAllowlist` 只从两个 URL 主机派生；
  - 生成 `jwglxt_v9` 只读 profile：能力 = 所选认证方式 + `academic.calendar/schedule/grades/exams`；
    `legal.readOnly=true`、`authorizationRef=USER-SELF-DECLARED`；`calendar` 来自 `SchoolCalendar`
    （未配置时 terms 为空、anchor 当日第 1 周，不编造学期）；`profileVersion` 形如 `YYYY.MM.N` 同月递增；
  - `GET /v1/schools/{slug}/adapter` 任意登录用户可读；`PUT` 仅维护者可写（其他用户 403）。
- **桌面端**：学校选择页新增「添加我的学校」表单与维护者初始凭据一次性展示；`source=user` 标识；
  真实模式按所选学校动态配置连接器（`example-univ` 保持默认 profile+fixture 兼容；用户自建+有适配器写入
  `userData/profiles/<slug>.profile.json` 并仅用该 profile；无适配器则不传 profile 使连接器返回
  `NOT_CONFIGURED` 回退手工导入）；切校/新建后重启连接器子进程。
- **不做**：平台预审/举报下架工作流、自定义字段映射与学期编码、任意脚本或非 https 地址、代理/存储校园密码、
  新增第三方依赖。

## 2. 任务拆分与交付

### G0 契约与文档
- OpenAPI 0.8.0：新增 `POST /schools`、`GET /schools/mine`、`GET/PUT /schools/{slug}/adapter` 与
  `SchoolSelfAdapterConfig/SchoolSelfCreate/SchoolMaintainerCredential/SchoolSelfCreateOut/SchoolMineList/
  SchoolAdapterOut` 6 个 schema；`School/AdminSchool` 增加 `source`；
  `channels.yaml` 新增 `campus:school:create`；`capabilities.yaml` CAP-SCHOOL 同步；
  `test_openapi_contract.py` 预期端点集更新；新增 ADR-0014、本计划与 ADR 索引；契约校验通过。

### G1 控制面
- 模型：`School.source`、`SchoolProfile.adapter_config`、新表 `school_maintainer`；
  迁移 `0008_user_created_schools`；`app/models.py` 汇总。
- `app/domains/school/`：自助创建/查询/适配器更新路由（`POST /schools`、`GET /schools/mine`、
  `GET/PUT /schools/{slug}/adapter`）；URL/路径/查重/配额校验；profile 生成与版本递增；自动 `school_admin`
  账号与审计；`SchoolOut/AdminSchoolOut` 增加 `source`；配置 `CAMPUS_CP_USER_SCHOOL_LIMIT`。

### G1-T 控制面测试
- 新增 `tests/test_user_schools.py`；`test_openapi_contract.py` 端点集更新；ruff + pytest 全绿。

### G2 桌面端 / 管理台
- `shared/ipc-types.ts` / `bridge.ts` / `preload/index.ts` / `ipc-schemas.ts` / `backend/types.ts` /
  `main/ipc.ts` / `mock-control-plane.ts` / `control-plane/client.ts` 扩展自建学校与适配器读取；
- `connector/launch.ts` 支持按学校 profile 覆盖与禁用默认 fixture；`McpConnectorClient.reconfigure`；
  真实主进程按学校写入 profile 与重启连接器；
- `SchoolSelect.tsx` 添加学校表单（含可选高级适配器配置）、成功态一次性展示控制台账号密码、来源标识；
  `App.tsx` 刷新学校列表；
- 管理台 `SchoolsPanel`/类型展示来源；桌面 vitest + typecheck + build，管理台 typecheck + build。

### G3 真实集成
- 新增 `apps/desktop/tests/integration-user-school.test.ts`（加入 `test:integration`）：真实控制面下
  用户 JWT 建校（含适配器）→ 公共目录可见/搜索 → adapter profile → 自动 school_admin 登录管理本校校历/知识库/
  审核策略 → 其他用户更新 adapter 403 → 重复名称 409 → 审计可查 → 桌面 real 客户端获取 adapter 并写入 profile。

### G4 验收收尾
- 文档：根 README、控制面/管理台/桌面端 README、`.env.example`、HANDOVER §18；
  全量校验；分支 `feat/p1-g-user-created-schools` → PR → CI 9/9 全绿 → merge main。
