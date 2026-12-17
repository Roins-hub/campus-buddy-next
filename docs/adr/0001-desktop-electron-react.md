# ADR-0001 桌面端沿用 Electron + React

- 状态：已接受
- 日期：2026-12-17
- 决策者：用户、架构师
- 关联：[总体架构](../architecture/ARCHITECTURE.md) §2.2

## 背景

新项目面向全国高校，需要承载：校园 SSO/验证码/老旧教务页面、本机回环绑定页、Python 侧车监管、文件与系统钥匙串、自动更新。团队现有经验集中在 Electron + React。

## 选项

| 选项 | 优点 | 代价 |
| --- | --- | --- |
| A. Electron + React | WebView 行为一致；Node 侧车管理成熟；团队熟悉 | 安装包 150–220 MB；内存较高 |
| B. Tauri 2 + React | 包体小、内存低 | Rust 工具链；三端 WebView 差异；老页面兼容风险 |
| C. 原生 | 体验最好 | 三端成本最高，迭代慢 |

## 结论

选 **A. Electron + React**，但**不复制原型 Electron 代码**，从官方模板新建。

- UI：React 19 + TypeScript + Vite + Tailwind 4。
- Electron：动工时锁定最新稳定线（不低于原型 33）。
- 安全基线：`contextIsolation`、`sandbox`、`nodeIntegration: false`；preload 只暴露具名 API。

## 影响

- 接受包体与内存成本；设性能预算（冷启动 < 3 s、空闲内存 < 350 MB）。
- 必须跟随 Electron 安全更新，每季度至少一次升级窗口。
- 不引入原型代码/素材，规避 Eigent 商标与素材许可问题。

## 验证

- M0 用官方模板跑通 Windows/macOS/Linux 三端空壳与自动更新。
- 用目标学校的 SSO/验证码页面做兼容性验证。
- 包体与冷启动达到预算，否则评估 Tauri 作为备选（需新 ADR）。
