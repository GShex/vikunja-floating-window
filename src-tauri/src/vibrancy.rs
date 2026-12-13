use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
use core::ffi::c_void;
#[cfg(target_os = "windows")]
use windows::core::s;
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{BOOL, HWND};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Dwm::{
    DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMWINDOWATTRIBUTE,
    DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
    DWM_SYSTEMBACKDROP_TYPE,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryA};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Controls::MARGINS;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BackdropEffect {
    #[serde(alias = "translucent")]
    Transparent,
    #[serde(alias = "mica")]
    Acrylic,
}

impl Default for BackdropEffect {
    fn default() -> Self {
        Self::Transparent
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AppliedDwmState {
    None,
    BlurBehind,
    AcrylicBlur(u32),
}

#[derive(Debug, Clone, Copy)]
struct WindowBlurEntry {
    configured: AppliedDwmState,
    applied: AppliedDwmState,
    dragging: bool,
    dock_collapsed: bool,
}

impl Default for WindowBlurEntry {
    fn default() -> Self {
        Self {
            configured: AppliedDwmState::None,
            applied: AppliedDwmState::None,
            dragging: false,
            dock_collapsed: false,
        }
    }
}

static APPLIED_DWM_STATES: OnceLock<Mutex<HashMap<isize, WindowBlurEntry>>> = OnceLock::new();

fn applied_map() -> &'static Mutex<HashMap<isize, WindowBlurEntry>> {
    APPLIED_DWM_STATES.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn parse_hex_rgb(hex: &str) -> (u8, u8, u8) {
    let cleaned = hex.trim().trim_start_matches('#');
    if cleaned.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&cleaned[0..2], 16),
            u8::from_str_radix(&cleaned[2..4], 16),
            u8::from_str_radix(&cleaned[4..6], 16),
        ) {
            return (r, g, b);
        }
    } else if cleaned.len() == 3 {
        let chars: Vec<char> = cleaned.chars().collect();
        let expand = |c: char| -> u8 {
            let s = format!("{c}{c}");
            u8::from_str_radix(&s, 16).unwrap_or(20)
        };
        return (expand(chars[0]), expand(chars[1]), expand(chars[2]));
    }
    (13, 20, 16)
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct AccentPolicy {
    accent_state: u32,
    accent_flags: u32,
    gradient_color: u32,
    animation_id: u32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WindowCompositionAttribData {
    attrib: u32,
    pv_data: *mut c_void,
    cb_data: usize,
}

#[cfg(target_os = "windows")]
type SetWindowCompositionAttributeFn =
    unsafe extern "system" fn(HWND, *mut WindowCompositionAttribData) -> BOOL;

#[cfg(target_os = "windows")]
fn get_swca() -> Option<SetWindowCompositionAttributeFn> {
    static FN_CELL: OnceLock<Option<SetWindowCompositionAttributeFn>> = OnceLock::new();
    *FN_CELL.get_or_init(|| unsafe {
        let module = LoadLibraryA(s!("user32.dll")).ok()?;
        let proc = GetProcAddress(module, s!("SetWindowCompositionAttribute"))?;
        Some(std::mem::transmute::<_, SetWindowCompositionAttributeFn>(proc))
    })
}

#[cfg(target_os = "windows")]
unsafe fn set_accent_policy(hwnd: HWND, state: u32, flags: u32, abgr_color: u32) {
    if let Some(swca) = get_swca() {
        let mut policy = AccentPolicy {
            accent_state: state,
            accent_flags: flags,
            gradient_color: abgr_color,
            animation_id: 0,
        };
        let mut data = WindowCompositionAttribData {
            attrib: 19,
            pv_data: &mut policy as *mut _ as *mut c_void,
            cb_data: std::mem::size_of::<AccentPolicy>(),
        };
        let _ = swca(hwnd, &mut data);
    }
}

#[cfg(target_os = "windows")]
fn pack_abgr(r: u8, g: u8, b: u8, a: u8) -> u32 {
    ((a as u32) << 24) | ((b as u32) << 16) | ((g as u32) << 8) | (r as u32)
}

#[cfg(target_os = "windows")]
unsafe fn clear_all_dwm_effects(hwnd: HWND) {
    set_accent_policy(hwnd, 0, 0, 0);
    let disable_backdrop = DWM_SYSTEMBACKDROP_TYPE(1);
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_SYSTEMBACKDROP_TYPE,
        &disable_backdrop as *const _ as *const c_void,
        4,
    );
    let zero_margins = MARGINS {
        cxLeftWidth: 0,
        cxRightWidth: 0,
        cyTopHeight: 0,
        cyBottomHeight: 0,
    };
    let _ = DwmExtendFrameIntoClientArea(hwnd, &zero_margins);
}

