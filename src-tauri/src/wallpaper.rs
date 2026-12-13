use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use windows::core::{w, PCSTR, PCWSTR};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{BOOL, HGLOBAL, HMODULE};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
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
    pub has_image: bool,
    pub width: u32,
    pub height: u32,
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

#[derive(Clone)]
struct CachedWallpaperEntry {
    mtime: u64,
    path: String,
    mime: &'static str,
    bytes: Vec<u8>,
    orig_width: u32,
    orig_height: u32,
}

pub struct WallpaperCacheState {
    cached: Mutex<Option<CachedWallpaperEntry>>,
}

impl Default for WallpaperCacheState {
    fn default() -> Self {
        Self {
            cached: Mutex::new(None),
        }
    }
}

pub fn clear_wallpaper_cache(app: &AppHandle) {
    let cache_state = app.state::<WallpaperCacheState>();
    if let Ok(mut guard) = cache_state.cached.lock() {
        *guard = None;
    };
}

fn detect_mime_type(bytes: &[u8], path: &Path) -> &'static str {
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
mod gdiplus_downscale {
    use super::*;
    use core::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct GdiplusStartupInput {
        gdiplus_version: u32,
        debug_event_callback: usize,
        suppress_background_thread: i32,
        suppress_external_codecs: i32,
    }

