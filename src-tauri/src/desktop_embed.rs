use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[cfg(target_os = "windows")]
use core::ffi::c_void;
#[cfg(target_os = "windows")]
use windows::core::{w, PCWSTR};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE, DWMWA_TRANSITIONS_FORCEDISABLED,
    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTONULL,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::GetCurrentProcessId;
#[cfg(target_os = "windows")]
use windows::Win32::UI::HiDpi::GetDpiForWindow;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetCursorPos, GetForegroundWindow,
    GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible,
    SendMessageW, SetWindowLongPtrW, SetWindowPos, WindowFromPoint, GWL_EXSTYLE, GWL_STYLE,
    GWLP_HWNDPARENT, GW_OWNER, HWND_BOTTOM, HWND_NOTOPMOST, SC_MAXIMIZE, SC_MINIMIZE, SC_MOVE,
    SC_SIZE, SWP_ASYNCWINDOWPOS, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_NOZORDER, WINDOWPOS, WM_ENTERSIZEMOVE, WM_EXITSIZEMOVE, WM_MOVING, WM_NCDESTROY,
    WM_SIZING, WM_SYSCOMMAND, WM_WINDOWPOSCHANGING, WMSZ_BOTTOM, WMSZ_BOTTOMLEFT,
    WMSZ_BOTTOMRIGHT, WMSZ_LEFT, WMSZ_RIGHT, WMSZ_TOP, WMSZ_TOPLEFT, WMSZ_TOPRIGHT,
    WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_THICKFRAME,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockEdge {
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockStatePayload {
    pub widget_id: String,
    pub edge: Option<DockEdge>,
    pub collapsed: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct NativeInteractionConfig {
    pub edge_hide_enabled: bool,
    pub edge_peek_px: i32,
    pub edge_hide_delay_ms: u64,
    pub magnetic_snap_enabled: bool,
    pub magnetic_snap_threshold_px: i32,
    pub magnetic_snap_gap_px: i32,
}

impl Default for NativeInteractionConfig {
    fn default() -> Self {
        Self {
            edge_hide_enabled: true,
            edge_peek_px: 6,
            edge_hide_delay_ms: 320,
            magnetic_snap_enabled: true,
            magnetic_snap_threshold_px: 14,
            magnetic_snap_gap_px: 6,
        }
    }
}

#[derive(Debug, Clone)]
pub struct EmbedState {
    pub widget_id: String,
    pub pinned: bool,
    pub widget_edge_hide: bool,
    pub allow_hide: bool,
    pub subclassed: bool,
    pub is_moving_sizing: bool,
    pub popup_open: bool,
    pub docked_edge: Option<DockEdge>,
    pub dock_collapsed: bool,
    pub dock_animating: bool,
    pub expanded_rect: Option<(i32, i32, i32, i32)>,
    pub drag_anchor: Option<(i32, i32, i32, i32, i32, i32)>,
    pub last_hover_ms: u64,
}

static WINDOW_EMBED_STATES: OnceLock<Mutex<HashMap<isize, EmbedState>>> = OnceLock::new();
static NATIVE_INTERACTION_CFG: OnceLock<Mutex<NativeInteractionConfig>> = OnceLock::new();
static APP_HANDLE_CELL: OnceLock<AppHandle> = OnceLock::new();

fn state_map() -> &'static Mutex<HashMap<isize, EmbedState>> {
    WINDOW_EMBED_STATES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn interaction_cfg_lock() -> &'static Mutex<NativeInteractionConfig> {
    NATIVE_INTERACTION_CFG.get_or_init(|| Mutex::new(NativeInteractionConfig::default()))
}

pub fn set_native_interaction_config(cfg: NativeInteractionConfig) {
    if let Ok(mut guard) = interaction_cfg_lock().lock() {
        *guard = cfg;
    }
}

pub fn get_native_interaction_config() -> NativeInteractionConfig {
    interaction_cfg_lock()
        .lock()
        .map(|g| *g)
        .unwrap_or_default()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn is_widget_busy_for_bounds(widget_id: &str) -> bool {
    if let Ok(map) = state_map().lock() {
        return map.values().any(|st| {
            st.widget_id == widget_id
                && (st.dock_collapsed || st.dock_animating || st.is_moving_sizing)
        });
    }
    false
}

pub fn set_widget_popup_open(widget_id: &str, open: bool) {
    if let Ok(mut map) = state_map().lock() {
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.popup_open = open;
                if open {
                    st.last_hover_ms = now_ms();
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub fn is_foreground_owned_by(hwnd_key: isize) -> bool {
    if hwnd_key == 0 {
        return false;
    }
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return false;
        }
        if (fg.0 as isize) == hwnd_key {
            return true;
        }
        if let Ok(owner) = GetWindow(fg, GW_OWNER) {
            if (owner.0 as isize) == hwnd_key {
                return true;
            }
        }
    }
    false
}

#[cfg(not(target_os = "windows"))]
pub fn is_foreground_owned_by(_hwnd_key: isize) -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn native_start_move_drag(window: &WebviewWindow) -> Result<(), String> {
    let win_c = window.clone();
    window
        .run_on_main_thread(move || unsafe {
            if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
                // 去除 WS_THICKFRAME 与 WS_MAXIMIZEBOX，彻底禁止触发 Windows Aero Snap 半屏/全屏贴靠
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                let stripped = style
                    & !(WS_THICKFRAME.0 as isize)
                    & !(WS_MAXIMIZEBOX.0 as isize)
                    & !(WS_MINIMIZEBOX.0 as isize);
                if stripped != style {
                    SetWindowLongPtrW(hwnd, GWL_STYLE, stripped);
                }
                let _ = ReleaseCapture();
                let _ = SendMessageW(
                    hwnd,
                    WM_SYSCOMMAND,
                    WPARAM((SC_MOVE as usize) | 0x0002),
                    LPARAM(0),
                );
            }
        })
        .map_err(|e| format!("native_start_move_drag failed: {e}"))
}

#[cfg(not(target_os = "windows"))]
pub fn native_start_move_drag(window: &WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
pub fn native_start_resize_drag(window: &WebviewWindow, direction: &str) -> Result<(), String> {
    let wmsz = match direction {
        "North" => WMSZ_TOP,
        "South" => WMSZ_BOTTOM,
        "West" => WMSZ_LEFT,
        "East" => WMSZ_RIGHT,
        "NorthWest" => WMSZ_TOPLEFT,
        "NorthEast" => WMSZ_TOPRIGHT,
        "SouthWest" => WMSZ_BOTTOMLEFT,
        "SouthEast" => WMSZ_BOTTOMRIGHT,
        _ => return Err(format!("Unsupported resize direction: {direction}")),
    };
    let win_c = window.clone();
    window
        .run_on_main_thread(move || unsafe {
            if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                let with_frame = (style | WS_THICKFRAME.0 as isize) & !(WS_MAXIMIZEBOX.0 as isize);
                SetWindowLongPtrW(hwnd, GWL_STYLE, with_frame);
                let _ = ReleaseCapture();
                let _ = SendMessageW(
                    hwnd,
                    WM_SYSCOMMAND,
                    WPARAM((SC_SIZE as usize) | (wmsz as usize)),
                    LPARAM(0),
                );
                let clean = GetWindowLongPtrW(hwnd, GWL_STYLE)
                    & !(WS_THICKFRAME.0 as isize)
                    & !(WS_MAXIMIZEBOX.0 as isize)
                    & !(WS_MINIMIZEBOX.0 as isize);
                SetWindowLongPtrW(hwnd, GWL_STYLE, clean);
            }
        })
        .map_err(|e| format!("native_start_resize_drag failed: {e}"))
}

#[cfg(not(target_os = "windows"))]
pub fn native_start_resize_drag(_window: &WebviewWindow, _direction: &str) -> Result<(), String> {
    Ok(())
}
pub fn set_widget_edge_hide(app: &AppHandle, widget_id: &str, enabled: bool) {
    if let Ok(mut map) = state_map().lock() {
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.widget_edge_hide = enabled;
            }
        }
    }
    evaluate_window_edge_dock(app, widget_id);
}

