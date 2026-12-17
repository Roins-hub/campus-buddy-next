# P1-E1 管理台内容配置补全（10-A2/A3/A4）· 计划与验收对照

> 目标：补齐产品 10-A2（校历与学期维护）、10-A3（学校规章知识库上传）、10-A4（审核策略配置）：
> 控制面契约与实现 + 管理台页面 + 桌面端校历生效与先发后审提示 + 测试与文档。
> 依据：产品 `10-A2/A3/A4`；架构决策见 [ADR-0011](../adr/0011-admin-calendar-knowledge-moderation-policy.md)；
> 契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.5.0）。与 P1-E 发布硬化区分。

## 1. 范围与口径

- **校历与学期（10-A2）**：`school_calendar` 一校一条；学期 `{name,startDate,endDate,firstWeekMonday}`（≤30，
  不重叠、名称唯一、firstWeekMonday≤endDate）、假期日期（≤200 去重排序）、备注 ≤300。管理端
  `GET/PUT /admin/schools/{id}/calendar`（写审计 `school.calendar.update`）；公共 `GET /schools/{slug}/calendar`
  （未配置 404）。桌面端 real 模式优先用控制面校历计算今天/周次/备注并支持手动刷新，未配置回退连接器；
  seed 为 example-univ 写入与 fixture 一致的示例校历。
- **知识库上传（10-A3）**：`knowledge_doc` 增加 `source_type/filename/content_type/uploaded_by`。管理端
  `GET/POST /admin/schools/{id}/knowledge/docs`、`DELETE .../{docId}`；JSON Base64 上传，支持
  `.txt/.md/.csv/.pdf`；PDF 用标准库提取（FlateDecode、文本操作符、ToUnicode CMap、按页）；解码后默认上限 2MB；
  同校同 sha256 409；入库即可被 `/knowledge/search` 按校隔离检索并标注标题/来源/页码；删除即不可检索；
  写审计 `knowledge.doc.upload` / `knowledge.doc.delete`（不落正文）。
- **审核策略（10-A4）**：`school_moderation_policy` 一校一条；`reviewMode=pre|post`（默认 pre）、
  `sensitiveWords`（1～24 字、≤200、去重）、`postDailyLimit`（覆盖值 0～100，0=不限，省略/null=跟随全局）。
  管理端 `GET/PUT /admin/schools/{id}/moderation-policy`（写审计 `school.moderation_policy.update`）。
  post 模式：新帖/重提机审打码后立即 `published`，仍进入待复核队列（`content.reviewMode="post"`）；
  管理员 `approve` 关闭队列项并通知复核通过、`reject` 转 `rejected` 并通知（可修改重提）、下架/封禁同既有。
  学校敏感词追加到内置+全局词库；发布上限按学校覆盖优先，统计该用户在该学校 24 小时发帖数。
- **不做**：PDF OCR/扫描件、docx/xlsx、向量检索、文档在线编辑/版本回滚、角色/双人复核、P1-E 发布硬化。

## 2. 任务拆分与交付

### E0 契约与 ADR
- OpenAPI 0.5.0：新增 `GET /schools/{slug}/calendar`；管理端日历（GET/PUT）、知识库（GET/POST/DELETE）、
  审核策略（GET/PUT）端点与 schema；能力目录 CAP-SCHOOL/CAP-KNOWLEDGE/CAP-CONTENT/CAP-ADMIN 同步；
  新增 ADR-0011、本计划并更新 ADR 索引；契约校验（validate/refs/doc links）通过。

### E1 控制面（`services/control-plane`）
- 模型：`SchoolCalendar`、`SchoolModerationPolicy`；`KnowledgeDoc` 新列；迁移 `0005_admin_content_config`。
- 领域：`app/domains/admin/` 新增 calendar/knowledge/policy 路由与校验服务（复用 admin 前缀与鉴权、审计）；
  `knowledge/extract.py`（txt/md/csv/pdf 提取）；`community` 机审/发布/处置/限流接入学校策略；
  `seed.py` 写入示例校历；配置项 `knowledge_upload_max_bytes` / `knowledge_upload_max_chunks`。
- 测试：`test_admin_calendar.py`、`test_knowledge_admin.py`、`test_moderation_policy.py`；更新契约漂移端点集合；
  ruff + pytest 全绿。

### E2 管理台（`apps/console`）
- 新增「校历」「知识库」「审核策略」页签：学校选择器；校历学期/假期/备注编辑保存；知识库文件上传、列表与删除；
  审核策略模式/敏感词/发布上限保存与生效上限展示。
- BFF：`ForwardMethod` 支持 PUT/DELETE；白名单新增 calendar/knowledge docs/moderation-policy 路径；
  README 更新；typecheck/build/许可门禁通过；真实控制面 + `next start` HTTP 验证。

### E3 桌面端（`apps/desktop`）
- `shared/ipc-types.ts` 增加校历配置类型；`control-plane/client.ts` 增加 `getSchoolCalendar(slug)`；
  `main/calendar.ts` 纯函数（按配置计算 `CalendarData` 与周次）；`main/ipc.ts` real 模式
  `campus:academic:calendar` 优先控制面校历并提供 `campus:academic:refresh-calendar`?（不新增通道：
  TodayPage 刷新按钮直接重新调用 `calendar()` 即可）；`campus:academic:schedule` 用控制面校历覆盖周次/学期；
  未配置回退连接器；TodayPage 增加「刷新校历」按钮；PostForm 文案与 CommunityPage 提示兼容先发后审。
- 测试：`calendar.test.ts`、`control-plane-client.test.ts` 新增 `getSchoolCalendar` 用例；typecheck/vitest/build 全绿。

### E4 验收收尾
- 真实集成（`integration-privacy.test.ts` 或新增 `integration-admin-config.test.ts` 加入 `test:integration`）：
  管理端保存校历 → 公共接口/桌面 real 客户端读取并计算周次；上传 txt/pdf → `/knowledge/search` 命中并带页码与出处；
  删除后不可检索；保存审核策略（先发后审 + 自定义敏感词 + 上限）→ 新帖立即可见并进复核队列、自定义词命中、
  上限覆盖生效；切回先审后发恢复默认；审计可查；权限校验 401。
- 文档：根 README、控制面/管理台/桌面端 README、`.env.example`、`HANDOVER.md` 追加 §15；全量校验；
  分支 `feat/p1-e1-admin-config` → PR → CI 9/9 全绿 → merge main。
