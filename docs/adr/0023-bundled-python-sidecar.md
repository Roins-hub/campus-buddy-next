# ADR-0023 桌面安装包内置 Python 侧车（连接器与 agent-runtime）

- 状态：已接受
- 日期：2026-12-20
- 决策者：项目负责人（完成剩余上线任务拍板）
- 关联：ADR-0002（本地执行 + 云端控制面）、ADR-0012（发布硬化）、ADR-0021（桌面端服务与连接）

## 背景

桌面端真实模式的校园连接器（`apps/campus-connector`，MCP stdio）与本地助手运行时（`apps/agent-runtime`，`/v1/runs` SSE）此前以源码 venv/`uv run` 方式启动，安装后的桌面应用在未安装 Python 的机器上无法使用真实教务查询与真实助手；RELEASE-RUNBOOK 将「Python 侧车分发方式」列为待办。

## 决策

1. **PyInstaller 单文件可执行程序**：为两个 Python 应用各新增 PyInstaller 入口（`apps/campus-connector/scripts/pyinstaller_entry.py`、`apps/agent-runtime/scripts/pyinstaller_entry.py`），用各自 `.venv` 安装 `pyinstaller` 构建：
   - `campus-connector`：收集 `mcp.server`、`keyring`、`anyio` 子模块（不 `--collect-all mcp`，避免触发缺少可选 CLI 依赖的 `mcp.cli`）；
   - `campus-agent-runtime`：收集 `uvicorn`/`fastapi`/`starlette`/`pydantic`/`pydantic_settings` 与本地包子模块（agent-runtime 实际未导入 `camel-ai`，无需收集巨型依赖）。
2. **构建与暂存**：`apps/desktop/scripts/build-sidecar.mjs`（`npm run sidecar:build`）负责构建并暂存到 `apps/desktop/sidecar-dist/`：
   - `connector/campus-connector(.exe)`
   - `agent-runtime/campus-agent-runtime(.exe)`
   - `contracts/example-univ.profile.yaml`
   - `fixtures/example-univ/*`（匿名化 HTML fixture）
   `sidecar-dist/` 除 `.gitkeep` 外由 `.gitignore` 忽略，不把二进制产物提交进仓库；中间目录 `.sidecar-build/` 同样忽略。
3. **打包内置**：`electron-builder.yml` 增加 `extraResources: sidecar-dist → resources/sidecar`；`npm run package:win` 在 `sidecar-dist` 已构建时自动带入安装包；新增 `npm run package:win:with-sidecar` 串联构建与打包。CI 预览包不强制构建侧车（保持快速），正式发布使用带侧车的构建。
4. **启动优先级**（`apps/desktop/src/main/connector/launch.ts`、`chat/runtime-process.ts`）：
   - 侧车目录解析 `resolveSidecarRoot`：环境变量 `CAMPUS_DESKTOP_SIDECAR_DIR` > Electron `process.resourcesPath/sidecar`；开发/测试两者都不存在时返回 undefined，行为与之前完全一致。
   - 连接器：显式 `CAMPUS_DESKTOP_CONNECTOR_PYTHON` > 内置 `resources/sidecar/connector/campus-connector(.exe)`（除非显式指定 `CAMPUS_DESKTOP_CONNECTOR_DIR`）> 源码 venv Python > `uv run`；使用内置侧车时默认 `CAMPUS_CONNECTOR_PROFILE` / `CAMPUS_CONNECTOR_FIXTURE_DIR` 指向随包 `contracts/` 与 `fixtures/`；用户自建学校仍通过 `CAMPUS_CONNECTOR_PROFILE` 指向本机生成的 profile 并禁用 fixture。
   - agent-runtime：显式 `CAMPUS_DESKTOP_AGENT_RUNTIME_PYTHON` > 内置 `resources/sidecar/agent-runtime/campus-agent-runtime(.exe)`（除非显式指定 `CAMPUS_DESKTOP_AGENT_RUNTIME_DIR`）> 源码 venv > `uv run`。
5. **安全与限制**：侧车可执行文件未签名（与当前桌面预览包一致），正式发布仍需代码签名证书；PyInstaller 单文件首次启动会解压到临时目录，启动耗时略高（supervisor 就绪超时 20s 内）；侧车不携带任何凭据或配置，仍由桌面主进程通过环境变量/工具桥传入。

## 影响

- 安装后的桌面端在未安装 Python 的 Windows 机器上即可使用真实模式连接器与助手（依赖控制面可达）；mock 模式不启动侧车，行为不变。
- 安装包体积增加约 52MB（连接器 20MB + agent-runtime 32MB，未压缩），setup 约 175MB、portable 约 149MB。
- 开发/测试环境继续使用各应用 `.venv`，`resolveConnectorLaunch` / `resolveAgentRuntimeLaunch` 原有用例不变；新增 `tests/sidecar-launch.test.ts` 覆盖内置侧车优先级与显式覆盖。

## 验证

- `npm run typecheck`、`npm test -- --run` **118 通过**（新增 sidecar-launch 4 项）。
- 手工验证侧车产物：`campus-connector.exe` MCP initialize/list_tools/auth_get_status/academic_get_calendar（fixture 模式 teachingWeek=15、weekday=4）通过；`campus-agent-runtime.exe` `/healthz` 返回 `{"status":"ok","service":"agent-runtime","version":"0.1.0"}`。
- 打包验证：`npm run package:win` 产物 `release/win-unpacked/resources/sidecar/` 包含两个 exe、profile 与 fixture；启动打包后的应用（真实服务模式），进程列表确认 `campus-connector.exe` 来自 `resources/sidecar/connector/`；在助手页发送「补考需要什么手续？」收到控制面知识库检索回答（《补考申请指南》引用），证明内置 agent-runtime 侧车端到端可用，控制台无错误。
