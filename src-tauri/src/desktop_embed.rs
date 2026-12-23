use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[cfg(target_os = "windows")]
use core::ffi::c_void;
#[cfg(target_os = "windows")]
use windows::core::{w, PCWSTR};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CLOAKED,
    DWMWA_COLOR_NONE, DWMWA_EXTENDED_FRAME_BOUNDS, DWMWA_TRANSITIONS_FORCEDISABLED,
    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, EnumFontFamiliesExW, GetDC,
    GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, ReleaseDC, SelectObject, AC_SRC_ALPHA,
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DEFAULT_CHARSET,
    DIB_RGB_COLORS, HBRUSH, LOGFONTW, MONITORINFO, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTONULL,
    MONITOR_DEFAULTTOPRIMARY, TEXTMETRICW,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::GetCurrentProcessId;
#[cfg(target_os = "windows")]
use windows::Win32::UI::HiDpi::GetDpiForWindow;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, ReleaseCapture, VK_LBUTTON, VK_RBUTTON,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{
    DefSubclassProc, RemoveWindowSubclass, SHQueryUserNotificationState, SetWindowSubclass,
    QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    BeginDeferWindowPos, CreateWindowExW, DefWindowProcW, DeferWindowPos, DestroyWindow,
    EndDeferWindowPos, EnumWindows, FindWindowExW, FindWindowW, GetAncestor, GetClassNameW,
    GetCursorPos, GetForegroundWindow, GetParent, GetTopWindow, GetWindow, GetWindowLongPtrW,
    GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, IsZoomed,
    LoadCursorW, RegisterClassW, SendMessageW, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    UpdateLayeredWindow, WindowFromPoint, CS_HREDRAW, CS_VREDRAW, GA_ROOT, GA_ROOTOWNER,
    GWL_EXSTYLE, GWL_STYLE, GWLP_HWNDPARENT, GW_HWNDNEXT, GW_OWNER, HICON, HWND_BOTTOM,
    HWND_NOTOPMOST, HWND_TOP, HWND_TOPMOST, IDC_ARROW, MA_NOACTIVATE, SC_MAXIMIZE, SC_MINIMIZE,
    SC_MOVE, SC_SIZE, SWP_ASYNCWINDOWPOS, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA, WINDOWPOS, WM_ENTERSIZEMOVE,
    WM_EXITSIZEMOVE, WM_MOUSEACTIVATE, WM_MOVING, WM_NCDESTROY, WM_SIZING, WM_SYSCOMMAND,
    WM_WINDOWPOSCHANGED, WM_WINDOWPOSCHANGING, WMSZ_BOTTOM, WMSZ_BOTTOMLEFT, WMSZ_BOTTOMRIGHT,
    WMSZ_LEFT, WMSZ_RIGHT, WMSZ_TOP, WMSZ_TOPLEFT, WMSZ_TOPRIGHT, WNDCLASSW, WS_CAPTION,
    WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_MAXIMIZE, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_THICKFRAME,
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
    pub hide_bar: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EdgeHideSuppressMode {
    None,
    FullscreenOnly,
    FullscreenOrMaximized,
}

#[derive(Debug, Clone, Copy)]
pub struct NativeInteractionConfig {
    pub edge_hide_enabled: bool,
    pub edge_peek_px: i32,
    pub edge_hide_delay_ms: u64,
    pub edge_hide_on_outside_click: bool,
    pub edge_hide_suppress_mode: EdgeHideSuppressMode,
    pub magnetic_snap_enabled: bool,
    pub magnetic_snap_threshold_px: i32,
    pub magnetic_snap_gap_px: i32,
}

impl Default for NativeInteractionConfig {
    fn default() -> Self {
        Self {
            edge_hide_enabled: true,
            edge_peek_px: 6,
            edge_hide_delay_ms: 300,
            edge_hide_on_outside_click: true,
            edge_hide_suppress_mode: EdgeHideSuppressMode::FullscreenOnly,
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
    pub snap_group_id: Option<String>,
    pub allow_hide: bool,
    pub subclassed: bool,
    pub is_moving_sizing: bool,
    pub is_moving_group: bool,
    pub last_group_sync_xy: Option<(i32, i32)>,
    pub popup_open: bool,
    pub docked_edge: Option<DockEdge>,
    pub dock_collapsed: bool,
    pub dock_hide_bar: bool,
    pub dock_animating: bool,
    pub dock_popped_topmost: bool,
    pub accent_rgb: (u8, u8, u8),
    pub expanded_rect: Option<(i32, i32, i32, i32)>,
    pub drag_anchor: Option<(i32, i32, i32, i32, i32, i32)>,
    /// 绑定组整体拖动时，同组其他窗口相对当前窗口的偏移与尺寸：(hwnd_key, off_x, off_y, width, height)
    pub group_drag_siblings: Vec<(isize, i32, i32, i32, i32)>,
    pub min_logical_width: f64,
    pub min_logical_height: f64,
    pub last_hover_ms: u64,
}

static WINDOW_EMBED_STATES: OnceLock<Mutex<HashMap<isize, EmbedState>>> = OnceLock::new();
static NATIVE_INTERACTION_CFG: OnceLock<Mutex<NativeInteractionConfig>> = OnceLock::new();
static APP_HANDLE_CELL: OnceLock<AppHandle> = OnceLock::new();
static WIDGET_ACCENT_COLORS: OnceLock<Mutex<HashMap<String, (u8, u8, u8)>>> = OnceLock::new();
static ACTIVE_POPOVER_HWNDS: OnceLock<Mutex<Vec<isize>>> = OnceLock::new();

fn popover_hwnds_lock() -> &'static Mutex<Vec<isize>> {
    ACTIVE_POPOVER_HWNDS.get_or_init(|| Mutex::new(Vec::new()))
}

#[cfg(target_os = "windows")]
pub fn register_popover_hwnd(hwnd_key: isize) {
    if hwnd_key == 0 {
        return;
    }
    if let Ok(mut list) = popover_hwnds_lock().lock() {
        if !list.contains(&hwnd_key) {
            list.push(hwnd_key);
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn register_popover_hwnd(_hwnd_key: isize) {}

#[cfg(target_os = "windows")]
pub fn unregister_popover_hwnd(hwnd_key: isize) {
    if hwnd_key == 0 {
        return;
    }
    if let Ok(mut list) = popover_hwnds_lock().lock() {
        list.retain(|&k| k != hwnd_key);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn unregister_popover_hwnd(_hwnd_key: isize) {}

#[cfg(target_os = "windows")]
unsafe fn lowest_visible_topmost_popover_hwnd() -> Option<HWND> {
    let keys: Vec<isize> = popover_hwnds_lock()
        .lock()
        .ok()
        .map(|list| list.clone())
        .unwrap_or_default();
    if keys.is_empty() {
        return None;
    }
    let visible: Vec<isize> = keys
        .into_iter()
        .filter(|&k| {
            let h = HWND(k as *mut c_void);
            IsWindow(h).as_bool()
                && IsWindowVisible(h).as_bool()
                && (GetWindowLongPtrW(h, GWL_EXSTYLE) & (WS_EX_TOPMOST.0 as isize)) != 0
        })
        .collect();
    if visible.is_empty() {
        return None;
    }
    if visible.len() == 1 {
        return Some(HWND(visible[0] as *mut c_void));
    }

    let mut lowest: Option<HWND> = None;
    let Ok(mut cur) = GetTopWindow(None) else {
        return Some(HWND(visible[0] as *mut c_void));
    };
    for _ in 0..64 {
        if cur.0.is_null() {
            break;
        }
        if (GetWindowLongPtrW(cur, GWL_EXSTYLE) & (WS_EX_TOPMOST.0 as isize)) == 0 {
            break;
        }
        if visible.contains(&(cur.0 as isize)) {
            lowest = Some(cur);
        }
        match GetWindow(cur, GW_HWNDNEXT) {
            Ok(next) if !next.0.is_null() && next != cur => cur = next,
            _ => break,
        }
    }
    lowest.or_else(|| Some(HWND(visible[0] as *mut c_void)))
}

fn accent_color_map() -> &'static Mutex<HashMap<String, (u8, u8, u8)>> {
    WIDGET_ACCENT_COLORS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn parse_hex_rgb(hex: &str) -> (u8, u8, u8) {
    let cleaned = hex.trim().trim_start_matches('#');
    if cleaned.len() == 6 {
        let r = u8::from_str_radix(&cleaned[0..2], 16).ok();
        let g = u8::from_str_radix(&cleaned[2..4], 16).ok();
        let b = u8::from_str_radix(&cleaned[4..6], 16).ok();
        if let (Some(r), Some(g), Some(b)) = (r, g, b) {
            return (r, g, b);
        }
    } else if cleaned.len() == 3 {
        let r = u8::from_str_radix(&cleaned[0..1], 16).ok();
        let g = u8::from_str_radix(&cleaned[1..2], 16).ok();
        let b = u8::from_str_radix(&cleaned[2..3], 16).ok();
        if let (Some(r), Some(g), Some(b)) = (r, g, b) {
            return (r * 17, g * 17, b * 17);
        }
    }
    (244, 194, 215)
}

pub fn set_widget_accent_color(widget_id: &str, hex: &str) {
    let rgb = parse_hex_rgb(hex);
    if let Ok(mut cmap) = accent_color_map().lock() {
        cmap.insert(widget_id.to_string(), rgb);
    }
    if let Ok(mut map) = state_map().lock() {
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.accent_rgb = rgb;
            }
        }
    }
}

fn get_widget_accent_rgb(widget_id: &str) -> (u8, u8, u8) {
    accent_color_map()
        .lock()
        .ok()
        .and_then(|m| m.get(widget_id).copied())
        .unwrap_or((244, 194, 215))
}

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
        let mut group_id: Option<String> = None;
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.popup_open = open;
                if open {
                    st.last_hover_ms = now_ms();
                }
                group_id = st.snap_group_id.clone();
            }
        }
        if open {
            if let Some(gid) = group_id {
                let ts = now_ms();
                for st in map.values_mut() {
                    if st.snap_group_id.as_deref() == Some(gid.as_str()) {
                        st.last_hover_ms = ts;
                    }
                }
            }
        }
    }
}

pub fn set_widget_snap_group(widget_id: &str, snap_group_id: Option<String>) {
    if let Ok(mut map) = state_map().lock() {
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.snap_group_id = snap_group_id.clone();
            }
        }
    }
}

pub fn set_widget_edge_hide_only(widget_id: &str, enabled: bool) {
    if let Ok(mut map) = state_map().lock() {
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.widget_edge_hide = enabled;
            }
        }
    }
}

