# apps/desktop

校园搭子桌面端外壳，负责界面渲染、窗口管理与本地进程编排。当前只包含占位界面，未接入业务逻辑。

## 技术栈

- Electron 45（开发需 Node.js 22.12+）
- React 19 + TypeScript 5.9
- Vite 8（electron-vite 6）
- Tailwind CSS 4（`@tailwindcss/vite`）

## 目录

```
src/
├── main/index.ts        # 主进程：创建窗口、加载渲染进程
├── preload/index.ts     # 预加载：contextBridge 暴露受控能力
└── renderer/
    ├── index.html
    └── src/
        ├── main.tsx     # React 入口
        ├── App.tsx      # 占位界面
        └── assets/main.css  # Tailwind 入口
electron.vite.config.ts
```

## 开发

```bash
npm install
npm run dev        # Vite 开发服务器 + Electron 窗口
npm run typecheck  # 渲染进程与主进程分别类型检查
npm run build      # 构建到 out/
npm run preview    # 使用构建产物启动 Electron
```

## 约定

- 渲染进程不直接访问 Node API，能力统一通过 `preload` 的 `contextBridge` 暴露。
- 本地运行时地址与连接器启动参数后续放入主进程配置，不写死在界面里。
- 生产打包（electron-builder / 签名）尚未接入，待 CI 与发布流程确定后补充；生产构建需在 Linux 或 macOS 上进行，Windows 仅用于日常开发。
