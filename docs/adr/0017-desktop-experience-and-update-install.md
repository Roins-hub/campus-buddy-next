# ADR-0017 桌面端体验完善：教务展示、桌面通知与更新下载校验安装

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（P1-I 桌面端体验打磨拍板）
- 关联：ADR-0012（发布硬化与签名更新清单）、ADR-0015（自助适配器诊断）、
  `packages/contracts/ipc/channels.yaml`、`docs/handover/P1-I-PLAN.md`

## 背景

桌面端已具备课表/成绩/考试/通知/更新检查等基础能力，但作为可交付桌面应用仍有体验缺口：

- 课表在本周/下周视图只是平铺列表，缺少数目/星期分组与节次排序；成绩缺少概览统计、成绩着色与排序；
  考试缺少时间排序与最近一场提示；
- 站内未读数只在切换标签/刷新时更新，应用在后台时用户感知不到新通知，也没有系统级通知提醒；
- 更新只做到“检查并展示签名校验后的发布清单”，缺少下载安装包、sha256 复核与启动安装程序；
- 需要产出可安装的 Windows 打包产物（NSIS 安装包与便携版）。

约束：不引入第三方依赖；不破坏既有安全边界（IPC senderFrame + zod 校验、凭据不上云、更新清单必须 Ed25519 签名校验通过）；
桌面通知要避免首次启动补弹历史未读；更新下载/安装必须校验来源（https + sha256）与文件路径（仅 updates 目录）。

## 选项

1. **纯渲染进程轮询 + HTML5 Notification + 浏览器下载**：无法在后台稳定弹系统通知，下载无法做流式 sha256 与目录约束，不采用。
2. **主进程通知轮询 + Electron Notification；主进程流式下载并校验 + 限定目录启动安装包（采用）**：
   - 主进程每 30 秒轮询未读通知（`notifyList({unreadOnly:true, limit:5})`），首次拉取只建立基线不弹历史通知；
     之后仅对本机运行期间新出现的未读 ID 弹系统通知，单轮最多 3 条；开关关闭时仍记录已见，避免重新开启补弹；
     点击通知聚焦窗口并向渲染进程发送 `campus:notify:open` 事件跳转到通知页；
   - 设置项 `desktopNotifyEnabled` 加入 settings 白名单，默认开启，「我的」页可切换并持久化；
   - 新增 IPC `campus:update:download`（仅 https、64 位 sha256、semver 版本）流式写临时文件并复核 sha256，
     不匹配/超限立即删除并返回 `CHECKSUM_MISMATCH`/`PAYLOAD_TOO_LARGE`；成功后重命名落盘 `userData/updates/`；
   - 新增 IPC `campus:update:install` 仅允许 `userData/updates` 目录内、存在且非空、扩展名属于当前平台
     （Windows `.exe/.msi`、macOS `.dmg/.pkg/.zip`、Linux `.AppImage/.deb/.rpm/.tar.gz`）的安装包，
     校验通过后调用 `shell.openPath` 启动安装程序；
   - 课表/成绩/考试页面增加排序、分组、概览统计、成绩着色与最近考试提示；全部按现有数据字段前端计算，不改协议。
3. **静默自动更新安装**：需要代码签名与安装器替换流程验证，当前无证书且用户未要求静默更新，不采用。

## 结论

### 1. 展示打磨

- 课表：课程按星期/节次排序；今天/明天为列表，本周/下周按星期分组并显示每日课程数；顶部显示课程门数徽标。
- 成绩：显示课程数、总学分、学分加权绩点、当前学期概览卡片；成绩按分数/等级着色；支持默认顺序/绩点降序/学分降序排序。
- 考试：按时间升序（无时间排最后），显示总场次、当前学期与“最近一场”提示。

### 2. 桌面通知

- `notify-poller.ts` 纯逻辑模块（可注入 listUnread/isEnabled/notify，便于单测）；`main/index.ts` 创建 Electron Notification
  并在点击时 `mainWindow.webContents.send('campus:notify:open', { notificationId })`。
- preload/bridge 暴露 `notify.onOpen(callback)`（返回取消订阅函数）；`App.tsx` 订阅后切换到「通知」页并刷新未读数。
- 「我的」页新增“桌面通知”开关卡片；settings whitelist 增加 `desktopNotifyEnabled`。

### 3. 更新下载与安装

- `update-download.ts`：`downloadUpdateFile` 校验 https/sha256/版本 → 流式读取 → 大小上限（默认 512MB）→
  sha256 复核 → 临时文件重命名为 `campus-buddy-<version>-<清洗后的文件名>`；任何失败清理临时文件。
- `update-install.ts`：`resolveInstallerPath` 做目录前缀/存在性/非空/扩展名校验，`launchInstaller` 调用系统打开；
  IPC handler 将异常映射为 WireError。
- 账户页“检查更新”在发现版本后显示“下载更新包”，下载成功后显示大小/路径与“启动安装程序”按钮，失败展示可读错误。

### 4. 打包

- 使用既有 `electron-builder.yml` 与 `npm run package:win` 产出 Windows x64 NSIS 安装包与便携版到 `apps/desktop/release/`；
  未配置代码签名证书时为未签名预览包（正式发布走 `package:win:release` 预检，需外部证书）。

## 影响

- 契约：`channels.yaml` 新增 `campus:update:download`、`campus:update:install` 与主→渲染事件 `campus:notify:open`；
  `capabilities.yaml` CAP-RELEASE/CAP-NOTIFY 同步。
- 桌面端：新增 `notify-poller.ts`、`update-download.ts`、`update-install.ts`；修改 `ipc.ts`/`index.ts`/`store.ts`/
  preload/bridge/types/schemas/`App.tsx`/`AccountPage.tsx`/`SchedulePage.tsx`/`GradesExamsPage.tsx`/`ui.tsx`。
- 测试：新增 `notify-poller.test.ts`、`update-download.test.ts`、`update-install.test.ts`、`desktop-ui-helpers.test.ts`。

## 验证

- 桌面 vitest/typecheck/build 通过；本地 HTTP 测试服务验证下载成功、sha256 不匹配删除、超限/HTTP 错误/非法入参拒绝；
  安装包目录逃逸/扩展名校验/启动失败透传单测；通知轮询基线/开关/限流单测。
- `npm run package:win` 产出 Windows 安装包与便携版（未签名预览包，正式签名需外部证书）。
