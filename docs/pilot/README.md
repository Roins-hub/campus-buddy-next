# 试点准备（P1-A 收口）

P1-A（账号与校园闭环）M0–M4 已完成：控制面、连接器（fixture 基线）、桌面端以及真实三端联调均已跑通并通过 CI。**当前一切验证都基于虚构学校 `example-univ` + 匿名化 HTML fixture，尚未接入任何真实学校系统。**

本目录用于学校授权到位后快速、可控地进入试点，不新增 MVP 范围。

## 文档

| 文档 | 用途 |
| --- | --- |
| [PILOT-CHECKLIST.md](PILOT-CHECKLIST.md) | 试点启动条件清单（合规/授权、技术/环境、验收/指标、待产品确认项） |
| [SCHOOL-ONBOARDING.md](SCHOOL-ONBOARDING.md) | 真实学校接入 runbook：踏勘 → profile → fixture → 本地联调 → 白名单灰度 → 验收 |
| [FIXTURE-GUIDE.md](FIXTURE-GUIDE.md) | 匿名化 HTML fixture 采集、脱敏规范与场景覆盖 |
| [school-profile.template.yaml](../../apps/campus-connector/templates/school-profile.template.yaml) | 新学校 profile 模板（配合 [validate_profile.py](../../apps/campus-connector/scripts/validate_profile.py) 校验） |

## 现状入口

- 架构与边界： [ARCHITECTURE.md](../architecture/ARCHITECTURE.md)；多校园 kit + profile 决策见 [ADR-0004](../adr/0004-adapter-kit-and-school-profile.md)
- P1-A 计划与完成状态：[P1-A-PLAN.md](../handover/P1-A-PLAN.md)
- 接手基线与契约/产品差异：[TAKEOVER-CHECKLIST.md](../handover/TAKEOVER-CHECKLIST.md)
- 运行手册：[apps/desktop/README.md](../../apps/desktop/README.md)、[services/control-plane/README.md](../../services/control-plane/README.md)、[apps/campus-connector/README.md](../../apps/campus-connector/README.md)

## 硬约束（试点期同样不可突破）

- 校园凭据永不上云：密码只进 OS 钥匙串（`keyring`），Cookie 只在内存；控制面只保留随机 `subject_ref` 与掩码账号。
- 不在对话/工单/仓库中收集或保存真实学号、密码、验证码、Cookie、带个人信息的截图；测试账号由学校提供并只保存在约定的秘密管理位置。
- 校园系统只读：不做选课、评教、请假提交、缴费等写操作；验证码/滑块/MFA 由用户在本机完成，不绕过。
- 不复制 Mote（openCreator）/ Eigent 代码、提示词、UI 素材、字体、截图；不扩大 MVP 范围。
- 真实学校接入必须先有书面授权/合作备忘，再进入技术踏勘；未授权前只使用 `example-univ` 与 fixture。

## 试点推进顺序（建议）

1. 学校确认 + 书面授权 + 测试账号（[PILOT-CHECKLIST.md](PILOT-CHECKLIST.md) 第 1 节）
2. 技术踏勘，按 [SCHOOL-ONBOARDING.md](SCHOOL-ONBOARDING.md) 编写 profile 并通过校验
3. 采集脱敏 fixture（[FIXTURE-GUIDE.md](FIXTURE-GUIDE.md)），连接器/桌面回归通过
4. 白名单账号小流量真实联调 + 内部 10–20 人试用
5. 对照验收与指标（绑定成功率、各能力成功率 ≥95%、错误分布、无 L3 抽查）复盘后再考虑扩大范围
