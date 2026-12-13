# Vikunja Windows Desktop Widget

基于 **Tauri v2 (Rust) + React + TypeScript + Tailwind CSS** 构建的 Windows 桌面日历与待办浮窗应用，与自托管或云端 [Vikunja](https://vikunja.io/) 双向同步，兼顾原生桌面贴合体验与高度可定制的视觉效果。

![Vikunja Windows Desktop Widget 预览](./img/readme.png)

## 主要特性

### 桌面融合与窗口管理
- **桌面底层常驻与锁定**：通过 `SHELLDLL_DefView` 所有者绑定（`GWLP_HWNDPARENT`）与 `WM_WINDOWPOSCHANGING` 子类化嵌入桌面层，免疫 `Win+D` 最小化，保持原生透明合成与中文输入法体验；每个浮窗支持一键锁定到桌面或解锁后自由拖拽、缩放。
- **多视图独立浮窗**：支持同时开启并独立配置多个 **月视图 / 周视图 / 今日视图** 浮窗，并可通过系统托盘统一新建、全部显示/隐藏、全部锁定/解锁、重置位置及触发同步。
- **磁吸对齐与吸附绑定**：支持自定义吸附距离与间距，相邻磁吸后的浮窗可一键绑定为联动组整体拖动，也可随时解除。
- **贴边自动隐藏**：支持全局与分浮窗独立开关，靠近屏幕外边缘自动收起；可自定义收起保留宽度、弹出后暂留时间及暂留期间点击桌面其他区域收回。
- **开机自启与更新检测**：支持 Windows 开机自动启动，内置基于 GitHub Releases 的启动自动检测与手动检查更新。

### 日历、待办与交互体验
- **高效日程操作**：内置顶部快速添加栏（可选默认展开详情）与独立任务编辑弹窗（支持自定义默认尺寸、标题自动换行，以及新建事项的默认到期时间、默认提醒与默认优先级）。
- **跨天任务条与平滑缩放**：月视图与周视图支持跨天任务条、自适应任务条高度、拖拽改期与边缘平滑拖拽调整任务时长；支持周起始日切换（周一 / 周日）。
- **今日聚焦与项目筛选**：今日视图自动分组展示「已逾期」与「今日日程」；每个浮窗可独立筛选所属项目及控制是否显示已完成项，并支持为不同项目配置独立配色。
- **本土化日历与多天气源**：
  - 内置离线农历与二十四节气，支持分视图开关。
  - 支持国内直连法定节假日/补班日订阅（`.ics` / `.json`，内置阿里云 CDN、ShuYZ、Apple iCloud 预设及自定义链接）、自动更新与本地缓存。
  - 支持分视图开关天气显示，内置 **中央气象台、中国天气网镜像 (CDN)、魅族天气、Open-Meteo (全球)** 四种数据源，支持自动定位或手动按省市选择，并在标题栏与日历格内展示实时天气与多日预报。

### 到点提醒与免打扰
- **多种提醒方式**：内置 Rust 后台提醒守护进程，支持 **桌面弹窗 / 系统通知 / 同时弹出**，并提供一键测试提醒。
- **灵活的弹窗与静默策略**：桌面提醒弹窗支持自定义显示位置（右下角 / 右上角 / 屏幕居中）、自动关闭倒计时及进度条、提示音开关与稍后提醒（5 分钟~1 小时）；支持为未设提醒的到期事项准时提醒，以及自定义免打扰时段。

### 外观与实时模糊定制
- **原生实时高斯模糊**：基于 Windows Composition (`HostBackdropBrush`) 与 Direct2D `GaussianBlurEffect` 实现位于 WebView2 之下的实时背景模糊，支持 0%~100% 连续调节模糊度与背景不透明度（覆盖全透明、半透明到不透明），以及背景底色、网格线不透明度、文字颜色与文字阴影调节。
- **全局与分浮窗独立主题**：内置 8 套主题预设，支持保存与删除自定义主题预设；既可统一使用全局默认外观，也可为任意单个浮窗启用独立外观。
- **精细排版与配色**：支持读取系统已安装字体，分别设置「日历主字体」与「待办条字体」，可调界面字号缩放、日期与农历字号、待办事项字号、待办横条背景/文字不透明度与颜色，以及「休 / 班」标签颜色。

### Vikunja 双向同步与凭据安全
- **多方式登录**：支持 **Personal API Token** 与 **账号密码（含 2FA TOTP 验证码）** 登录任意 Vikunja 实例，支持自签名证书选项与自定义同步间隔。
- **安全凭据与离线快照**：凭据加密存储于 Windows 凭据管理器（Credential Manager）；本地保存任务快照实现启动快速加载，本地变更即时推送并定时自动双向同步。

## 快速开始

### 直接使用（推荐）
前往本仓库的 [Releases](https://github.com/GShex/vikunja-floating-window/releases) 页面下载最新版本的 `vikunja-desktop-widget.exe`，双击即可运行（需 Windows 10 1809+ / Windows 11 及 WebView2 运行时，系统通常已自带）。

首次启动后：
1. 点击浮窗左上角菜单或右键系统托盘图标打开 **账号设置**，填写 Vikunja 服务器地址与凭据（API Token 或账号密码）。
2. 按需在托盘菜单中新建或切换 **月视图 / 周视图 / 今日视图** 浮窗，并在 **外观设置 / 常规设置 / 通知设置** 中自定义样式、停靠行为、数据源与提醒策略。

## 本地开发与构建

### 环境要求
- [Node.js](https://nodejs.org/) 20+
- [Rust](https://www.rust-lang.org/)（stable 工具链）
- Windows 10 (1809+) / Windows 11（含 WebView2 与 MSVC 构建工具）

### 开发模式运行
```powershell
npm ci
npm run tauri dev
```
> 仓库根目录也提供了 `start-dev.bat` 方便一键启动开发环境。

### 生产版本构建
```powershell
npm ci
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --release --locked --features tauri/custom-protocol
```

编译产物位于 `src-tauri/target/release/vikunja-desktop-widget.exe`。

## 项目结构

```text
.
├── img/                    # README 展示截图
├── src/                    # 前端 (React + TypeScript + Tailwind CSS)
│   ├── components/
│   │   ├── views/          # 月视图、周视图、今日视图
│   │   ├── layout/         # 标题栏、快速添加、天气/筛选/日期/菜单等浮层
│   │   ├── editor/         # 任务编辑弹窗与日期时间选择器
│   │   └── modals/         # 外观、认证、常规设置、通知设置与提醒弹窗
│   ├── services/           # Vikunja API、同步引擎、天气、节假日、更新检测
│   └── utils/              # 日历网格、农历与节气工具
├── src-tauri/src/          # 后端 (Rust + Tauri v2)
│   ├── desktop_embed.rs    # 桌面底层嵌入、Win+D 免疫、磁吸联动与贴边隐藏
│   ├── vibrancy.rs         # Windows Composition + Direct2D 实时高斯模糊管线
│   ├── window_manager.rs   # 多浮窗生命周期、配置持久化与托盘/弹窗协调
│   ├── reminder_daemon.rs  # 后台到点提醒守护进程
│   ├── credential.rs       # Windows 凭据管理器集成
│   ├── holiday_store.rs    # 节假日订阅本地缓存存储
│   └── snapshot_store.rs   # 本地任务快照与变更队列存储
└── .github/workflows/      # GitHub Actions 自动构建（仅 v* 标签触发发布）
```

## 自动构建与发布

工作流位于 [.github/workflows/build-windows.yml](.github/workflows/build-windows.yml)：
- 推送 `v*` 版本标签（例如 `v0.2.0`）时，自动在 `windows-latest` 上运行测试、构建 `vikunja-desktop-widget.exe` 并创建对应的 GitHub Release。
- 同时支持在 GitHub Actions 页面通过 `workflow_dispatch` 手动触发构建。