#[cfg(target_os = "windows")]
const SUBCLASS_ID: usize = 0x564B_4457; // "VKDW"

#[cfg(target_os = "windows")]
fn raw_hwnd_from_window(window: &WebviewWindow) -> Result<HWND, String> {
    let raw = window
        .hwnd()
        .map_err(|e| format!("Failed to obtain HWND: {e}"))?;
    Ok(HWND(raw.0 as *mut c_void))
}

#[cfg(target_os = "windows")]
fn window_dpi_scale(hwnd: HWND) -> f32 {
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi > 0 {
        dpi as f32 / 96.0
    } else {
        1.0
    }
}

#[cfg(target_os = "windows")]
fn monitor_rects_for_hwnd(hwnd: HWND) -> Option<(RECT, RECT)> {
    unsafe {
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if mon.0.is_null() {
            return None;
        }
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(mon, &mut info).as_bool() {
            Some((info.rcMonitor, info.rcWork))
        } else {
            None
        }
    }
}

#[cfg(target_os = "windows")]
fn has_neighbor_monitor_outside(mon: RECT, edge: DockEdge) -> bool {
    let pt = match edge {
        DockEdge::Left => POINT {
            x: mon.left - 12,
            y: (mon.top + mon.bottom) / 2,
        },
        DockEdge::Right => POINT {
            x: mon.right + 12,
            y: (mon.top + mon.bottom) / 2,
        },
        DockEdge::Top => POINT {
            x: (mon.left + mon.right) / 2,
            y: mon.top - 12,
        },
        DockEdge::Bottom => POINT {
            x: (mon.left + mon.right) / 2,
            y: mon.bottom + 12,
        },
    };
    unsafe { !MonitorFromPoint(pt, MONITOR_DEFAULTTONULL).0.is_null() }
}

#[cfg(target_os = "windows")]
fn collect_other_widget_rects(self_hwnd: HWND) -> Vec<RECT> {
    let other_keys: Vec<isize> = state_map()
        .lock()
        .ok()
        .map(|map| {
            map.iter()
                .filter(|(&k, st)| {
                    k != (self_hwnd.0 as isize) && !st.dock_collapsed && !st.dock_animating
                })
                .map(|(&k, _)| k)
                .collect()
        })
        .unwrap_or_default();

    let mut rects = Vec::with_capacity(other_keys.len());
    unsafe {
        for key in other_keys {
            let other = HWND(key as *mut c_void);
            if IsWindowVisible(other).as_bool() {
                let mut r = RECT::default();
                if GetWindowRect(other, &mut r).is_ok() {
                    rects.push(r);
                }
            }
        }
    }
    rects
}

