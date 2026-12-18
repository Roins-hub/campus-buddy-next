# ADR-0014 用户自建学校与自助适配器配置

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（P1-G 用户自由添加学校拍板）
- 关联：ADR-0004（适配器 kit 与学校 profile）、ADR-0007（通用接入与手工导入）、
  ADR-0013（管理端角色与双人复核）、`docs/handover/HANDOVER.md` §6、
  `packages/contracts/openapi/campus-buddy.v1.yaml` 0.8.0

## 背景

现有学校目录只有平台预置/平台管理员在管理台创建的学校（`example-univ` 等），桌面端只能搜索平台已接入学校，
用户自己的学校若未被平台预置就无法使用学校空间、校历、知识库与助手。产品要求学校接入由用户自由添加：

- 不依赖平台预置或预设学校列表；用户在桌面端填写学校基础信息即可添加自己的学校；
- 提交即生效进入公共目录（无需平台预审），但须防重复与滥用；
- 创建者自动成为该校维护者，能维护校历、知识库、审核策略、本校审核队列/申诉；
- 可选自助填写简化适配器参数（认证入口/教务根地址等），由服务端校验并生成连接器可用 profile；
  未配置适配器时回退 ICS/CSV 手工导入 + 知识库/助手；
- 不改变“校园凭据永不上云、只读查询、egress 白名单最小化”的既有红线。

## 选项

1. **提交即生效 + 创建者自动成为维护者 + 自助适配器配置（采用）**：
   - `POST /schools`（用户 JWT）：`status=active`、`source=user`，自动写 `school_maintainer` 并创建绑定本校的
     `school_admin` 管理员账号（初始密码仅响应返回一次）。
   - 防滥用：slug/名称（不区分大小写）/域名交集查重（409）、每用户维护学校数上限（默认 5，可配置）、
     适配器 URL 仅允许 https 公网域名、路径白名单字符、写审计（不含密码）。
   - 适配器配置存储 `school_profile.adapter_config`，读取/更新端点实时生成完整连接器 profile。
2. **仍需平台预审/人工审核后才进入目录**：与“用户自由添加、提交即生效”拍板冲突，不采用；
   平台管理员仍可通过既有管理台 `PATCH /admin/schools/{id}` 停用违规学校（高风险双人复核保留）。
3. **仅本地自定义学校、不上公共目录**：无法共享同校搭子/知识库/审核，且需要另一套本地存储模型，不采用。

## 结论

### 1. 数据模型（迁移 `0008_user_created_schools`）

- `school.source`：`platform`（默认，既有预置/管理台创建）或 `user`（用户自建）。
- `school_profile.adapter_config`：JSON 可空，保存规范化后的自助适配器配置（camelCase，与契约一致）。
- `school_maintainer`：`school_id + user_id` 复合主键、`role=owner`、`created_at`；与自动创建的
  `admin_user`（`role=school_admin`, `school_id` 绑定本校）共同构成维护者身份。

### 2. 用户自建学校（契约 0.8.0）

- `POST /v1/schools`：
  - 请求 `SchoolSelfCreate`：`name`（2～80）、`shortName`（2～24）、可选 `slug`、`city`、`domains`、
    `campuses`（缺省主校区 `main/主校区`）、`adapter`（可选 `SchoolSelfAdapterConfig`）。
  - 校验：需登录且账号 active；显式 slug 重复 409；名称去空白后不区分大小写重复 409；domains 规范化后与
    既有学校存在交集 409；当前用户维护学校数达上限（`CAMPUS_CP_USER_SCHOOL_LIMIT`，默认 5）409；
    slug 缺省时由名称 ASCII 片段生成（不足时 `school`）并追加短随机后缀保证唯一。
  - 创建：`status=active`、`source=user`、`policy={}`；创建首个 `school_profile`（`version=YYYY.MM.1`、
    `min_client=1.0.0`、`signature_required=false`、能力由适配器派生，未配置适配器时能力为空列表）。
  - 自动创建维护者：`school_maintainer(owner)` + `admin_user`（用户名 `owner-<8hex>` 唯一、随机初始密码、
    `role=school_admin`、绑定本校、`display_name=<学校名>维护员`）；响应 `SchoolSelfCreateOut` 仅本次返回
    `maintainer.consoleUsername/consolePassword`；审计 `school.self_create` 不记录密码。
- `GET /v1/schools/mine`：返回当前用户维护的学校列表（`SchoolMineList`）。
- 公共目录 `GET /v1/schools`、`GET /v1/schools/{slug}` 立即包含新学校并返回 `source`；
  `GET /v1/schools/{slug}/profile` 返回能力与版本；搜索按名称/简称/城市/域名覆盖用户自建学校。
- 自动创建的 `school_admin` 可登录管理台维护本校校历、知识库文档、审核策略、审核队列/申诉与本校审计，
  仍不可访问平台学校状态、发布管理、管理员账号与复核（沿用 ADR-0013 范围隔离）。

### 3. 自助适配器配置

- `SchoolSelfAdapterConfig`：`authMode`（`cas` | `jw_password`）、`authEntryUrl`、`academicBaseUrl`、
  可选 `captchaType`（`none|image|slider|sms`）、可选相对路径 `schedulePath/gradesPath/examsPath`。
