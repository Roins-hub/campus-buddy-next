# 真实学校接入 runbook（kit + profile）

目标：在**不改客户端、不 fork 仓库**的前提下接入一所已获书面授权的高校。代码只包含协议族 kit；学校差异全部在声明式 profile 与匿名化 fixture 中。

> 开始前必须完成 [PILOT-CHECKLIST.md](PILOT-CHECKLIST.md) 第 1 节（授权、测试账号与隐私告知）。严禁把真实账号、密码、Cookie、完整学号、带个人信息的页面源码/截图提交到仓库或聊天中。

## 步骤 0：确认只读范围与域名

- 与学校确认只读能力：校历、课表、成绩、考试安排；**不做**选课、评教、请假提交、缴费等写操作。
- 确认入口域名：统一认证（如 CAS）、教务系统、门户；只把必须访问的主机加入 `egressAllowlist`。
- 确认学校现行认证方式：CAS / 教务密码（jw_password）/ 其他；是否有图形验证码、滑块、短信二次验证（MFA）。
- 记录学校系统的访问频率限制与风控要求（用于 `rateLimit.rps`；默认 1 rps，登录失败一次即停）。

## 步骤 1：技术踏勘（使用学校提供的测试账号，在本机浏览器中观察）

记录以下内容（不要保存 Cookie/密码/完整学号）：

| 项目 | 记录 |
| --- | --- |
| 统一认证入口 URL | 例：`https://ids.new-univ.example.edu/authserver` |
| CAS 登录表单 action / 隐藏字段 / 验证码字段名 | 表单 `action`、隐藏 input 名称、验证码字段（`captcha`/`vcode` 等） |
| 密码错误特征 | 页面标记/文案（对应 `AUTH_FAILED`，连接器只发一次 POST，不重试） |
| 验证码 / 滑块特征 | 字段、提示文案；连接器必须挂起为 `CAPTCHA_REQUIRED`，不得绕过 |
| MFA 特征 | 页面标记/文案（`MFA_REQUIRED`） |
| 教务系统 baseUrl 与只读页面路径 | 课表 / 成绩 / 考试 页面 URL |
| 页面结构 | 课表/成绩/考试各自表格定位方式、字段顺序；用于选择 kit 与解析器 |
| 失败/改版特征 | 登录失效跳转、维护页、字段缺失时的表现（必须映射为 `SCHEMA_CHANGED` 或 `AUTH_REQUIRED`，不得返回空数据冒充成功） |

当前内置正方 v9 两个协议族模式：`jwglxt_v9`（HTML 页面，按 profile `fieldMap` 读取 `data-*` 属性，缺失回退逻辑名/列序）与 `jwglxt_v9_json`（正方 v9 JSON 接口，课表字段按 `fieldMap` 映射，成绩/考试使用标准 JSON 字段）；学期编码 `termEncoding` 用于把学期 `1/2/3` 映射为教务 `xqm` 查询参数。若学校教务厂商不是正方 v9，先评估是否新增协议族 kit：新增 `apps/campus-connector/src/campus_connector/<kit>.py`（或拆分子包）、在 `profile.py` 的 `SUPPORTED_KITS` 注册，并在 ADR-0004 的框架下补充测试与 fixture；不得在客户端写学校特例。未经验证的厂商 kit（强智/学工等）在取得授权样例前不加入。

## 步骤 2：编写学校 profile

```powershell
cd apps\campus-connector
Copy-Item templates\school-profile.template.yaml ..\..\docs\pilot\<school-slug>.profile.yaml   # 实际文件放在团队约定的配置仓/控制面发布流程中
# 按踏勘结果填写后校验：
uv run python scripts\validate_profile.py <path-to-profile.yaml> --fixture tests\fixtures\<school-slug>
```

校验项（`validate_profile.py` 调用连接器 `load_profile`，与运行时同一套规则）：

- `schemaVersion: 1`、`adapter.kit` 属于已支持 kit（`jwglxt_v9` / `jwglxt_v9_json`）
- `systems.academic.fieldMap` 的值需为合法字段标识符（字母/下划线开头 1～32 位），`termEncoding` 键仅 `1/2/3`、值为 1～3 位数字
- `legal.readOnly: true`、`egressAllowlist` 非空
- `auth.entryUrl` 与 `systems.academic.baseUrl` 的主机必须在 `egressAllowlist` 中
- 指定 `--fixture` 时：`routes.json` 可解析、响应文件存在、路由 URL 主机全部在白名单内

profile 中不得包含任何密钥、账号、Cookie、真实学号；`subjectRef` 由连接器运行时随机生成，不得由学号哈希/编码推导。

## 步骤 3：匿名化 fixture 与回归

按 [FIXTURE-GUIDE.md](FIXTURE-GUIDE.md) 在 `apps/campus-connector/tests/fixtures/<school-slug>/` 下建立 `routes.json` 与匿名化 HTML，覆盖成功与失败场景。

```powershell
cd apps\campus-connector
uv run pytest -q
uv run python scripts\mcp_smoke.py --fixture
uv run python scripts\validate_profile.py <profile.yaml> --fixture tests\fixtures\<school-slug>
```

桌面端回归（控制面 + 连接器均为 fixture）：

```powershell
cd services\control-plane
# 使用新增学校 profile 的本地 fixture 种子（控制面学校目录需同步 seed/发布该学校；见 services/control-plane/README.md）
cd ..\..\apps\desktop
npm test
```

注：当前控制面 `seed` 仅包含 `example-univ`；新增学校时同步在控制面配置学校与 profile 摘要，并更新桌面端外链域名白名单（见 [PILOT-CHECKLIST.md](PILOT-CHECKLIST.md) 第 2 节）。

## 步骤 4：白名单账号小流量真实联调

1. 用学校提供的测试账号，在**本机**启动控制面（SQLite 或 PostgreSQL + Alembic + seed）与桌面端真实模式（见 [apps/desktop/README.md](../../apps/desktop/README.md) 的「M4 真实联调模式」）。
2. 设置 `CAMPUS_DESKTOP_BACKEND=real`、`CAMPUS_CONNECTOR_SECRET_BACKEND=keyring`、`CAMPUS_CONNECTOR_PROFILE=<该学校 profile>`。
3. 逐项验证：设备账号登录 → 学校选择 → 本机回环绑定页（验证码/MFA 按学校要求）→ 绑定证明上传控制面（仅 `subjectRef` + 掩码账号）→ 校历/课表/成绩/考试 → 退出绑定/切换学校 → 退出登录后回到未绑定。
4. 检查控制面日志、连接器审计与本地文件：不得出现密码、Cookie、完整学号、验证码或课程/成绩正文。
5. 验证降级：断网、学校系统超时、429、维护/改版页面、未绑定、密码错误（一次即停、不连续重试）。

## 步骤 5：试点开放与验收

- 按 [PILOT-CHECKLIST.md](PILOT-CHECKLIST.md) 第 3 节开放 10–20 人内部试用。
- 统计绑定成功率、各能力成功率（≥95%）、错误分布；不采集 L2/L3 正文。
- 通过后按 [mvp-capability-map.md](../product/mvp-capability-map.md) 进入后续阶段；任何扩大范围（搭子、知识库、助手等）需产品确认与 ADR/契约更新。