#[cfg(target_os = "windows")]
fn consider_snap(best: &mut Option<i32>, candidate: i32, threshold: i32) {
    if candidate.abs() <= threshold {
        match best {
            Some(cur) if cur.abs() <= candidate.abs() => {}
            _ => *best = Some(candidate),
        }
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn enum_workerw_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(hwnd, &mut class_buf);
    if len > 0 {
        let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
        if class_name == "WorkerW" {
            if let Ok(def_view) =
                FindWindowExW(hwnd, HWND::default(), w!("SHELLDLL_DefView"), PCWSTR::null())
            {
                if !def_view.0.is_null() {
                    let target = lparam.0 as *mut isize;
                    if !target.is_null() {
                        *target = def_view.0 as isize;
                    }
                    return BOOL(0);
                }
            }
        }
    }
    BOOL(1)
}

/// 查找桌面图标视图句柄 `SHELLDLL_DefView`（兼容 Win10 与 Win11 23H2/24H2）
#[cfg(target_os = "windows")]
pub fn find_shelldll_defview() -> Option<HWND> {
    unsafe {
        if let Ok(progman) = FindWindowW(w!("Progman"), PCWSTR::null()) {
            if !progman.0.is_null() {
                if let Ok(def_view) =
                    FindWindowExW(progman, HWND::default(), w!("SHELLDLL_DefView"), PCWSTR::null())
                {
                    if !def_view.0.is_null() {
                        return Some(def_view);
                    }
                }
            }
        }

        let mut found: isize = 0;
        let _ = EnumWindows(Some(enum_workerw_proc), LPARAM(&mut found as *mut isize as isize));
        if found != 0 {
            Some(HWND(found as *mut c_void))
        } else {
            None
        }
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn desktop_subclass_proc(
    hwnd: HWND,
    u_msg: u32,
    w_param: WPARAM,
    l_param: LPARAM,
    u_id_subclass: usize,
    _dw_ref_data: usize,
) -> LRESULT {
    let key = hwnd.0 as isize;
    match u_msg {
        WM_ENTERSIZEMOVE => {
            let mut pt = POINT::default();
            let mut wr = RECT::default();
            let has_pt = GetCursorPos(&mut pt).is_ok();
            let has_rect = GetWindowRect(hwnd, &mut wr).is_ok();
            if let Ok(mut map) = state_map().lock() {
                if let Some(st) = map.get_mut(&key) {
                    st.is_moving_sizing = true;
                    st.dock_collapsed = false;
                    st.dock_animating = false;
                    st.drag_anchor = if has_pt && has_rect {
                        Some((pt.x, pt.y, wr.left, wr.top, wr.right, wr.bottom))
                    } else {
                        None
                    };
                }
            }
        }
        WM_EXITSIZEMOVE => {
            let wid_opt = if let Ok(mut map) = state_map().lock() {
                if let Some(st) = map.get_mut(&key) {
                    st.is_moving_sizing = false;
                    st.drag_anchor = None;
                    st.last_hover_ms = now_ms();
                    Some(st.widget_id.clone())
                } else {
                    None
                }
            } else {
                None
            };

            if let (Some(wid), Some(app)) = (wid_opt, APP_HANDLE_CELL.get().cloned()) {
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(16)).await;
                    crate::window_manager::finalize_window_move_resize(&app, &wid);
                });
            }
        }
        WM_MOVING => {
            if l_param.0 != 0 {
                let rect = &mut *(l_param.0 as *mut RECT);
                let mut pt = POINT::default();
                let has_pt = GetCursorPos(&mut pt).is_ok();

                let (anchor_opt, widget_edge_hide) = state_map()
                    .lock()
                    .ok()
                    .and_then(|mut map| {
                        map.get_mut(&key).map(|st| {
                            if st.drag_anchor.is_none() && has_pt {
                                st.drag_anchor = Some((
                                    pt.x,
                                    pt.y,
                                    rect.left,
                                    rect.top,
                                    rect.right,
                                    rect.bottom,
                                ));
                            }
                            (st.drag_anchor, st.widget_edge_hide)
                        })
                    })
                    .unwrap_or((None, true));

                // 先以鼠标总位移还原无磁吸的真实位置，彻底杜绝高频鼠标轮询被吸附死锁
                let mut applied_raw = false;
                if let (Some((scx, scy, sl, st_top, sr, sb)), true) = (anchor_opt, has_pt) {
                    let w = sr - sl;
                    let h = sb - st_top;
                    let raw_left = sl + (pt.x - scx);
                    let raw_top = st_top + (pt.y - scy);
                    rect.left = raw_left;
                    rect.right = raw_left + w;
                    rect.top = raw_top;
                    rect.bottom = raw_top + h;
                    applied_raw = true;
                }

                let cfg = get_native_interaction_config();
                let allow_edge = cfg.edge_hide_enabled && widget_edge_hide;
                if cfg.magnetic_snap_enabled || allow_edge {
                    let scale = window_dpi_scale(hwnd);
                    let snap_px = ((cfg.magnetic_snap_threshold_px as f32) * scale)
                        .round()
                        .max(4.0) as i32;
                    let gap_px = ((cfg.magnetic_snap_gap_px as f32) * scale).round() as i32;

                    let w = rect.right - rect.left;
                    let h = rect.bottom - rect.top;
                    let mut best_dx: Option<i32> = None;
                    let mut best_dy: Option<i32> = None;

                    if cfg.magnetic_snap_enabled {
                        let others = collect_other_widget_rects(hwnd);
                        let near_band = snap_px * 5;
                        for o in others {
                            let y_close = rect.bottom >= o.top - near_band
                                && rect.top <= o.bottom + near_band;
                            let x_close = rect.right >= o.left - near_band
                                && rect.left <= o.right + near_band;

                            if y_close {
                                consider_snap(&mut best_dx, (o.right + gap_px) - rect.left, snap_px);
                                consider_snap(
                                    &mut best_dx,
                                    (o.left - gap_px - w) - rect.left,
                                    snap_px,
                                );
                                consider_snap(&mut best_dx, o.left - rect.left, snap_px);
                                consider_snap(&mut best_dx, (o.right - w) - rect.left, snap_px);
                                let center_x = ((o.left + o.right) - w) / 2;
                                consider_snap(&mut best_dx, center_x - rect.left, snap_px);
                            }

                            if x_close {
                                consider_snap(
                                    &mut best_dy,
                                    (o.bottom + gap_px) - rect.top,
                                    snap_px,
                                );
                                consider_snap(
                                    &mut best_dy,
                                    (o.top - gap_px - h) - rect.top,
                                    snap_px,
                                );
                                consider_snap(&mut best_dy, o.top - rect.top, snap_px);
                                consider_snap(&mut best_dy, (o.bottom - h) - rect.top, snap_px);
                                let center_y = ((o.top + o.bottom) - h) / 2;
                                consider_snap(&mut best_dy, center_y - rect.top, snap_px);
                            }
                        }
                    }

                    if let Some((rc_mon, rc_work)) = monitor_rects_for_hwnd(hwnd) {
                        let edge_thresh = if cfg.magnetic_snap_enabled {
                            snap_px
                        } else {
                            (14.0 * scale).round() as i32
                        };
                        consider_snap(&mut best_dx, rc_work.left - rect.left, edge_thresh);
                        consider_snap(&mut best_dx, (rc_work.right - w) - rect.left, edge_thresh);
                        consider_snap(&mut best_dy, rc_work.top - rect.top, edge_thresh);
                        consider_snap(&mut best_dy, (rc_work.bottom - h) - rect.top, edge_thresh);

                        if allow_edge {
                            consider_snap(&mut best_dx, rc_mon.left - rect.left, edge_thresh);
                            consider_snap(&mut best_dx, (rc_mon.right - w) - rect.left, edge_thresh);
                            consider_snap(&mut best_dy, rc_mon.top - rect.top, edge_thresh);
                            consider_snap(
                                &mut best_dy,
                                (rc_mon.bottom - h) - rect.top,
                                edge_thresh,
                            );
                        }
                    }

                    if let Some(dx) = best_dx {
                        rect.left += dx;
                        rect.right = rect.left + w;
                    }
                    if let Some(dy) = best_dy {
                        rect.top += dy;
                        rect.bottom = rect.top + h;
                    }
                }

                if applied_raw {
                    return LRESULT(1);
                }
            }
        }
        WM_SIZING => {
            if l_param.0 != 0 {
                let cfg = get_native_interaction_config();
                if cfg.magnetic_snap_enabled {
                    let rect = &mut *(l_param.0 as *mut RECT);
                    let edge_flag = w_param.0 as u32;
                    let mut pt = POINT::default();
                    let has_pt = GetCursorPos(&mut pt).is_ok();

                    let anchor_opt = state_map()
                        .lock()
                        .ok()
                        .and_then(|mut map| {
                            map.get_mut(&key).map(|st| {
                                if st.drag_anchor.is_none() && has_pt {
                                    st.drag_anchor = Some((
                                        pt.x,
                                        pt.y,
                                        rect.left,
                                        rect.top,
                                        rect.right,
                                        rect.bottom,
                                    ));
                                }
                                st.drag_anchor
                            })
                        })
                        .flatten();

                    let resize_left = matches!(
                        edge_flag,
                        WMSZ_LEFT | WMSZ_TOPLEFT | WMSZ_BOTTOMLEFT
                    );
                    let resize_right = matches!(
                        edge_flag,
                        WMSZ_RIGHT | WMSZ_TOPRIGHT | WMSZ_BOTTOMRIGHT
                    );
                    let resize_top = matches!(
                        edge_flag,
                        WMSZ_TOP | WMSZ_TOPLEFT | WMSZ_TOPRIGHT
                    );
                    let resize_bottom = matches!(
                        edge_flag,
                        WMSZ_BOTTOM | WMSZ_BOTTOMLEFT | WMSZ_BOTTOMRIGHT
                    );

                    let scale = window_dpi_scale(hwnd);
                    let min_w = (260.0 * scale).round() as i32;
                    let min_h = (320.0 * scale).round() as i32;

                    if let (Some((scx, scy, sl, st_top, sr, sb)), true) = (anchor_opt, has_pt) {
                        let dx = pt.x - scx;
                        let dy = pt.y - scy;
                        if resize_left {
                            rect.left = (sl + dx).min(sr - min_w);
                            rect.right = sr;
                        } else if resize_right {
                            rect.left = sl;
                            rect.right = (sr + dx).max(sl + min_w);
                        }
                        if resize_top {
                            rect.top = (st_top + dy).min(sb - min_h);
                            rect.bottom = sb;
                        } else if resize_bottom {
                            rect.top = st_top;
                            rect.bottom = (sb + dy).max(st_top + min_h);
                        }
                    }

                    let snap_px = ((cfg.magnetic_snap_threshold_px as f32) * scale)
                        .round()
                        .max(4.0) as i32;
                    let gap_px = ((cfg.magnetic_snap_gap_px as f32) * scale).round() as i32;
                    let others = collect_other_widget_rects(hwnd);

                    let mut snap_l: Option<i32> = None;
                    let mut snap_r: Option<i32> = None;
                    let mut snap_t: Option<i32> = None;
                    let mut snap_b: Option<i32> = None;

                    for o in others {
                        if resize_left {
                            consider_snap(&mut snap_l, o.left - rect.left, snap_px);
                            consider_snap(&mut snap_l, (o.right + gap_px) - rect.left, snap_px);
                        }
                        if resize_right {
                            consider_snap(&mut snap_r, o.right - rect.right, snap_px);
                            consider_snap(&mut snap_r, (o.left - gap_px) - rect.right, snap_px);
                        }
                        if resize_top {
                            consider_snap(&mut snap_t, o.top - rect.top, snap_px);
                            consider_snap(&mut snap_t, (o.bottom + gap_px) - rect.top, snap_px);
                        }
                        if resize_bottom {
                            consider_snap(&mut snap_b, o.bottom - rect.bottom, snap_px);
                            consider_snap(&mut snap_b, (o.top - gap_px) - rect.bottom, snap_px);
                        }
                    }

                    if let Some(dl) = snap_l {
                        rect.left = (rect.left + dl).min(rect.right - min_w);
                    }
                    if let Some(dr) = snap_r {
                        rect.right = (rect.right + dr).max(rect.left + min_w);
                    }
                    if let Some(dt) = snap_t {
                        rect.top = (rect.top + dt).min(rect.bottom - min_h);
                    }
                    if let Some(db) = snap_b {
                        rect.bottom = (rect.bottom + db).max(rect.top + min_h);
                    }
                    return LRESULT(1);
                }
            }
        }
        WM_WINDOWPOSCHANGING => {
            if l_param.0 != 0 {
                let state = state_map()
                    .lock()
                    .ok()
                    .and_then(|map| map.get(&key).map(|s| (s.allow_hide, s.pinned)));
                if let Some((allow_hide, pinned)) = state {
                    let wp = &mut *(l_param.0 as *mut WINDOWPOS);
                    if !allow_hide {
                        wp.flags &= !SWP_HIDEWINDOW;
                    }
                    if pinned {
                        wp.hwndInsertAfter = HWND_BOTTOM;
                    }
                }
            }
        }
        WM_SYSCOMMAND => {
            let cmd = (w_param.0 & 0xFFF0) as u32;
            if cmd == SC_MINIMIZE || cmd == SC_MAXIMIZE {
                return LRESULT(0);
            }
        }
        WM_NCDESTROY => {
            if let Ok(mut map) = state_map().lock() {
                map.remove(&key);
            }
            let _ = RemoveWindowSubclass(hwnd, Some(desktop_subclass_proc), u_id_subclass);
        }
        _ => {}
    }
    DefSubclassProc(hwnd, u_msg, w_param, l_param)
}