- URL 校验：必须 `https`；主机为公网域名（拒绝 IP 字面量、`localhost`/`.local`/`.internal`/`.lan` 等私有域、
  单标签主机、userinfo 与非 443 端口）；路径以 `/` 开头、仅允许安全字符、禁止 `..` 与 `//`。
- 生成 profile：`kit=jwglxt_v9`、`apiVersion=1.2`、`minClient=1.0.0`；能力为所选认证方式
  （`auth.cas` 或 `auth.jw_password`）+ `academic.calendar/schedule/grades/exams`；`egressAllowlist`
  仅包含 `authEntryUrl` 与 `academicBaseUrl` 的主机；`legal.readOnly=true`、
  `authorizationRef="USER-SELF-DECLARED"`、`dataProcessing.region="CN"`；`rateLimit` 采用保守默认
  （rps=1、burst=3、concurrency=1、maxRetries=1、backoffMs=2000、loginFailureLimit=1）；
  `calendar` 来自管理台 `SchoolCalendar`（未配置时 terms 为空、anchor 为当日第 1 周，不编造假学期）；
  `profileVersion` 形如 `YYYY.MM.N`，同月内每次更新补丁号 +1。
- `GET /v1/schools/{slug}/adapter`：任意已登录用户可读 `{available, profileVersion?, capabilities, config?, profile?}`；
  未配置适配器时 `available=false`（桌面端不启动连接器 profile，回退手工导入与知识库/助手）。
- `PUT /v1/schools/{slug}/adapter`：仅该校维护者可更新（其他用户 403）；重新校验并重建 profile、能力与版本，
  写审计 `school.adapter.update`（记录版本、能力、主机与变更字段，不含任何凭据）。
- 适配器配置不含密码/密钥；校园账号密码仍只在本机回环绑定页输入并保存在本机钥匙串（沿用 ADR-0003）。

### 4. 桌面端行为

- 学校选择页新增「添加我的学校」表单（基础信息 + 可选高级适配器配置）；创建成功后一次性展示控制台维护者账号
  初始密码，提示立即保存，用户确认后再进入学校；学校卡片对 `source=user` 显示“用户自建”标识。
- 真实模式按所选学校动态配置连接器：`example-univ` 保持既有默认 profile + fixture 兼容；用户自建且有适配器
  的学校把控制面生成 profile 写入 `userData/profiles/<slug>.profile.json` 并仅用该 profile 启动连接器（不带
  fixture，走真实 egress 白名单）；无适配器的学校以无 profile 方式启动（连接器返回 `NOT_CONFIGURED`，
  桌面端走手工导入/知识库/助手）。切校或新建后通过 `McpConnectorClient.reconfigure` 重启连接器子进程。

### 5. 明确不做

- 不提供平台预审/举报下架工作流（违规由平台管理员在既有管理台停用学校）；
- 不支持自定义字段映射/学期编码（使用 jwglxt_v9 默认映射，后续按需扩展）；
- 不支持用户自助填写任意脚本或非 https 地址；不代理/存储校园密码；
- 不新增第三方依赖。

## 影响

- 契约：OpenAPI 升至 0.8.0（新增 `POST /schools`、`GET /schools/mine`、`GET/PUT /schools/{slug}/adapter`
  与 `SchoolSelfAdapterConfig/SchoolSelfCreate/SchoolMaintainerCredential/SchoolSelfCreateOut/SchoolMineList/
  SchoolAdapterOut`；`School/AdminSchool` 增加 `source`）；`channels.yaml` 新增 `campus:school:create`；
  `capabilities.yaml` CAP-SCHOOL 同步。
- 控制面：迁移 `0008_user_created_schools`；`app/domains/school/` 新增自助学校与适配器服务/路由/schema；
  配置 `CAMPUS_CP_USER_SCHOOL_LIMIT`；新增 `tests/test_user_schools.py`。
- 桌面端：`ipc-types/bridge/preload/ipc-schemas/ipc/types/control-plane client/mock` 扩展自建学校；
  `connector/launch.ts` 支持按学校覆盖 profile 与禁用默认 fixture；`McpConnectorClient.reconfigure`；
  `SchoolSelect` 添加学校表单与维护者凭据一次性展示。
- 管理台：学校列表展示来源标签；BFF 无需新增路径（沿用 `/admin/schools` 与 `/admin/auth/login`）。
- 集成：新增 `tests/integration-user-school.test.ts`。

## 验证

- 契约三项校验（validate/refs/doc links）。
- 控制面 pytest：创建即生效/自动维护者登录管理台/查重/配额/封禁/适配器 URL 与路径校验/生成 profile 与
  校历联动/`schools/mine`/越权 403/审计/迁移与 OpenAPI 端点集。
- 桌面 vitest：创建流程、适配器获取、按学校 profile 写入与连接器 reconfigure、mock 创建。
- 真实集成：用户 JWT 建校 → 公共目录可见 → adapter profile → 自动 school_admin 登录管理本校内容 →
  其他用户不可更新 adapter（403）→ 重复名称 409。
