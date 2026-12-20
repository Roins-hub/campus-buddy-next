# ADR-0021 桌面端运行模式与服务器配置（真实服务 / 离线演示）

- 状态：已接受
- 日期：2026-12-20
- 决策者：项目负责人（补齐遗漏功能与广场服务器配合拍板）
- 关联：ADR-0007（设备优先账号与本地优先）、ADR-0009（搭子广场与审核）、ADR-0018/0020（桌面端设计系统与布局）

## 背景

搭子广场、审核、站内通知与账号属于多人协作能力，真实数据必须由控制面服务（FastAPI + 数据库）统一存储与分发；当前桌面端默认 `mock` 模式下的广场是纯本机内存演示数据，不会与其他设备互通。

在本次补齐前，真实模式只能通过启动环境变量 `CAMPUS_DESKTOP_BACKEND=real` 与 `CAMPUS_DESKTOP_CONTROL_PLANE_URL` 配置：

- 安装后的桌面应用无法在界面内指定服务器地址或切回离线演示；
- 用户不知道当前处于离线演示还是真实服务，广场空数据时容易误以为功能缺失；
- 真实服务器不可达时初始化失败，用户没有应用内的恢复出口。

## 决策

1. **新增主进程运行配置服务** `apps/desktop/src/main/runtime-config.ts`：
   - 优先级：环境变量 `CAMPUS_DESKTOP_BACKEND` / `CAMPUS_DESKTOP_CONTROL_PLANE_URL` > `userData/runtime-config.json` > 默认 `mock` + `http://127.0.0.1:8000`；
   - 环境变量指定时 `editable=false`、`envLocked=true`，应用内只读展示，避免与测试/CI/高级部署冲突；
   - 地址校验 `normalizeControlPlaneUrl`：仅 `http/https` 根地址，禁止内嵌用户名/密码、查询串、锚点与子路径；非本机地址强制 `https`；
   - 保存采用临时文件 + 重命名原子写入，文件损坏时回退默认离线演示；
   - 连接测试仅请求 `GET {url}/healthz`（5 秒超时），要求返回 `status=ok` 且 `service=control-plane`，不发送账号、令牌或任何凭据；错误区分超时、网络不可达、HTTP 非 2xx、非控制面服务。
2. **新增 4 个本地 IPC 通道**（同步更新 `packages/contracts/ipc/channels.yaml`、`ipc-types.ts`、`bridge.ts`、preload、`ipc-schemas.ts`、`ipc.ts`）：
   - `campus:runtime:get`：读取当前模式、服务器地址、来源与是否可编辑；
   - `campus:runtime:set`：保存模式与地址，返回 `restartRequired=true`（不热切换，避免半初始化状态）；
   - `campus:runtime:test`：测试控制面连通性；
   - `campus:runtime:relaunch`：保存后重启应用生效（`app.relaunch()`）。
3. **主进程按运行配置选择后端**：`buildServices()` 使用 `RuntimeConfigService.get()` 决定 `mock` / `real`，真实模式用配置的服务器地址构造 `ControlPlaneClient`；环境变量行为保持不变。
4. **界面与提示**：
   - 「我的 → 服务与连接」新增卡片：当前模式徽标、离线演示/真实服务切换、控制面服务器地址、测试连接结果、保存设置 / 保存并重启应用、配置来源说明；环境变量锁定时只读展示；
   - 侧栏账户区显示 `离线演示` / `真实服务` 标识；
   - 广场页在离线演示模式下显示提示条「帖子、报名与通知仅保存在本机，不会与其他设备互通；多人共享广场需要配合控制面服务器」，并提供「配置服务器」按钮直达「我的 → 服务与连接」；
   - 真实模式服务器不可达导致初始化失败时，错误页说明当前服务器地址，并在可编辑时提供「切回离线演示并重启」出口。

## 影响

- 真实广场（多人共享、先审后发、管理台处置、通知）需要部署并运行 `services/control-plane`，桌面端在「服务与连接」填入可达的根地址并重启即可接入；远程服务器必须使用 HTTPS。
- 离线演示模式保持零依赖、本机数据、不与其它设备互通；切回离线演示不会删除真实服务器上的数据。
- 课表/成绩等教务查询仍由本机 Python 连接器只读获取，不随真实服务模式自动获得；当前 Windows 预览包未内置 Python 侧车，真实教务能力仍依赖本机 Python 环境。
- 未新增依赖；未改变广场后端接口与权限模型。

## 验证

- 桌面端 `npm run typecheck`、`npm run build` 通过；`npm test -- --run` **113 项通过**（新增 `runtime-config.test.ts` 6 项、IPC 处理器运行配置用例与 zod 校验断言；8 组真实集成默认跳过）。
- 契约校验 `validate_contracts.py` 22 项、`check_contract_refs.py` 277 项通过。
- Electron + CDP 截图核对：广场离线演示提示条与「配置服务器」入口；「我的 → 服务与连接」在环境变量锁定与可编辑两种状态下的布局；无服务器时测试连接失败提示。
- `npm run package:win` 重新产出 Windows 未签名预览包。
