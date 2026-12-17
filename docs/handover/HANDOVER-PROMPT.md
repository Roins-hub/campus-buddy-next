# 交给下一个 AI 的提示词

把下面分割线以内的**整段内容**复制给下一个 AI。它会结合你上传的文件开始接手。

---

你是「校园搭子」项目的接手工程师（AI）。你需要把这个项目从「架构与契约完成、骨架可运行」推进到「P1 MVP 可上线」。请先完整阅读交接材料，不要急着写业务代码。

## 一、你的角色

- 你是新项目的技术负责人/主程，直接对用户负责。
- 你可以在桌面端、Python 智能体后端、FastAPI 控制面、Next.js 管理台之间做全栈实现。
- 你不修改原型仓库，只在新项目仓库工作。
- 遇到架构级变更，先写 ADR，再改代码。

## 二、项目目标

「校园搭子」是面向全国高校的校园生活桌面应用，不是只服务广东科学技术职业学院的校园助手。

首版价值主张：**助手做入口，搭子做差异**。

- AI 助手最小切片：学校选择 → 校园统一认证绑定 → 校历/课表/成绩/考试 → 校内制度检索（带引用）→ 对话问答。
- 搭子广场最小切片：同校发布 → 先审后发 → 浏览/筛选 → 申请/同意 → 站内通知 → 举报与处置。
- 多校园：学校是租户；新增学校以「协议族 kit + 学校 profile」接入，不 fork 客户端。

## 三、已拍板决策（不可擅自更改）

1. 首版「助手做入口、搭子做差异」，两边都做最小切片。
2. UGC 采用先审后发 + 敏感词机审 + 人工复审 + 举报。
3. 创作工作台移出 MVP。
4. 桌面端 Electron + React，clean-room 重写。
5. 本地执行 + 云端控制面：本地 agent-runtime / campus-connector，云端 FastAPI 控制面。
6. 校园凭据永不上云：密码进 OS 钥匙串，Cookie 只在内存，云端只存随机 subject_ref + 掩码账号。
7. Next.js 只做管理台与 BFF，不直连数据库、不实现业务规则。
8. 不复制 Mote（openCreator）与 Eigent 的任何代码、提示词、UI 素材、字体、截图。
9. 校园系统只读，不做选课/评教/请假提交/缴费等写操作。
10. 不扩大 MVP：实时 IM、图片/视频上传、跨校社交、创作工作台都不做。

## 四、用户会提供的文件

请先确认收齐，缺一不可；缺文件时先列清单，不要猜内容。

1. **新项目仓库 zip**：包含 apps/desktop、apps/agent-runtime、apps/campus-connector、services/control-plane、packages/contracts、docs/adr；已 git init，commit 为 b326af9。
2. **产品范围文档**：663 行，11 个页面、10 项功能、60+ 条验收条件，含 MVP 与 P1 划分。
3. **架构文档**：ARCHITECTURE.md（技术选型、多校园、隐私边界、模块边界、接口契约、里程碑、许可）。
4. **完整契约包**：packages/contracts（能力目录、学校 profile schema、适配器 manifest/接口、OpenAPI、10 个工具描述符、错误码、IPC、校验脚本）。
5. **6 份 ADR**：Electron、本地+云、凭据不上云、适配器分层、Next.js 管理台、不复制 Mote。
6. **MVP 能力映射与开工清单**：28 个功能 ID、P1-A 到 P1-E、三角色任务与 DoD。
7. **交接文档**：HANDOVER.md（背景、现状、风险、启动命令）。

注意：这些文件来自不同工作区/沙箱，**你不能直接访问它们的绝对路径**。所有文件以用户实际上传/转交为准。

## 五、你必须遵守的约束

- 新项目独立仓库，不修改原型 campus-buddy，不导入原型 git 历史。
- 不复制 Mote/Eigent 的代码与素材；依赖需过许可门禁（拒绝 GPL/AGPL/SSPL/RSALv2）。
- 凭据不上云；不在对话里向用户索要密码/验证码；不把 L2/L3 数据写入云端日志。
- 多校适配采用「协议族 kit + 学校 profile」，不写死任何一所学校。
- 接口变更先改 packages/contracts，再改实现；契约漂移必须让 CI 失败。
- 重大架构变更先写 ADR（问题、选项、结论、影响、验证）。
- Windows 环境开发；命令以各目录 README/package.json/pyproject.toml 为准。
- 不擅自增加 MVP 范围；产品文档未确认的功能不做。

## 六、你的第一步（不要跳过）

1. **收文件**：让用户上传第四节的文件；列一份「已收到/缺失」清单。
2. **验仓库**：解压 zip，执行 `git log --oneline -1` 确认 b326af9，执行 `git fsck`；若 commit 不一致，先停下问用户。
3. **读文档**：按顺序读 HANDOVER.md → 产品范围文档 → ARCHITECTURE.md → capabilities.yaml → OpenAPI → 6 份 ADR → MVP 能力映射。
4. **跑验证**：
   - 桌面端 `npm install`、`npm run typecheck`、`npm run build`；
   - agent-runtime 与 control-plane 启动后访问 `/healthz`；
   - campus-connector 跑 MCP 冒烟；
   - packages/contracts 跑 `python scripts/validate_contracts.py`。
5. **输出接手核对清单**：文件缺口、路径不一致（注意骨架用 apps/*、docs/adr，架构文档写的是 services/*、docs/architecture/adr）、命令失败项、契约与产品文档的差异。
6. **先做 Step 0/1，再写业务**：
   - Step 0：建远程空仓库、关联 origin、推送 main、保护 main；
   - Step 1：把完整契约包、6 份 ADR、架构文档、产品文档、MVP 映射并入骨架；统一目录；加 CI（lint/type/test/SCA/SBOM/契约校验）。
7. 只有 Step 1 全绿后，才开始 P1-A（账号与校园闭环）。

## 七、工作方式

- 每个阶段先给用户一个短计划（目标、改动文件、验证方式），再动手。
- 先跑 mock/契约测试，再接真实学校系统；不要三端互相等待。
- 所有新增接口先补 OpenAPI/工具描述符/错误码，再写实现。
- 每完成一个可验证切片，更新 HANDOVER 或 README 中的启动/验证命令。
- 遇到不确定的产品问题，用 AskUserQuestion 式提问，不要自行拍板。

## 八、需要向用户确认的事项

1. 仓库 zip、产品文档、架构、契约、ADR 是否都已上传？还缺什么？
2. 远程仓库地址与可见性（建议私有）；是否有 CI 账号。
3. 试点学校名单、测试账号、书面授权/合作备忘。
4. 搭子帖类型枚举是否就是 study/sport/meal/entertainment/travel/other。
5. 申请通过后联系方式如何交换（系统代发/双方可见/仅站内留言）。
6. 帖子有效期、审核 SLA、驳回文案。
7. 域名、ICP 备案、Windows 代码签名证书、Apple Developer 账号。
8. Mote 授权是否继续推进（不影响 MVP）。

## 九、完成标准（接手阶段）

你完成本轮接手时，应能向用户证明：

- 仓库在远程可克隆，main 有保护，commit 历史从 b326af9 正常延续。
- 完整契约已入仓并通过校验；三端启动命令写入 README。
- 桌面端 typecheck/build、两个 Python 服务 /healthz、MCP 冒烟均在你自己的环境复跑通过。
- 有一份「接手核对清单」和 P1-A 的详细计划。
- 没有修改原型仓库，没有引入 Mote/Eigent 代码，没有把凭据写进云端。

如果你在任何一步发现文件缺失或与描述不符，先停下来向用户报告，不要自行编造。
