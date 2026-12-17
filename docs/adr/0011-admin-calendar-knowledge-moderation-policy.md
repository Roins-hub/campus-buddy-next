# ADR-0011 管理台内容配置：校历与学期、知识库上传、审核策略

- 状态：已接受
- 日期：2026-12-17
- 决策者：项目负责人（P1-D 后补全拍板：补齐管理台 10-A2/A3/A4）
- 关联：ADR-0004（profile）、ADR-0008（知识库 BM25）、ADR-0009（社区审核）、ADR-0010（P1-D 管理台）、
  产品 10-A2 / 10-A3 / 10-A4、`packages/contracts/openapi/campus-buddy.v1.yaml` 0.5.0

## 背景

P1-D 已交付管理台学校/profile（10-A1）与审计（10-A5），但产品 10-A2/A3/A4 尚未落地：
- 10-A2：可维护校历与学期（起止、第 1 周周一、假期），保存后客户端次日生效（或手动刷新生效）；
- 10-A3：可上传学校规章知识库（txt/md/csv/pdf），上传后可在助手侧检索到并标注出处；
- 10-A4：可配置审核策略（先审后发/先发后审）、敏感词、单用户发布上限。

现状：校历只存在于桌面端 fixture 与连接器；知识库仅能通过 `app.seed` / CLI 入库；审核模式固定先审后发、
敏感词与发布上限仅来自控制面全局环境变量。需要契约先行补齐管理与公共读取接口，再在三端落地并验证。

## 选项

1. **不新增依赖、以 JSON Base64 上传 + 纯标准库解析 PDF**（采用）：控制面不引入 multipart 与 PDF 第三方库，
   保持离线可验证与许可门禁简单；txt/md/csv 按 UTF-8 解析，PDF 用标准库 `zlib` + 内容流/ToUnicode CMap 提取文本。
2. **引入 python-multipart + pypdf**：需新增运行时依赖与离线缓存/许可审查；当前网络与离线环境不可用，不采用。
3. **PDF 仅存占位或拒绝**：不满足 10-A3 明确列出的 pdf 类型，不采用。
4. **审核策略塞进 `School.policy`**：会通过公开 `/schools` 暴露敏感词表，且 `SchoolPolicy` 字段语义混杂，不采用。

## 结论

### 1. 校历与学期（10-A2）

- 新增表 `school_calendar`：`school_id`（主键，FK school）、`calendar_note`（≤300）、`terms`（JSON）、
  `holidays`（JSON）、`updated_at`、`updated_by`。每个学校一条，整体替换式保存并写审计。
- 契约 schema：
  - `SchoolTerm { name(1..40), startDate(date), endDate(date), firstWeekMonday(date) }`；
  - `SchoolCalendar { schoolId, calendarNote, terms(max30), holidays(max200, YYYY-MM-DD), updatedAt?, updatedBy? }`；
  - `SchoolCalendarUpdate { calendarNote?, terms, holidays }`。
- 校验：学期名称唯一非空；`startDate <= endDate`；`firstWeekMonday <= endDate`；学期日期区间不重叠；
  假期去重排序；日期非法返回 422 `VALIDATION_FAILED`。
- 管理端：`GET/PUT /admin/schools/{id}/calendar`（admin 令牌 + 幂等键；GET 未配置返回空配置；
  PUT 写审计 `school.calendar.update`，detail 仅记录学期数/假期数/备注长度）。
- 公共读取：`GET /schools/{slug}/calendar`（需登录；未配置返回 404）。
- 桌面端生效：real 模式主进程调用控制面获取校历；若已配置则由本地纯函数根据「当前日期 + 学期起止 + 第 1 周周一 +
  假期」计算 `term/teachingWeek/calendarNote`（假期显示「假期中」，未开学显示「学期未开始，X 开学」），
  未配置或 404 时回退连接器校历；每次打开页面或点击刷新重新拉取（手动刷新生效；不引入跨日缓存失效复杂度，
  下次启动/刷新即生效，满足“次日生效（或手动刷新生效）”）。`schedule` 的周次与学期也以控制面校历为准
  （传给连接器 `week` 并覆盖响应的 `term/teachingWeek`）；手工导入课表仍按导入时指定的学期起始周计算。