/// 必须在窗口所在主 UI 线程调用：
/// 1. 严禁使用 SetParent；
/// 2. 设置 WS_EX_TOOLWINDOW 隐藏 Alt+Tab；
/// 3. 通过 GWLP_HWNDPARENT 指向 SHELLDLL_DefView 免疫 Win+D；
/// 4. 注册 SetWindowSubclass 拦截 WM_WINDOWPOSCHANGING / WM_MOVING / WM_SIZING。
#[cfg(target_os = "windows")]
pub fn attach_to_desktop_on_main_thread(
    window: &WebviewWindow,
    pinned: bool,
    widget_edge_hide: bool,
) -> Result<(), String> {
    let hwnd = raw_hwnd_from_window(window)?;
    let key = hwnd.0 as isize;
    let widget_id = window.label().to_string();

    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let new_style = style
            & !(WS_THICKFRAME.0 as isize)
            & !(WS_MAXIMIZEBOX.0 as isize)
            & !(WS_MINIMIZEBOX.0 as isize);
        if new_style != style {
            SetWindowLongPtrW(hwnd, GWL_STYLE, new_style);
        }

        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_ex_style =
            (ex_style | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
        if new_ex_style != ex_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex_style);
        }

        if let Some(shelldll_hwnd) = find_shelldll_defview() {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, shelldll_hwnd.0 as isize);
        }

        let border_none: u32 = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_none as *const _ as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let corner_pref = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_pref as *const _ as *const c_void,
            std::mem::size_of_val(&corner_pref) as u32,
        );
        let disable_transitions = BOOL(1);
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disable_transitions as *const _ as *const c_void,
            std::mem::size_of::<BOOL>() as u32,
        );

        let need_subclass = {
            let mut map = state_map()
                .lock()
                .map_err(|_| "Embed state mutex poisoned".to_string())?;
            let entry = map.entry(key).or_insert(EmbedState {
                widget_id: widget_id.clone(),
                pinned,
                widget_edge_hide,
                allow_hide: false,
                subclassed: false,
                is_moving_sizing: false,
                popup_open: false,
                docked_edge: None,
                dock_collapsed: false,
                dock_animating: false,
                expanded_rect: None,
                drag_anchor: None,
                last_hover_ms: now_ms(),
            });
            entry.widget_id = widget_id;
            entry.pinned = pinned;
            entry.widget_edge_hide = widget_edge_hide;
            if !entry.subclassed {
                entry.subclassed = true;
                true
            } else {
                false
            }
        };

        if need_subclass {
            let ok = SetWindowSubclass(hwnd, Some(desktop_subclass_proc), SUBCLASS_ID, 0);
            if !ok.as_bool() {
                if let Ok(mut map) = state_map().lock() {
                    if let Some(st) = map.get_mut(&key) {
                        st.subclassed = false;
                    }
                }
                return Err("SetWindowSubclass failed".to_string());
            }
        }

        let insert_after = if pinned { HWND_BOTTOM } else { HWND_NOTOPMOST };
        let _ = SetWindowPos(
            hwnd,
            insert_after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }

    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn attach_to_desktop_on_main_thread(
    _window: &WebviewWindow,
    _pinned: bool,
    _widget_edge_hide: bool,
) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn set_pinned_state(
    window: &WebviewWindow,
    pinned: bool,
    widget_edge_hide: bool,
) -> Result<(), String> {
    let win_clone = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = attach_to_desktop_on_main_thread(&win_clone, pinned, widget_edge_hide);
        })
        .map_err(|e| format!("Failed to dispatch set_pinned_state to main thread: {e}"))
}

