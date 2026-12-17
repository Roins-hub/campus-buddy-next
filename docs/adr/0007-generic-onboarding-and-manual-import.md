# ADR-0007 通用接入路线：设备优先账号 + 示例学校 fixture + 手工导入兜底

- 状态：已接受
- 日期：2026-12-17
- 决策者：用户、接手工程师
- 关联：[总体架构](../architecture/ARCHITECTURE.md) §3.5、§7.2；[P1-A 计划](../handover/P1-A-PLAN.md)；[能力目录](../../packages/contracts/capabilities/capabilities.yaml)

## 背景

P1-A（账号与校园闭环）开工前有两个待定项：应用账号的登录方式，以及真实试点学校的授权/测试账号尚未落实。用户明确要求：不要逐校定制，优先通用方案，避免每所学校都单独处理（2026-12-17 确认）。同时已拍板的多校园路线是「协议族 kit + 学校 profile」，不 fork 客户端。

## 选项

| 选项 | 做法 | 代价 / 风险 |
| --- | --- | --- |
| A. 通用账号 + 示例学校 fixture + 手工导入兜底 | 设备优先账号；用虚构 `example-univ` + 匿名化 fixture 跑通绑定/查询全链路；另提供 ICS/CSV 课表手工导入，任何学校无需对接即可用 | 需新增 1 个功能 `F-ACADEMIC-05` 与契约通道；手工导入无自动更新 |
| B. 仅示例学校 fixture | 严格守 28 个 `F-*` 范围，先跑通通用链路，等真实学校授权 | 离开 fixture 后无法验证真实查询，容易被学校授权阻塞 |
| C. 只做手工导入/手录 | 课表、成绩、考试全部本地导入或手录，不接任何校园系统 | 通用、零合规风险，但助手自动查询价值大幅削弱，需改写 P1-A 验收口径 |
| D. 通用爬虫 / LLM 解析各校页面 | 不写 profile，直接抓取并让模型解析 | 不稳定、提示词注入与隐私风险高，ADR-0004 已否决 |

## 结论

选 **A**：

1. **应用账号：设备优先 + 邮箱可选**
   - 首次启动生成 Ed25519 设备密钥（存 OS 钥匙串 / Electron `safeStorage`），匿名注册设备并签名换取短时 access token + 轮换 refresh token；不强制邮箱/手机号，不引入短信服务商。
   - 邮箱按需绑定（`purpose=bind_email`），用于跨设备登录（`purpose=login`）与找回；SMTP 可配置，本地/测试环境验证码输出到服务端日志或使用配置的固定测试码，生产环境接 SMTP。
   - 契约新增：`POST /auth/device/challenge`、`POST /auth/email/code`、`POST /auth/email/verify`、`GET /auth/me`；明确设备签名与绑定证明签名的原文规范。
2. **校园接入：保持 kit + profile，不按学校写代码**
   - 代码始终只有一套协议族 kit + 声明式 profile；P1-A 用虚构 `example-univ` profile（已随契约提供）与匿名化 HTML fixture 跑通绑定页、钥匙串、校历/课表/成绩/考试全链路；真实学校取得书面授权/测试账号后只新增 profile（必要时补 kit），不改客户端。
3. **兜底：手工导入课表（ICS/CSV）**
   - 新增 `F-ACADEMIC-05`（`CAP-ACADEMIC`，P1-A）：桌面端本地解析 ICS/CSV 为标准课表并本地存储，不访问任何校园系统、不需要学校 profile；界面与返回数据标注 `source=manual_import`。
   - 教学周/校历：没有学校校历配置时显示未配置，不猜测；导入时可填写学期开始日期用于计算教学周。
   - 契约新增 IPC：`campus:timetable:import`、`campus:timetable:clear`，以及学业查询通道 `campus:academic:calendar/schedule/grades/exams`（P1-A 由桌面主进程作为 MCP 客户端调用连接器工具，或读取本地导入数据）。
   - 助手（P1-B）如何读取导入数据：P1-B 再定（连接器本地存储或桌面上下文注入），不阻塞 P1-A。
4. **验证分两步**：先用 fixture + 手工导入完成 10–20 人内部可用性验收（绑定流程、课表/成绩/考试各状态、断网/未登录降级）；真实学校授权到位后挂 profile 补「真实查询成功率 ≥95%」。

## 影响

- 契约（OpenAPI、IPC、capabilities、MVP 映射）新增端点/通道与 `F-ACADEMIC-05`；`validate_contracts.py`、`check_contract_refs.py` 继续作为漂移门禁。
- 产品范围文档 v1.0 需同步修订：失物招领/校园通知与已拍板范围差异、成绩/考试阶段、以及本 ADR 新增的手工导入课表。
- 不改变凭据边界、只读校园、多校园（kit + profile）等既有决策；原型仓库、Mote/Eigent 代码与素材仍不引入。
- 退出条件中「真实查询」按本 ADR §结论 4 分两步执行，需在产品/验收口径中确认。

## 验证

- 契约校验：`validate_contracts.py` 20 项 + `check_contract_refs.py` 全部通过（含新增端点/通道/功能映射）。
- P1-A 实现后：fixture 全链路（CAS + 正方 v9 fixture）与 ICS/CSV 导入端到端通过；云端/日志无 L3 数据。
- 真实学校授权到位后：新增 profile（不改客户端）完成真实查询验证。