- `seed` 为 `example-univ` 写入与桌面 fixture 相同的示例校历（2026-2027 两个学期、国庆假期与备注），
  保证既有集成断言（第 15 教学周等）不变。

### 2. 学校知识库上传（10-A3）

- 复用 `knowledge_doc` / `knowledge_chunk` 与 BM25 检索（`/knowledge/search` 已按学校隔离并返回
  `docTitle/sourceUrl/page`）；`knowledge_doc` 增加 `source_type`（seed/upload，默认 seed）、`filename`、
  `content_type`、`uploaded_by` 列（迁移 0005）。
- 管理端接口（admin 令牌）：
  - `GET /admin/schools/{id}/knowledge/docs`：按学校列出文档（`q` 搜索标题/文件名、cursor/limit 分页），
    返回 `KnowledgeDocSummary { id, title, sourceUrl, filename?, contentType?, status, chunkCount, createdAt }`；
  - `POST /admin/schools/{id}/knowledge/docs`：JSON 上传
    `KnowledgeDocUpload { title(1..200), filename(1..120), contentBase64(1..3,000,000), sourceUrl?, license? }`。
    按扩展名解析：
    - `.txt` / `.md` / `.csv`：UTF-8（允许 BOM）解码，按既有 `split_chunks` 500 字切片（`page` 省略）；
    - `.pdf`：纯标准库提取文本（支持未压缩与 `FlateDecode` 内容流、`Tj/TJ/'/"` 字符串、八进制/转义、
      十六进制字符串、`ToUnicode` CMap 的 `bfchar/bfrange` 映射；按页对象 `/Type /Page` 的 `/Contents` 逐页提取，
      无法分页时回退整篇 `page` 省略）；无可用文本（扫描件/加密）返回 422；
    - 其它扩展名 422；Base64 非法或解码后为空 422；解码后超过 `CAMPUS_CP_KNOWLEDGE_UPLOAD_MAX_BYTES`
      （默认 2,000,000 字节）422；同一学校下内容 sha256 已存在返回 409 `CONFLICT`；
    - `sourceUrl` 省略时记为 `upload://<filename>`；入库成功立即生效可被检索，写审计 `knowledge.doc.upload`
      （仅标题/文件名/字节数/切片数，不记录正文）；
  - `DELETE /admin/schools/{id}/knowledge/docs/{docId}`：删除文档与全部切片（跨校/不存在 404），
    写审计 `knowledge.doc.delete`；删除后不可再检索。
- 管理台「知识库」页签：选择学校 → 文档列表（标题/来源/文件名/类型/切片数/创建时间）→ 选择文件
  （.txt/.md/.csv/.pdf，前端读取 Base64）填写标题与可选来源链接 → 上传 → 列表刷新；支持删除（二次确认）。
- 桌面端/助手无需改动契约：知识库检索由 agent-runtime 经控制面 `/knowledge/search` 完成，
  上传文档自动进入同一检索与引用展示（docTitle / sourceUrl / page）。

### 3. 审核策略（10-A4）

- 新增表 `school_moderation_policy`：`school_id`（主键，FK school）、`review_mode`（pre/post 默认 pre）、
  `sensitive_words`（JSON）、`post_daily_limit`（可空整数，空=跟随全局）、`updated_at`、`updated_by`。
- 契约：
  - `SchoolModerationPolicy { schoolId, reviewMode(pre|post), sensitiveWords, postDailyLimit?(覆盖值，0=不限),
    effectivePostDailyLimit, updatedAt?, updatedBy? }`；
  - `SchoolModerationPolicyUpdate { reviewMode, sensitiveWords(max200,每个1..24), postDailyLimit?(integer|null) }`
    （省略或 null 表示清除覆盖，使用全局 `CAMPUS_CP_POST_DAILY_LIMIT`）。
- 管理端：`GET/PUT /admin/schools/{id}/moderation-policy`（admin 令牌 + 幂等键）；PUT 写审计
  `school.moderation_policy.update`（detail 记录 reviewMode、敏感词数量、postDailyLimit 覆盖值，不记录词表全文）。
