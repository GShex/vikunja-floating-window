use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use windows::core::w;
#[cfg(target_os = "windows")]
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_SZ,
    REG_VALUE_TYPE,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    SystemParametersInfoW, SPI_GETDESKWALLPAPER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DesktopWallpaperPayload {
    pub version: u64,
    pub data_url: Option<String>,
    pub fit_mode: String,
    pub fallback_color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorBoundsPayload {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

pub struct WallpaperCacheState {
    cached: Mutex<(u64, String, Option<DesktopWallpaperPayload>)>,
}

impl Default for WallpaperCacheState {
    fn default() -> Self {
        Self {
            cached: Mutex::new((0, String::new(), None)),
        }
    }
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() {
            input[i + 1] as u32
        } else {
            0
        };
        let b2 = if i + 2 < input.len() {
            input[i + 2] as u32
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if i + 1 < input.len() {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if i + 2 < input.len() {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
        i += 3;
    }
    out
}

fn detect_mime_type(bytes: &[u8], path: &std::path::Path) -> &'static str {
    if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"BM") {
        "image/bmp"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        match path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase()
            .as_str()
        {
            "png" => "image/png",
            "bmp" => "image/bmp",
            "webp" => "image/webp",
            _ => "image/jpeg",
        }
    }
}

#[cfg(target_os = "windows")]
fn read_desktop_reg_str(subkey: windows::core::PCWSTR, value_name: windows::core::PCWSTR) -> Option<String> {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey, 0, KEY_READ, &mut hkey).is_err() {
            return None;
        }
        let mut buf = [0u16; 512];
        let mut byte_len = (buf.len() * 2) as u32;
        let mut val_type = REG_VALUE_TYPE::default();
        let res = RegQueryValueExW(
            hkey,
            value_name,
            None,
            Some(&mut val_type),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut byte_len),
        );
        let _ = RegCloseKey(hkey);
        if res.is_err() || val_type != REG_SZ || byte_len < 2 {
            return None;
        }
        let u16_len = (byte_len as usize) / 2;
        let slice = &buf[..u16_len];
        let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        Some(String::from_utf16_lossy(&slice[..end]))
    }
}

#[cfg(target_os = "windows")]
fn resolve_wallpaper_path_and_style() -> (Option<PathBuf>, String, String) {
    let mut path_buf = [0u16; 520];
    let mut resolved: Option<PathBuf> = None;

    unsafe {
        if SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            path_buf.len() as u32,
            Some(path_buf.as_mut_ptr() as *mut core::ffi::c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
        {
            let end = path_buf.iter().position(|&c| c == 0).unwrap_or(0);
            if end > 0 {
                let candidate = PathBuf::from(String::from_utf16_lossy(&path_buf[..end]));
                if candidate.is_file() {
                    resolved = Some(candidate);
                }
            }
        }
    }

    if resolved.is_none() {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let transcoded = PathBuf::from(appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Themes")
                .join("TranscodedWallpaper");
            if transcoded.is_file() {
                resolved = Some(transcoded);
            }
        }
    }

    let style = read_desktop_reg_str(w!("Control Panel\\Desktop"), w!("WallpaperStyle"))
        .unwrap_or_else(|| "10".to_string());
    let tile = read_desktop_reg_str(w!("Control Panel\\Desktop"), w!("TileWallpaper"))
        .unwrap_or_else(|| "0".to_string());

    let fit_mode = if tile.trim() == "1" {
        "tile".to_string()
    } else {
        match style.trim() {
            "10" => "cover".to_string(),
            "6" => "contain".to_string(),
            "2" => "fill".to_string(),
            _ => "center".to_string(),
        }
    };

    let bg_raw = read_desktop_reg_str(w!("Control Panel\\Colors"), w!("Background"))
        .unwrap_or_else(|| "13 20 16".to_string());
    let parts: Vec<u8> = bg_raw
        .split_whitespace()
        .filter_map(|p| p.parse::<u8>().ok())
        .collect();
    let fallback_color = if parts.len() >= 3 {
        format!("#{:02X}{:02X}{:02X}", parts[0], parts[1], parts[2])
    } else {
        "#0D1410".to_string()
    };

    (resolved, fit_mode, fallback_color)
}

#[cfg(not(target_os = "windows"))]
fn resolve_wallpaper_path_and_style() -> (Option<PathBuf>, String, String) {
    (None, "cover".to_string(), "#0D1410".to_string())
}

fn file_mtime_ms(path: &PathBuf) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn get_wallpaper_version() -> u64 {
    let (path_opt, _, _) = resolve_wallpaper_path_and_style();
    path_opt.map(|p| file_mtime_ms(&p)).unwrap_or(0)
}

#[tauri::command]
pub fn get_desktop_wallpaper(app: AppHandle) -> DesktopWallpaperPayload {
    let (path_opt, fit_mode, fallback_color) = resolve_wallpaper_path_and_style();
    let cache_state = app.state::<WallpaperCacheState>();

    let Some(path) = path_opt else {
        return DesktopWallpaperPayload {
            version: 0,
            data_url: None,
            fit_mode,
            fallback_color,
        };
    };

    let mtime = file_mtime_ms(&path);
    let path_str = path.to_string_lossy().to_string();

    if let Ok(guard) = cache_state.cached.lock() {
        if guard.0 == mtime && guard.1 == path_str {
            if let Some(ref payload) = guard.2 {
                let mut cloned = payload.clone();
                cloned.fit_mode = fit_mode;
                cloned.fallback_color = fallback_color;
                return cloned;
            }
        }
    }

    let data_url = fs::read(&path).ok().map(|bytes| {
        let mime = detect_mime_type(&bytes, &path);
        let b64 = base64_encode(&bytes);
        format!("data:{mime};base64,{b64}")
    });

    let payload = DesktopWallpaperPayload {
        version: mtime,
        data_url,
        fit_mode,
        fallback_color,
    };

    if let Ok(mut guard) = cache_state.cached.lock() {
        *guard = (mtime, path_str, Some(payload.clone()));
    }
    payload
}

#[tauri::command]
pub fn get_monitors_layout(app: AppHandle) -> Vec<MonitorBoundsPayload> {
    let primary_pos = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    match app.available_monitors() {
        Ok(list) => list
            .into_iter()
            .map(|m| {
                let pos = m.position();
                let size = m.size();
                let is_primary = primary_pos
                    .map(|(px, py)| px == pos.x && py == pos.y)
                    .unwrap_or(false);
                MonitorBoundsPayload {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                    scale_factor: m.scale_factor(),
                    is_primary,
                }
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}