    type GdiplusStartupFn =
        unsafe extern "system" fn(*mut usize, *const GdiplusStartupInput, *mut c_void) -> i32;
    type GdiplusShutdownFn = unsafe extern "system" fn(usize);
    type GdipLoadImageFromFileFn =
        unsafe extern "system" fn(*const u16, *mut *mut c_void) -> i32;
    type GdipGetImageDimFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> i32;
    type GdipCreateBitmapFromScan0Fn = unsafe extern "system" fn(
        i32,
        i32,
        i32,
        i32,
        *mut u8,
        *mut *mut c_void,
    ) -> i32;
    type GdipGetImageGraphicsContextFn =
        unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32;
    type GdipSetEnumFn = unsafe extern "system" fn(*mut c_void, i32) -> i32;
    type GdipGraphicsClearFn = unsafe extern "system" fn(*mut c_void, u32) -> i32;
    type GdipDrawImageRectIFn =
        unsafe extern "system" fn(*mut c_void, *mut c_void, i32, i32, i32, i32) -> i32;
    type GdipSaveImageToStreamFn = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        *const Guid,
        *const c_void,
    ) -> i32;
    type GdipDeleteGraphicsFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GdipDisposeImageFn = unsafe extern "system" fn(*mut c_void) -> i32;

    type CreateStreamOnHGlobalFn =
        unsafe extern "system" fn(HGLOBAL, i32, *mut *mut c_void) -> i32;
    type GetHGlobalFromStreamFn =
        unsafe extern "system" fn(*mut c_void, *mut HGLOBAL) -> i32;

    type GlobalSizeFn = unsafe extern "system" fn(HGLOBAL) -> usize;
    type GlobalLockFn = unsafe extern "system" fn(HGLOBAL) -> *const c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(HGLOBAL) -> BOOL;

    const PIXEL_FORMAT_32BPP_ARGB: i32 = 0x0026_200A;
    const INTERPOLATION_MODE_HIGH_QUALITY_BICUBIC: i32 = 7;
    const PIXEL_OFFSET_MODE_HALF: i32 = 4;
    const STREAM_SEEK_CUR: u32 = 1;
    const SMALL_FILE_THRESHOLD_BYTES: u64 = 256 * 1024;

    const CLSID_JPEG_ENCODER: Guid = Guid {
        data1: 0x557C_F401,
        data2: 0x1A04,
        data3: 0x11D3,
        data4: [0x9A, 0x73, 0x00, 0x00, 0xF8, 0x1E, 0xF3, 0x2E],
    };

    unsafe fn proc_addr<T>(module: HMODULE, name: &[u8]) -> Option<T> {
        let addr = GetProcAddress(module, PCSTR(name.as_ptr()))?;
        Some(std::mem::transmute_copy(&addr))
    }

    unsafe fn istream_seek_cur(stream: *mut c_void) -> Option<u64> {
        let vtbl = *(stream as *const *const *const c_void);
        let seek_fn: unsafe extern "system" fn(
            *mut c_void,
            i64,
            u32,
            *mut u64,
        ) -> i32 = std::mem::transmute(*vtbl.add(5));
        let mut new_pos: u64 = 0;
        if seek_fn(stream, 0, STREAM_SEEK_CUR, &mut new_pos) >= 0 {
            Some(new_pos)
        } else {
            None
        }
    }

    unsafe fn istream_release(stream: *mut c_void) {
        let vtbl = *(stream as *const *const *const c_void);
        let release_fn: unsafe extern "system" fn(*mut c_void) -> u32 =
            std::mem::transmute(*vtbl.add(2));
        let _ = release_fn(stream);
    }

    pub fn downscale_wallpaper_gdiplus(
        path: &Path,
        max_dim: u32,
    ) -> Option<(&'static str, Vec<u8>, u32, u32)> {
        unsafe {
            let gdiplus_mod = LoadLibraryW(w!("gdiplus.dll")).ok()?;
            let ole32_mod = LoadLibraryW(w!("ole32.dll")).ok()?;
            let kernel32_mod = LoadLibraryW(w!("kernel32.dll")).ok()?;

            let startup: GdiplusStartupFn = proc_addr(gdiplus_mod, b"GdiplusStartup\0")?;
            let shutdown: GdiplusShutdownFn = proc_addr(gdiplus_mod, b"GdiplusShutdown\0")?;
            let load_from_file: GdipLoadImageFromFileFn =
                proc_addr(gdiplus_mod, b"GdipLoadImageFromFile\0")?;
            let get_width: GdipGetImageDimFn = proc_addr(gdiplus_mod, b"GdipGetImageWidth\0")?;
            let get_height: GdipGetImageDimFn = proc_addr(gdiplus_mod, b"GdipGetImageHeight\0")?;
            let create_bmp: GdipCreateBitmapFromScan0Fn =
                proc_addr(gdiplus_mod, b"GdipCreateBitmapFromScan0\0")?;
            let get_graphics: GdipGetImageGraphicsContextFn =
                proc_addr(gdiplus_mod, b"GdipGetImageGraphicsContext\0")?;
            let set_interp: GdipSetEnumFn =
                proc_addr(gdiplus_mod, b"GdipSetInterpolationMode\0")?;
            let set_pixel_offset: GdipSetEnumFn =
                proc_addr(gdiplus_mod, b"GdipSetPixelOffsetMode\0")?;
            let graphics_clear: GdipGraphicsClearFn =
                proc_addr(gdiplus_mod, b"GdipGraphicsClear\0")?;
            let draw_image_rect: GdipDrawImageRectIFn =
                proc_addr(gdiplus_mod, b"GdipDrawImageRectI\0")?;
            let save_to_stream: GdipSaveImageToStreamFn =
                proc_addr(gdiplus_mod, b"GdipSaveImageToStream\0")?;
            let delete_graphics: GdipDeleteGraphicsFn =
                proc_addr(gdiplus_mod, b"GdipDeleteGraphics\0")?;
            let dispose_image: GdipDisposeImageFn =
                proc_addr(gdiplus_mod, b"GdipDisposeImage\0")?;

            let create_stream: CreateStreamOnHGlobalFn =
                proc_addr(ole32_mod, b"CreateStreamOnHGlobal\0")?;
            let get_hglobal: GetHGlobalFromStreamFn =
                proc_addr(ole32_mod, b"GetHGlobalFromStream\0")?;

            let global_size: GlobalSizeFn = proc_addr(kernel32_mod, b"GlobalSize\0")?;
            let global_lock: GlobalLockFn = proc_addr(kernel32_mod, b"GlobalLock\0")?;
            let global_unlock: GlobalUnlockFn = proc_addr(kernel32_mod, b"GlobalUnlock\0")?;

            let mut token: usize = 0;
            let input = GdiplusStartupInput {
                gdiplus_version: 1,
                debug_event_callback: 0,
                suppress_background_thread: 0,
                suppress_external_codecs: 0,
            };
            if startup(&mut token, &input, null_mut()) != 0 {
                return None;
            }

            let wide_path: Vec<u16> = path
                .as_os_str()
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();

            let mut src_img: *mut c_void = null_mut();
            let mut dst_bmp: *mut c_void = null_mut();
            let mut graphics: *mut c_void = null_mut();
            let mut stream: *mut c_void = null_mut();

            let result = (|| {
                if load_from_file(wide_path.as_ptr(), &mut src_img) != 0 || src_img.is_null() {
                    return None;
                }

                let mut orig_w: u32 = 0;
                let mut orig_h: u32 = 0;
                if get_width(src_img, &mut orig_w) != 0
                    || get_height(src_img, &mut orig_h) != 0
                    || orig_w == 0
                    || orig_h == 0
                {
                    return None;
                }

                if orig_w <= max_dim && orig_h <= max_dim {
                    let file_len = fs::metadata(path).map(|m| m.len()).unwrap_or(u64::MAX);
                    if file_len <= SMALL_FILE_THRESHOLD_BYTES {
                        if let Ok(raw) = fs::read(path) {
                            let mime = detect_mime_type(&raw, path);
                            return Some((mime, raw, orig_w, orig_h));
                        }
                    }
                }

                let (dst_w, dst_h) = if orig_w <= max_dim && orig_h <= max_dim {
                    (orig_w, orig_h)
                } else if orig_w >= orig_h {
                    let nh = ((orig_h as f64) * (max_dim as f64) / (orig_w as f64))
                        .round()
                        .max(1.0) as u32;
                    (max_dim, nh)
                } else {
                    let nw = ((orig_w as f64) * (max_dim as f64) / (orig_h as f64))
                        .round()
                        .max(1.0) as u32;
                    (nw, max_dim)
                };

                if create_bmp(
                    dst_w as i32,
                    dst_h as i32,
                    0,
                    PIXEL_FORMAT_32BPP_ARGB,
                    null_mut(),
                    &mut dst_bmp,
                ) != 0
                    || dst_bmp.is_null()
                {
                    return None;
                }

                if get_graphics(dst_bmp, &mut graphics) != 0 || graphics.is_null() {
                    return None;
                }

                let _ = set_interp(graphics, INTERPOLATION_MODE_HIGH_QUALITY_BICUBIC);
                let _ = set_pixel_offset(graphics, PIXEL_OFFSET_MODE_HALF);
                let _ = graphics_clear(graphics, 0xFF00_0000);
                if draw_image_rect(graphics, src_img, 0, 0, dst_w as i32, dst_h as i32) != 0 {
                    return None;
                }

                if create_stream(HGLOBAL(null_mut()), 1, &mut stream) < 0 || stream.is_null() {
                    return None;
                }

                if save_to_stream(dst_bmp, stream, &CLSID_JPEG_ENCODER, null()) != 0 {
                    return None;
                }

                let written_len = istream_seek_cur(stream)? as usize;
                let mut hmem = HGLOBAL(null_mut());
                if get_hglobal(stream, &mut hmem) < 0 || hmem.is_invalid() {
                    return None;
                }

                let total_cap = global_size(hmem);
                let len = written_len.min(total_cap);
                if len <= 4 {
                    return None;
                }

                let ptr = global_lock(hmem) as *const u8;
                if ptr.is_null() {
                    return None;
                }
                let bytes = std::slice::from_raw_parts(ptr, len).to_vec();
                let _ = global_unlock(hmem);

                Some(("image/jpeg", bytes, orig_w, orig_h))
            })();

            // 严格按照 graphics -> bmp -> src_img -> stream -> GdiplusShutdown 顺序释放资源
            if !graphics.is_null() {
                let _ = delete_graphics(graphics);
            }
            if !dst_bmp.is_null() {
                let _ = dispose_image(dst_bmp);
            }
            if !src_img.is_null() {
                let _ = dispose_image(src_img);
            }
            if !stream.is_null() {
                istream_release(stream);
            }
            shutdown(token);

            result
        }
    }
}