#[cfg(not(target_os = "windows"))]
pub fn set_pinned_state(
    _window: &WebviewWindow,
    _pinned: bool,
    _widget_edge_hide: bool,
) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn set_window_visibility_controlled(window: &WebviewWindow, visible: bool) -> Result<(), String> {
    let win_clone = window.clone();
    window
        .run_on_main_thread(move || {
            if let Ok(hwnd) = raw_hwnd_from_window(&win_clone) {
                let key = hwnd.0 as isize;
                if let Ok(mut map) = state_map().lock() {
                    if let Some(st) = map.get_mut(&key) {
                        st.allow_hide = !visible;
                    }
                }
                if visible {
                    let _ = win_clone.show();
                    if let Ok(map) = state_map().lock() {
                        if let Some(st) = map.get(&key) {
                            let pinned = st.pinned;
                            let eh = st.widget_edge_hide;
                            drop(map);
                            let _ = attach_to_desktop_on_main_thread(&win_clone, pinned, eh);
                        }
                    }
                } else {
                    let _ = win_clone.hide();
                }
            }
        })
        .map_err(|e| format!("Failed to dispatch visibility update: {e}"))
}

#[cfg(not(target_os = "windows"))]
pub fn set_window_visibility_controlled(window: &WebviewWindow, visible: bool) -> Result<(), String> {
    if visible {
        window.show().map_err(|e| e.to_string())
    } else {
        window.hide().map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "windows")]
