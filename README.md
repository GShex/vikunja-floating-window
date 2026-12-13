# Vikunja Windows Desktop Widget

基于 **Tauri v2 (Rust) + React + TypeScript + Tailwind CSS** 构建的 Windows 桌面日历与待办浮窗应用，与自托管或云端 [Vikunja](https://vikunja.io/) 双向同步，兼顾原生桌面贴合体验与高度可定制的视觉效果。

![Vikunja Windows Desktop Widget 预览](./img/readme.png)

## 主要特性

### 桌面融合与窗口管理
- **桌面底层常驻**：通过 `SHELLDLL_DefView` 所有者绑定（`GWLP_HWNDPARENT`）与 `WM_WINDOWPOSCHANGING` 子类化，免疫 `Win+D` 显示桌面最小化，同时保持原生 DWM 透明合成与中文输入法体验。
- **多视图独立浮窗**：支持同时开启并独立配置 **月视图 / 周视图 / 今日待办** 浮窗，支持自由拖拽、缩放、置顶/锁定及系统托盘常驻管理。
- **磁吸对齐与组合联动**：浮窗间支持边缘磁吸对齐与吸附分组联动拖动，多窗口排版更整洁。
- **贴边自动隐藏**：支持分视图开关，靠近屏幕外边缘自动收起为弧形胶囊条，鼠标悬停即刻滑出。
- **开机自启动与自动检查更新**：支持 Windows 开机自启，并内置基于 GitHub Releases 的版本更新检测。

### 日历、待办与交互体验
- **高效日程操作**：内置快速添加栏与统一详情弹窗；月视图与周视图支持跨天任务条、拖拽变更日期以及边缘平滑拖拽调整任务时长，并支持自适应任务条高度。
- **今日聚焦与项目筛选**：今日待办视图自动区分「已逾期」与「今日日程」；支持按项目筛选任务，并为不同项目配置独立配色。
- **到期提醒**：内置 Rust 后台提醒守护进程，支持任务到期提醒通知与独立提醒弹窗。
- **本土化日历与多天气源**：
  - 内置离线农历与二十四节气。
  - 支持国内直连法定节假日/补班日订阅（`.ics` / `.json`）与本地缓存。
  - 支持中央气象台、中国天气网镜像、魅族天气及 Open-Meteo 多天气源切换，日历格内直接展示多日天气预报。

### 外观与材质定制
- **原生模糊与透明材质**：支持实时 DWM 高斯模糊、亚克力及半透明/全透明背景。
- **个性化主题系统**：内置多套主题预设并支持自定义保存/删除，可调节全局强调色、字体族、字体缩放以及待办色条独立透明度。

### Vikunja 双向同步与数据安全
- **多方式登录**：支持 API Token 与账号密码（含 2FA）登录任意 Vikunja 实例。
- **安全凭据与离线快照**：凭据加密存储于 Windows 凭据管理器（Credential Manager）；本地保存任务快照以便启动秒开，改动即时推送并定时双向自动同步。

## 快速开始

### 直接使用（推荐）
前往本仓库的 [Releases](https://github.com/GShex/vikunja-floating-window/releases) 页面下载最新版本的 `vikunja-desktop-widget.exe`，双击即可运行（需 Windows 10/11 及 WebView2 运行时，系统通常已自带）。

首次启动后：
1. 点击浮窗右上角菜单打开 **账号/连接设置**，填写你的 Vikunja 服务地址与凭据（API Token 或账号密码）。
2. 按需在托盘菜单或浮窗菜单中开启 **月视图 / 周视图 / 今日待办** 浮窗，并在 **外观设置 / 通用设置 / 提醒设置** 中微调样式与同步偏好。

## 本地开发与构建

### 环境要求
- [Node.js](https://nodejs.org/) 20+
- [Rust](https://www.rust-lang.org/)（stable 工具链）
- Windows 10 / 11（含 WebView2 与 MSVC 构建工具）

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
│   │   ├── views/          # 月视图、周视图、今日待办视图
│   │   ├── layout/         # 标题栏、快速添加、天气/筛选/日期等浮层
│   │   ├── editor/         # 任务编辑弹窗与日期时间选择器
│   │   └── modals/         # 外观、认证、通用设置、提醒设置与弹窗
│   ├── services/           # Vikunja API、同步引擎、天气、节假日、更新检测
│   └── utils/              # 日历网格、农历与节气工具
├── src-tauri/src/          # 后端 (Rust + Tauri v2)
│   ├── desktop_embed.rs    # 桌面底层嵌入与 Win+D 免疫
│   ├── vibrancy.rs         # DWM 实时模糊与窗口材质
│   ├── window_manager.rs   # 多浮窗管理、磁吸联动与贴边隐藏
│   ├── reminder_daemon.rs  # 后台提醒守护进程
│   ├── credential.rs       # Windows 凭据管理器集成
│   └── snapshot_store.rs   # 本地任务快照存储
└── .github/workflows/      # GitHub Actions 自动构建（仅 v* 标签触发发布）
```

## 自动构建与发布

工作流位于 [.github/workflows/build-windows.yml](.github/workflows/build-windows.yml)：
- 推送 `v*` 版本标签（例如 `v0.2.0`）时，自动在 `windows-latest` 上运行测试、构建 `vikunja-desktop-widget.exe` 并创建对应的 GitHub Release。
- 同时支持在 GitHub Actions 页面通过 `workflow_dispatch` 手动触发构建。