#[cfg(target_os = "windows")]
fn resolve_effective_state(entry: &WindowBlurEntry) -> AppliedDwmState {
    if entry.dock_collapsed {
        return AppliedDwmState::None;
    }
    if entry.dragging {
        return match entry.configured {
            AppliedDwmState::AcrylicBlur(_) => AppliedDwmState::BlurBehind,
            other => other,
        };
    }
    entry.configured
}

#[cfg(target_os = "windows")]
unsafe fn set_corner_preference_raw(hwnd: HWND, rounded: bool) {
    let pref = if rounded {
        DWMWCP_ROUND
    } else {
        DWMWCP_DONOTROUND
    };
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE,
        &pref as *const _ as *const c_void,
        std::mem::size_of_val(&pref) as u32,
    );
}

#[cfg(target_os = "windows")]
unsafe fn apply_dwm_state_raw(hwnd: HWND, state: AppliedDwmState) {
    match state {
        AppliedDwmState::None => {
            clear_all_dwm_effects(hwnd);
            set_corner_preference_raw(hwnd, false);
        }
        AppliedDwmState::BlurBehind => {
            set_corner_preference_raw(hwnd, true);
            set_accent_policy(hwnd, 3, 0, 0);
        }
        AppliedDwmState::AcrylicBlur(abgr) => {
            set_corner_preference_raw(hwnd, true);
            set_accent_policy(hwnd, 4, 2, abgr);
        }
    }
}

#[cfg(target_os = "windows")]
fn sync_window_blur_state(hwnd_key: isize) {
    let target = {
        let Ok(map) = applied_map().lock() else {
            return;
        };
        let Some(entry) = map.get(&hwnd_key) else {
            return;
        };
        let eff = resolve_effective_state(entry);
        if eff == entry.applied {
            return;
        }
        eff
    };

    let hwnd = HWND(hwnd_key as *mut c_void);
    unsafe {
        apply_dwm_state_raw(hwnd, target);
    }

    if let Ok(mut map) = applied_map().lock() {
        if let Some(entry) = map.get_mut(&hwnd_key) {
            entry.applied = target;
        }
    }
}

#[cfg(target_os = "windows")]
pub fn set_drag_mode_on_main_thread(hwnd_key: isize, dragging: bool) {
    if hwnd_key == 0 {
        return;
    }
    if let Ok(mut map) = applied_map().lock() {
        let entry = map.entry(hwnd_key).or_default();
        if entry.dragging == dragging {
            return;
        }
        entry.dragging = dragging;
    }
    sync_window_blur_state(hwnd_key);
}

#[cfg(not(target_os = "windows"))]
pub fn set_drag_mode_on_main_thread(_hwnd_key: isize, _dragging: bool) {}

#[cfg(target_os = "windows")]
pub fn set_dock_collapsed_on_main_thread(hwnd_key: isize, collapsed: bool) {
    if hwnd_key == 0 {
        return;
    }
    if let Ok(mut map) = applied_map().lock() {
        let entry = map.entry(hwnd_key).or_default();
        if entry.dock_collapsed == collapsed {
            return;
        }
        entry.dock_collapsed = collapsed;
    }
    sync_window_blur_state(hwnd_key);
}

#[cfg(not(target_os = "windows"))]
pub fn set_dock_collapsed_on_main_thread(_hwnd_key: isize, _collapsed: bool) {}

