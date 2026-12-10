# Vikunja Windows Desktop Widget

基于 **Tauri v2 (Rust) + React + TypeScript + Tailwind CSS** 构建的 Windows 桌面日历与待办浮窗应用。
<img width="811" height="591" alt="f870b97d4d01af590d802ebfde79ccff" src="https://github.com/user-attachments/assets/22b7025b-41db-461c-b928-19e98fb42164" />

## 主要特性

- **桌面底层常驻**：通过 `SHELLDLL_DefView` 所有者绑定（`GWLP_HWNDPARENT`）与 `WM_WINDOWPOSCHANGING` 子类化，免疫 `Win+D` 最小化，保持原生 DWM 透明合成与中文输入法体验。
- **多视图独立浮窗**：支持同时常驻多个独立配置的 **月视图 / 周视图 / 今日待办** 浮窗，支持自由拖拽、缩放与磁吸对齐。
- **贴边自动隐藏**：支持分视图开关，靠近屏幕外边缘收起为弧形胶囊条，悬停即刻弹出。
- **外观与材质定制**：支持透明 / 半透明与亚克力材质、壁纸实时高斯模糊、主题预设与自定义保存/删除、全局强调色、字体缩放及待办色条独立透明度。
- **本土化日历与多天气源**：内置离线农历与二十四节气、国内直连法定节假日/补班订阅（`.ics` / `.json`），并支持中央气象台、中国天气网镜像、魅族天气及 Open-Meteo 多源切换。
- **Vikunja 双向同步**：支持 API Token 与账号密码（含 2FA）登录，凭据加密存储于 Windows 凭据管理器，本地更改即时推送并定时自动同步。

## 本地构建

```powershell
npm ci
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --release --locked --features tauri/custom-protocol
```

编译产物位于 `src-tauri/target/release/vikunja-desktop-widget.exe`。

## GitHub Actions 自动构建

工作流配置位于 [.github/workflows/build-windows.yml](.github/workflows/build-windows.yml)：

- 推送到 `main` 分支或 Pull Request 时自动在 `windows-latest` 上测试并构建独立 `.exe` 上传为 Artifact。
- 推送 `v*` 标签（例如 `v0.1.0`）时自动发布 GitHub Release 并附带 `vikunja-desktop-widget.exe`。