- 运行时语义：
  - 学校敏感词与本作用域（`school_id` + `purpose + policy_version`）内嵌表绑定：学校词追加到内置词库与全局
    `CAMPUS_CP_COMMUNITY_SENSITIVE_WORDS` 之后（权重 0.7，去重）；命中仍写 `matched_rules: sensitive_word:<词>`，
    词表仅管理端可见，不通过公开 `/schools` 返回。
  - `reviewMode=pre`（默认）：保持 P1-C 行为——新帖与修改重提进入 `pending_review`，人工通过后发布。
  - `reviewMode=post`（先发后审）：新帖/重提仍完整执行机审与打码，但状态直接置 `published` 并立即可见，
    同时写入待复核 `moderation_item`（`content.reviewMode="post"` 供管理台标识）；
    管理台复核 `approve` 对已发布帖关闭队列项并通知 `post_approved`（“复核通过”），
    `reject` 将已发布帖转为 `rejected` 并通知 `post_rejected`（作者可修改重提），`takedown`/`ban` 同既有语义。
  - 单用户 24 小时发布上限：优先取学校 `post_daily_limit`（0 表示不限），否则使用全局配置；
    统计窗口内该用户在该学校的发帖数；超限返回 429 `RATE_LIMITED_API` + `Retry-After` + `details.limit`。
- 管理台「审核策略」页签：选择学校 → 审核模式切换（先审后发/先发后审）、敏感词多行输入、
  单用户发布上限（空=跟随全局，0=不限）→ 保存；展示当前生效上限与更新信息。

### 4. 迁移与配置

- Alembic `0005_admin_content_config`：新增 `school_calendar`、`school_moderation_policy` 表；
  `knowledge_doc` 增加 `source_type`（默认 seed）、`filename`、`content_type`、`uploaded_by`（均可空/带默认）。
- 配置：`CAMPUS_CP_KNOWLEDGE_UPLOAD_MAX_BYTES`（默认 2000000）、`CAMPUS_CP_KNOWLEDGE_UPLOAD_MAX_CHUNKS`
  （默认 2000）。
- 不新增第三方 Python/Node 依赖（PDF 解析用标准库；控制台读取文件用浏览器 `FileReader` → Base64 JSON；管理台无新依赖）。

### 5. 明确不做

- 不做 PDF OCR/扫描件识别、docx/xlsx 解析、知识库向量检索、文档在线编辑/版本回滚、审核策略多套模板/定时生效；
- 不做管理台角色/双人复核、学校校历批量导入 Excel、客户端后台静默热更新（仅刷新/次日生效）；
- 不扩大到失物招领/二手/活动/创作/P1-E 发布硬化。

## 影响

- 契约：OpenAPI 升至 0.5.0（新增公共校历与 7 个管理端端点及 `SchoolCalendar/SchoolTerm/KnowledgeDoc*/
  SchoolModerationPolicy*` schema）；`capabilities.yaml` CAP-SCHOOL / CAP-KNOWLEDGE / CAP-CONTENT / CAP-ADMIN 同步；
  IPC 通道不变（桌面端校历仍走既有 `campus:academic:calendar` / `campus:academic:schedule`）。
- 控制面：新增 `app/domains/admin/` 日历/知识库/审核策略路由与服务；`knowledge` 增加提取器与文档管理；
  `community` 机审/发布/处置支持学校策略；迁移 0005；补齐测试。
- 管理台：新增「校历」「知识库」「审核策略」页签与 BFF PUT/DELETE 及新路径白名单。
- 桌面端：real 模式校历优先使用控制面配置并提供手动刷新；发布成功提示按返回状态区分「已发布」与「审核中」。

## 验证

- 契约三项校验（`validate_contracts.py`、`check_contract_refs.py`、`check_doc_links.py`）。
- 控制面 pytest：校历读写/校验/公开读取/审计；txt/md/csv/pdf 上传、检索引用、去重、删除、跨校隔离；
  审核策略校验、先发后审发布/复核/驳回、学校敏感词命中、发布上限覆盖与恢复默认。
- 管理台 typecheck/build 与 BFF HTTP 验证；桌面端 typecheck/vitest/build；真实集成覆盖 10-A2/A3/A4 可自动化部分。