#[cfg(target_os = "windows")]
pub fn sync_corner_preference_on_main_thread(hwnd_key: isize) {
    if hwnd_key == 0 {
        return;
    }
    let rounded = applied_map()
        .lock()
        .ok()
        .and_then(|m| m.get(&hwnd_key).map(|e| e.applied != AppliedDwmState::None))
        .unwrap_or(false);
    unsafe {
        set_corner_preference_raw(HWND(hwnd_key as *mut c_void), rounded);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn sync_corner_preference_on_main_thread(_hwnd_key: isize) {}

/// 桌面浮窗启用 Windows 原生 DWM 实时毛玻璃 / 亚克力模糊，
/// 使浮窗背后的任意应用窗口、视频与桌面壁纸均可实时模糊透出。
#[cfg(target_os = "windows")]
pub fn apply_backdrop_on_main_thread(
    window: &WebviewWindow,
    backdrop: BackdropEffect,
    tint_color: &str,
    tint_opacity: u8,
    blur_intensity: u8,
) {
    let raw_hwnd = match window.hwnd() {
        Ok(h) => HWND(h.0 as *mut c_void),
        Err(_) => return,
    };
    let key = raw_hwnd.0 as isize;
    let is_settings_window = window.label() == crate::window_manager::SETTINGS_WINDOW_LABEL;

    let desired = if is_settings_window {
        if matches!(backdrop, BackdropEffect::Transparent) || blur_intensity == 0 {
            AppliedDwmState::None
        } else {
            let (r, g, b) = parse_hex_rgb(tint_color);
            let alpha = ((tint_opacity.min(100) as f32 / 100.0) * 210.0)
                .round()
                .clamp(12.0, 210.0) as u8;
            AppliedDwmState::AcrylicBlur(pack_abgr(r, g, b, alpha))
        }
    } else if blur_intensity == 0 {
        AppliedDwmState::None
    } else if matches!(backdrop, BackdropEffect::Transparent) && blur_intensity <= 50 {
        AppliedDwmState::BlurBehind
    } else {
        // 透明(>50%) 与 亚克力(>0%) 采用 DWM Acrylic 实时模糊；
        // ABGR alpha 固定为 1，实际底色与不透明度由 WebView2 CSS 平滑渲染以避免拖动滑块闪烁
        AppliedDwmState::AcrylicBlur(pack_abgr(0, 0, 0, 1))
    };

    if let Ok(mut map) = applied_map().lock() {
        let entry = map.entry(key).or_default();
        entry.configured = desired;
    }
    sync_window_blur_state(key);
}

#[cfg(not(target_os = "windows"))]
pub fn apply_backdrop_on_main_thread(
    _window: &WebviewWindow,
    _backdrop: BackdropEffect,
    _tint_color: &str,
    _tint_opacity: u8,
    _blur_intensity: u8,
) {
}

pub fn apply_backdrop(
    window: &WebviewWindow,
    backdrop: BackdropEffect,
    tint_color: String,
    tint_opacity: u8,
    blur_intensity: u8,
) -> Result<(), String> {
    let win_clone = window.clone();
    window
        .run_on_main_thread(move || {
            apply_backdrop_on_main_thread(
                &win_clone,
                backdrop,
                &tint_color,
                tint_opacity,
                blur_intensity,
            );
        })
        .map_err(|e| format!("Failed to dispatch apply_backdrop: {e}"))
}

pub fn clear_for_drag(window: &WebviewWindow) -> Result<(), String> {
    let win_clone = window.clone();
    window
        .run_on_main_thread(move || {
            #[cfg(target_os = "windows")]
            {
                if let Ok(h) = win_clone.hwnd() {
                    set_drag_mode_on_main_thread(h.0 as isize, true);
                }
            }
        })
        .map_err(|e| format!("Failed to dispatch clear_for_drag: {e}"))
}

#[cfg(target_os = "windows")]
#[allow(dead_code)]
const _DWM_ATTR_MARKER: DWMWINDOWATTRIBUTE = DWMWA_SYSTEMBACKDROP_TYPE;
