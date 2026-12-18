# P1-I 桌面端适配器编辑、协议族可配置与体验完善 · 计划与验收对照

> 目标：把桌面端从“能跑通主流程”推进到“完整可交付桌面应用”：用户可编辑已保存自建学校的适配器配置并先测后存；
> 自助适配器支持选择正方 v9 HTML/JSON 两种协议族并可视化配置字段映射与学期编码；补齐课表/成绩/考试展示、
> 桌面通知、更新下载校验安装与 Windows 打包产物。架构决策见 [ADR-0016](../adr/0016-adapter-config-and-kits.md)、
> [ADR-0017](../adr/0017-desktop-experience-and-update-install.md)，契约见 `packages/contracts/openapi/campus-buddy.v1.yaml`（0.10.0）。

## 1. 范围与口径

- **I 桌面端编辑已保存适配器**：
  - 新增 IPC：`campus:school:mine`（`GET /schools/mine`）、`campus:school:getAdapter`（`GET /schools/{slug}/adapter`）、
    `campus:school:updateAdapter`（`PUT /schools/{slug}/adapter` + `Idempotency-Key`）；
  - 学校选择页：加载当前用户维护的学校集合，校卡显示「我维护的」徽标与「编辑适配器」按钮；编辑卡片预填当前配置，
    支持「保存适配器」「测试配置并诊断连接」（草稿走预览 + 临时连接器诊断，不影响已保存配置）与「取消」；
  - 保存后提示新 profile 版本并刷新学校列表/能力；403/404/422 映射为可读错误；Mock 模式等价支持（版本补丁号递增）。
- **J 协议族 kit 与字段映射/学期编码可视化配置**：
  - `SchoolSelfAdapterConfig` 增加可选 `kit`（`jwglxt_v9` / `jwglxt_v9_json`）、`fieldMap`（6 个课表字段键）、
    `termEncoding`（学期 `1/2/3` 键）；服务端校验键与值格式，按 key 与默认值合并写入 profile（创建/更新/预览一致）；
  - 连接器真正使用 `fieldMap`（HTML `data-*` 属性/JSON 字段名）与 `termEncoding`（显式学期查询追加 `xnm`/`xqm`），
    新增 `jwglxt_v9_json` JSON 接口解析 kit 与 fixture 级测试；
  - 桌面端添加/编辑表单共用可视化配置组件：kit 下拉、字段映射 6 项、学期编码 3 项、恢复默认；
    默认值预填、仅与默认不同的覆盖项写入配置；
  - 明确不做未经验证的第三厂商 kit（强智/学工等），后续有授权样例再按 ADR-0004 扩展。
- **K 桌面端体验打磨与交付**：
  - 课表：按星期/节次排序，本周/下周按星期分组并显示课程门数；
  - 成绩：概览卡片（课程数/总学分/加权绩点/学期）、成绩着色、按绩点/学分排序；
  - 考试：按时间排序、总场次与“最近一场”提示；
  - 桌面通知：主进程每 30s 轮询未读，首次建立基线不补弹历史，仅对本机运行期间新未读弹系统通知（单轮最多 3 条），
    点击通知聚焦窗口并跳转通知页；设置开关 `desktopNotifyEnabled` 默认开启，可在「我的」页切换；
  - 更新下载/安装：`campus:update:download` 仅 https + 64 位 sha256 + 版本号校验，流式下载到 `userData/updates` 并复核 sha256，
    失败删除；`campus:update:install` 仅允许 updates 目录内、存在非空、平台允许扩展名的安装包并调用系统打开；
    账户页展示下载/安装状态与错误；
  - 打包：`npm run package:win` 产出 Windows x64 NSIS 安装包与便携版（未签名预览包；正式发布需外部证书走预检）。

## 2. 任务拆分与交付

### I0 契约与文档
- OpenAPI 0.10.0：`SchoolSelfAdapterConfig` 增加 `kit/fieldMap/termEncoding`；`ipc/channels.yaml` 新增 3 个学校通道、
  2 个更新通道与 `campus:notify:open` 事件；`school-profile.schema.json` 增加 `jwglxt_v9_json` 并允许空学期列表；
  `capabilities.yaml` CAP-SCHOOL/CAP-NOTIFY/CAP-RELEASE 同步；ADR-0016、ADR-0017、本计划。

### I1 控制面
- `schemas.py`：默认值/允许键与字段映射/学期编码校验；`self_service.py`：kit/字段映射/学期编码合并写入 profile；
- 测试：创建/更新/预览携带 kit 与覆盖项、默认值合并、非法 kit/键/值 422、更新审计 `changed` 含 fieldMap。

### I2 连接器
- `profile.py`：支持 `jwglxt_v9` / `jwglxt_v9_json`，校验字段映射/学期编码格式；
- `jwglxt.py`：HTML 字段映射、JSON 解析器（课表/成绩/考试）、`termEncoding` 查询参数；
- `runtime.py`：显式学期透传；`diagnostics.py`：学期编码缺失告警与 kit 展示；
- 测试：字段映射解析、JSON kit 解析与失败分类、显式学期查询参数与 JSON 端到端 fixture 流程。

### I3 桌面端主进程/共享
- 类型/bridge/preload/zod/backend types/`adapter-config.ts`；
- `ControlPlaneClient`：`listMySchools`/`getSchoolAdapterResult`/`updateSchoolAdapter`；`MockControlPlane` 等价实现；
- IPC：`campus:school:mine`/`getAdapter`/`updateAdapter`；
- 更新：`update-download.ts`、`update-install.ts`、主进程服务装配；
- 通知：`notify-poller.ts`、主进程轮询与点击事件、settings 白名单；
- 单测：IPC 编辑闭环、zod 校验、客户端解析与错误映射、下载/安装/通知纯逻辑。

### I4 桌面端界面
- `AdapterConfigFields.tsx` + `SchoolSelect.tsx`（编辑卡片与可视化配置）；
- `SchedulePage.tsx`/`GradesExamsPage.tsx` 展示打磨；`AccountPage.tsx` 通知开关与更新下载/安装；
- `App.tsx` 订阅通知点击事件；`ui.tsx` Badge 增加 sky 色调；`desktop-ui-helpers.test.ts`。

### I5 真实集成与验收
- 扩展 `tests/integration-user-school.test.ts`：客户端维护学校列表、适配器读取、更新 kit/映射/编码、越权/非法覆盖、
  预览合并覆盖项；
- 全量校验：控制面/连接器 ruff+pytest、桌面 typecheck+vitest+build、契约 validate/refs、文档链接；
- 打包：`npm run package:win` 产出并核对 `apps/desktop/release/` 安装包与便携版。

### I6 收尾
- 根/控制面/连接器/桌面端 README、`docs/pilot/SCHOOL-ONBOARDING.md` 与 FIXTURE 指南、ADR 索引、HANDOVER §20；
- 分支 `feat/p1-i-desktop-adapter-edit` → PR → CI 9/9 → merge main。
