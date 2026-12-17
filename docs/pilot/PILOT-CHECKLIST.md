# 试点启动条件清单（P1-A）

使用方式：逐项勾选并在对应位置写明负责人/日期/链接；未完成第 1 节前不得进入真实学校联调。不得在本文件或仓库中写入真实账号、密码、Cookie、完整学号或带个人信息的截图。

## 1. 合规与授权（前置，缺一不可）

- [ ] 学校书面授权或合作备忘已签署：明确**只读查询**范围（校历/课表/成绩/考试）、不代提交写操作、可随时撤回。
- [ ] 明确学校对接人（技术 + 管理）与响应渠道；约定故障/升级联系人与处理时限。
- [ ] 测试账号由学校提供，只保存在约定的秘密管理位置（不进仓库、不进 CI 变量、不进对话记录）；使用范围与有效期已登记。
- [ ] 隐私政策/用户告知已定稿并随桌面端发布：说明本地钥匙串保存凭据、Cookie 仅内存、云端仅存随机 `subject_ref` 与掩码账号（如 `20****34`）、邮箱只存 HMAC 摘要与掩码、不存密码/Cookie/完整学号。
- [ ] 数据分级与日志审计确认：L2/L3 数据不进入云端日志（控制面访问日志只含 method/path/status/duration_ms/trace_id）；连接器审计只含动作/能力/结果/耗时。
- [ ] 退出、解绑、切校、账号注销后的数据删除路径已验证并留档（含"退出登录后回到未绑定"）。
- [ ] 明确不得绕过验证码/滑块/MFA；遇到学校系统变更/风控时的降级与暂停策略。
- [ ] 搭子广场（P1-C）上线前必须另行定稿：UGC 先审后发流程、敏感词与人工复审、举报处置、审核 SLA 与驳回文案；未定稿前不开放 UGC。

## 2. 技术与环境

- [ ] 控制面部署：PostgreSQL 15 + Alembic 迁移（`uv run alembic upgrade head`），不使用 `create_all`；`/healthz` 不依赖数据库；HTTPS 域名、备份与回滚方案就绪。
- [ ] 生产密钥：`CAMPUS_CP_JWT_SECRET`、`CAMPUS_CP_EMAIL_HMAC_SECRET` 已替换为随机长密钥（≥32 字节），不落仓库。
- [ ] 生产邮件通道（SMTP）接入并验证（当前 `email_mode=console` 仅允许 local/dev/test）；确认响应不回传验证码。
- [ ] 学校 profile：`validate_profile.py` 通过；`egressAllowlist` 仅列必需域名；`legal.readOnly=true`；`rateLimit.loginFailureLimit=1` 且 `rps` 不高于学校可接受频率。
- [ ] 匿名化 fixture 回归通过：`apps/campus-connector` 的 `pytest`、`mcp_smoke.py --fixture`；桌面端 `npm test` 与真实三端集成测试通过。
- [ ] 真实模式桌面端验证：`CAMPUS_DESKTOP_BACKEND=real` + `CAMPUS_CONNECTOR_SECRET_BACKEND=keyring` 在 Windows 上完成一次完整绑定/查询/解绑，确认钥匙串条目写入与清除、Cookie 不落盘。
- [ ] 密码错误、验证码、MFA、学校系统超时/5xx/429、页面改版（`SCHEMA_CHANGED`）、未绑定、断网等降级提示均有人工验证记录。
- [ ] 桌面打包与签名：Windows 安装包（NSIS/便携版）已用代码签名证书签名并通过 SmartScreen 验证；使用 `npm run package:win:release`（执行 `release-preflight` 校验签名环境变量与产物）构建，并用 `scripts/release-manifest.mjs` 生成签名清单发布到「发布管理」；灰度/回滚与备份恢复流程见 `docs/ops/RELEASE-RUNBOOK.md`。
- [ ] 发布与可观测性：控制面生产环境配置 `CAMPUS_CP_METRICS_TOKEN`，`/readyz` 与 `/metrics` 已接入监控，告警规则已按 `docs/ops/prometheus-alerts.example.yml` 配置；桌面端构建配置 `CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY`，完成一次发布→灰度→回滚演练并留有审计记录。
- [ ] 法务文本：`docs/legal/PRIVACY-POLICY.md` 与 `docs/legal/USER-AGREEMENT.md` 已由法务定稿、替换占位联系方式并随安装包/官网发布。
- [ ] 外链白名单：真实学校域名已纳入桌面端外链/导航校验（当前仅 `example-univ` 域名，接入新学校时需更新）。
- [ ] 学校系统页面结构变更监控：至少保留 fixture 回归入口与 `SCHEMA_CHANGED` 告警/反馈路径。

## 3. 人、试用与验收

- [ ] 内部试用名单 10–20 人（真实姓名不入仓，用编号/工号对照表管理），签署试用知情说明。
- [ ] 反馈渠道与退出机制：试用者可在 1 个操作内退出绑定/登录并清除本机凭据与缓存。
- [ ] 指标口径确定且不采集 L3：绑定成功率、校历/课表/成绩/考试各能力成功率（目标 ≥95%）、错误分布、平均耗时、缓存命中（如启用）；不采集课表/成绩正文用于统计。
- [ ] 验收对照：产品 01（学校选择/绑定 01-A1～A6）、02（账号与设备 02-A1～A9）、03（校历/课表/成绩/考试 03-A1～A8）；记录通过项与遗留项。
- [ ] 云端抓包/数据库抽样确认：无密码、无 Cookie、无完整学号、无验证码明文；日志中无 L2/L3 正文。

## 4. 待产品确认（测试/试点前需拍板；来源见 TAKEOVER-CHECKLIST 与 ADR-0007）

- [ ] 产品范围文档 v1.0 与已拍板口径差异的最终处理：失物招领、校园通知聚合是否移出 MVP；成绩/考试阶段；搭子字段/驳回重提/申诉/学校后台端点。
- [ ] 搭子帖类型枚举是否为 `study/sport/meal/entertainment/travel/other`。
- [ ] 申请通过后联系方式交换策略（系统代发 / 双方可见 / 仅站内留言）、帖子有效期、审核 SLA 与驳回文案。
- [ ] 学校列表展示策略（是否展示未接入学校占位及"无系统手动导入"提示）、手动导入课表入口展示条件。
- [ ] 生产 SMTP 服务商、发信域名与退信处理；域名/ICP 备案；Windows 代码签名证书采购；Apple Developer 账号（macOS 后续）。
- [ ] Mote 授权是否继续推进（不影响 MVP）。