pub fn set_widget_min_size(widget_id: &str, min_w: f64, min_h: f64) {
    if let Ok(mut map) = state_map().lock() {
        for st in map.values_mut() {
            if st.widget_id == widget_id {
                st.min_logical_width = min_w.max(180.0);
                st.min_logical_height = min_h.max(180.0);
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub fn find_snapped_widget_cluster(widget_id: &str) -> Vec<String> {
    let cfg = get_native_interaction_config();
    let entries: Vec<(isize, String, Option<String>)> = state_map()
        .lock()
        .ok()
        .map(|map| {
            map.iter()
                .filter(|(_, st)| !st.dock_collapsed && !st.dock_animating)
                .map(|(&k, st)| (k, st.widget_id.clone(), st.snap_group_id.clone()))
                .collect()
        })
        .unwrap_or_default();

    let mut rects: HashMap<String, (RECT, f32, Option<String>)> = HashMap::new();
    unsafe {
        for (k, wid, gid) in entries {
            let hwnd = HWND(k as *mut c_void);
            if IsWindowVisible(hwnd).as_bool() {
                let mut r = RECT::default();
                if GetWindowRect(hwnd, &mut r).is_ok() {
                    let scale = window_dpi_scale(hwnd);
                    rects.insert(wid, (r, scale, gid));
                }
            }
        }
    }

    if !rects.contains_key(widget_id) {
        return vec![widget_id.to_string()];
    }

    let is_adjacent = |a: &RECT, b: &RECT, scale: f32| -> bool {
        let tol = (((cfg.magnetic_snap_gap_px + 14) as f32) * scale)
            .round()
            .max(16.0) as i32;
        let min_overlap = (24.0 * scale).round() as i32;
        let v_overlap = a.bottom.min(b.bottom) - a.top.max(b.top);
        let h_overlap = a.right.min(b.right) - a.left.max(b.left);

        let horiz_touch = ((a.right - b.left).abs() <= tol || (b.right - a.left).abs() <= tol)
            && v_overlap >= min_overlap;
        let vert_touch = ((a.bottom - b.top).abs() <= tol || (b.bottom - a.top).abs() <= tol)
            && h_overlap >= min_overlap;
        horiz_touch || vert_touch
    };

    let mut visited: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<String> = VecDeque::new();
    visited.insert(widget_id.to_string());
    queue.push_back(widget_id.to_string());

    while let Some(cur_id) = queue.pop_front() {
        let Some((cur_rect, cur_scale, cur_gid)) = rects.get(&cur_id).cloned() else {
            continue;
        };
        for (other_id, (other_rect, _, other_gid)) in &rects {
            if visited.contains(other_id) {
                continue;
            }
            let same_group = cur_gid.is_some() && cur_gid == *other_gid;
            if same_group || is_adjacent(&cur_rect, other_rect, cur_scale) {
                visited.insert(other_id.clone());
                queue.push_back(other_id.clone());
            }
        }
    }

    visited.into_iter().collect()
}

#[cfg(not(target_os = "windows"))]
pub fn find_snapped_widget_cluster(widget_id: &str) -> Vec<String> {
    vec![widget_id.to_string()]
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
pub fn is_left_button_down_over_our_process() -> bool {
    unsafe {
        let down = (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0;
        if !down {
            return false;
        }
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_err() {
            return false;
        }
        is_point_in_our_process(pt, GetCurrentProcessId())
    }
}

#[cfg(not(target_os = "windows"))]
pub fn is_left_button_down_over_our_process() -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn get_window_monitor_work_area_logical(
    window: &WebviewWindow,
) -> Option<(f64, f64, f64, f64, f64)> {
    let hwnd = raw_hwnd_from_window(window).ok()?;
    let (_, work) = monitor_rects_for_hwnd(hwnd)?;
    let sf = (window_dpi_scale(hwnd) as f64).max(1.0);
    Some((
        work.left as f64 / sf,
        work.top as f64 / sf,
        work.right as f64 / sf,
        work.bottom as f64 / sf,
        sf,
    ))
}

#[cfg(not(target_os = "windows"))]
pub fn get_window_monitor_work_area_logical(
    _window: &WebviewWindow,
) -> Option<(f64, f64, f64, f64, f64)> {
    None
}

#[cfg(target_os = "windows")]
unsafe fn enforce_popover_window_styles(hwnd: HWND) {
    let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    let new_ex_style =
        (ex_style | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
    if new_ex_style != ex_style {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex_style);
    }
    let disable_transitions = BOOL(1);
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_TRANSITIONS_FORCEDISABLED,
        &disable_transitions as *const _ as *const c_void,
        std::mem::size_of::<BOOL>() as u32,
    );
    let no_round = DWMWCP_DONOTROUND;
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE,
        &no_round as *const _ as *const c_void,
        std::mem::size_of_val(&no_round) as u32,
    );
    let border_none: u32 = DWMWA_COLOR_NONE;
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_BORDER_COLOR,
        &border_none as *const _ as *const c_void,
        std::mem::size_of::<u32>() as u32,
    );
}

#[cfg(target_os = "windows")]
pub fn configure_popover_window_on_main_thread(window: &WebviewWindow) {
    let win_c = window.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
            enforce_popover_window_styles(hwnd);
            register_popover_hwnd(hwnd.0 as isize);
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn configure_popover_window_on_main_thread(_window: &WebviewWindow) {}

#[cfg(target_os = "windows")]
pub fn set_popover_bounds_atomic_on_main_thread(
    window: &WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
    show_and_focus: bool,
) {
    let win_c = window.clone();
    let sf = scale.max(1.0);
    let px = (x * sf).round() as i32;
    let py = (y * sf).round() as i32;
    let pw = (width * sf).round().max(40.0) as i32;
    let ph = (height * sf).round().max(40.0) as i32;
    let _ = window.run_on_main_thread(move || unsafe {
        if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, px, py, pw, ph, SWP_NOACTIVATE);
            let mut wr = RECT::default();
            if GetWindowRect(hwnd, &mut wr).is_ok() {
                let actual_w = wr.right - wr.left;
                let actual_h = wr.bottom - wr.top;
                if (actual_w - pw).abs() > 1 || (actual_h - ph).abs() > 1 {
                    let _ = SetWindowPos(hwnd, HWND_TOPMOST, px, py, pw, ph, SWP_NOACTIVATE);
                }
            }
            enforce_popover_window_styles(hwnd);
            register_popover_hwnd(hwnd.0 as isize);
            if show_and_focus {
                let _ = win_c.show();
                let _ = win_c.set_focus();
                let win_post = win_c.clone();
                let _ = win_c.run_on_main_thread(move || {
                    if let Ok(hwnd_post) = raw_hwnd_from_window(&win_post) {
                        enforce_popover_window_styles(hwnd_post);
                        let _ = SetWindowPos(
                            hwnd_post,
                            HWND_TOPMOST,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                });
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn set_popover_bounds_atomic_on_main_thread(
    window: &WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    _scale: f64,
    show_and_focus: bool,
) {
    let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y)));
    let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(width, height)));
    if show_and_focus {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "windows")]
pub fn show_popover_window_on_main_thread(window: &WebviewWindow, focus: bool) {
    let win_c = window.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
            register_popover_hwnd(hwnd.0 as isize);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
            let _ = win_c.show();
            if focus {
                let _ = win_c.set_focus();
            }
            let win_post = win_c.clone();
            let _ = win_c.run_on_main_thread(move || {
                if let Ok(hwnd_post) = raw_hwnd_from_window(&win_post) {
                    enforce_popover_window_styles(hwnd_post);
                    let _ = SetWindowPos(
                        hwnd_post,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            });
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn show_popover_window_on_main_thread(window: &WebviewWindow, focus: bool) {
    let _ = window.show();
    if focus {
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "windows")]
pub fn raise_popover_topmost_on_main_thread(window: &WebviewWindow) {
    let win_c = window.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
            register_popover_hwnd(hwnd.0 as isize);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn raise_popover_topmost_on_main_thread(_window: &WebviewWindow) {}

#[cfg(target_os = "windows")]
pub fn native_start_move_drag(window: &WebviewWindow) -> Result<(), String> {
    let win_c = window.clone();
    window
        .run_on_main_thread(move || unsafe {
            if let Ok(hwnd) = raw_hwnd_from_window(&win_c) {
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                let stripped = style
                    & !(WS_THICKFRAME.0 as isize)
                    & !(WS_MAXIMIZEBOX.0 as isize)
                    & !(WS_MINIMIZEBOX.0 as isize);
                if stripped != style {
                    SetWindowLongPtrW(hwnd, GWL_STYLE, stripped);
                }
                let should_raise = state_map()
                    .lock()
                    .ok()
                    .and_then(|map| {
                        map.get(&(hwnd.0 as isize))
                            .map(|st| (st.pinned, st.dock_popped_topmost))
                    })
                    .map(|(pinned, popped)| !pinned && !popped)
                    .unwrap_or(false);
                if should_raise {
                    raise_hwnd_normal_top(hwnd);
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
    set_widget_edge_hide_only(widget_id, enabled);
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
fn collect_other_widget_rects(self_hwnd: HWND, exclude_group: Option<&str>) -> Vec<RECT> {
    let other_keys: Vec<isize> = state_map()
        .lock()
        .ok()
        .map(|map| {
            map.iter()
                .filter(|(&k, st)| {
                    if k == (self_hwnd.0 as isize) || st.dock_collapsed || st.dock_animating {
                        return false;
                    }
                    if let Some(gid) = exclude_group {
                        if st.snap_group_id.as_deref() == Some(gid) {
                            return false;
                        }
                    }
                    true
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
unsafe fn promote_hwnd_topmost(hwnd: HWND) {
    let insert_after = lowest_visible_topmost_popover_hwnd()
        .filter(|&p| p != hwnd)
        .unwrap_or(HWND_TOPMOST);
    let _ = SetWindowPos(
        hwnd,
        insert_after,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
    );
    let is_topmost = (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & (WS_EX_TOPMOST.0 as isize)) != 0;
    if !is_topmost {
        SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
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
}

#[cfg(target_os = "windows")]
unsafe fn raise_hwnd_normal_top(hwnd: HWND) {
    if (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & (WS_EX_TOPMOST.0 as isize)) != 0 {
        let _ = SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
    let _ = SetWindowPos(
        hwnd,
        HWND_TOP,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
    );
}

#[cfg(target_os = "windows")]
unsafe fn restore_hwnd_normal_zorder(hwnd: HWND, pinned: bool) {
    let _ = SetWindowPos(
        hwnd,
        HWND_NOTOPMOST,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
    );
    if let Some(shelldll_hwnd) = find_shelldll_defview() {
        if GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT) != shelldll_hwnd.0 as isize {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, shelldll_hwnd.0 as isize);
        }
    }
    if pinned {
        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

#[cfg(target_os = "windows")]
pub fn release_all_dock_topmost(app: &AppHandle) {
    let items: Vec<(isize, String, bool)> = state_map()
        .lock()
        .ok()
        .map(|mut map| {
            let mut list = Vec::new();
            for (&k, st) in map.iter_mut() {
                if st.dock_popped_topmost {
                    st.dock_popped_topmost = false;
                    list.push((k, st.widget_id.clone(), st.pinned));
                }
            }
            list
        })
        .unwrap_or_default();

    if items.is_empty() {
        return;
    }

    if let Some(host_win) = items.iter().find_map(|(_, wid, _)| app.get_webview_window(wid)) {
        let _ = host_win.run_on_main_thread(move || unsafe {
            for (k, _, pinned) in items {
                restore_hwnd_normal_zorder(HWND(k as *mut c_void), pinned);
            }
        });
    }
}

#[cfg(not(target_os = "windows"))]
pub fn release_all_dock_topmost(_app: &AppHandle) {}

#[cfg(target_os = "windows")]
unsafe fn move_group_siblings_atomic(
    base_x: i32,
    base_y: i32,
    siblings: &[(isize, i32, i32, i32, i32)],
) {
    if siblings.is_empty() {
        return;
    }
    if let Ok(mut hdwp) = BeginDeferWindowPos(siblings.len() as i32) {
        let mut ok = true;
        for &(sk, ox, oy, _, _) in siblings {
            match DeferWindowPos(
                hdwp,
                HWND(sk as *mut c_void),
                HWND::default(),
                base_x + ox,
                base_y + oy,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            ) {
                Ok(next) => hdwp = next,
                Err(_) => {
                    ok = false;
                    break;
                }
            }
        }
        if ok {
            let _ = EndDeferWindowPos(hdwp);
            return;
        }
    }
    for &(sk, ox, oy, _, _) in siblings {
        let _ = SetWindowPos(
            HWND(sk as *mut c_void),
            HWND::default(),
            base_x + ox,
            base_y + oy,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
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

            let sibling_keys: Vec<isize> = state_map()
                .lock()
                .ok()
                .and_then(|map| {
                    let gid = map.get(&key).and_then(|st| st.snap_group_id.clone())?;
                    Some(
                        map.iter()
                            .filter(|(&k, st)| {
                                k != key && st.snap_group_id.as_deref() == Some(gid.as_str())
                            })
                            .map(|(&k, _)| k)
                            .collect(),
                    )
                })
                .unwrap_or_default();

            let mut sibling_offsets: Vec<(isize, i32, i32, i32, i32)> = Vec::new();
            if has_rect {
                for sk in &sibling_keys {
                    let s_hwnd = HWND(*sk as *mut c_void);
                    if IsWindowVisible(s_hwnd).as_bool() {
                        let mut sr = RECT::default();
                        if GetWindowRect(s_hwnd, &mut sr).is_ok() {
                            sibling_offsets.push((
                                *sk,
                                sr.left - wr.left,
                                sr.top - wr.top,
                                sr.right - sr.left,
                                sr.bottom - sr.top,
                            ));
                        }
                    }
                }
            }

            let mut restore_items: Vec<(isize, bool)> = Vec::new();
            let mut raise_items: Vec<isize> = Vec::new();
            let mut hide_strip_gid: Option<String> = None;
            let mut clear_bar_ids: Vec<String> = Vec::new();
            if let Ok(mut map) = state_map().lock() {
                for &(sk, _, _, _, _) in &sibling_offsets {
                    if let Some(sst) = map.get_mut(&sk) {
                        sst.is_moving_sizing = true;
                        sst.dock_collapsed = false;
                        if sst.dock_hide_bar {
                            sst.dock_hide_bar = false;
                            clear_bar_ids.push(sst.widget_id.clone());
                        }
                        sst.dock_animating = false;
                        if sst.dock_popped_topmost {
                            sst.dock_popped_topmost = false;
                            restore_items.push((sk, sst.pinned));
                        }
                        if !sst.pinned && !sst.dock_popped_topmost {
                            raise_items.push(sk);
                        }
                    }
                }
                if let Some(st) = map.get_mut(&key) {
                    hide_strip_gid = st.snap_group_id.clone();
                    st.is_moving_sizing = true;
                    st.is_moving_group = false;
                    st.last_group_sync_xy = None;
                    st.dock_collapsed = false;
                    if st.dock_hide_bar {
                        st.dock_hide_bar = false;
                        clear_bar_ids.push(st.widget_id.clone());
                    }
                    st.dock_animating = false;
                    if st.dock_popped_topmost {
                        st.dock_popped_topmost = false;
                        restore_items.push((key, st.pinned));
                    }
                    if !st.pinned && !st.dock_popped_topmost {
                        raise_items.push(key);
                    }
                    st.drag_anchor = if has_pt && has_rect {
                        Some((pt.x, pt.y, wr.left, wr.top, wr.right, wr.bottom))
                    } else {
                        None
                    };
                    st.group_drag_siblings = sibling_offsets.clone();
                }
            }
            if let Some(ref gid) = hide_strip_gid {
                hide_group_dock_strip_on_main_thread(gid);
            }
            if !clear_bar_ids.is_empty() {
                if let Some(app) = APP_HANDLE_CELL.get() {
                    for wid in clear_bar_ids {
                        let _ = app.emit(
                            "widget:dock-state",
                            DockStatePayload {
                                widget_id: wid,
                                edge: None,
                                collapsed: false,
                                hide_bar: false,
                            },
                        );
                    }
                }
            }
            for (rk, r_pinned) in restore_items {
                restore_hwnd_normal_zorder(HWND(rk as *mut c_void), r_pinned);
            }
            for rk in raise_items {
                raise_hwnd_normal_top(HWND(rk as *mut c_void));
            }
        }
        WM_EXITSIZEMOVE => {
            let mut final_sync: Option<(i32, i32, Vec<(isize, i32, i32, i32, i32)>)> = None;
            let affected_wids: Vec<String> = if let Ok(mut map) = state_map().lock() {
                let mut ids = Vec::new();
                let sib_keys: Vec<isize> = map
                    .get(&key)
                    .map(|st| st.group_drag_siblings.iter().map(|s| s.0).collect())
                    .unwrap_or_default();

                if let Some(st) = map.get_mut(&key) {
                    if st.is_moving_group && !st.group_drag_siblings.is_empty() {
                        let mut final_r = RECT::default();
                        if GetWindowRect(hwnd, &mut final_r).is_ok() {
                            final_sync = Some((
                                final_r.left,
                                final_r.top,
                                st.group_drag_siblings.clone(),
                            ));
                        }
                    }
                    st.is_moving_sizing = false;
                    st.is_moving_group = false;
                    st.last_group_sync_xy = None;
                    st.drag_anchor = None;
                    st.group_drag_siblings.clear();
                    st.last_hover_ms = now_ms();
                    ids.push(st.widget_id.clone());
                }
                for &sk in &sib_keys {
                    if let Some(sst) = map.get_mut(&sk) {
                        sst.is_moving_sizing = false;
                        sst.is_moving_group = false;
                        sst.last_group_sync_xy = None;
                        sst.last_hover_ms = now_ms();
                        ids.push(sst.widget_id.clone());
                    }
                }
                ids
            } else {
                vec![]
            };

            if let Some((fx, fy, sibs)) = final_sync {
                move_group_siblings_atomic(fx, fy, &sibs);
            }

            if !affected_wids.is_empty() {
                if let Some(app) = APP_HANDLE_CELL.get().cloned() {
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(16)).await;
                        crate::window_manager::finalize_group_move_resize(&app, &affected_wids);
                    });
                }
            }
        }
        WM_MOVING => {
            if l_param.0 != 0 {
                let rect = &mut *(l_param.0 as *mut RECT);
                let mut pt = POINT::default();
                let has_pt = GetCursorPos(&mut pt).is_ok();

                let (anchor_opt, widget_edge_hide, snap_group_id, siblings) = state_map()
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
                            st.is_moving_group = !st.group_drag_siblings.is_empty();
                            (
                                st.drag_anchor,
                                st.widget_edge_hide,
                                st.snap_group_id.clone(),
                                st.group_drag_siblings.clone(),
                            )
                        })
                    })
                    .unwrap_or((None, true, None, Vec::new()));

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

                    // 计算整组外包框（单窗时即自身）
                    let mut g_min_x = rect.left;
                    let mut g_min_y = rect.top;
                    let mut g_max_x = rect.right;
                    let mut g_max_y = rect.bottom;
                    for &(_, ox, oy, sw, sh) in &siblings {
                        g_min_x = g_min_x.min(rect.left + ox);
                        g_min_y = g_min_y.min(rect.top + oy);
                        g_max_x = g_max_x.max(rect.left + ox + sw);
                        g_max_y = g_max_y.max(rect.top + oy + sh);
                    }
                    let gw = g_max_x - g_min_x;
                    let gh = g_max_y - g_min_y;

                    if cfg.magnetic_snap_enabled {
                        let others = collect_other_widget_rects(hwnd, snap_group_id.as_deref());
                        let near_band = snap_px * 5;
                        for o in others {
                            let y_close = g_max_y >= o.top - near_band
                                && g_min_y <= o.bottom + near_band;
                            let x_close = g_max_x >= o.left - near_band
                                && g_min_x <= o.right + near_band;

                            if y_close {
                                consider_snap(&mut best_dx, (o.right + gap_px) - g_min_x, snap_px);
                                consider_snap(
                                    &mut best_dx,
                                    (o.left - gap_px - gw) - g_min_x,
                                    snap_px,
                                );
                                consider_snap(&mut best_dx, o.left - g_min_x, snap_px);
                                consider_snap(&mut best_dx, (o.right - gw) - g_min_x, snap_px);
                                let center_x = ((o.left + o.right) - gw) / 2;
                                consider_snap(&mut best_dx, center_x - g_min_x, snap_px);
                            }

                            if x_close {
                                consider_snap(&mut best_dy, (o.bottom + gap_px) - g_min_y, snap_px);
                                consider_snap(
                                    &mut best_dy,
                                    (o.top - gap_px - gh) - g_min_y,
                                    snap_px,
                                );
                                consider_snap(&mut best_dy, o.top - g_min_y, snap_px);
                                consider_snap(&mut best_dy, (o.bottom - gh) - g_min_y, snap_px);
                                let center_y = ((o.top + o.bottom) - gh) / 2;
                                consider_snap(&mut best_dy, center_y - g_min_y, snap_px);
                            }
                        }
                    }

                    if let Some((rc_mon, rc_work)) = monitor_rects_for_hwnd(hwnd) {
                        let edge_thresh = if cfg.magnetic_snap_enabled {
                            snap_px
                        } else {
                            (14.0 * scale).round() as i32
                        };
                        consider_snap(&mut best_dx, rc_work.left - g_min_x, edge_thresh);
                        consider_snap(&mut best_dx, (rc_work.right - gw) - g_min_x, edge_thresh);
                        consider_snap(&mut best_dy, rc_work.top - g_min_y, edge_thresh);
                        consider_snap(&mut best_dy, (rc_work.bottom - gh) - g_min_y, edge_thresh);

                        if allow_edge {
                            consider_snap(&mut best_dx, rc_mon.left - g_min_x, edge_thresh);
                            consider_snap(&mut best_dx, (rc_mon.right - gw) - g_min_x, edge_thresh);
                            consider_snap(&mut best_dy, rc_mon.top - g_min_y, edge_thresh);
                            consider_snap(
                                &mut best_dy,
                                (rc_mon.bottom - gh) - g_min_y,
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
                let rect = &mut *(l_param.0 as *mut RECT);
                let edge_flag = w_param.0 as u32;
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

                let (min_logical_w, min_logical_h) = state_map()
                    .lock()
                    .ok()
                    .and_then(|map| {
                        map.get(&key)
                            .map(|st| (st.min_logical_width, st.min_logical_height))
                    })
                    .unwrap_or((260.0, 320.0));
                let scale = window_dpi_scale(hwnd);
                let min_w = (min_logical_w * scale as f64).round() as i32;
                let min_h = (min_logical_h * scale as f64).round() as i32;

                if cfg.magnetic_snap_enabled {
                    let mut pt = POINT::default();
                    let has_pt = GetCursorPos(&mut pt).is_ok();

                    let anchor_opt = state_map()
                        .lock()
                        .ok()
                        .and_then(|mut map| {
                            map.get_mut(&key).map(|st| {
                                st.is_moving_group = false;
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
                    // 缩放调整大小时允许与同组绑定视图对齐（如等高、等宽）
                    let others = collect_other_widget_rects(hwnd, None);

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
                } else {
                    let mut clamped = false;
                    if rect.right - rect.left < min_w {
                        clamped = true;
                        if resize_left && !resize_right {
                            rect.left = rect.right - min_w;
                        } else {
                            rect.right = rect.left + min_w;
                        }
                    }
                    if rect.bottom - rect.top < min_h {
                        clamped = true;
                        if resize_top && !resize_bottom {
                            rect.top = rect.bottom - min_h;
                        } else {
                            rect.bottom = rect.top + min_h;
                        }
                    }
                    if clamped {
                        return LRESULT(1);
                    }
                }
            }
        }
        WM_WINDOWPOSCHANGED => {
            let res = DefSubclassProc(hwnd, u_msg, w_param, l_param);
            if l_param.0 != 0 {
                let wp = &*(l_param.0 as *const WINDOWPOS);
                if (wp.flags & SWP_NOSIZE).0 == 0 {
                    crate::vibrancy::sync_blur_bounds_on_main_thread(hwnd);
                }
                if (wp.flags & SWP_NOMOVE).0 == 0 {
                    let sync_payload = state_map().lock().ok().and_then(|mut map| {
                        let st = map.get_mut(&key)?;
                        if st.is_moving_sizing
                            && st.is_moving_group
                            && !st.group_drag_siblings.is_empty()
                            && st.last_group_sync_xy != Some((wp.x, wp.y))
                        {
                            st.last_group_sync_xy = Some((wp.x, wp.y));
                            Some(st.group_drag_siblings.clone())
                        } else {
                            None
                        }
                    });
                    if let Some(siblings) = sync_payload {
                        move_group_siblings_atomic(wp.x, wp.y, &siblings);
                    }
                }
            }
            return res;
        }
        0x02E0 /* WM_DPICHANGED */ => {
            let res = DefSubclassProc(hwnd, u_msg, w_param, l_param);
            crate::vibrancy::sync_blur_bounds_on_main_thread(hwnd);
            return res;
        }
        WM_WINDOWPOSCHANGING => {
            if l_param.0 != 0 {
                let state = state_map().lock().ok().and_then(|map| {
                    map.get(&key)
                        .map(|s| (s.allow_hide, s.pinned, s.dock_popped_topmost))
                });
                if let Some((allow_hide, pinned, dock_popped_topmost)) = state {
                    let wp = &mut *(l_param.0 as *mut WINDOWPOS);
                    if !allow_hide {
                        wp.flags &= !SWP_HIDEWINDOW;
                    }
                    if pinned && !dock_popped_topmost {
                        wp.hwndInsertAfter = HWND_BOTTOM;
                    } else if dock_popped_topmost && (wp.flags & SWP_NOZORDER).0 == 0 {
                        if let Some(popover_hwnd) = lowest_visible_topmost_popover_hwnd() {
                            if popover_hwnd != hwnd {
                                wp.hwndInsertAfter = popover_hwnd;
                            }
                        }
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
            crate::vibrancy::destroy_window_blur_on_main_thread(key);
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
        let no_round = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &no_round as *const _ as *const c_void,
            std::mem::size_of_val(&no_round) as u32,
        );
        let disable_transitions = BOOL(1);
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disable_transitions as *const _ as *const c_void,
            std::mem::size_of::<BOOL>() as u32,
        );

        let accent_rgb = get_widget_accent_rgb(&widget_id);
        let (need_subclass, is_popped_topmost) = {
            let mut map = state_map()
                .lock()
                .map_err(|_| "Embed state mutex poisoned".to_string())?;
            let entry = map.entry(key).or_insert(EmbedState {
                widget_id: widget_id.clone(),
                pinned,
                widget_edge_hide,
                snap_group_id: None,
                allow_hide: false,
                subclassed: false,
                is_moving_sizing: false,
                is_moving_group: false,
                last_group_sync_xy: None,
                popup_open: false,
                docked_edge: None,
                dock_collapsed: false,
                dock_hide_bar: false,
                dock_animating: false,
                dock_popped_topmost: false,
                accent_rgb,
                expanded_rect: None,
                drag_anchor: None,
                group_drag_siblings: Vec::new(),
                min_logical_width: 260.0,
                min_logical_height: 320.0,
                last_hover_ms: now_ms(),
            });
            entry.widget_id = widget_id;
            entry.pinned = pinned;
            entry.widget_edge_hide = widget_edge_hide;
            entry.accent_rgb = accent_rgb;
            let popped = entry.dock_popped_topmost;
            if !entry.subclassed {
                entry.subclassed = true;
                (true, popped)
            } else {
                (false, popped)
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

        if is_popped_topmost {
            promote_hwnd_topmost(hwnd);
        } else if pinned {
            let _ = SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        } else {
            raise_hwnd_normal_top(hwnd);
        }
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
                let mut hide_gid: Option<String> = None;
                let mut reset_wid: Option<String> = None;
                if let Ok(mut map) = state_map().lock() {
                    if let Some(st) = map.get_mut(&key) {
                        st.allow_hide = !visible;
                        if !visible {
                            if st.dock_hide_bar {
                                st.dock_hide_bar = false;
                                reset_wid = Some(st.widget_id.clone());
                            }
                            hide_gid = st.snap_group_id.clone();
                        }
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
                    if let Some(ref gid) = hide_gid {
                        unsafe {
                            hide_group_dock_strip_on_main_thread(gid);
                        }
                    }
                    if let Some(wid) = reset_wid {
                        if let Some(app) = APP_HANDLE_CELL.get() {
                            let _ = app.emit(
                                "widget:dock-state",
                                DockStatePayload {
                                    widget_id: wid,
                                    edge: None,
                                    collapsed: false,
                                    hide_bar: false,
                                },
                            );
                        }
                    }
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

    // 收集同一绑定组的所有成员（未绑定时仅含当前窗口）
    let (members, gid_opt, effective_enabled, any_busy) = {
        let Ok(map) = state_map().lock() else {
            return;
        };
        let Some(self_st) = map.get(&key) else {
            return;
        };
        let gid = self_st.snap_group_id.clone();
        let list: Vec<(isize, String, bool, bool)> = if let Some(ref g) = gid {
            map.iter()
                .filter(|(_, st)| st.snap_group_id.as_deref() == Some(g.as_str()))
                .map(|(&k, st)| {
                    (
                        k,
                        st.widget_id.clone(),
                        st.widget_edge_hide,
                        st.dock_collapsed || st.dock_animating || st.is_moving_sizing,
                    )
                })
                .collect()
        } else {
            vec![(
                key,
                self_st.widget_id.clone(),
                self_st.widget_edge_hide,
                self_st.dock_collapsed || self_st.dock_animating || self_st.is_moving_sizing,
            )]
        };
        let eff = cfg.edge_hide_enabled && list.iter().all(|m| m.2);
        let busy = list.iter().any(|m| m.3);
        (list, gid, eff, busy)
    };

    if any_busy && effective_enabled {
        return;
    }

    if !effective_enabled {
        let mut restore_items: Vec<(isize, String, Option<(i32, i32, i32, i32)>, bool, bool)> =
            Vec::new();
        if let Ok(mut map) = state_map().lock() {
            for (mk, mwid, _, _) in &members {
                if let Some(st) = map.get_mut(mk) {
                    let res = if st.dock_collapsed {
                        st.expanded_rect
                    } else {
                        None
                    };
                    let was_topmost = st.dock_popped_topmost;
                    let pinned = st.pinned;
                    st.docked_edge = None;
                    st.dock_collapsed = false;
                    st.dock_hide_bar = false;
                    st.dock_animating = false;
                    st.dock_popped_topmost = false;
                    st.expanded_rect = None;
                    restore_items.push((*mk, mwid.clone(), res, was_topmost, pinned));
                }
            }
        }
        let restore_actions: Vec<(isize, Option<(i32, i32)>, bool, bool)> = restore_items
            .iter()
            .filter_map(|(mk, _, r, was_topmost, pinned)| {
                if r.is_some() || *was_topmost {
                    Some((
                        *mk,
                        r.map(|(lx, ty, _, _)| (lx, ty)),
                        *was_topmost,
                        *pinned,
                    ))
                } else {
                    None
                }
            })
            .collect();
        let gid_for_hide = gid_opt.clone();
        if !restore_actions.is_empty() || gid_for_hide.is_some() {
            let _ = window.run_on_main_thread(move || unsafe {
                if let Some(ref gid) = gid_for_hide {
                    hide_group_dock_strip_on_main_thread(gid);
                }
                for (mk, xy_opt, was_topmost, pinned) in restore_actions {
                    crate::vibrancy::set_dock_collapsed_on_main_thread(mk, false);
                    if was_topmost {
                        restore_hwnd_normal_zorder(HWND(mk as *mut c_void), pinned);
                    }
                    if let Some((lx, ty)) = xy_opt {
                        let _ = SetWindowPos(
                            HWND(mk as *mut c_void),
                            HWND::default(),
                            lx,
                            ty,
                            0,
                            0,
                            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                        );
                    }
                }
            });
        }
        for (_, mwid, _, _, _) in restore_items {
            let _ = app.emit(
                "widget:dock-state",
                DockStatePayload {
                    widget_id: mwid,
                    edge: None,
                    collapsed: false,
                    hide_bar: false,
                },
            );
        }
        return;
    }

    let app_clone = app.clone();
    let member_keys: Vec<(isize, String)> =
        members.into_iter().map(|(k, w, _, _)| (k, w)).collect();
    let gid_for_eval = gid_opt.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        let mut vis_rects: Vec<(isize, String, RECT)> = Vec::new();
        for (mk, mwid) in &member_keys {
            let h = HWND(*mk as *mut c_void);
            if !IsWindowVisible(h).as_bool() {
                continue;
            }
            let mut r = RECT::default();
            if GetWindowRect(h, &mut r).is_ok() {
                vis_rects.push((*mk, mwid.clone(), r));
            }
        }
        if vis_rects.is_empty() {
            return;
        }

        let primary_hwnd = HWND(vis_rects[0].0 as *mut c_void);
        let Some((mon, _work)) = monitor_rects_for_hwnd(primary_hwnd) else {
            return;
        };
        let scale = window_dpi_scale(primary_hwnd);
        let Some((chosen_edge, flush_dx, flush_dy, _g_box)) =
            detect_group_dock_edge(&vis_rects, mon, scale)
        else {
            if let Some(ref gid) = gid_for_eval {
                hide_group_dock_strip_on_main_thread(gid);
            }
            // 仅刷新边界与清除停靠
            let mut flushed_map: Vec<(isize, String, (i32, i32, i32, i32))> = Vec::new();
            for (mk, mwid, r) in vis_rects {
                flushed_map.push((mk, mwid, (r.left, r.top, r.right, r.bottom)));
            }
            let ts = now_ms();
            let mut release_zorder: Vec<(isize, bool)> = Vec::new();
            if let Ok(mut map) = state_map().lock() {
                for (mk, _, _) in &flushed_map {
                    if let Some(st) = map.get_mut(mk) {
                        st.docked_edge = None;
                        st.dock_collapsed = false;
                        st.dock_hide_bar = false;
                        if st.dock_popped_topmost {
                            st.dock_popped_topmost = false;
                            release_zorder.push((*mk, st.pinned));
                        }
                        st.expanded_rect = None;
                        st.last_hover_ms = ts;
                    }
                }
            }
            for (rk, r_pinned) in release_zorder {
                restore_hwnd_normal_zorder(HWND(rk as *mut c_void), r_pinned);
            }
            for (_, mwid, _) in flushed_map {
                let _ = app_clone.emit(
                    "widget:dock-state",
                    DockStatePayload {
                        widget_id: mwid,
                        edge: None,
                        collapsed: false,
                        hide_bar: false,
                    },
                );
            }
            return;
        };

        let mut flushed_map: Vec<(isize, String, (i32, i32, i32, i32))> = Vec::new();
        for (mk, mwid, r) in vis_rects {
            let nl = r.left + flush_dx;
            let nt = r.top + flush_dy;
            let nr = r.right + flush_dx;
            let nb = r.bottom + flush_dy;
            if flush_dx != 0 || flush_dy != 0 {
                let _ = SetWindowPos(
                    HWND(mk as *mut c_void),
                    HWND::default(),
                    nl,
                    nt,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            flushed_map.push((mk, mwid, (nl, nt, nr, nb)));
        }

        let ts = now_ms();
        if let Ok(mut map) = state_map().lock() {
            for (mk, _, flushed) in &flushed_map {
                if let Some(st) = map.get_mut(mk) {
                    st.docked_edge = Some(chosen_edge);
                    st.dock_collapsed = false;
                    st.dock_hide_bar = false;
                    st.expanded_rect = Some(*flushed);
                    st.last_hover_ms = ts;
                }
            }
        }

        for (_, mwid, _) in flushed_map {
            let _ = app_clone.emit(
                "widget:dock-state",
                DockStatePayload {
                    widget_id: mwid,
                    edge: Some(chosen_edge),
                    collapsed: false,
                    hide_bar: false,
                },
            );
        }
    });
}

#[cfg(target_os = "windows")]
unsafe fn detect_group_dock_edge(
    rects: &[(isize, String, RECT)],
    mon: RECT,
    scale: f32,
) -> Option<(DockEdge, i32, i32, (i32, i32, i32, i32))> {
    let mut work_mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let hmon = MonitorFromWindow(HWND(rects[0].0 as *mut c_void), MONITOR_DEFAULTTONEAREST);
    let work = if !hmon.is_invalid() && GetMonitorInfoW(hmon, &mut work_mi).as_bool() {
        work_mi.rcWork
    } else {
        mon
    };
    let thresh = (18.0 * scale).round() as i32;

    let mut g_left = i32::MAX;
    let mut g_top = i32::MAX;
    let mut g_right = i32::MIN;
    let mut g_bottom = i32::MIN;
    for (_, _, r) in rects {
        g_left = g_left.min(r.left);
        g_top = g_top.min(r.top);
        g_right = g_right.max(r.right);
        g_bottom = g_bottom.max(r.bottom);
    }

    let left_eligible = (work.left - mon.left).abs() <= 4
        && !has_neighbor_monitor_outside(mon, DockEdge::Left)
        && (g_left - mon.left).abs() <= thresh;
    let right_eligible = (work.right - mon.right).abs() <= 4
        && !has_neighbor_monitor_outside(mon, DockEdge::Right)
        && (mon.right - g_right).abs() <= thresh;
    let top_eligible = (work.top - mon.top).abs() <= 4
        && !has_neighbor_monitor_outside(mon, DockEdge::Top)
        && (g_top - mon.top).abs() <= thresh;
    let bottom_eligible = (work.bottom - mon.bottom).abs() <= 4
        && !has_neighbor_monitor_outside(mon, DockEdge::Bottom)
        && (mon.bottom - g_bottom).abs() <= thresh;

    let mut candidates: Vec<(DockEdge, i32)> = Vec::new();
    if left_eligible {
        candidates.push((DockEdge::Left, (g_left - mon.left).abs()));
    }
    if right_eligible {
        candidates.push((DockEdge::Right, (mon.right - g_right).abs()));
    }
    if top_eligible {
        candidates.push((DockEdge::Top, (g_top - mon.top).abs()));
    }
    if bottom_eligible {
        candidates.push((DockEdge::Bottom, (mon.bottom - g_bottom).abs()));
    }
    candidates.sort_by_key(|c| c.1);

    let chosen_edge = candidates.first().map(|c| c.0)?;
    let (flush_dx, flush_dy) = match chosen_edge {
        DockEdge::Left => (mon.left - g_left, 0),
        DockEdge::Right => (mon.right - g_right, 0),
        DockEdge::Top => (0, mon.top - g_top),
        DockEdge::Bottom => (0, mon.bottom - g_bottom),
    };
    Some((
        chosen_edge,
        flush_dx,
        flush_dy,
        (
            g_left + flush_dx,
            g_top + flush_dy,
            g_right + flush_dx,
            g_bottom + flush_dy,
        ),
    ))
}

pub fn get_widget_dock_state_snapshot(widget_id: &str) -> DockStatePayload {
    if let Ok(map) = state_map().lock() {
        for st in map.values() {
            if st.widget_id == widget_id {
                return DockStatePayload {
                    widget_id: widget_id.to_string(),
                    edge: st.docked_edge,
                    collapsed: st.dock_collapsed,
                    hide_bar: st.dock_hide_bar,
                };
            }
        }
    }
    DockStatePayload {
        widget_id: widget_id.to_string(),
        edge: None,
        collapsed: false,
        hide_bar: false,
    }
}

fn compute_peek_and_arc_phys(edge_peek_px: i32, scale: f32) -> (i32, i32) {
    let peek_clamped = edge_peek_px.clamp(0, 15);
    if peek_clamped == 0 {
        return (0, 0);
    }
    let peek_logical = peek_clamped as f32;
    let peek_phys = (peek_logical * scale).round().max(1.0) as i32;
    let arc_long_logical = (peek_logical * 1.8).round().max(4.0);
    let arc_long_phys = (arc_long_logical * scale).round().max(4.0) as i32;
    (peek_phys, arc_long_phys)
}

fn compute_group_collapse_delta(
    edge: DockEdge,
    mon: (i32, i32, i32, i32),
    group_box: (i32, i32, i32, i32),
    peek_phys: i32,
    use_group_strip: bool,
) -> (i32, i32) {
    let effective_peek = if use_group_strip { 0 } else { peek_phys };
    let (ml, mt, mr, mb) = mon;
    let (gl, gt, gr, gb) = group_box;
    match edge {
        DockEdge::Left => ((ml + effective_peek) - gr, 0),
        DockEdge::Right => ((mr - effective_peek) - gl, 0),
        DockEdge::Top => (0, (mt + effective_peek) - gb),
        DockEdge::Bottom => (0, (mb - effective_peek) - gt),
    }
}

fn compute_group_strip_rect(
    edge: DockEdge,
    mon: (i32, i32, i32, i32),
    group_box: (i32, i32, i32, i32),
    peek_phys: i32,
) -> Option<(i32, i32, i32, i32)> {
    if peek_phys <= 0 {
        return None;
    }
    let (ml, mt, mr, mb) = mon;
    let (gl, gt, gr, gb) = group_box;
    let peek = peek_phys;
    match edge {
        DockEdge::Left => {
            let y1 = gt.clamp(mt, mb);
            let y2 = gb.clamp(mt, mb);
            if y2 <= y1 {
                return None;
            }
            Some((ml, y1, peek, y2 - y1))
        }
        DockEdge::Right => {
            let y1 = gt.clamp(mt, mb);
            let y2 = gb.clamp(mt, mb);
            if y2 <= y1 {
                return None;
            }
            Some((mr - peek, y1, peek, y2 - y1))
        }
        DockEdge::Top => {
            let x1 = gl.clamp(ml, mr);
            let x2 = gr.clamp(ml, mr);
            if x2 <= x1 {
                return None;
            }
            Some((x1, mt, x2 - x1, peek))
        }
        DockEdge::Bottom => {
            let x1 = gl.clamp(ml, mr);
            let x2 = gr.clamp(ml, mr);
            if x2 <= x1 {
                return None;
            }
            Some((x1, mb - peek, x2 - x1, peek))
        }
    }
}

fn render_dock_strip_bgra(
    width: i32,
    height: i32,
    edge: DockEdge,
    peek_phys: i32,
    arc_long_phys: i32,
    accent_rgb: (u8, u8, u8),
) -> Vec<u8> {
    let w = width.max(1) as usize;
    let h = height.max(1) as usize;
    let mut buf = vec![0u8; w * h * 4];
    let (r, g, b) = accent_rgb;
    let base_alpha = 0.46_f32;

    let (rx, ry) = match edge {
        DockEdge::Left | DockEdge::Right => (
            (peek_phys.max(1) as f32).min(width as f32),
            (arc_long_phys.max(1) as f32).min((height as f32) * 0.5),
        ),
        DockEdge::Top | DockEdge::Bottom => (
            (arc_long_phys.max(1) as f32).min((width as f32) * 0.5),
            (peek_phys.max(1) as f32).min(height as f32),
        ),
    };

    for py in 0..h {
        for px in 0..w {
            let mut cov = 0.0_f32;
            for sy in 0..4 {
                for sx in 0..4 {
                    let fx = px as f32 + (sx as f32 + 0.5) * 0.25;
                    let fy = py as f32 + (sy as f32 + 0.5) * 0.25;
                    let inside = match edge {
                        DockEdge::Left => {
                            let dx = fx - (width as f32 - rx);
                            if dx > 0.0 && fy < ry {
                                let dy = ry - fy;
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else if dx > 0.0 && fy > height as f32 - ry {
                                let dy = fy - (height as f32 - ry);
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else {
                                true
                            }
                        }
                        DockEdge::Right => {
                            let dx = rx - fx;
                            if dx > 0.0 && fy < ry {
                                let dy = ry - fy;
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else if dx > 0.0 && fy > height as f32 - ry {
                                let dy = fy - (height as f32 - ry);
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else {
                                true
                            }
                        }
                        DockEdge::Top => {
                            let dy = fy - (height as f32 - ry);
                            if dy > 0.0 && fx < rx {
                                let dx = rx - fx;
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else if dy > 0.0 && fx > width as f32 - rx {
                                let dx = fx - (width as f32 - rx);
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else {
                                true
                            }
                        }
                        DockEdge::Bottom => {
                            let dy = ry - fy;
                            if dy > 0.0 && fx < rx {
                                let dx = rx - fx;
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else if dy > 0.0 && fx > width as f32 - rx {
                                let dx = fx - (width as f32 - rx);
                                (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0
                            } else {
                                true
                            }
                        }
                    };
                    if inside {
                        cov += 1.0;
                    }
                }
            }
            let a_byte = ((cov / 16.0) * base_alpha * 255.0).round().clamp(0.0, 255.0) as u8;
            let idx = (py * w + px) * 4;
            if a_byte == 0 {
                buf[idx] = 0;
                buf[idx + 1] = 0;
                buf[idx + 2] = 0;
                buf[idx + 3] = 0;
            } else {
                let af = a_byte as f32 / 255.0;
                buf[idx] = ((b as f32) * af).round().clamp(0.0, 255.0) as u8;
                buf[idx + 1] = ((g as f32) * af).round().clamp(0.0, 255.0) as u8;
                buf[idx + 2] = ((r as f32) * af).round().clamp(0.0, 255.0) as u8;
                buf[idx + 3] = a_byte;
            }
        }
    }
    buf
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct GroupStripSpec {
    group_id: String,
    edge: DockEdge,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    peek_phys: i32,
    arc_long_phys: i32,
    accent_rgb: (u8, u8, u8),
    pinned: bool,
}

#[cfg(target_os = "windows")]
struct GroupDockStripState {
    hwnd_key: isize,
    visible: bool,
    allow_hide: bool,
    pinned: bool,
    last_spec: Option<GroupStripSpec>,
}

#[cfg(target_os = "windows")]
static GROUP_DOCK_STRIPS: OnceLock<Mutex<HashMap<String, GroupDockStripState>>> = OnceLock::new();

#[cfg(target_os = "windows")]
static GROUP_STRIP_CLASS_REGISTERED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
fn group_strip_map() -> &'static Mutex<HashMap<String, GroupDockStripState>> {
    GROUP_DOCK_STRIPS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn dock_strip_wnd_proc(
    hwnd: HWND,
    u_msg: u32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    match u_msg {
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        WM_WINDOWPOSCHANGING => {
            if l_param.0 != 0 {
                let key = hwnd.0 as isize;
                let info = group_strip_map().lock().ok().and_then(|map| {
                    map.values()
                        .find(|s| s.hwnd_key == key)
                        .map(|s| (s.allow_hide, s.pinned))
                });
                if let Some((allow_hide, pinned)) = info {
                    let wp = &mut *(l_param.0 as *mut WINDOWPOS);
                    if !allow_hide {
                        wp.flags &= !SWP_HIDEWINDOW;
                    }
                    if pinned {
                        wp.hwndInsertAfter = HWND_BOTTOM;
                    }
                }
            }
            DefWindowProcW(hwnd, u_msg, w_param, l_param)
        }
        WM_NCDESTROY => {
            let key = hwnd.0 as isize;
            if let Ok(mut map) = group_strip_map().lock() {
                map.retain(|_, s| s.hwnd_key != key);
            }
            DefWindowProcW(hwnd, u_msg, w_param, l_param)
        }
        _ => DefWindowProcW(hwnd, u_msg, w_param, l_param),
    }
}

#[cfg(target_os = "windows")]
unsafe fn show_or_update_group_dock_strip_on_main_thread(spec: &GroupStripSpec) {
    let class_name = w!("VikunjaGroupDockStripWnd");
    let hinst = GetModuleHandleW(None).unwrap_or_default();
    if !GROUP_STRIP_CLASS_REGISTERED.swap(true, Ordering::SeqCst) {
        let cursor = LoadCursorW(None, IDC_ARROW).unwrap_or_default();
        let wc = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(dock_strip_wnd_proc),
            hInstance: hinst.into(),
            hIcon: HICON::default(),
            hCursor: cursor,
            hbrBackground: HBRUSH::default(),
            lpszClassName: class_name,
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);
    }

    let existing_hwnd = group_strip_map()
        .lock()
        .ok()
        .and_then(|map| map.get(&spec.group_id).map(|s| s.hwnd_key));

    let hwnd = if let Some(k) = existing_hwnd {
        HWND(k as *mut c_void)
    } else {
        let Ok(created) = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class_name,
            w!("VikunjaDockStrip"),
            WS_POPUP,
            spec.x,
            spec.y,
            spec.width,
            spec.height,
            None,
            None,
            hinst,
            None,
        ) else {
            return;
        };
        let disable_transitions = BOOL(1);
        let _ = DwmSetWindowAttribute(
            created,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disable_transitions as *const _ as *const c_void,
            std::mem::size_of::<BOOL>() as u32,
        );
        let no_round = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            created,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &no_round as *const _ as *const c_void,
            std::mem::size_of_val(&no_round) as u32,
        );
        let border_none: u32 = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(
            created,
            DWMWA_BORDER_COLOR,
            &border_none as *const _ as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        if let Some(shelldll) = find_shelldll_defview() {
            SetWindowLongPtrW(created, GWLP_HWNDPARENT, shelldll.0 as isize);
        }
        if let Ok(mut map) = group_strip_map().lock() {
            map.insert(
                spec.group_id.clone(),
                GroupDockStripState {
                    hwnd_key: created.0 as isize,
                    visible: false,
                    allow_hide: true,
                    pinned: spec.pinned,
                    last_spec: None,
                },
            );
        }
        created
    };

    let bgra = render_dock_strip_bgra(
        spec.width,
        spec.height,
        spec.edge,
        spec.peek_phys,
        spec.arc_long_phys,
        spec.accent_rgb,
    );

    let screen_dc = GetDC(HWND::default());
    let mem_dc = CreateCompatibleDC(screen_dc);
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: spec.width,
            biHeight: -spec.height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits_ptr: *mut c_void = core::ptr::null_mut();
    if let Ok(dib) = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0) {
        if !bits_ptr.is_null() {
            core::ptr::copy_nonoverlapping(bgra.as_ptr(), bits_ptr as *mut u8, bgra.len());
        }
        let old_obj = SelectObject(mem_dc, dib);
        let pt_dst = POINT {
            x: spec.x,
            y: spec.y,
        };
        let size = SIZE {
            cx: spec.width,
            cy: spec.height,
        };
        let pt_src = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let _ = UpdateLayeredWindow(
            hwnd,
            screen_dc,
            Some(&pt_dst),
            Some(&size),
            mem_dc,
            Some(&pt_src),
            windows::Win32::Foundation::COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );
        SelectObject(mem_dc, old_obj);
        let _ = DeleteObject(dib);
    }
    let _ = DeleteDC(mem_dc);
    ReleaseDC(HWND::default(), screen_dc);

    if let Ok(mut map) = group_strip_map().lock() {
        if let Some(entry) = map.get_mut(&spec.group_id) {
            entry.allow_hide = false;
            entry.visible = true;
            entry.pinned = spec.pinned;
            entry.last_spec = Some(spec.clone());
        }
    }

    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    if spec.pinned {
        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            spec.x,
            spec.y,
            spec.width,
            spec.height,
            SWP_NOACTIVATE,
        );
    } else {
        let _ = SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
        let _ = SetWindowPos(
            hwnd,
            HWND_TOP,
            spec.x,
            spec.y,
            spec.width,
            spec.height,
            SWP_NOACTIVATE,
        );
    }
}

#[cfg(target_os = "windows")]
unsafe fn hide_group_dock_strip_on_main_thread(group_id: &str) {
    let hwnd_opt = group_strip_map().lock().ok().and_then(|mut map| {
        let st = map.get_mut(group_id)?;
        st.allow_hide = true;
        st.visible = false;
        st.last_spec = None;
        Some(HWND(st.hwnd_key as *mut c_void))
    });
    if let Some(hwnd) = hwnd_opt {
        let _ = ShowWindow(hwnd, SW_HIDE);
    }
}

#[cfg(not(target_os = "windows"))]
fn hide_group_dock_strip_on_main_thread(_group_id: &str) {}

#[cfg(target_os = "windows")]
unsafe fn destroy_group_dock_strip_on_main_thread(group_id: &str) {
    let hwnd_opt = group_strip_map().lock().ok().and_then(|mut map| {
        map.remove(group_id)
            .map(|st| HWND(st.hwnd_key as *mut c_void))
    });
    if let Some(hwnd) = hwnd_opt {
        let _ = DestroyWindow(hwnd);
    }
}

/// 启动时必须在主线程批量执行：
/// 对于启动前已贴边的单窗口/绑定组，直接先移至收起边缘位并关闭模糊后再静默 show，
/// 彻底避免启动时先在展开位置闪现或弹出再收回。
#[cfg(target_os = "windows")]
pub fn finalize_startup_widgets_on_main_thread(app: &AppHandle, visible_widget_ids: Vec<String>) {
    let cfg = get_native_interaction_config();
    struct StartupWidgetInfo {
        key: isize,
        widget_id: String,
        pinned: bool,
        widget_edge_hide: bool,
        rect: RECT,
        win: WebviewWindow,
    }

    let mut units: HashMap<DockUnitKey, Vec<StartupWidgetInfo>> = HashMap::new();
    let mut unit_order: Vec<DockUnitKey> = Vec::new();

    for wid in visible_widget_ids {
        let Some(win) = app.get_webview_window(&wid) else {
            continue;
        };
        let Ok(hwnd) = raw_hwnd_from_window(&win) else {
            continue;
        };
        let key = hwnd.0 as isize;
        let mut rect = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() {
            let _ = win.show();
            continue;
        }
        let (pinned, widget_edge_hide, snap_group_id) = state_map()
            .lock()
            .ok()
            .and_then(|map| {
                map.get(&key)
                    .map(|st| (st.pinned, st.widget_edge_hide, st.snap_group_id.clone()))
            })
            .unwrap_or((true, true, None));

        let ukey = match snap_group_id {
            Some(gid) => DockUnitKey::Group(gid),
            None => DockUnitKey::Single(key),
        };
        if !units.contains_key(&ukey) {
            unit_order.push(ukey.clone());
        }
        units.entry(ukey).or_default().push(StartupWidgetInfo {
            key,
            widget_id: wid,
            pinned,
            widget_edge_hide,
            rect,
            win,
        });
    }

    let ts = now_ms();
    for ukey in unit_order {
        let Some(members) = units.remove(&ukey) else {
            continue;
        };
        if members.is_empty() {
            continue;
        }
        let effective_edge_hide =
            cfg.edge_hide_enabled && members.iter().all(|m| m.widget_edge_hide);
        let vis_rects: Vec<(isize, String, RECT)> = members
            .iter()
            .map(|m| (m.key, m.widget_id.clone(), m.rect))
            .collect();
        let primary_hwnd = HWND(members[0].key as *mut c_void);
        let scale = window_dpi_scale(primary_hwnd);
        let mon_opt = monitor_rects_for_hwnd(primary_hwnd).map(|(m, _)| m);

        let dock_decision = if effective_edge_hide {
            mon_opt.and_then(|mon| {
                unsafe { detect_group_dock_edge(&vis_rects, mon, scale) }
                    .map(|(edge, fdx, fdy, gbox)| (edge, mon, fdx, fdy, gbox))
            })
        } else {
            None
        };

        if let Some((edge, mon, flush_dx, flush_dy, (fg_l, fg_t, fg_r, fg_b))) = dock_decision {
            let (peek_phys, arc_long_phys) = compute_peek_and_arc_phys(cfg.edge_peek_px, scale);
            let group_id_opt = match &ukey {
                DockUnitKey::Group(gid) if members.len() >= 2 => Some(gid.clone()),
                _ => None,
            };
            let use_group_strip = group_id_opt.is_some();
            let (collapse_dx, collapse_dy) = compute_group_collapse_delta(
                edge,
                (mon.left, mon.top, mon.right, mon.bottom),
                (fg_l, fg_t, fg_r, fg_b),
                peek_phys,
                use_group_strip,
            );

            let expanded_list: Vec<(isize, (i32, i32, i32, i32))> = members
                .iter()
                .map(|m| {
                    (
                        m.key,
                        (
                            m.rect.left + flush_dx,
                            m.rect.top + flush_dy,
                            m.rect.right + flush_dx,
                            m.rect.bottom + flush_dy,
                        ),
                    )
                })
                .collect();

            // 必须在移动/显示前写入折叠状态，避免移动事件覆盖持久化坐标
            if let Ok(mut map) = state_map().lock() {
                for (mk, flushed) in &expanded_list {
                    if let Some(st) = map.get_mut(mk) {
                        st.docked_edge = Some(edge);
                        st.dock_collapsed = true;
                        st.dock_hide_bar = use_group_strip;
                        st.dock_animating = false;
                        st.dock_popped_topmost = false;
                        st.expanded_rect = Some(*flushed);
                        st.last_hover_ms = ts;
                    }
                }
            }

            if let Some(ref gid) = group_id_opt {
                if let Some((sx, sy, sw, sh)) = compute_group_strip_rect(
                    edge,
                    (mon.left, mon.top, mon.right, mon.bottom),
                    (fg_l, fg_t, fg_r, fg_b),
                    peek_phys,
                ) {
                    let accent_rgb = get_widget_accent_rgb(&members[0].widget_id);
                    let any_pinned = members.iter().any(|m| m.pinned);
                    let spec = GroupStripSpec {
                        group_id: gid.clone(),
                        edge,
                        x: sx,
                        y: sy,
                        width: sw,
                        height: sh,
                        peek_phys,
                        arc_long_phys,
                        accent_rgb,
                        pinned: any_pinned,
                    };
                    unsafe {
                        show_or_update_group_dock_strip_on_main_thread(&spec);
                    }
                }
            }

            for (m, (_, flushed)) in members.iter().zip(expanded_list.iter()) {
                crate::vibrancy::set_dock_collapsed_on_main_thread(m.key, true);
                let hwnd = HWND(m.key as *mut c_void);
                unsafe {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND::default(),
                        flushed.0 + collapse_dx,
                        flushed.1 + collapse_dy,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
                let _ = m.win.show();
                unsafe {
                    if m.pinned {
                        let _ = SetWindowPos(
                            hwnd,
                            HWND_BOTTOM,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                }
                let _ = app.emit(
                    "widget:dock-state",
                    DockStatePayload {
                        widget_id: m.widget_id.clone(),
                        edge: Some(edge),
                        collapsed: true,
                        hide_bar: use_group_strip,
                    },
                );
            }
        } else {
            for m in members {
                let _ = m.win.show();
                crate::vibrancy::sync_blur_bounds_for_window_on_main_thread(&m.win);
                let hwnd = HWND(m.key as *mut c_void);
                unsafe {
                    if m.pinned {
                        let _ = SetWindowPos(
                            hwnd,
                            HWND_BOTTOM,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                }
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn finalize_startup_widgets_on_main_thread(app: &AppHandle, visible_widget_ids: Vec<String>) {
    for wid in visible_widget_ids {
        if let Some(win) = app.get_webview_window(&wid) {
            let _ = win.show();
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn evaluate_window_edge_dock(_app: &AppHandle, _widget_id: &str) {}

#[cfg(target_os = "windows")]
unsafe extern "system" fn enum_font_families_proc(
    lpelfe: *const LOGFONTW,
    _lpntme: *const TEXTMETRICW,
    _font_type: u32,
    lparam: LPARAM,
) -> i32 {
    if lpelfe.is_null() || lparam.0 == 0 {
        return 1;
    }
    let lf = &*lpelfe;
    let len = lf
        .lfFaceName
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(lf.lfFaceName.len());
    if len > 0 {
        let name = String::from_utf16_lossy(&lf.lfFaceName[..len]);
        let trimmed = name.trim();
        if !trimmed.is_empty() && !trimmed.starts_with('@') {
            let set = &mut *(lparam.0 as *mut BTreeSet<String>);
            set.insert(trimmed.to_string());
        }
    }
    1
}

/// 枚举当前 Windows 系统已安装的可用字体家族名称
#[cfg(target_os = "windows")]
pub fn enumerate_system_fonts() -> Vec<String> {
    let mut set = BTreeSet::new();
    unsafe {
        let hdc = GetDC(HWND::default());
        if !hdc.0.is_null() {
            let mut lf = LOGFONTW::default();
            lf.lfCharSet = DEFAULT_CHARSET;
            EnumFontFamiliesExW(
                hdc,
                &lf,
                Some(enum_font_families_proc),
                LPARAM(&mut set as *mut BTreeSet<String> as isize),
                0,
            );
            ReleaseDC(HWND::default(), hdc);
        }
    }
    set.into_iter().collect()
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_system_fonts() -> Vec<String> {
    Vec::new()
}

#[cfg(target_os = "windows")]
unsafe fn is_hwnd_owned_by_pid(hwnd: HWND, our_pid: u32) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == our_pid {
        return true;
    }

    let root = GetAncestor(hwnd, GA_ROOT);
    if !root.0.is_null() {
        let mut root_pid: u32 = 0;
        GetWindowThreadProcessId(root, Some(&mut root_pid));
        if root_pid == our_pid {
            return true;
        }
    }

    let root_owner = GetAncestor(hwnd, GA_ROOTOWNER);
    if !root_owner.0.is_null() {
        let mut ro_pid: u32 = 0;
        GetWindowThreadProcessId(root_owner, Some(&mut ro_pid));
        if ro_pid == our_pid {
            return true;
        }
    }

    let mut cur = hwnd;
    for _ in 0..8 {
        match GetParent(cur) {
            Ok(parent) if !parent.0.is_null() && parent != cur => {
                let mut ppid: u32 = 0;
                GetWindowThreadProcessId(parent, Some(&mut ppid));
                if ppid == our_pid {
                    return true;
                }
                cur = parent;
            }
            _ => break,
        }
    }
    false
}

#[cfg(target_os = "windows")]
unsafe fn is_point_in_our_process(pt: POINT, our_pid: u32) -> bool {
    let hit = WindowFromPoint(pt);
    !hit.0.is_null() && is_hwnd_owned_by_pid(hit, our_pid)
}

#[cfg(target_os = "windows")]
unsafe fn is_hwnd_desktop_shell(hwnd: HWND) -> bool {
    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(hwnd, &mut class_buf);
    if len <= 0 {
        return false;
    }
    let name = String::from_utf16_lossy(&class_buf[..len as usize]);
    matches!(
        name.as_str(),
        "Progman" | "WorkerW" | "SHELLDLL_DefView" | "SysListView32"
    )
}

#[cfg(target_os = "windows")]
unsafe fn is_hwnd_desktop_or_taskbar(hwnd: HWND) -> bool {
    let check_class = |h: HWND| -> bool {
        let mut class_buf = [0u16; 64];
        let len = GetClassNameW(h, &mut class_buf);
        if len <= 0 {
            return false;
        }
        let name = String::from_utf16_lossy(&class_buf[..len as usize]);
        matches!(
            name.as_str(),
            "Progman"
                | "WorkerW"
                | "SHELLDLL_DefView"
                | "SysListView32"
                | "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
        )
    };
    if check_class(hwnd) {
        return true;
    }
    let root = GetAncestor(hwnd, GA_ROOT);
    !root.0.is_null() && root != hwnd && check_class(root)
}

#[cfg(target_os = "windows")]
unsafe fn is_foreground_fullscreen_on_monitor(target_mon: RECT, our_pid: u32) -> bool {
    let fg = GetForegroundWindow();
    if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
        return false;
    }
    if is_hwnd_owned_by_pid(fg, our_pid) || is_hwnd_desktop_or_taskbar(fg) {
        return false;
    }

    let quns = SHQueryUserNotificationState();
    let shell_d3d_exclusive = matches!(quns, Ok(s) if s == QUNS_RUNNING_D3D_FULL_SCREEN);
    let shell_fullscreen_state = matches!(
        quns,
        Ok(s) if s == QUNS_BUSY
            || s == QUNS_RUNNING_D3D_FULL_SCREEN
            || s == QUNS_PRESENTATION_MODE
    );

    let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let has_mon_info = !hmon.is_invalid() && GetMonitorInfoW(hmon, &mut mi).as_bool();
    if shell_d3d_exclusive
        && has_mon_info
        && mi.rcMonitor.left == target_mon.left
        && mi.rcMonitor.top == target_mon.top
        && mi.rcMonitor.right == target_mon.right
        && mi.rcMonitor.bottom == target_mon.bottom
    {
        return true;
    }

    let mut rect = RECT::default();
    let got_dwm = DwmGetWindowAttribute(
        fg,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        &mut rect as *mut RECT as *mut c_void,
        std::mem::size_of::<RECT>() as u32,
    )
    .is_ok();
    if !got_dwm && GetWindowRect(fg, &mut rect).is_err() {
        return false;
    }

    let style = GetWindowLongPtrW(fg, GWL_STYLE) as u32;
    let is_normal_maximized = (style & WS_MAXIMIZE.0) != 0
        && ((style & WS_CAPTION.0) == WS_CAPTION.0 || (style & WS_THICKFRAME.0) != 0);

    let has_visible_taskbar = has_mon_info
        && ((mi.rcWork.left - mi.rcMonitor.left).abs() > 4
            || (mi.rcWork.top - mi.rcMonitor.top).abs() > 4
            || (mi.rcMonitor.right - mi.rcWork.right).abs() > 4
            || (mi.rcMonitor.bottom - mi.rcWork.bottom).abs() > 4);

    evaluate_fullscreen_rect(
        (rect.left, rect.top, rect.right, rect.bottom),
        (
            target_mon.left,
            target_mon.top,
            target_mon.right,
            target_mon.bottom,
        ),
        is_normal_maximized,
        has_visible_taskbar,
        shell_fullscreen_state,
    )
}

#[cfg(target_os = "windows")]
unsafe fn is_window_cloaked(hwnd: HWND) -> bool {
    let mut cloaked: u32 = 0;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        &mut cloaked as *mut u32 as *mut c_void,
        std::mem::size_of::<u32>() as u32,
    )
    .is_ok()
        && cloaked != 0
}

#[cfg(target_os = "windows")]
unsafe fn is_hwnd_active_desktop_host(hwnd: HWND) -> bool {
    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(hwnd, &mut class_buf);
    if len <= 0 {
        return false;
    }
    let name = String::from_utf16_lossy(&class_buf[..len as usize]);
    if name == "Progman" {
        return true;
    }
    if name == "WorkerW" {
        return FindWindowExW(
            hwnd,
            HWND::default(),
            w!("SHELLDLL_DefView"),
            PCWSTR::null(),
        )
        .is_ok_and(|h| !h.0.is_null());
    }
    false
}

#[cfg(target_os = "windows")]
unsafe fn has_maximized_window_on_monitor(target_mon: RECT, our_pid: u32) -> bool {
    struct EnumMaxCtx {
        target_mon: RECT,
        our_pid: u32,
        found: bool,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut EnumMaxCtx);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        if is_hwnd_active_desktop_host(hwnd) {
            return BOOL(0);
        }
        if IsIconic(hwnd).as_bool()
            || is_hwnd_owned_by_pid(hwnd, ctx.our_pid)
            || is_hwnd_desktop_or_taskbar(hwnd)
            || is_window_cloaked(hwnd)
        {
            return BOOL(1);
        }
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW.0) != 0 {
            return BOOL(1);
        }
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_invalid() {
            return BOOL(1);
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
            return BOOL(1);
        }
        if mi.rcMonitor.left != ctx.target_mon.left
            || mi.rcMonitor.top != ctx.target_mon.top
            || mi.rcMonitor.right != ctx.target_mon.right
            || mi.rcMonitor.bottom != ctx.target_mon.bottom
        {
            return BOOL(1);
        }

        let is_zoomed = IsZoomed(hwnd).as_bool();
        let mut rect = RECT::default();
        let got_dwm = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut c_void,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok();
        if !got_dwm && GetWindowRect(hwnd, &mut rect).is_err() {
            return BOOL(1);
        }

        if evaluate_maximized_rect(
            (rect.left, rect.top, rect.right, rect.bottom),
            (
                mi.rcWork.left,
                mi.rcWork.top,
                mi.rcWork.right,
                mi.rcWork.bottom,
            ),
            is_zoomed,
        ) {
            ctx.found = true;
            return BOOL(0);
        }
        BOOL(1)
    }

    let mut ctx = EnumMaxCtx {
        target_mon,
        our_pid,
        found: false,
    };
    let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut EnumMaxCtx as isize));
    ctx.found
}

#[cfg(target_os = "windows")]
unsafe fn should_suppress_edge_popout_on_monitor(
    target_mon: RECT,
    mode: EdgeHideSuppressMode,
    our_pid: u32,
) -> bool {
    if mode == EdgeHideSuppressMode::None {
        return false;
    }
    let fg = GetForegroundWindow();
    if !fg.0.is_null() {
        let root = GetAncestor(fg, GA_ROOT);
        if is_hwnd_desktop_shell(fg) || (!root.0.is_null() && is_hwnd_desktop_shell(root)) {
            return false;
        }
    }
    if is_foreground_fullscreen_on_monitor(target_mon, our_pid) {
        return true;
    }
    if mode == EdgeHideSuppressMode::FullscreenOrMaximized {
        return has_maximized_window_on_monitor(target_mon, our_pid);
    }
    false
}

fn evaluate_maximized_rect(
    rect: (i32, i32, i32, i32),
    work: (i32, i32, i32, i32),
    is_zoomed: bool,
) -> bool {
    if is_zoomed {
        return true;
    }
    let (rl, rt, rr, rb) = rect;
    let (wl, wt, wr, wb) = work;
    rl <= wl + 4 && rt <= wt + 4 && rr >= wr - 4 && rb >= wb - 4
}

fn evaluate_fullscreen_rect(
    rect: (i32, i32, i32, i32),
    target_mon: (i32, i32, i32, i32),
    is_normal_maximized: bool,
    has_visible_taskbar: bool,
    shell_fullscreen_state: bool,
) -> bool {
    let (rl, rt, rr, rb) = rect;
    let (ml, mt, mr, mb) = target_mon;
    let covers_target_mon = rl <= ml + 2 && rt <= mt + 2 && rr >= mr - 2 && rb >= mb - 2;
    if !covers_target_mon {
        return false;
    }
    if !is_normal_maximized {
        return true;
    }
    has_visible_taskbar || shell_fullscreen_state
}

#[cfg(target_os = "windows")]
unsafe fn is_point_over_desktop_or_self(pt: POINT, our_pid: u32) -> bool {
    let hit = WindowFromPoint(pt);
    if hit.0.is_null() {
        return true;
    }
    if is_hwnd_owned_by_pid(hit, our_pid) {
        return true;
    }
    if is_hwnd_desktop_shell(hit) {
        return true;
    }
    let root = GetAncestor(hit, GA_ROOT);
    if !root.0.is_null() && is_hwnd_desktop_shell(root) {
        return true;
    }
    false
}

#[cfg(target_os = "windows")]
#[allow(clippy::too_many_arguments)]
unsafe fn is_trigger_point_accessible(
    pt: POINT,
    edge: DockEdge,
    mon: RECT,
    peek_phys: i32,
    g_top: i32,
    g_bottom: i32,
    g_left: i32,
    g_right: i32,
    our_pid: u32,
) -> bool {
    if is_point_over_desktop_or_self(pt, our_pid) {
        return true;
    }
    // 鼠标快速甩到最外边界时，若命中 1px 系统边缘热区代理窗口，额外向露出边条中心探测一次
    let inward = (peek_phys / 2).max(2);
    let probe = match edge {
        DockEdge::Left if pt.x <= mon.left + 2 => Some(POINT {
            x: mon.left + inward,
            y: pt.y.clamp(g_top + 2, (g_bottom - 2).max(g_top + 2)),
        }),
        DockEdge::Right if pt.x >= mon.right - 3 => Some(POINT {
            x: mon.right - 1 - inward,
            y: pt.y.clamp(g_top + 2, (g_bottom - 2).max(g_top + 2)),
        }),
        DockEdge::Top if pt.y <= mon.top + 2 => Some(POINT {
            x: pt.x.clamp(g_left + 2, (g_right - 2).max(g_left + 2)),
            y: mon.top + inward,
        }),
        DockEdge::Bottom if pt.y >= mon.bottom - 3 => Some(POINT {
            x: pt.x.clamp(g_left + 2, (g_right - 2).max(g_left + 2)),
            y: mon.bottom - 1 - inward,
        }),
        _ => None,
    };
    probe
        .map(|p| is_point_over_desktop_or_self(p, our_pid))
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
struct GroupAnimItem {
    key: isize,
    widget_id: String,
    from_xy: (i32, i32),
    to_xy: (i32, i32),
}

#[cfg(target_os = "windows")]
async fn animate_group_positions(
    app: &AppHandle,
    items: Vec<GroupAnimItem>,
    edge: DockEdge,
    to_collapsed: bool,
    promote_topmost: bool,
    group_id: Option<String>,
    strip_spec: Option<GroupStripSpec>,
) {
    if items.is_empty() {
        return;
    }

    let host_win = items
        .iter()
        .find_map(|it| app.get_webview_window(&it.widget_id));

    if !to_collapsed {
        if let Some(ref gid) = group_id {
            if let Some(ref win) = host_win {
                let gid_c = gid.clone();
                let _ = win.run_on_main_thread(move || unsafe {
                    hide_group_dock_strip_on_main_thread(&gid_c);
                });
            }
        }
        if let Ok(mut map) = state_map().lock() {
            for item in &items {
                if let Some(st) = map.get_mut(&item.key) {
                    st.dock_hide_bar = false;
                }
            }
        }
        for item in &items {
            let _ = app.emit(
                "widget:dock-state",
                DockStatePayload {
                    widget_id: item.widget_id.clone(),
                    edge: Some(edge),
                    collapsed: false,
                    hide_bar: false,
                },
            );
        }
        tokio::time::sleep(Duration::from_millis(16)).await;
    }

    if !to_collapsed && promote_topmost {
        let pre_keys: Vec<isize> = items.iter().map(|it| it.key).collect();
        if let Ok(mut map) = state_map().lock() {
            for k in &pre_keys {
                if let Some(st) = map.get_mut(k) {
                    st.dock_popped_topmost = true;
                }
            }
        }
        if let Some(ref win) = host_win {
            let _ = win.run_on_main_thread(move || unsafe {
                for k in pre_keys {
                    crate::vibrancy::set_dock_collapsed_on_main_thread(k, false);
                    promote_hwnd_topmost(HWND(k as *mut c_void));
                }
            });
        }
    } else if !to_collapsed && !promote_topmost {
        let restore_list: Vec<(isize, bool)> = state_map()
            .lock()
            .ok()
            .map(|mut map| {
                items
                    .iter()
                    .filter_map(|it| {
                        let st = map.get_mut(&it.key)?;
                        let was = st.dock_popped_topmost;
                        st.dock_popped_topmost = false;
                        Some((it.key, st.pinned && was))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let all_keys: Vec<(isize, bool)> = items
            .iter()
            .map(|it| {
                let restore = restore_list
                    .iter()
                    .find(|(k, _)| *k == it.key)
                    .map(|(_, p)| *p)
                    .unwrap_or(false);
                (it.key, restore)
            })
            .collect();
        if let Some(ref win) = host_win {
            let _ = win.run_on_main_thread(move || unsafe {
                for (k, was_topmost_pinned) in all_keys {
                    crate::vibrancy::set_dock_collapsed_on_main_thread(k, false);
                    if was_topmost_pinned {
                        restore_hwnd_normal_zorder(HWND(k as *mut c_void), true);
                    }
                }
            });
        }
    }

    const STEPS: i32 = 16;
    for step in 1..=STEPS {
        let t = step as f32 / STEPS as f32;
        let eased = 1.0 - (1.0 - t).powi(3);
        let step_moves: Vec<(isize, i32, i32)> = items
            .iter()
            .map(|it| {
                let nx =
                    it.from_xy.0 + ((it.to_xy.0 - it.from_xy.0) as f32 * eased).round() as i32;
                let ny =
                    it.from_xy.1 + ((it.to_xy.1 - it.from_xy.1) as f32 * eased).round() as i32;
                (it.key, nx, ny)
            })
            .collect();

        if let Some(ref win) = host_win {
            let _ = win.run_on_main_thread(move || unsafe {
                for (k, nx, ny) in step_moves {
                    let _ = SetWindowPos(
                        HWND(k as *mut c_void),
                        HWND::default(),
                        nx,
                        ny,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                    );
                }
            });
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }

    let use_strip = to_collapsed && strip_spec.is_some();
    let ts = now_ms();
    let mut collapse_restore: Vec<(isize, bool)> = Vec::new();
    if let Ok(mut map) = state_map().lock() {
        for it in &items {
            if let Some(st) = map.get_mut(&it.key) {
                st.dock_animating = false;
                st.dock_collapsed = to_collapsed;
                st.dock_hide_bar = use_strip;
                st.last_hover_ms = ts;
                if to_collapsed && st.dock_popped_topmost {
                    st.dock_popped_topmost = false;
                    collapse_restore.push((it.key, st.pinned));
                }
            }
        }
    }

    let collapse_keys: Vec<isize> = if to_collapsed {
        items.iter().map(|it| it.key).collect()
    } else {
        Vec::new()
    };
    let final_moves: Vec<(isize, i32, i32)> = if to_collapsed {
        items.iter().map(|it| (it.key, it.to_xy.0, it.to_xy.1)).collect()
    } else {
        Vec::new()
    };

    if !collapse_restore.is_empty() || !collapse_keys.is_empty() || strip_spec.is_some() {
        if let Some(ref win) = host_win {
            let spec_c = strip_spec.clone();
            let _ = win.run_on_main_thread(move || unsafe {
                for (k, tx, ty) in final_moves {
                    let _ = SetWindowPos(
                        HWND(k as *mut c_void),
                        HWND::default(),
                        tx,
                        ty,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
                for k in collapse_keys {
                    crate::vibrancy::set_dock_collapsed_on_main_thread(k, true);
                }
                for (k, pinned) in collapse_restore {
                    restore_hwnd_normal_zorder(HWND(k as *mut c_void), pinned);
                }
                if let Some(ref spec) = spec_c {
                    show_or_update_group_dock_strip_on_main_thread(spec);
                }
            });
        }
    }

    if to_collapsed {
        for it in items {
            let _ = app.emit(
                "widget:dock-state",
                DockStatePayload {
                    widget_id: it.widget_id,
                    edge: Some(edge),
                    collapsed: true,
                    hide_bar: use_strip,
                },
            );
        }
    }
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum DockUnitKey {
    Group(String),
    Single(isize),
}

#[cfg(target_os = "windows")]
pub fn start_edge_dock_daemon(app: AppHandle) {
    let _ = APP_HANDLE_CELL.set(app.clone());
    tauri::async_runtime::spawn(async move {
        let our_pid = unsafe { GetCurrentProcessId() };
        let mut prev_l_down = false;
        let mut prev_r_down = false;
        let mut mouse_primed = false;
        loop {
            tokio::time::sleep(Duration::from_millis(25)).await;
            let cfg = get_native_interaction_config();

            let (l_raw, r_raw) = unsafe {
                (
                    GetAsyncKeyState(VK_LBUTTON.0 as i32),
                    GetAsyncKeyState(VK_RBUTTON.0 as i32),
                )
            };
            let l_down = (l_raw as u16 & 0x8000) != 0;
            let r_down = (r_raw as u16 & 0x8000) != 0;
            let l_pressed = mouse_primed && (l_raw as u16 & 0x0001) != 0;
            let r_pressed = mouse_primed && (r_raw as u16 & 0x0001) != 0;
            let rising_click =
                mouse_primed && ((l_down && !prev_l_down) || (r_down && !prev_r_down));
            let latched_click = l_pressed || r_pressed;
            prev_l_down = l_down;
            prev_r_down = r_down;
            mouse_primed = true;

            let snapshots: Vec<(isize, EmbedState)> = match state_map().lock() {
                Ok(m) => m.iter().map(|(&k, v)| (k, v.clone())).collect(),
                Err(_) => continue,
            };

            let mut pt = POINT::default();
            if unsafe { GetCursorPos(&mut pt) }.is_err() {
                continue;
            }
            let now = now_ms();

            // 按绑定组聚合：同组视图作为一个整体一起隐藏和弹出
            let mut units: HashMap<DockUnitKey, Vec<(isize, EmbedState)>> = HashMap::new();
            let mut live_group_ids: HashSet<String> = HashSet::new();
            for (k, st) in snapshots {
                let ukey = match st.snap_group_id.clone() {
                    Some(gid) => {
                        live_group_ids.insert(gid.clone());
                        DockUnitKey::Group(gid)
                    }
                    None => DockUnitKey::Single(k),
                };
                units.entry(ukey).or_default().push((k, st));
            }

            let mut desired_group_strips: HashMap<String, GroupStripSpec> = HashMap::new();
            let mut busy_group_ids: HashSet<String> = HashSet::new();
            let mut single_collapse_sync: Vec<(isize, i32, i32)> = Vec::new();

            for (ukey, members) in units {
                if members.iter().any(|(_, st)| st.is_moving_sizing || st.dock_animating) {
                    if let DockUnitKey::Group(ref gid) = ukey {
                        busy_group_ids.insert(gid.clone());
                    }
                    continue;
                }
                let Some(edge) = members.iter().find_map(|(_, st)| st.docked_edge) else {
                    continue;
                };

                let mut active: Vec<(isize, EmbedState, RECT, RECT, f32)> = Vec::new();
                for (key, st) in members {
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
                    active.push((key, st, cur_rect, mon, window_dpi_scale(hwnd)));
                }
                if active.is_empty() {
                    continue;
                }

                let group_id_opt = match &ukey {
                    DockUnitKey::Group(gid) if active.len() >= 2 => Some(gid.clone()),
                    _ => None,
                };
                let mon = active[0].3;
                let scale = active[0].4;
                let (peek_phys, arc_long_phys) = compute_peek_and_arc_phys(cfg.edge_peek_px, scale);
                let effective_edge_hide =
                    cfg.edge_hide_enabled && active.iter().all(|(_, st, _, _, _)| st.widget_edge_hide);
                let any_collapsed = active.iter().any(|(_, st, _, _, _)| st.dock_collapsed);

                if !effective_edge_hide {
                    if any_collapsed {
                        let anim_items: Vec<GroupAnimItem> = active
                            .iter()
                            .filter_map(|(k, st, cur, _, _)| {
                                st.expanded_rect.map(|(ex, ey, _, _)| GroupAnimItem {
                                    key: *k,
                                    widget_id: st.widget_id.clone(),
                                    from_xy: (cur.left, cur.top),
                                    to_xy: (ex, ey),
                                })
                            })
                            .collect();
                        if !anim_items.is_empty() {
                            if let Ok(mut map) = state_map().lock() {
                                for it in &anim_items {
                                    if let Some(entry) = map.get_mut(&it.key) {
                                        entry.dock_animating = true;
                                    }
                                }
                            }
                            let app_c = app.clone();
                            let gid_c = group_id_opt.clone();
                            tauri::async_runtime::spawn(async move {
                                animate_group_positions(
                                    &app_c, anim_items, edge, false, false, gid_c, None,
                                )
                                .await;
                            });
                        }
                    }
                    continue;
                }

                if any_collapsed {
                    let trigger_pad = (6.0 * scale).round() as i32;
                    let mut g_left = i32::MAX;
                    let mut g_top = i32::MAX;
                    let mut g_right = i32::MIN;
                    let mut g_bottom = i32::MIN;
                    for (_, st, cur, _, _) in &active {
                        let (ex, ey, er, eb) = st
                            .expanded_rect
                            .unwrap_or((cur.left, cur.top, cur.right, cur.bottom));
                        g_left = g_left.min(ex);
                        g_top = g_top.min(ey);
                        g_right = g_right.max(er);
                        g_bottom = g_bottom.max(eb);
                    }

                    let any_pinned = active.iter().any(|(_, st, _, _, _)| st.pinned);
                    if let Some(ref gid) = group_id_opt {
                        if let Some((sx, sy, sw, sh)) = compute_group_strip_rect(
                            edge,
                            (mon.left, mon.top, mon.right, mon.bottom),
                            (g_left, g_top, g_right, g_bottom),
                            peek_phys,
                        ) {
                            desired_group_strips.insert(
                                gid.clone(),
                                GroupStripSpec {
                                    group_id: gid.clone(),
                                    edge,
                                    x: sx,
                                    y: sy,
                                    width: sw,
                                    height: sh,
                                    peek_phys,
                                    arc_long_phys,
                                    accent_rgb: active[0].1.accent_rgb,
                                    pinned: any_pinned,
                                },
                            );
                        }
                    }

                    let in_trigger = match edge {
                        DockEdge::Left => {
                            pt.x >= mon.left - 2
                                && pt.x <= mon.left + peek_phys + trigger_pad
                                && pt.y >= g_top - trigger_pad
                                && pt.y <= g_bottom + trigger_pad
                        }
                        DockEdge::Right => {
                            pt.x >= mon.right - peek_phys - trigger_pad
                                && pt.x <= mon.right + 2
                                && pt.y >= g_top - trigger_pad
                                && pt.y <= g_bottom + trigger_pad
                        }
                        DockEdge::Top => {
                            pt.y >= mon.top - 2
                                && pt.y <= mon.top + peek_phys + trigger_pad
                                && pt.x >= g_left - trigger_pad
                                && pt.x <= g_right + trigger_pad
                        }
                        DockEdge::Bottom => {
                            pt.y >= mon.bottom - peek_phys - trigger_pad
                                && pt.y <= mon.bottom + 2
                                && pt.x >= g_left - trigger_pad
                                && pt.x <= g_right + trigger_pad
                        }
                    };

                    let suppress_popout = in_trigger
                        && cfg.edge_hide_suppress_mode != EdgeHideSuppressMode::None
                        && unsafe {
                            should_suppress_edge_popout_on_monitor(
                                mon,
                                cfg.edge_hide_suppress_mode,
                                our_pid,
                            )
                        };
                    let hover_ok = in_trigger
                        && !suppress_popout
                        && (!any_pinned
                            || unsafe {
                                is_trigger_point_accessible(
                                    pt, edge, mon, peek_phys, g_top, g_bottom, g_left, g_right,
                                    our_pid,
                                )
                            });

                    if hover_ok {
                        if let Some(ref gid) = group_id_opt {
                            desired_group_strips.remove(gid);
                        }
                        let anim_items: Vec<GroupAnimItem> = active
                            .iter()
                            .map(|(k, st, cur, _, _)| {
                                let (ex, ey, _, _) = st
                                    .expanded_rect
                                    .unwrap_or((cur.left, cur.top, cur.right, cur.bottom));
                                GroupAnimItem {
                                    key: *k,
                                    widget_id: st.widget_id.clone(),
                                    from_xy: (cur.left, cur.top),
                                    to_xy: (ex, ey),
                                }
                            })
                            .collect();
                        if let Ok(mut map) = state_map().lock() {
                            for it in &anim_items {
                                if let Some(entry) = map.get_mut(&it.key) {
                                    entry.dock_animating = true;
                                }
                            }
                        }
                        let app_c = app.clone();
                        let gid_c = group_id_opt.clone();
                        tauri::async_runtime::spawn(async move {
                            animate_group_positions(
                                &app_c, anim_items, edge, false, true, gid_c, None,
                            )
                            .await;
                        });
                    } else if group_id_opt.is_none() && active.len() == 1 {
                        let (k, st, cur, _, _) = &active[0];
                        let (ex, ey, er, eb) = st
                            .expanded_rect
                            .unwrap_or((cur.left, cur.top, cur.right, cur.bottom));
                        let (cdx, cdy) = compute_group_collapse_delta(
                            edge,
                            (mon.left, mon.top, mon.right, mon.bottom),
                            (ex, ey, er, eb),
                            peek_phys,
                            false,
                        );
                        let target_x = ex + cdx;
                        let target_y = ey + cdy;
                        if (cur.left - target_x).abs() > 1 || (cur.top - target_y).abs() > 1 {
                            single_collapse_sync.push((*k, target_x, target_y));
                        }
                    }
                } else {
                    let margin = (10.0 * scale).round() as i32;
                    let mut g_left = i32::MAX;
                    let mut g_top = i32::MAX;
                    let mut g_right = i32::MIN;
                    let mut g_bottom = i32::MIN;
                    for (_, _, cur, _, _) in &active {
                        g_left = g_left.min(cur.left);
                        g_top = g_top.min(cur.top);
                        g_right = g_right.max(cur.right);
                        g_bottom = g_bottom.max(cur.bottom);
                    }

                    let inside = pt.x >= g_left - margin
                        && pt.x <= g_right + margin
                        && pt.y >= g_top - margin
                        && pt.y <= g_bottom + margin;
                    let any_popup = active.iter().any(|(_, st, _, _, _)| st.popup_open);
                    let latest_hover = active
                        .iter()
                        .map(|(_, st, _, _, _)| st.last_hover_ms)
                        .max()
                        .unwrap_or(0);

                    let elapsed_outside = now.saturating_sub(latest_hover);
                    let outside_click_retract = cfg.edge_hide_on_outside_click
                        && (rising_click || (latched_click && elapsed_outside >= 80))
                        && unsafe { !is_point_in_our_process(pt, our_pid) };

                    if inside || any_popup {
                        if let Ok(mut map) = state_map().lock() {
                            for (k, _, cur, _, _) in &active {
                                if let Some(entry) = map.get_mut(k) {
                                    entry.expanded_rect =
                                        Some((cur.left, cur.top, cur.right, cur.bottom));
                                    entry.last_hover_ms = now;
                                }
                            }
                        }
                    } else if elapsed_outside >= cfg.edge_hide_delay_ms || outside_click_retract {
                        let use_group_strip = group_id_opt.is_some();
                        let (dx, dy) = compute_group_collapse_delta(
                            edge,
                            (mon.left, mon.top, mon.right, mon.bottom),
                            (g_left, g_top, g_right, g_bottom),
                            peek_phys,
                            use_group_strip,
                        );
                        let next_strip_spec = group_id_opt.as_ref().and_then(|gid| {
                            let (sx, sy, sw, sh) = compute_group_strip_rect(
                                edge,
                                (mon.left, mon.top, mon.right, mon.bottom),
                                (g_left, g_top, g_right, g_bottom),
                                peek_phys,
                            )?;
                            Some(GroupStripSpec {
                                group_id: gid.clone(),
                                edge,
                                x: sx,
                                y: sy,
                                width: sw,
                                height: sh,
                                peek_phys,
                                arc_long_phys,
                                accent_rgb: active[0].1.accent_rgb,
                                pinned: active.iter().any(|(_, st, _, _, _)| st.pinned),
                            })
                        });

                        let anim_items: Vec<GroupAnimItem> = active
                            .iter()
                            .map(|(k, st, cur, _, _)| GroupAnimItem {
                                key: *k,
                                widget_id: st.widget_id.clone(),
                                from_xy: (cur.left, cur.top),
                                to_xy: (cur.left + dx, cur.top + dy),
                            })
                            .collect();

                        if let Ok(mut map) = state_map().lock() {
                            for (k, _, cur, _, _) in &active {
                                if let Some(entry) = map.get_mut(k) {
                                    entry.expanded_rect =
                                        Some((cur.left, cur.top, cur.right, cur.bottom));
                                    entry.dock_animating = true;
                                }
                            }
                        }

                        let app_c = app.clone();
                        let gid_c = group_id_opt.clone();
                        tauri::async_runtime::spawn(async move {
                            animate_group_positions(
                                &app_c,
                                anim_items,
                                edge,
                                true,
                                false,
                                gid_c,
                                next_strip_spec,
                            )
                            .await;
                        });
                    }
                }
            }

            // 对账绑定组原生连续竖条：隐藏或销毁孤立竖条，创建或刷新变更竖条
            let mut to_hide: Vec<String> = Vec::new();
            let mut to_destroy: Vec<String> = Vec::new();
            let mut to_upsert: Vec<GroupStripSpec> = Vec::new();

            if let Ok(strip_map) = group_strip_map().lock() {
                for (gid, st) in strip_map.iter() {
                    if !live_group_ids.contains(gid) {
                        to_destroy.push(gid.clone());
                    } else if !busy_group_ids.contains(gid)
                        && !desired_group_strips.contains_key(gid)
                        && st.visible
                    {
                        to_hide.push(gid.clone());
                    }
                }
                for (gid, spec) in &desired_group_strips {
                    let unchanged = strip_map.get(gid).is_some_and(|st| {
                        st.visible && st.last_spec.as_ref() == Some(spec)
                    });
                    if !unchanged {
                        to_upsert.push(spec.clone());
                    }
                }
            }

            if !to_hide.is_empty()
                || !to_destroy.is_empty()
                || !to_upsert.is_empty()
                || !single_collapse_sync.is_empty()
            {
                let _ = app.run_on_main_thread(move || unsafe {
                    for (k, tx, ty) in single_collapse_sync {
                        let _ = SetWindowPos(
                            HWND(k as *mut c_void),
                            HWND::default(),
                            tx,
                            ty,
                            0,
                            0,
                            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                        );
                    }
                    for gid in to_hide {
                        hide_group_dock_strip_on_main_thread(&gid);
                    }
                    for gid in to_destroy {
                        destroy_group_dock_strip_on_main_thread(&gid);
                    }
                    for spec in to_upsert {
                        show_or_update_group_dock_strip_on_main_thread(&spec);
                    }
                });
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn start_edge_dock_daemon(_app: AppHandle) {}

#[cfg(target_os = "windows")]
pub fn get_primary_work_area_logical(scale_fallback: f64) -> Option<(f64, f64, f64, f64)> {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        if hmon.is_invalid() {
            return None;
        }
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut info).as_bool() {
            return None;
        }
        let sf = scale_fallback.max(1.0);
        let work = info.rcWork;
        let w = ((work.right - work.left) as f64) / sf;
        let h = ((work.bottom - work.top) as f64) / sf;
        if w <= 100.0 || h <= 100.0 {
            return None;
        }
        Some((work.left as f64 / sf, work.top as f64 / sf, w, h))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_primary_work_area_logical(_scale_fallback: f64) -> Option<(f64, f64, f64, f64)> {
    None
}

#[cfg(test)]
mod tests {
    use super::{
        compute_group_collapse_delta, compute_group_strip_rect, compute_peek_and_arc_phys,
        evaluate_fullscreen_rect, evaluate_maximized_rect, parse_hex_rgb, render_dock_strip_bgra,
        DockEdge,
    };

    #[test]
    fn detects_borderless_or_f11_fullscreen_on_target_monitor() {
        assert!(evaluate_fullscreen_rect(
            (0, 0, 1920, 1080),
            (0, 0, 1920, 1080),
            false,
            true,
            false
        ));
    }

    #[test]
    fn ignores_normal_maximized_window_with_visible_taskbar() {
        assert!(!evaluate_fullscreen_rect(
            (0, 0, 1920, 1032),
            (0, 0, 1920, 1080),
            true,
            true,
            false
        ));
    }

    #[test]
    fn ignores_normal_maximized_window_when_taskbar_is_auto_hidden() {
        assert!(!evaluate_fullscreen_rect(
            (0, 0, 1920, 1080),
            (0, 0, 1920, 1080),
            true,
            false,
            false
        ));
    }

    #[test]
    fn detects_uwp_or_maximized_fullscreen_covering_visible_taskbar() {
        assert!(evaluate_fullscreen_rect(
            (0, 0, 1920, 1080),
            (0, 0, 1920, 1080),
            true,
            true,
            false
        ));
    }

    #[test]
    fn ignores_fullscreen_on_different_monitor() {
        assert!(!evaluate_fullscreen_rect(
            (0, 0, 1920, 1080),
            (1920, 0, 3840, 1080),
            false,
            true,
            true
        ));
    }

    #[test]
    fn detects_zoomed_window_in_maximized_mode() {
        assert!(evaluate_maximized_rect(
            (0, 0, 1920, 1032),
            (0, 0, 1920, 1032),
            true
        ));
    }

    #[test]
    fn detects_custom_borderless_window_filling_work_area() {
        assert!(evaluate_maximized_rect(
            (0, 0, 1920, 1032),
            (0, 0, 1920, 1032),
            false
        ));
    }

    #[test]
    fn ignores_non_maximized_floating_window() {
        assert!(!evaluate_maximized_rect(
            (120, 80, 1400, 900),
            (0, 0, 1920, 1032),
            false
        ));
    }

    #[test]
    fn group_collapse_delta_right_moves_narrow_and_wide_members_off_edge() {
        let mon = (0, 0, 1920, 1080);
        // 上今日待办 (320px 宽，右对齐) + 下月视图 (780px 宽，右对齐)，垂直绑定有 6px 间隙
        let today = (1600, 100, 1920, 520);
        let month = (1140, 526, 1920, 1020);
        let g_box = (today.0.min(month.0), today.1, 1920, month.3);
        let (dx, dy) = compute_group_collapse_delta(DockEdge::Right, mon, g_box, 6, true);
        assert_eq!(dy, 0);
        assert_eq!(g_box.0 + dx, mon.2);
        assert!(today.0 + dx >= mon.2);
        assert!(month.0 + dx >= mon.2);

        let strip = compute_group_strip_rect(DockEdge::Right, mon, g_box, 6).unwrap();
        assert_eq!(strip, (1914, 100, 6, 920));
    }

    #[test]
    fn group_strip_rect_clamps_to_monitor_for_all_four_edges() {
        let mon = (0, 0, 1920, 1080);
        let box_rect = (-20, 50, 1950, 1100);
        assert_eq!(
            compute_group_strip_rect(DockEdge::Left, mon, box_rect, 8),
            Some((0, 50, 8, 1030))
        );
        assert_eq!(
            compute_group_strip_rect(DockEdge::Right, mon, box_rect, 8),
            Some((1912, 50, 8, 1030))
        );
        assert_eq!(
            compute_group_strip_rect(DockEdge::Top, mon, box_rect, 8),
            Some((0, 0, 1920, 8))
        );
        assert_eq!(
            compute_group_strip_rect(DockEdge::Bottom, mon, box_rect, 8),
            Some((0, 1072, 1920, 8))
        );
    }

    #[test]
    fn render_dock_strip_bgra_rounds_only_inner_corners() {
        let w = 6;
        let h = 100;
        let buf = render_dock_strip_bgra(w, h, DockEdge::Right, 6, 11, (244, 194, 215));
        let alpha_at = |x: i32, y: i32| -> u8 { buf[((y * w + x) * 4 + 3) as usize] };

        // 右贴边：左上 (0,0) 与左下 (0,99) 在椭圆外应为透明
        assert_eq!(alpha_at(0, 0), 0);
        assert_eq!(alpha_at(0, h - 1), 0);
        // 外侧边缘 (w-1, 0) 与 (w-1, h-1) 以及中段应为不透明露边 (~117 = round(0.46 * 255))
        assert_eq!(alpha_at(w - 1, 0), 117);
        assert_eq!(alpha_at(w - 1, h - 1), 117);
        assert_eq!(alpha_at(0, h / 2), 117);
        assert_eq!(alpha_at(w - 1, h / 2), 117);
    }

    #[test]
    fn parse_hex_rgb_handles_3_and_6_digit_and_invalid() {
        assert_eq!(parse_hex_rgb("#7DD3FC"), (125, 211, 252));
        assert_eq!(parse_hex_rgb("#abc"), (170, 187, 204));
        assert_eq!(parse_hex_rgb("invalid"), (244, 194, 215));
    }

    #[test]
    fn peek_width_zero_produces_no_strip_and_full_offscreen_collapse() {
        assert_eq!(compute_peek_and_arc_phys(0, 1.25), (0, 0));
        assert_eq!(compute_peek_and_arc_phys(20, 1.0), (15, 27));
        let mon = (0, 0, 1920, 1080);
        let group = (1140, 100, 1920, 1020);
        assert_eq!(compute_group_strip_rect(DockEdge::Right, mon, group, 0), None);
        let (dx, dy) = compute_group_collapse_delta(DockEdge::Right, mon, group, 0, false);
        assert_eq!(dy, 0);
        assert_eq!(group.0 + dx, mon.2);
    }

    #[test]
    fn popover_hwnd_registry_dedupes_and_unregisters() {
        let k1: isize = 0x1234_5678;
        let k2: isize = 0x2345_6789;
        super::unregister_popover_hwnd(k1);
        super::unregister_popover_hwnd(k2);
        super::register_popover_hwnd(0);
        super::register_popover_hwnd(k1);
        super::register_popover_hwnd(k1);
        super::register_popover_hwnd(k2);
        {
            let guard = super::popover_hwnds_lock().lock().unwrap();
            assert_eq!(guard.iter().filter(|&&k| k == k1).count(), 1);
            assert_eq!(guard.iter().filter(|&&k| k == k2).count(), 1);
            assert!(!guard.contains(&0));
        }
        super::unregister_popover_hwnd(k1);
        {
            let guard = super::popover_hwnds_lock().lock().unwrap();
            assert!(!guard.contains(&k1));
            assert!(guard.contains(&k2));
        }
        super::unregister_popover_hwnd(k2);
    }
}
