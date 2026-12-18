# ADR-0018 桌面端界面对齐原项目设计系统并补齐动效

- 状态：已接受
- 日期：2026-12-18
- 决策者：项目负责人（界面风格与动效对齐原项目拍板）
- 关联：ADR-0001（桌面端 Electron + React）、ADR-0017（桌面端体验完善）、
  原项目 `https://github.com/Roins-hub/campus-buddy`（`desktop/src/style/*`、`desktop/src/components/ui/*`）

## 背景

P1-I 交付后桌面端功能完整，但界面仍为通用深色 slate + emerald 风格，且全部使用原生 `<select>`（Windows 下弹出白底系统菜单，
在深色/浅色主题中均不协调）；同时缺少原项目（Eigent 派生设计系统）具备的细腻动效与过渡：
页面进入、侧边栏选中填充滑动、弹层/消息进入、列表错峰、按钮按压反馈、主题切换过渡等。

用户明确要求：参考原项目 `Roins-hub/campus-buddy` 的 UI 风格改版，基本套用原界面风格，下拉框按原项目方式适配，
并补上原项目丰富的动效与过渡动画。

## 选项

1. **直接替换为原项目整套组件库（Radix/framer-motion 等）**：依赖多、许可与 SCA 门禁成本高，且原项目为多智能体工作台，
   组件结构与校园搭子页面不匹配，不采用。
2. **提取原项目设计令牌与交互规范，用零新增依赖方式在现有 Tailwind 4 + React 19 上重建（采用）**：
   - 以原项目 `base.color.json` 的 `eigent` 主题（浅色 `#ffffff/#1f201d`、深色 `#141413/#f2f2f0`，accent 为单色墨/暖白）
     与中性面、hairline、柔和投影为基准建立 CSS 变量令牌（浅色/深色/跟随系统）；
   - 几何与排版对齐原项目：胶囊按钮（rounded-full）、控件圆角 12px、卡片/弹层圆角 16px、等宽数字/紧凑 13px 正文；
   - 侧边栏还原原项目 `SidebarShell`：圆角面板、分组标题、32px 导航行、图标与悬停缩放、选中填充块平滑滑动；
   - 自定义 `Select`（Portal 弹层 + 圆角 16px 浮层 + hairline + 浮层投影 + 对勾 + 键盘导航）替换全部原生 `<select>`；
   - 旧页面残留的 slate/white/emerald 工具类通过非分层兼容映射统一到设计令牌，避免大范围破坏业务逻辑；
   - 使用原项目 `campus_icon.svg` 作为品牌图标；
   - 动效按原项目 motion 令牌实现（Control 200ms / Enter 280ms / Exit 180ms / Page 420ms / Press 120ms /
     Slide 360ms / Stagger 45ms；ease-out `cubic-bezier(.25,.8,.25,1)`、travel `cubic-bezier(.32,.72,0,1)`）：
     页面进入、侧边栏选中填充滑动、列表错峰、消息进入、弹窗/遮罩进入、提示条、下拉与对勾、骨架微光、
     按钮按压与卡片悬停上浮、主题切换 View Transitions 过渡，并尊重 `prefers-reduced-motion`。
3. **仅修下拉框不改整体风格**：不能满足“套用原界面风格”的要求，不采用。

## 结论

- 新增设计令牌与动效体系：`apps/desktop/src/renderer/src/assets/main.css`（浅/深/跟随系统、`@theme inline` 语义色、
  兼容映射层、motion 令牌与关键帧、按压/悬停/主题过渡、减弱动效降级）。
- 重写基础组件与下拉：`ui.tsx`（胶囊按钮、卡片、徽章、输入、提示、空态）、`components/Select.tsx`（替代全部 14 处原生下拉）、
  `components/Icons.tsx`（侧边栏与主题图标）。
- 重构壳层与页面：`App.tsx`（圆角侧边栏、分组导航、选中块滑动、外观切换「跟随系统/浅色/深色」、页面切换动效、
  弹窗动效）、`pages/LoginPage.tsx`、`ChatPage.tsx`、`CommunityPage.tsx`、`SchoolSelect.tsx`、`AdapterConfigFields.tsx`、
  `SchedulePage.tsx`、`GradesExamsPage.tsx`、`AccountPage.tsx`、`TodayPage.tsx`、`NotificationsPage.tsx` 等。
- 不新增第三方依赖；原项目为 Apache-2.0 许可，仅参考令牌/设计规范并复用其公开仓库中的校园图标 SVG，并在 README 说明来源。

## 影响

- 桌面端渲染层样式体系整体切换为暖中性设计令牌，默认跟随系统外观（设置项 `theme: system|light|dark` 持久化）；
  原有业务逻辑、IPC、测试数据契约不变。
- 下拉框全部改为自定义 Portal 下拉，支持键盘（↑/↓/Home/End/Enter/Space/Escape/Tab）、点击外部关闭、滚动/缩放重定位与深色主题。
- 动效仅使用 CSS 动画与 View Transitions API（Chromium 内置于 Electron），无运行时依赖。

## 验证

- `npm run typecheck`、`npm test`（98 项通过）、`npm run build` 通过；
- 通过 Electron + CDP 实际截图核对：浅色/深色主题、助手页、广场页、成绩页、账户页、自定义下拉展开（含键盘/选中态）、
  切换学校弹窗与学校卡片；
- `npm run package:win` 重新产出 Windows 安装包与便携版（未签名预览包）。
