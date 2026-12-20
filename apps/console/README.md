# 校园搭子管理台（console）

最小 Next.js 管理台（ADR-0005 / ADR-0009 / ADR-0010 / ADR-0011 / ADR-0012 / ADR-0013 / ADR-0014）：承载 P1-C 的 **审核队列、举报处置、申诉处置**、
P1-D 的 **学校管理（含 P1-G 平台预置/用户自建来源标识）、审计日志检索与 CSV 导出**、P1-E1 的 **校历、学校知识库上传管理、审核策略配置**（10-A2/A3/A4）、
P1-E 的 **桌面发布管理**（发布记录、灰度调整、回滚）与 P1-F 的 **管理员账号、角色范围与双人复核**，以及对应 BFF；
不直连数据库、不保存正文、不承载学生端功能。

## 功能

- 登录（P1-F / P1-N）：支持「管理员账号」（`POST /api/session` 以 `{username,password,totpCode?}` 调控制面 `/v1/admin/auth/login`
  换取会话令牌；已启用 TOTP 两步验证的账号在控制面返回 `details.mfaRequired` 时补填 6 位动态码）与「破窗令牌」（录入 `CAMPUS_CP_ADMIN_TOKEN`）两种方式；BFF 校验后仅写入
  `httpOnly + SameSite=Strict` Cookie（`campus_admin_token`，12 小时），浏览器 JS 无法读取；退出登录调用控制面
  `/auth/logout` 撤销服务端会话后清除 Cookie。登录页提供「忘记密码」模式：`/api/session/password/forgot` 发送重置验证码到管理员绑定邮箱，
  `/api/session/password/reset` 校验验证码并重置密码（需控制面配置 SMTP 且管理员已绑定邮箱）。顶栏展示当前身份与角色（platform_admin / school_admin / 破窗令牌）。
- 身份与角色（P1-F）：启动时读取 `/api/admin/auth/me`；`platform_admin` 可见全部页签，`school_admin` 仅可见通用页签
  （审核队列/举报/申诉/学校管理/审计/校历/知识库/审核策略），学校管理隐藏「新建学校」与状态切换且状态字段只读。
- 审核队列：按学校 ID、目标类型（帖子/举报）、帖子类型（五类）、状态、最低风险分、创建时间筛选；
  展示脱敏预览、风险分、可解释 `matchedRules` 与复核快照（含联系方式，仅管理台可见）；
  支持通过、驳回（必填理由）、下架、封禁，以及勾选后批量处置（最多 50 条，逐条返回成功/失败）。
- 举报处置：以 `targetType=report` 展示举报原因、补充说明、被举报对象摘要；支持受理、驳回、
  下架被举报内容、封禁相关账号；处理结果回执举报人并写审计日志。
- 申诉处置：查看被驳回/下架帖子的申诉，支持通过（恢复发布并通知作者）或驳回。
- 学校管理（P1-D，F-ADMIN-01）：学校列表（关键字/城市/状态筛选与分页；school_admin 仅本校），展示状态、校区、域名、策略
  （云端编排/匿名遥测/离线缓存/保留天数/模型白名单）、profile 版本与最低客户端版本、能力列表；
  新建/编辑学校（名称、简称、城市、域名、校区、状态、策略、profile 版本/最低客户端/能力列表/签名要求/下载地址）；
  停用/启用（`status=suspended/active`，停用后该校社区接口返回 403）；新建与每次更新由控制面写审计日志；
  DB 管理员会话变更学校状态会收到 409 `APPROVAL_REQUIRED` 并提示到「双人复核」页签提交申请。
- 审计日志（P1-D/P1-F，F-ADMIN-03）：按学校 ID、操作人类型（用户/管理员/系统）、操作人 ID、动作、关键词 `q`
  （模糊匹配操作人/动作/对象/详情 JSON，≤80 字符）、时间范围筛选与分页；展示操作人、动作、对象、学校与详情摘要；
  「导出 CSV」按当前筛选下载脱敏 CSV（UTF-8 BOM、保留文件名，BFF 透传 `Content-Type` 与 `Content-Disposition`）。
- 双人复核（P1-F，仅 platform_admin）：提交高风险操作复核申请（`school.status.change` 学校状态变更，可选目标状态；
  `release.desktop.rollback` 桌面发布回滚；需填目标 ID 与申请原因）；按状态/动作筛选与分页查看申请；
  待复核且非本人提交的申请可「通过并执行」（立即生效并写审计）或「驳回」（可填说明，不执行）；
  申请人自己的待复核项显示等待其他平台管理员复核。
- 管理员（P1-F，仅 platform_admin）：管理员账号列表（用户名/角色/状态/绑定学校/最近登录/分页）；新建账号
  （用户名、初始密码、角色、school_admin 绑定学校、可选显示名）；停用/启用（停用立即撤销会话）、重置密码
  （立即撤销该账号全部会话）；当前登录账号不可停用；写操作由控制面写审计（不记录密码）。