pub fn evaluate_window_edge_dock(app: &AppHandle, widget_id: &str) {
    let Some(window) = app.get_webview_window(widget_id) else {
        return;
    };
    let cfg = get_native_interaction_config();
    let Ok(hwnd) = raw_hwnd_from_window(&window) else {
        return;
    };
    let key = hwnd.0 as isize;

    let (widget_edge_hide, is_busy) = state_map()
        .lock()
        .ok()
        .and_then(|m| {
            m.get(&key).map(|st| {
                (
                    st.widget_edge_hide,
                    st.dock_collapsed || st.dock_animating || st.is_moving_sizing,
                )
            })
        })
        .unwrap_or((true, false));

    let effective_enabled = cfg.edge_hide_enabled && widget_edge_hide;

    if is_busy && effective_enabled {
        return;
    }

    if !effective_enabled {
        let restore_pos = {
            let mut map = match state_map().lock() {
                Ok(m) => m,
                Err(_) => return,
            };
            if let Some(st) = map.get_mut(&key) {
                let res = if st.dock_collapsed {
                    st.expanded_rect
                } else {
                    None
                };
                st.docked_edge = None;
                st.dock_collapsed = false;
                st.dock_animating = false;
                st.expanded_rect = None;
                res
            } else {
                None
            }
        };
        if let Some((lx, ty, _, _)) = restore_pos {
            let _ = window.run_on_main_thread(move || unsafe {
                let hwnd = HWND(key as *mut c_void);
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    lx,
                    ty,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            });
        }
        let _ = app.emit(
            "widget:dock-state",
            DockStatePayload {
                widget_id: widget_id.to_string(),
                edge: None,
                collapsed: false,
            },
        );
        return;
    }

    let app_clone = app.clone();
    let wid = widget_id.to_string();
    let _ = window.run_on_main_thread(move || unsafe {
        let hwnd = HWND(key as *mut c_void);
        if !IsWindowVisible(hwnd).as_bool() {
            return;
        }
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return;
        }
        let Some((mon, work)) = monitor_rects_for_hwnd(hwnd) else {
            return;
        };
        let scale = window_dpi_scale(hwnd);
        let thresh = (18.0 * scale).round() as i32;
        let w = r.right - r.left;
        let h = r.bottom - r.top;

        let left_eligible = (work.left - mon.left).abs() <= 4
            && !has_neighbor_monitor_outside(mon, DockEdge::Left)
            && (r.left - mon.left).abs() <= thresh;
        let right_eligible = (work.right - mon.right).abs() <= 4
            && !has_neighbor_monitor_outside(mon, DockEdge::Right)
            && (mon.right - r.right).abs() <= thresh;
        let top_eligible = (work.top - mon.top).abs() <= 4
            && !has_neighbor_monitor_outside(mon, DockEdge::Top)
            && (r.top - mon.top).abs() <= thresh;
        let bottom_eligible = (work.bottom - mon.bottom).abs() <= 4
            && !has_neighbor_monitor_outside(mon, DockEdge::Bottom)
            && (mon.bottom - r.bottom).abs() <= thresh;

        let mut candidates: Vec<(DockEdge, i32)> = Vec::new();
        if left_eligible {
            candidates.push((DockEdge::Left, (r.left - mon.left).abs()));
        }
        if right_eligible {
            candidates.push((DockEdge::Right, (mon.right - r.right).abs()));
        }
        if top_eligible {
            candidates.push((DockEdge::Top, (r.top - mon.top).abs()));
        }
        if bottom_eligible {
            candidates.push((DockEdge::Bottom, (mon.bottom - r.bottom).abs()));
        }
        candidates.sort_by_key(|c| c.1);

        let chosen_edge = candidates.first().map(|c| c.0);
        let mut flushed = (r.left, r.top, r.right, r.bottom);
        if let Some(edge) = chosen_edge {
            match edge {
                DockEdge::Left => {
                    flushed.0 = mon.left;
                    flushed.2 = mon.left + w;
                }
                DockEdge::Right => {
                    flushed.0 = mon.right - w;
                    flushed.2 = mon.right;
                }
                DockEdge::Top => {
                    flushed.1 = mon.top;
                    flushed.3 = mon.top + h;
                }
                DockEdge::Bottom => {
                    flushed.1 = mon.bottom - h;
                    flushed.3 = mon.bottom;
                }
            }
            if flushed.0 != r.left || flushed.1 != r.top {
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    flushed.0,
                    flushed.1,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
        }

        if let Ok(mut map) = state_map().lock() {
            if let Some(st) = map.get_mut(&key) {
                st.docked_edge = chosen_edge;
                st.dock_collapsed = false;
                st.expanded_rect = if chosen_edge.is_some() {
                    Some(flushed)
                } else {
                    None
                };
                st.last_hover_ms = now_ms();
            }
        }

        let _ = app_clone.emit(
            "widget:dock-state",
            DockStatePayload {
                widget_id: wid,
                edge: chosen_edge,
                collapsed: false,
            },
        );
    });
}

