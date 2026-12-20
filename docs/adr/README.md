# 架构决策记录（ADR）

| 编号 | 决策 | 状态 |
| --- | --- | --- |
| [0001](0001-desktop-electron-react.md) | 桌面端沿用 Electron + React，clean-room 重写 | 已接受 |
| [0002](0002-local-execution-cloud-control-plane.md) | 本地执行 + 云端控制面 | 已接受 |
| [0003](0003-credentials-never-leave-device.md) | 校园凭据永不上云 | 已接受 |
| [0004](0004-adapter-kit-and-school-profile.md) | 适配器采用协议族 kit + 学校 profile | 已接受 |
| [0005](0005-nextjs-console-only.md) | Next.js 仅做管理台与 BFF | 已接受 |
| [0006](0006-no-mote-code.md) | 不复制原型 server/ 代码，创作工作台移出 MVP | 已接受（法务待签字） |
| [0007](0007-generic-onboarding-and-manual-import.md) | 通用接入：设备优先账号 + 示例学校 fixture + ICS/CSV 手工导入兜底 | 已接受 |
| [0008](0008-p1b-model-gateway-and-knowledge-retrieval.md) | P1-B 模型接入（云端 AI 网关 + OpenAI 兼容适配器、暂不绑定厂商）与知识库检索（中文 BM25 优先 + 预留向量） | 已接受 |
| [0009](0009-p1c-community-and-moderation.md) | P1-C 搭子广场与审核：五类帖模型、X-School-Id 租户上下文、先审后发+可解释机审与自动打码、举报/申诉、管理台 BFF 与最小管理台 | 已接受 |
| [0010](0010-p1d-privacy-and-admin.md) | P1-D 隐私中心（同意/同步导出+下载/立即匿名化删除+30 天硬删 CLI/绑定前同意门禁）与管理台学校管理、审计检索与 CSV 导出 | 已接受 |
| [0011](0011-admin-calendar-knowledge-moderation-policy.md) | 管理台内容配置（10-A2/A3/A4）：校历与学期、学校知识库上传（txt/md/csv/pdf 标准库解析）、学校审核策略（先审后发/先发后审、敏感词、发布上限） | 已接受 |
| [0012](0012-release-hardening.md) | P1-E 发布硬化：桌面发布通道（stable/beta、灰度、回滚）、Ed25519 签名更新清单校验、发布管理与 BFF、`/readyz` 与 `/metrics` 可观测性、发布预检/运维/法务文档 | 已接受 |
| [0013](0013-admin-roles-maker-checker.md) | 管理端角色（platform_admin/school_admin）与会话登录、学校范围隔离、高风险操作双人复核（学校状态变更/发布回滚）、审计关键词检索 | 已接受 |
| [0014](0014-user-created-schools-and-self-adapter.md) | 用户自建学校（提交即生效、自动维护者与 school_admin 控制台账号、查重与配额）与自助适配器配置（https 公网域名校验、自动派生 egress 白名单与 profile 版本递增、桌面端按校动态配置连接器） | 已接受 |
| [0015](0015-self-adapter-diagnostics.md) | 自助适配器连接自测与诊断：控制面不落库 profile 预览 + 本机连接器只读诊断工具 `adapter_diagnose`（登录页/路径可达性/校历/只读安全）+ 桌面端添加表单测试按钮与已保存学校复测 | 已接受 |
| [0016](0016-adapter-config-and-kits.md) | 自助适配器可配置协议族 kit（`jwglxt_v9` HTML / `jwglxt_v9_json` JSON）、课表字段映射与学期编码覆盖合并；连接器实际使用字段映射/学期编码；桌面端「我维护的学校」在线编辑保存与草稿诊断 | 已接受 |
| [0017](0017-desktop-experience-and-update-install.md) | 桌面端体验完善：课表/成绩/考试排序分组与概览、主进程桌面通知轮询（基线防补弹+开关+点击跳转）、更新安装包流式下载 sha256 复核与限定目录启动安装、Windows 未签名预览打包 | 已接受 |
| [0018](0018-desktop-original-design-system-and-motion.md) | 桌面端界面对齐原项目（`Roins-hub/campus-buddy`）暖中性设计系统：浅/深/跟随系统令牌、胶囊按钮与卡片、圆角侧边栏与滑动选中填充、自定义 Select 替换全部原生下拉、页面/列表/消息/弹层/主题过渡与原项目 motion 令牌动效 | 已接受 |
| [0019](0019-real-login-byok-and-admin-adapter-editor.md) | 连接器真实登录补齐（按 `authMode` 分支、正方 v9 RSA 公钥识别加密、单次静默重登、真实表头/JSON POST 解析扩展）、桌面端 BYOK 自定义模型（本机加密存储 + agent-runtime 直连自定义 URL）、管理台自建学校适配器编辑与学生端/管理端契约放宽 | 已接受 |
| [0020](0020-desktop-global-layout-redesign.md) | 桌面端全局布局重构：圆角工作台壳层（侧栏空间卡 + 顶栏上下文 + 无缝画布）、反色 hero 与非对称 Bento/双栏页面编排、去顶部/输入区/侧栏内部分界线、页面标题与空态体系升级；二次调整：全幅无边框双栏壳层、移除主区顶部横栏与原生菜单栏、去虚线空态框/微标签/内嵌边框、大留白与 40px 控件 | 已接受 |
| [0021](0021-desktop-runtime-server-config.md) | 桌面端运行模式与服务器配置：`userData/runtime-config.json` + 环境变量优先、真实控制面 `/healthz` 连通性测试、`campus:runtime:*` IPC、我的页「服务与连接」、广场离线演示提示与配置入口、真实服务器不可达时的切回离线出口 | 已接受 |
| [0022](0022-p1n-email-mfa-rate-limit.md) | 邮件通道与账号安全：SMTP 邮件发送（验证码/通知/密码重置）、绑定邮箱密文与通知邮件 outbox、管理员邮箱找回密码与 TOTP 两步验证、验证码/设备注册/管理员登录滑动窗口限流 | 已接受 |
| [0023](0023-bundled-python-sidecar.md) | 桌面安装包内置 Python 侧车：PyInstaller 单文件打包连接器与 agent-runtime、`sidecar-dist` 暂存与 electron-builder `extraResources`、运行时侧车优先于源码 venv/uv（显式环境变量仍可覆盖） | 已接受 |

## 何时新增 ADR

- 引入/替换关键技术（框架、数据库、模型供应商、分发方式）。
- 改变模块边界、数据边界、部署形态、许可策略。
- 与既有 ADR 冲突，或需要推翻既有结论。

## 模板

```markdown
# ADR-XXXX 标题

- 状态：提议 / 已接受 / 已废弃 / 被替代
- 日期：YYYY-MM-DD
- 决策者：
- 关联：

## 背景
## 选项
## 结论
## 影响
## 验证
```