- 校历（P1-E1，10-A2）：选择学校后编辑校历备注（≤300 字）、学期列表（名称、开始/结束日期、第 1 周周一，可增删）与
  假期日期（每行/逗号分隔，保存自动去重排序）；保存即整体替换并写审计，提示客户端刷新或次日生效；
  展示最近更新人与时间。
- 知识库（P1-E1，10-A3）：选择学校后查看文档列表（标题、来源、文件名、类型、切片数、创建时间，支持标题/文件名搜索与分页）；
  选择 `.txt/.md/.csv/.pdf` 文件（浏览器 `FileReader`/ArrayBuffer 读取为 Base64）填写标题与可选来源链接/授权说明后上传入库，
  立即可被助手检索；支持删除（二次确认，跨校/不存在 404），上传与删除写审计且不落正文。
- 审核策略（P1-E1，10-A4）：选择学校后切换审核模式（先审后发/先发后审）、编辑学校自定义敏感词（每行/逗号分隔，
  自动去重）、设置单用户 24 小时发布上限（留空=跟随全局，0=不限），展示当前生效上限与更新信息；
  保存后立即生效并写审计（只记录模式/词数量/覆盖值）；审核队列快照中标识 `reviewMode` 便于复核先发后审帖子。
- 发布管理（P1-E，ADR-0012）：按平台/架构/渠道/状态筛选与分页查看桌面发布记录；发布新版本（semver 版本、
  https 下载地址、64 位小写 sha256、base64 Ed25519 签名、安装包大小、灰度 0～100、更新说明）；调整灰度比例、撤销/重新启用、
  回滚（二次确认，置为 revoked）；发布/调整/回滚均写审计，不记录签名私钥。真实签名证书与安装包构建见 `docs/ops/RELEASE-RUNBOOK.md`。

## 本地运行

先启动控制面（需在 local/dev/test 环境并配置破窗令牌用于首次引导；管理员账号也可用 `admin_bootstrap` 直接创建）：

```powershell
$env:CAMPUS_CP_DATABASE_URL = "sqlite:///D:/Document/Trae-CN/temp_20261217_01/_incoming/_verify/console.db"
$env:CAMPUS_CP_ENVIRONMENT = "test"
$env:CAMPUS_CP_EMAIL_MODE = "console"
$env:CAMPUS_CP_SEED_DEMO_SCHOOL = "true"
$env:CAMPUS_CP_ADMIN_TOKEN = "local-admin-token-change-me"
cd services/control-plane
uv run python -m app.seed
uv run python -m app.admin_bootstrap --username platform.admin --password "ChangeMe!123" --display-name "平台管理员"
uv run uvicorn app.main:app --host 127.0.0.1 --port 18000
```

再启动管理台：

```powershell
cd apps/console
npm install
$env:CAMPUS_CONSOLE_CONTROL_PLANE_URL = "http://127.0.0.1:18000"   # 默认值
npm run dev   # http://127.0.0.1:3100
```

浏览器打开 `http://127.0.0.1:3100`，选择「管理员账号」用 `platform.admin / ChangeMe!123` 登录；
首次也可切换「破窗令牌」输入 `CAMPUS_CP_ADMIN_TOKEN` 登录后在「管理员」页签创建管理员账号（含 school_admin）。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CAMPUS_CONSOLE_CONTROL_PLANE_URL` | `http://127.0.0.1:18000` | 控制面地址（仅服务端使用） |
| `NEXT_PUBLIC_BASE_PATH` | 空 | 构建期路径前缀（如 `/campus-buddy-admin`）；设置后页面、资源、客户端 API 请求与跳转均带此前缀；本地开发留空 |

## 生产部署（standalone + 反向代理路径前缀）

- 构建：`$env:NEXT_PUBLIC_BASE_PATH="/campus-buddy-admin"; npm run build`，产物为 `.next/standalone`（Next.js standalone 最小运行时，含 `server.js` 与最小 `node_modules`）；将 `.next/static` 复制到 `.next/standalone/.next/static`。
- 运行：`node server.js`，环境变量 `PORT=3100`、`HOSTNAME=127.0.0.1`、`NODE_ENV=production`、`CAMPUS_CONSOLE_CONTROL_PLANE_URL=https://<域名>/campus-buddy-api`；建议 systemd 专用用户运行并开启 `NoNewPrivileges/PrivateTmp/ProtectSystem=strict/ProtectHome`（`ReadWritePaths` 指向 `.next/cache`）。
- nginx：`location ^~ /campus-buddy-admin/ { proxy_pass http://127.0.0.1:3100; ... }`（`proxy_pass` 不带末尾斜杠，保留 `/campus-buddy-admin` 前缀，与 Next `basePath` 一致）。当前线上地址：`https://open.hhlai.xyz/campus-buddy-admin/`。