#[cfg(not(target_os = "windows"))]
pub fn evaluate_window_edge_dock(_app: &AppHandle, _widget_id: &str) {}

#[cfg(target_os = "windows")]
unsafe fn is_point_over_desktop_or_self(pt: POINT, our_pid: u32) -> bool {
    let hit = WindowFromPoint(pt);
    if hit.0.is_null() {
        return true;
    }
    let mut hit_pid: u32 = 0;
    GetWindowThreadProcessId(hit, Some(&mut hit_pid));
    if hit_pid == our_pid {
        return true;
    }
    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(hit, &mut class_buf);
    if len > 0 {
        let name = String::from_utf16_lossy(&class_buf[..len as usize]);
        return matches!(
            name.as_str(),
            "Progman" | "WorkerW" | "SHELLDLL_DefView" | "SysListView32"
        );
    }
    false
}

#[cfg(target_os = "windows")]
async fn animate_window_position(
    app: &AppHandle,
    key: isize,
    widget_id: String,
    edge: DockEdge,
    from_xy: (i32, i32),
    to_xy: (i32, i32),
    to_collapsed: bool,
) {
    if !to_collapsed {
        let _ = app.emit(
            "widget:dock-state",
            DockStatePayload {
                widget_id: widget_id.clone(),
                edge: Some(edge),
                collapsed: false,
            },
        );
        tokio::time::sleep(Duration::from_millis(16)).await;
    }

    const STEPS: i32 = 16;
    for step in 1..=STEPS {
        let t = step as f32 / STEPS as f32;
        let eased = 1.0 - (1.0 - t).powi(3);
        let nx = from_xy.0 + ((to_xy.0 - from_xy.0) as f32 * eased).round() as i32;
        let ny = from_xy.1 + ((to_xy.1 - from_xy.1) as f32 * eased).round() as i32;

        if let Some(win) = app.get_webview_window(&widget_id) {
            let _ = win.run_on_main_thread(move || unsafe {
                let hwnd = HWND(key as *mut c_void);
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    nx,
                    ny,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                );
            });
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }

    if let Ok(mut map) = state_map().lock() {
        if let Some(st) = map.get_mut(&key) {
            st.dock_animating = false;
            st.dock_collapsed = to_collapsed;
            st.last_hover_ms = now_ms();
        }
    }

    if to_collapsed {
        let _ = app.emit(
            "widget:dock-state",
            DockStatePayload {
                widget_id,
                edge: Some(edge),
                collapsed: true,
            },
        );
    }
}