#[cfg(target_os = "windows")]
fn read_desktop_reg_str(subkey: PCWSTR, value_name: PCWSTR) -> Option<String> {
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

fn load_compact_wallpaper(path: &Path) -> Option<(&'static str, Vec<u8>, u32, u32)> {
    #[cfg(target_os = "windows")]
    if let Some(scaled) = gdiplus_downscale::downscale_wallpaper_gdiplus(path, 960) {
        return Some(scaled);
    }

    let raw = fs::read(path).ok()?;
    let mime = detect_mime_type(&raw, path);
    Some((mime, raw, 0, 0))
}

fn ensure_wallpaper_cached(app: &AppHandle) -> (Option<CachedWallpaperEntry>, String, String) {
    let (path_opt, fit_mode, fallback_color) = resolve_wallpaper_path_and_style();
    let Some(path) = path_opt else {
        return (None, fit_mode, fallback_color);
    };

    let cache_state = app.state::<WallpaperCacheState>();
    let mtime = file_mtime_ms(&path);
    let path_str = path.to_string_lossy().to_string();

    if let Ok(guard) = cache_state.cached.lock() {
        if let Some(ref entry) = *guard {
            if entry.mtime == mtime && entry.path == path_str {
                return (Some(entry.clone()), fit_mode, fallback_color);
            }
        }
    }

    let loaded = load_compact_wallpaper(&path).map(|(mime, bytes, orig_width, orig_height)| {
        CachedWallpaperEntry {
            mtime,
            path: path_str,
            mime,
            bytes,
            orig_width,
            orig_height,
        }
    });

    if let Ok(mut guard) = cache_state.cached.lock() {
        *guard = loaded.clone();
    }

    (loaded, fit_mode, fallback_color)
}

#[tauri::command]
pub fn get_wallpaper_version() -> u64 {
    let (path_opt, _, _) = resolve_wallpaper_path_and_style();
    path_opt.map(|p| file_mtime_ms(&p)).unwrap_or(0)
}

#[tauri::command]
pub fn get_desktop_wallpaper(app: AppHandle) -> DesktopWallpaperPayload {
    let (entry_opt, fit_mode, fallback_color) = ensure_wallpaper_cached(&app);
    match entry_opt {
        Some(entry) => DesktopWallpaperPayload {
            version: entry.mtime,
            has_image: true,
            width: entry.orig_width,
            height: entry.orig_height,
            fit_mode,
            fallback_color,
        },
        None => DesktopWallpaperPayload {
            version: 0,
            has_image: false,
            width: 0,
            height: 0,
            fit_mode,
            fallback_color,
        },
    }
}

pub fn handle_wallpaper_protocol(app: &AppHandle) -> tauri::http::Response<Vec<u8>> {
    let (entry_opt, _, _) = ensure_wallpaper_cached(app);
    if let Some(entry) = entry_opt {
        if let Ok(resp) = tauri::http::Response::builder()
            .status(200)
            .header("Content-Type", entry.mime)
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "public, max-age=31536000, immutable")
            .body(entry.bytes)
        {
            return resp;
        }
    }

    tauri::http::Response::builder()
        .status(404)
        .header("Access-Control-Allow-Origin", "*")
        .body(Vec::new())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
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

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::gdiplus_downscale::downscale_wallpaper_gdiplus;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn test_gdiplus_downscale_bmp_to_jpeg() {
        let width: u32 = 1920;
        let height: u32 = 1080;
        let row_bytes = width * 3;
        let pixel_size = row_bytes * height;
        let file_size = 54 + pixel_size;

        let mut bmp = Vec::with_capacity(file_size as usize);
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&file_size.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&54u32.to_le_bytes());
        bmp.extend_from_slice(&40u32.to_le_bytes());
        bmp.extend_from_slice(&(width as i32).to_le_bytes());
        bmp.extend_from_slice(&(height as i32).to_le_bytes());
        bmp.extend_from_slice(&1u16.to_le_bytes());
        bmp.extend_from_slice(&24u16.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&pixel_size.to_le_bytes());
        bmp.extend_from_slice(&2835i32.to_le_bytes());
        bmp.extend_from_slice(&2835i32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());

        for y in 0..height {
            for x in 0..width {
                let b = ((x * 255) / width) as u8;
                let g = ((y * 255) / height) as u8;
                let r = (((x + y) * 127) / (width + height)) as u8;
                bmp.push(b);
                bmp.push(g);
                bmp.push(r);
            }
        }

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp_path = std::env::temp_dir().join(format!("vikunja_wp_test_{stamp}.bmp"));
        fs::write(&tmp_path, &bmp).expect("write test bmp");

        let res = downscale_wallpaper_gdiplus(&tmp_path, 960);
        let _ = fs::remove_file(&tmp_path);

        let (mime, bytes, orig_w, orig_h) = res.expect("gdiplus downscale should succeed");
        assert_eq!(mime, "image/jpeg");
        assert_eq!(orig_w, 1920);
        assert_eq!(orig_h, 1080);
        assert!(bytes.starts_with(&[0xFF, 0xD8, 0xFF]));
        assert!(bytes.ends_with(&[0xFF, 0xD9]));
        assert!(
            bytes.len() < 150_000,
            "expected compact jpeg < 150KB, got {} bytes",
            bytes.len()
        );
    }
}
