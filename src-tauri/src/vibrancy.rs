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
    DWMWA_SYSTEMBACKDROP_TYPE, DWM_SYSTEMBACKDROP_TYPE,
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
    AcrylicBlur(u32),
}

static APPLIED_DWM_STATES: OnceLock<Mutex<HashMap<isize, AppliedDwmState>>> = OnceLock::new();

fn applied_map() -> &'static Mutex<HashMap<isize, AppliedDwmState>> {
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

/// 桌面浮窗统一采用 WebView2 真实壁纸对齐 GPU 高斯模糊与亚克力磨砂引擎，
/// 故桌面浮窗保持 DWM 纯净透明合成（`disable_dwm = true`），100% 消除 Win11 DWM 闪烁与拖拽滞后；
/// 仅独立设置窗口启用原生 DWM 亚克力质感。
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
    let prev = applied_map()
        .lock()
        .ok()
        .and_then(|m| m.get(&key).copied())
        .unwrap_or(AppliedDwmState::None);

    let is_settings_window = window.label() == crate::window_manager::SETTINGS_WINDOW_LABEL;

    let desired = if !is_settings_window || matches!(backdrop, BackdropEffect::Transparent) || blur_intensity == 0 {
        AppliedDwmState::None
    } else {
        let (r, g, b) = parse_hex_rgb(tint_color);
        let alpha = ((tint_opacity.min(100) as f32 / 100.0) * 210.0)
            .round()
            .clamp(12.0, 210.0) as u8;
        AppliedDwmState::AcrylicBlur(pack_abgr(r, g, b, alpha))
    };

    if desired == prev {
        return;
    }

    unsafe {
        match desired {
            AppliedDwmState::None => clear_all_dwm_effects(raw_hwnd),
            AppliedDwmState::AcrylicBlur(abgr) => set_accent_policy(raw_hwnd, 4, 2, abgr),
        }
    }

    if let Ok(mut map) = applied_map().lock() {
        map.insert(key, desired);
    }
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
                    let hwnd = HWND(h.0 as *mut c_void);
                    unsafe {
                        clear_all_dwm_effects(hwnd);
                    }
                    if let Ok(mut map) = applied_map().lock() {
                        map.insert(hwnd.0 as isize, AppliedDwmState::None);
                    }
                }
            }
        })
        .map_err(|e| format!("Failed to dispatch clear_for_drag: {e}"))
}

#[cfg(target_os = "windows")]
#[allow(dead_code)]
const _DWM_ATTR_MARKER: DWMWINDOWATTRIBUTE = DWMWA_SYSTEMBACKDROP_TYPE;