#[cfg(target_os = "windows")]
pub fn start_edge_dock_daemon(app: AppHandle) {
    let _ = APP_HANDLE_CELL.set(app.clone());
    tauri::async_runtime::spawn(async move {
        let our_pid = unsafe { GetCurrentProcessId() };
        loop {
            tokio::time::sleep(Duration::from_millis(40)).await;
            let cfg = get_native_interaction_config();

            let snapshots: Vec<(isize, EmbedState)> = match state_map().lock() {
                Ok(m) => m.iter().map(|(&k, v)| (k, v.clone())).collect(),
                Err(_) => continue,
            };

            if snapshots.is_empty() {
                continue;
            }

            let mut pt = POINT::default();
            if unsafe { GetCursorPos(&mut pt) }.is_err() {
                continue;
            }
            let now = now_ms();

            for (key, st) in snapshots {
                if st.is_moving_sizing || st.dock_animating {
                    continue;
                }
                let Some(edge) = st.docked_edge else {
                    continue;
                };
                let (mon, cur_rect, scale) = {
                    let hwnd = HWND(key as *mut c_void);
                    if !unsafe { IsWindowVisible(hwnd).as_bool() } {
                        continue;
                    }
                    let Some((mon, _)) = monitor_rects_for_hwnd(hwnd) else {
                        continue;
                    };
                    let mut cur_rect = RECT::default();
                    if unsafe { GetWindowRect(hwnd, &mut cur_rect) }.is_err() {
                        continue;
                    }
                    (mon, cur_rect, window_dpi_scale(hwnd))
                };
                let peek_phys = ((cfg.edge_peek_px as f32) * scale).round().max(4.0) as i32;
                let effective_edge_hide = cfg.edge_hide_enabled && st.widget_edge_hide;

                if !effective_edge_hide {
                    if st.dock_collapsed {
                        if let Some((ex, ey, _, _)) = st.expanded_rect {
                            if let Ok(mut map) = state_map().lock() {
                                if let Some(entry) = map.get_mut(&key) {
                                    entry.dock_animating = true;
                                }
                            }
                            let app_c = app.clone();
                            let wid = st.widget_id.clone();
                            tauri::async_runtime::spawn(async move {
                                animate_window_position(
                                    &app_c,
                                    key,
                                    wid,
                                    edge,
                                    (cur_rect.left, cur_rect.top),
                                    (ex, ey),
                                    false,
                                )
                                .await;
                            });
                        }
                    }
                    continue;
                }

                if st.dock_collapsed {
                    let trigger_pad = (6.0 * scale).round() as i32;
                    let (ex, ey, er, eb) = st.expanded_rect.unwrap_or((
                        cur_rect.left,
                        cur_rect.top,
                        cur_rect.right,
                        cur_rect.bottom,
                    ));
                    let in_trigger = match edge {
                        DockEdge::Left => {
                            pt.x >= mon.left
                                && pt.x <= mon.left + peek_phys + trigger_pad
                                && pt.y >= ey - trigger_pad
                                && pt.y <= eb + trigger_pad
                        }
                        DockEdge::Right => {
                            pt.x >= mon.right - peek_phys - trigger_pad
                                && pt.x <= mon.right
                                && pt.y >= ey - trigger_pad
                                && pt.y <= eb + trigger_pad
                        }
                        DockEdge::Top => {
                            pt.y >= mon.top
                                && pt.y <= mon.top + peek_phys + trigger_pad
                                && pt.x >= ex - trigger_pad
                                && pt.x <= er + trigger_pad
                        }
                        DockEdge::Bottom => {
                            pt.y >= mon.bottom - peek_phys - trigger_pad
                                && pt.y <= mon.bottom
                                && pt.x >= ex - trigger_pad
                                && pt.x <= er + trigger_pad
                        }
                    };

                    let hover_ok = in_trigger
                        && (!st.pinned || unsafe { is_point_over_desktop_or_self(pt, our_pid) });

                    if hover_ok {
                        if let Ok(mut map) = state_map().lock() {
                            if let Some(entry) = map.get_mut(&key) {
                                entry.dock_animating = true;
                            }
                        }
                        let app_c = app.clone();
                        let wid = st.widget_id.clone();
                        tauri::async_runtime::spawn(async move {
                            animate_window_position(
                                &app_c,
                                key,
                                wid,
                                edge,
                                (cur_rect.left, cur_rect.top),
                                (ex, ey),
                                false,
                            )
                            .await;
                        });
                    }
                } else {
                    let exp = (cur_rect.left, cur_rect.top, cur_rect.right, cur_rect.bottom);
                    let margin = (10.0 * scale).round() as i32;
                    let inside = pt.x >= exp.0 - margin
                        && pt.x <= exp.2 + margin
                        && pt.y >= exp.1 - margin
                        && pt.y <= exp.3 + margin;

                    if inside || st.popup_open {
                        if let Ok(mut map) = state_map().lock() {
                            if let Some(entry) = map.get_mut(&key) {
                                entry.expanded_rect = Some(exp);
                                entry.last_hover_ms = now;
                            }
                        }
                    } else if now.saturating_sub(st.last_hover_ms) >= cfg.edge_hide_delay_ms {
                        let w = cur_rect.right - cur_rect.left;
                        let h = cur_rect.bottom - cur_rect.top;
                        let target_xy = match edge {
                            DockEdge::Left => (mon.left - w + peek_phys, exp.1),
                            DockEdge::Right => (mon.right - peek_phys, exp.1),
                            DockEdge::Top => (exp.0, mon.top - h + peek_phys),
                            DockEdge::Bottom => (exp.0, mon.bottom - peek_phys),
                        };
                        if let Ok(mut map) = state_map().lock() {
                            if let Some(entry) = map.get_mut(&key) {
                                entry.expanded_rect = Some(exp);
                                entry.dock_animating = true;
                            }
                        }
                        let app_c = app.clone();
                        let wid = st.widget_id.clone();
                        tauri::async_runtime::spawn(async move {
                            animate_window_position(
                                &app_c,
                                key,
                                wid,
                                edge,
                                (cur_rect.left, cur_rect.top),
                                target_xy,
                                true,
                            )
                            .await;
                        });
                    }
                }
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn start_edge_dock_daemon(_app: AppHandle) {}