## 安全边界

- 管理端接口认证：管理员账号会话令牌（登录签发 opaque 令牌，服务端仅存 sha256，默认 12 小时）或
  `CAMPUS_CP_ADMIN_TOKEN` 破窗 platform_admin（仅 local/dev/test 生效）；令牌缺失/无效返回 401，
  未配置破窗令牌且尚无管理员账号时保留 403；所有管理端写操作写审计日志。
- 角色范围（控制面强制，不依赖前端隐藏）：`platform_admin` 全权；`school_admin` 仅本校学校列表（不可变更状态）、
  校历、知识库、审核策略、审核队列/举报/申诉与审计/CSV，发布管理、管理员账号与双人复核均 403。
- 高风险操作双人复核：DB 管理员会话调用学校状态变更或发布回滚返回 409 `APPROVAL_REQUIRED`，须在「双人复核」提交申请，
  由另一名 platform_admin 通过后立即执行，申请人不得复核自己；破窗令牌可直接执行原接口。
- BFF 仅代理白名单内的 Admin API 路径：`GET moderation/queue`、`GET appeals`、`POST moderation/batch-decision`、
  `POST moderation/{id}/decision`、`POST appeals/{id}/decision`、`GET/POST schools`、`PATCH schools/{uuid}`、
  `GET audit-logs`、`GET audit-logs/export`（CSV 原样透传）、P1-E1 的 `GET/PUT schools/{uuid}/calendar`、
  `GET/POST schools/{uuid}/knowledge/docs`、`DELETE schools/{uuid}/knowledge/docs/{uuid}`、
  `GET/PUT schools/{uuid}/moderation-policy`、P1-E 的 `GET/POST desktop-releases`、`PATCH desktop-releases/{uuid}`、
  `POST desktop-releases/{uuid}/rollback`、P1-F 的 `GET auth/me`、`POST auth/logout`、`GET/POST admin-users`、
  `PATCH admin-users/{uuid}`、`GET/POST approvals`、`POST approvals/{uuid}/approve`、`POST approvals/{uuid}/reject`，
  不会成为任意管理端代理；POST/PATCH/PUT 由 BFF 注入 `Idempotency-Key`，DELETE 返回 204 空响应体。
- 管理员令牌不写入前端状态、日志或 URL（只保存在服务端 httpOnly Cookie）；浏览器端不保存正文；审计日志由控制面写入，
  不含正文全文、联系方式与密码，CSV 导出同样不含正文/联系方式/凭据并做公式注入转义。
- 学校管理不提供删除；停用学校仅影响租户接口（社区等返回 403），公开目录仍可展示其停用状态。
- 校历/知识库/审核策略配置均需管理员令牌（经 BFF 服务端 Cookie 注入），普通用户令牌 401；知识库仅支持
  `.txt/.md/.csv/.pdf`（PDF 由控制面纯标准库解析文本，扫描件无文本返回 422），同校同内容 sha256 去重；
  学校敏感词仅管理端可见，不通过公开学校目录返回。
- 发布管理不接触签名私钥与证书（私钥只在发布流水线环境变量）；控制面仅校验签名格式并存储公开清单字段，
  桌面端自行用构建期公钥校验清单签名后才提示更新；发布回滚写审计，不影响已发布客户端的数据与登录状态。

## 自建学校适配器配置（P1-J）

- `SchoolsPanel` 每所学校条目新增“适配器配置”按钮：打开面板读取 `GET /api/admin/schools/{id}/adapter` 并预填现有配置（未配置时给默认值），可编辑认证方式（cas / jw_password）、验证码类型、协议族 kit（jwglxt_v9 / jwglxt_v9_json）、认证入口 URL、教务系统根地址、课表/成绩/考试路径、课表字段映射（6 项）与学期编码（3 项），保存调用 `PUT /api/admin/schools/{id}/adapter` 并展示新的 profile 版本与能力。
- 权限与校验：控制面仅允许 `platform_admin`（任意学校）或本校 `school_admin`（仅 `schoolId` 对应学校）访问；校验规则与用户自助配置一致（https 公网域名、路径安全、字段/编码格式），保存写审计 `school.adapter.update`（`actor_type=admin`）并递增 profile 版本。
- BFF 白名单 `app/api/admin/[...path]/route.ts` 仅放行 `GET/PUT schools/{uuid}/adapter`；说明文案提示仅配置只读入口并需学校授权。

## 脚本与 CI

```powershell
npm run typecheck
npm run build
node ../../scripts/check_npm_licenses.mjs apps/console   # 在仓库根目录运行
```

CI 的 `console` job 执行 `npm ci`、`npm run typecheck`、`npm run build`；`sca-sbom` job 同时检查
`apps/console` 的 npm 许可门禁。
