use crate::snapshot_store::SnapshotStoreState;
use crate::window_manager::{
    push_reminder_alerts, NotificationConfig, ReminderAlertPayload, WindowManagerState,
};
use chrono::{DateTime, Datelike, Duration, Local, TimeZone, Timelike, Utc};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};
#[cfg(not(target_os = "windows"))]
use tauri_plugin_notification::NotificationExt;

#[cfg(target_os = "windows")]
mod win_toast {
    use std::fs;
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::{AppHandle, Manager};
    use windows::core::{HSTRING, Interface, PROPVARIANT, PCWSTR, GUID};
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
    use windows::Win32::Storage::FileSystem::{
        GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_NORMAL,
        FILE_ATTRIBUTE_READONLY, INVALID_FILE_ATTRIBUTES,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_DWORD, REG_OPTION_NON_VOLATILE, REG_SZ,
    };
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, PROPERTYKEY};
    use windows::Win32::UI::Shell::{
        IShellLinkW, SetCurrentProcessExplicitAppUserModelID, ShellLink,
    };

    const APP_AUMID: &str = "Vikunja.DesktopWidget";
    const APP_DISPLAY_NAME: &str = "Vikunja 桌面待办";
    const HIDDEN_SHORTCUT_FILENAME: &str = "Vikunja 桌面待办.lnk";
    const LEGACY_HIDDEN_SHORTCUT_FILENAME: &str = "Vikunja Desktop Widget (Notifications).lnk";
    const PKEY_APPUSERMODEL_FMTID: GUID = GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3);
    const PKEY_APPUSERMODEL_ID: PROPERTYKEY = PROPERTYKEY {
        fmtid: PKEY_APPUSERMODEL_FMTID,
        pid: 5,
    };
    const PKEY_APPUSERMODEL_RELAUNCH_DISPLAY_NAME: PROPERTYKEY = PROPERTYKEY {
        fmtid: PKEY_APPUSERMODEL_FMTID,
        pid: 4,
    };
    const PKEY_APPUSERMODEL_RELAUNCH_ICON: PROPERTYKEY = PROPERTYKEY {
        fmtid: PKEY_APPUSERMODEL_FMTID,
        pid: 3,
    };
    const NOTIFICATION_ICON_ICO: &[u8] = include_bytes!("../icons/icon.ico");

    static REGISTERED: AtomicBool = AtomicBool::new(false);

    fn to_wide_null(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn write_aumid_registry(icon_path: Option<&PathBuf>) -> Result<(), String> {
        let subkey = format!(r"Software\Classes\AppUserModelId\{APP_AUMID}");
        let subkey_w = to_wide_null(&subkey);
        let mut hkey = HKEY::default();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                0,
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            )
        };
        if status.is_err() {
            return Err(format!("写入 AUMID 注册表键失败: {:?}", status));
        }

        let set_sz = |name: &str, val: &str| {
            let name_w = to_wide_null(name);
            let val_w = to_wide_null(val);
            let bytes = unsafe {
                std::slice::from_raw_parts(val_w.as_ptr() as *const u8, val_w.len() * 2)
            };
            unsafe {
                let _ = RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), 0, REG_SZ, Some(bytes));
            }
        };

        set_sz("DisplayName", APP_DISPLAY_NAME);
        if let Some(icon) = icon_path {
            if let Some(icon_str) = icon.to_str() {
                set_sz("IconUri", icon_str);
            }
        }

        let show_name_w = to_wide_null("ShowInSettings");
        let show_val: u32 = 1;
        unsafe {
            let _ = RegSetValueExW(
                hkey,
                PCWSTR(show_name_w.as_ptr()),
                0,
                REG_DWORD,
                Some(&show_val.to_le_bytes()),
            );
            let _ = RegCloseKey(hkey);
        }
        Ok(())
    }

    fn ensure_hidden_shortcut(icon_path: Option<&PathBuf>) -> Result<(), String> {
        let appdata = std::env::var("APPDATA")
            .map_err(|_| "未找到 APPDATA 环境变量".to_string())?;
        let programs_dir = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs");
        fs::create_dir_all(&programs_dir)
            .map_err(|e| format!("创建开始菜单目录失败: {e}"))?;

        let legacy_path = programs_dir.join(LEGACY_HIDDEN_SHORTCUT_FILENAME);
        if legacy_path.exists() {
            let legacy_w = to_wide_null(&legacy_path.to_string_lossy());
            unsafe {
                let _ = SetFileAttributesW(PCWSTR(legacy_w.as_ptr()), FILE_ATTRIBUTE_NORMAL);
            }
            let _ = fs::remove_file(&legacy_path);
        }

        let shortcut_path = programs_dir.join(HIDDEN_SHORTCUT_FILENAME);
        let shortcut_str = shortcut_path.to_string_lossy().to_string();
        let shortcut_w = to_wide_null(&shortcut_str);

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("获取当前程序路径失败: {e}"))?;
        let exe_str = exe_path.to_string_lossy().to_string();
        let exe_w = to_wide_null(&exe_str);
        let icon_str = icon_path
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| exe_str.clone());
        let icon_w = to_wide_null(&icon_str);
        let icon_resource = format!("{icon_str},0");
        let work_dir = exe_path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let work_dir_w = to_wide_null(&work_dir);

        unsafe {
            let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            if hr.is_err() && hr != RPC_E_CHANGED_MODE {
                return Err(format!("COM 初始化失败: {hr:?}"));
            }

            // 覆盖写前清除隐藏/只读属性，避免 IPersistFile::Save 返回 E_ACCESSDENIED
            let existing_attrs = GetFileAttributesW(PCWSTR(shortcut_w.as_ptr()));
            if existing_attrs != INVALID_FILE_ATTRIBUTES
                && (existing_attrs & (FILE_ATTRIBUTE_HIDDEN.0 | FILE_ATTRIBUTE_READONLY.0)) != 0
            {
                let _ = SetFileAttributesW(PCWSTR(shortcut_w.as_ptr()), FILE_ATTRIBUTE_NORMAL);
            }

            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("创建 ShellLink 实例失败: {e}"))?;
            link.SetPath(PCWSTR(exe_w.as_ptr()))
                .map_err(|e| format!("设置快捷方式目标失败: {e}"))?;
            if !work_dir.is_empty() {
                let _ = link.SetWorkingDirectory(PCWSTR(work_dir_w.as_ptr()));
            }
            let _ = link.SetIconLocation(PCWSTR(icon_w.as_ptr()), 0);

            let prop_store: IPropertyStore = link
                .cast()
                .map_err(|e| format!("获取 IPropertyStore 失败: {e}"))?;
            let prop_id = PROPVARIANT::from(APP_AUMID);
            prop_store
                .SetValue(&PKEY_APPUSERMODEL_ID, &prop_id)
                .map_err(|e| format!("写入快捷方式 AUMID 失败: {e}"))?;
            let prop_name = PROPVARIANT::from(APP_DISPLAY_NAME);
            let _ = prop_store.SetValue(&PKEY_APPUSERMODEL_RELAUNCH_DISPLAY_NAME, &prop_name);
            let prop_icon = PROPVARIANT::from(icon_resource.as_str());
            let _ = prop_store.SetValue(&PKEY_APPUSERMODEL_RELAUNCH_ICON, &prop_icon);
            prop_store
                .Commit()
                .map_err(|e| format!("提交快捷方式属性失败: {e}"))?;

            let persist: IPersistFile = link
                .cast()
                .map_err(|e| format!("获取 IPersistFile 失败: {e}"))?;
            persist
                .Save(PCWSTR(shortcut_w.as_ptr()), true)
                .map_err(|e| format!("保存隐藏快捷方式失败: {e}"))?;

            let _ = SetFileAttributesW(PCWSTR(shortcut_w.as_ptr()), FILE_ATTRIBUTE_HIDDEN);
        }

        Ok(())
    }

    pub fn ensure_registered(app: &AppHandle) -> Result<(), String> {
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(APP_AUMID));
        }

        let icon_path = app.path().app_data_dir().ok().map(|dir| {
            let _ = fs::create_dir_all(&dir);
            let path = dir.join("notification-icon.ico");
            let needs_write = fs::metadata(&path)
                .map(|m| m.len() != NOTIFICATION_ICON_ICO.len() as u64)
                .unwrap_or(true);
            if needs_write {
                let _ = fs::write(&path, NOTIFICATION_ICON_ICO);
            }
            path
        });

        write_aumid_registry(icon_path.as_ref())?;
        ensure_hidden_shortcut(icon_path.as_ref())?;
        REGISTERED.store(true, Ordering::SeqCst);
        Ok(())
    }

    pub fn show(app: &AppHandle, title: &str, body: &str, sound_enabled: bool) -> Result<(), String> {
        if !REGISTERED.load(Ordering::SeqCst) {
            ensure_registered(app)?;
        }

        let xml = super::build_toast_xml(title, body, sound_enabled);
        let doc = XmlDocument::new().map_err(|e| format!("创建通知 XML 失败: {e}"))?;
        doc.LoadXml(&HSTRING::from(xml))
            .map_err(|e| format!("解析通知 XML 失败: {e}"))?;
        let toast = ToastNotification::CreateToastNotification(&doc)
            .map_err(|e| format!("创建系统通知对象失败: {e}"))?;
        let notifier =
            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_AUMID))
                .map_err(|e| format!("创建 Windows 通知器失败: {e}"))?;
        notifier
            .Show(&toast)
            .map_err(|e| format!("Windows 系统通知发送失败: {e}"))
    }
}

#[cfg(target_os = "windows")]
pub fn ensure_windows_notification_registration(app: &AppHandle) -> Result<(), String> {
    win_toast::ensure_registered(app)
}

fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn build_toast_xml(title: &str, body: &str, sound_enabled: bool) -> String {
    let title_esc = escape_xml(title);
    let body_esc = escape_xml(body);
    let audio = if sound_enabled {
        ""
    } else {
        r#"<audio silent="true"/>"#
    };
    format!(
        r#"<toast><visual><binding template="ToastGeneric"><text>{title_esc}</text><text>{body_esc}</text></binding></visual>{audio}</toast>"#
    )
}

static SNOOZED_REMINDERS: OnceLock<Mutex<Vec<(i64, ReminderAlertPayload)>>> = OnceLock::new();

fn snooze_queue() -> &'static Mutex<Vec<(i64, ReminderAlertPayload)>> {
    SNOOZED_REMINDERS.get_or_init(|| Mutex::new(Vec::new()))
}

pub fn enqueue_snoozed_reminder(mut alert: ReminderAlertPayload, snooze_minutes: u16) {
    let mins = snooze_minutes.clamp(1, 240) as i64;
    let trigger_ts = Utc::now().timestamp() + mins * 60;
    alert.trigger_label = "稍后提醒".to_string();
    if let Ok(mut queue) = snooze_queue().lock() {
        queue.push((trigger_ts, alert));
    };
}

fn parse_valid_rfc3339(raw: Option<&str>) -> Option<DateTime<Utc>> {
    let s = raw?.trim();
    if s.is_empty() || s.starts_with("0001-") || s.starts_with("0000-") {
        return None;
    }
    let dt = DateTime::parse_from_rfc3339(s).ok()?.with_timezone(&Utc);
    if dt.year() <= 1 {
        return None;
    }
    Some(dt)
}

fn parse_hhmm_minutes(raw: &str) -> Option<u32> {
    let mut parts = raw.trim().split(':');
    let h: u32 = parts.next()?.parse().ok()?;
    let m: u32 = parts.next()?.parse().ok()?;
    if h >= 24 || m >= 60 {
        return None;
    }
    Some(h * 60 + m)
}

pub fn is_date_only_local_time(local_dt: DateTime<Local>) -> bool {
    let h = local_dt.hour();
    let m = local_dt.minute();
    (h == 0 && m == 0) || (h == 23 && m == 59)
}

pub fn format_due_text(due_dt: DateTime<Utc>) -> String {
    let local_due = due_dt.with_timezone(&Local);
    if is_date_only_local_time(local_due) {
        format!("截止 {}", local_due.format("%m-%d"))
    } else {
        format!("截止 {}", local_due.format("%m-%d %H:%M"))
    }
}

pub fn resolve_due_without_reminder_trigger_time(
    due_dt: DateTime<Utc>,
    cfg: &NotificationConfig,
) -> DateTime<Utc> {
    let local_due = due_dt.with_timezone(&Local);
    if !is_date_only_local_time(local_due) {
        return due_dt;
    }
    let mins = parse_hhmm_minutes(&cfg.due_without_reminder_time).unwrap_or(9 * 60);
    let target_h = mins / 60;
    let target_m = mins % 60;
    let date = local_due.date_naive();
    let Some(naive_target) = date.and_hms_opt(target_h, target_m, 0) else {
        return due_dt;
    };
    match Local.from_local_datetime(&naive_target) {
        chrono::LocalResult::Single(dt) => dt.with_timezone(&Utc),
        chrono::LocalResult::Ambiguous(early, _) => early.with_timezone(&Utc),
        chrono::LocalResult::None => due_dt,
    }
}

pub fn is_in_quiet_hours(cfg: &NotificationConfig, local_now: DateTime<Local>) -> bool {
    if !cfg.quiet_hours_enabled {
        return false;
    }
    let Some(start) = parse_hhmm_minutes(&cfg.quiet_hours_start) else {
        return false;
    };
    let Some(end) = parse_hhmm_minutes(&cfg.quiet_hours_end) else {
        return false;
    };
    if start == end {
        return false;
    }
    let now_mins = local_now.hour() * 60 + local_now.minute();
    if start < end {
        now_mins >= start && now_mins < end
    } else {
        now_mins >= start || now_mins < end
    }
}

fn history_file_path(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&dir);
    dir.join("notified_reminders.json")
}

fn load_history(path: &PathBuf) -> HashMap<String, i64> {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<HashMap<String, i64>>(&raw).ok())
        .unwrap_or_default()
}

fn save_history(path: &PathBuf, map: &HashMap<String, i64>) {
    if let Ok(json) = serde_json::to_string(map) {
        let _ = fs::write(path, json);
    }
}

fn resolve_reminder_trigger_time(task: &Value, reminder: &Value) -> Option<DateTime<Utc>> {
    if let Some(abs) = parse_valid_rfc3339(reminder.get("reminder").and_then(|v| v.as_str())) {
        return Some(abs);
    }

    let relative_to = reminder
        .get("relative_to")
        .and_then(|v| v.as_str())
        .unwrap_or("due_date");
    let anchor_field = match relative_to {
        "start_date" => "start_date",
        "end_date" => "end_date",
        _ => "due_date",
    };

    let base_dt = parse_valid_rfc3339(task.get(anchor_field).and_then(|v| v.as_str()))
        .or_else(|| parse_valid_rfc3339(task.get("due_date").and_then(|v| v.as_str())))?;
    let rel_secs = reminder
        .get("relative_period")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    Some(base_dt + Duration::seconds(rel_secs))
}

fn format_relative_label(rel_secs: i64) -> String {
    if rel_secs == 0 {
        return "准时提醒".to_string();
    }
    let abs = rel_secs.abs();
    let prefix = if rel_secs < 0 { "提前" } else { "延后" };
    if abs % 86400 == 0 {
        format!("{prefix} {} 天", abs / 86400)
    } else if abs % 3600 == 0 {
        format!("{prefix} {} 小时", abs / 3600)
    } else if abs % 60 == 0 {
        format!("{prefix} {} 分钟", abs / 60)
    } else {
        format!("{prefix} {abs} 秒")
    }
}

fn deliver_alerts(
    app: &AppHandle,
    cfg: &NotificationConfig,
    alerts: Vec<ReminderAlertPayload>,
) -> Result<(), String> {
    if alerts.is_empty() {
        return Ok(());
    }

    let mode = cfg.delivery_mode.as_str();
    let mut system_err: Option<String> = None;
    if mode == "system" || mode == "both" {
        for a in &alerts {
            let body = if a.due_text.is_empty() {
                format!("[{}]", a.project_title)
            } else {
                format!("[{}] {}", a.project_title, a.due_text)
            };
            #[cfg(target_os = "windows")]
            {
                if let Err(err) =
                    win_toast::show(app, a.title.as_str(), &body, cfg.sound_enabled)
                {
                    if system_err.is_none() {
                        system_err = Some(err);
                    }
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                if let Err(err) = app
                    .notification()
                    .builder()
                    .title(a.title.as_str())
                    .body(body)
                    .show()
                {
                    if system_err.is_none() {
                        system_err = Some(err.to_string());
                    }
                }
            }
        }
    }

    if mode != "system" {
        push_reminder_alerts(app, alerts)?;
    }

    if let Some(err) = system_err {
        return Err(err);
    }

    Ok(())
}

pub fn trigger_test_reminder(app: &AppHandle) -> Result<(), String> {
    let cfg = {
        let wm = app.state::<WindowManagerState>();
        let guard = wm
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.notification_config.clone()
    };

    let now_utc = Utc::now();
    let alert = ReminderAlertPayload {
        alert_key: format!("test:{}", now_utc.timestamp_millis()),
        task_id: 0,
        title: "测试待办提醒".to_string(),
        project_id: 0,
        project_title: "通知测试".to_string(),
        due_text: format!("触发时间 {}", Local::now().format("%H:%M:%S")),
        trigger_label: "测试提醒".to_string(),
        is_test: true,
        fired_at: now_utc.timestamp(),
    };

    deliver_alerts(app, &cfg, vec![alert])
}

pub fn start_reminder_daemon(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let history_path = history_file_path(&app);
        let mut history = load_history(&history_path);
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(10));

        loop {
            ticker.tick().await;

            let cfg = {
                let wm = app.state::<WindowManagerState>();
                let res = wm
                    .layout
                    .lock()
                    .map(|g| g.notification_config.clone())
                    .unwrap_or_default();
                res
            };

            if !cfg.enabled || is_in_quiet_hours(&cfg, Local::now()) {
                continue;
            }

            let now = Utc::now();
            let now_ts = now.timestamp();
            let window_start = now - Duration::minutes(15);

            // 清理 7 天前历史记录
            history.retain(|_, ts| now_ts - *ts < 7 * 86400);

            let mut pending_batch: Vec<ReminderAlertPayload> = Vec::new();

            if let Ok(mut q) = snooze_queue().lock() {
                let mut keep = Vec::with_capacity(q.len());
                for (trig_ts, mut alert) in q.drain(..) {
                    if trig_ts <= now_ts {
                        alert.alert_key = format!("snooze:{}:{}", alert.task_id, now_ts);
                        alert.trigger_label = "稍后提醒".to_string();
                        alert.fired_at = now_ts;
                        pending_batch.push(alert);
                    } else {
                        keep.push((trig_ts, alert));
                    }
                }
                *q = keep;
            }

            let (tasks, projects) = {
                let state = app.state::<SnapshotStoreState>();
                let guard = match state.snapshot.lock() {
                    Ok(g) => g,
                    Err(_) => {
                        if !pending_batch.is_empty() {
                            let _ = deliver_alerts(&app, &cfg, pending_batch);
                        }
                        continue;
                    }
                };
                (guard.tasks.clone(), guard.projects.clone())
            };

            let mut project_names: HashMap<i64, String> = HashMap::new();
            for p in &projects {
                if let (Some(id), Some(title)) = (
                    p.get("id").and_then(|v| v.as_i64()),
                    p.get("title").and_then(|v| v.as_str()),
                ) {
                    project_names.insert(id, title.to_string());
                }
            }

            let mut modified = false;
            for task in &tasks {
                if task.get("done").and_then(|v| v.as_bool()).unwrap_or(false) {
                    continue;
                }
                let task_id = match task.get("id").and_then(|v| v.as_i64()) {
                    Some(id) if id > 0 => id,
                    _ => continue,
                };
                let title = task
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("待办事项");
                let project_id = task
                    .get("project_id")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                let project_label = project_names
                    .get(&project_id)
                    .map(|s| s.as_str())
                    .unwrap_or("Vikunja");

                let due_dt_opt = parse_valid_rfc3339(task.get("due_date").and_then(|v| v.as_str()));
                let due_text = due_dt_opt
                    .map(format_due_text)
                    .unwrap_or_else(|| "即将到期".to_string());

                let reminders = task.get("reminders").and_then(|v| v.as_array());
                let has_explicit = reminders.map(|arr| !arr.is_empty()).unwrap_or(false);

                if let Some(arr) = reminders {
                    for rem in arr {
                        if let Some(trigger_at) = resolve_reminder_trigger_time(task, rem) {
                            if trigger_at >= window_start && trigger_at <= now {
                                let trig_ts = trigger_at.timestamp();
                                let key = format!("{task_id}:{trig_ts}");
                                if !history.contains_key(&key) {
                                    let rel_secs = rem
                                        .get("relative_period")
                                        .and_then(|v| v.as_i64())
                                        .unwrap_or(0);
                                    let trigger_label = if parse_valid_rfc3339(
                                        rem.get("reminder").and_then(|v| v.as_str()),
                                    )
                                    .is_some()
                                    {
                                        "定时提醒".to_string()
                                    } else {
                                        format_relative_label(rel_secs)
                                    };

                                    pending_batch.push(ReminderAlertPayload {
                                        alert_key: key.clone(),
                                        task_id,
                                        title: title.to_string(),
                                        project_id,
                                        project_title: project_label.to_string(),
                                        due_text: due_text.clone(),
                                        trigger_label,
                                        is_test: false,
                                        fired_at: now_ts,
                                    });
                                    history.insert(key, now_ts);
                                    modified = true;
                                }
                            }
                        }
                    }
                }

                if cfg.notify_on_due_without_reminder && !has_explicit {
                    if let Some(due_dt) = due_dt_opt {
                        let trigger_at = resolve_due_without_reminder_trigger_time(due_dt, &cfg);
                        if trigger_at >= window_start && trigger_at <= now {
                            let trig_ts = trigger_at.timestamp();
                            let key = format!("{task_id}:due:{trig_ts}");
                            if !history.contains_key(&key) {
                                pending_batch.push(ReminderAlertPayload {
                                    alert_key: key.clone(),
                                    task_id,
                                    title: title.to_string(),
                                    project_id,
                                    project_title: project_label.to_string(),
                                    due_text: due_text.clone(),
                                    trigger_label: "到期提醒".to_string(),
                                    is_test: false,
                                    fired_at: now_ts,
                                });
                                history.insert(key, now_ts);
                                modified = true;
                            }
                        }
                    }
                }
            }

            if !pending_batch.is_empty() {
                let _ = deliver_alerts(&app, &cfg, pending_batch);
            }

            if modified {
                save_history(&history_path, &history);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        format_due_text, is_in_quiet_hours, resolve_due_without_reminder_trigger_time,
        resolve_reminder_trigger_time,
    };
    use crate::window_manager::NotificationConfig;
    use chrono::{Duration, Local, TimeZone, Utc};
    use serde_json::json;

    fn local_time(h: u32, m: u32) -> chrono::DateTime<Local> {
        Local
            .with_ymd_and_hms(2026, 12, 13, h, m, 0)
            .single()
            .expect("valid local datetime")
    }

    #[test]
    fn test_quiet_hours_disabled() {
        let cfg = NotificationConfig {
            quiet_hours_enabled: false,
            quiet_hours_start: "23:00".to_string(),
            quiet_hours_end: "08:00".to_string(),
            ..Default::default()
        };
        assert!(!is_in_quiet_hours(&cfg, local_time(23, 30)));
        assert!(!is_in_quiet_hours(&cfg, local_time(3, 0)));
    }

    #[test]
    fn test_quiet_hours_overnight_range() {
        let cfg = NotificationConfig {
            quiet_hours_enabled: true,
            quiet_hours_start: "23:00".to_string(),
            quiet_hours_end: "08:00".to_string(),
            ..Default::default()
        };
        assert!(is_in_quiet_hours(&cfg, local_time(23, 0)));
        assert!(is_in_quiet_hours(&cfg, local_time(23, 45)));
        assert!(is_in_quiet_hours(&cfg, local_time(2, 15)));
        assert!(!is_in_quiet_hours(&cfg, local_time(8, 0)));
        assert!(!is_in_quiet_hours(&cfg, local_time(14, 30)));
    }

    #[test]
    fn test_quiet_hours_same_day_range() {
        let cfg = NotificationConfig {
            quiet_hours_enabled: true,
            quiet_hours_start: "12:30".to_string(),
            quiet_hours_end: "14:00".to_string(),
            ..Default::default()
        };
        assert!(is_in_quiet_hours(&cfg, local_time(13, 0)));
        assert!(!is_in_quiet_hours(&cfg, local_time(14, 0)));
        assert!(!is_in_quiet_hours(&cfg, local_time(22, 0)));
    }

    #[test]
    fn test_due_without_reminder_resolves_date_only_and_preserves_explicit_time() {
        let cfg_09 = NotificationConfig {
            due_without_reminder_time: "09:00".to_string(),
            ..Default::default()
        };
        let cfg_1830 = NotificationConfig {
            due_without_reminder_time: "18:30".to_string(),
            ..Default::default()
        };
        let cfg_invalid = NotificationConfig {
            due_without_reminder_time: "".to_string(),
            ..Default::default()
        };

        let due_midnight = local_time(0, 0).with_timezone(&Utc);
        let due_legacy = local_time(23, 59).with_timezone(&Utc);
        let due_explicit = local_time(15, 30).with_timezone(&Utc);

        assert_eq!(
            resolve_due_without_reminder_trigger_time(due_midnight, &cfg_09),
            local_time(9, 0).with_timezone(&Utc)
        );
        assert_eq!(
            resolve_due_without_reminder_trigger_time(due_legacy, &cfg_1830),
            local_time(18, 30).with_timezone(&Utc)
        );
        assert_eq!(
            resolve_due_without_reminder_trigger_time(due_midnight, &cfg_invalid),
            local_time(9, 0).with_timezone(&Utc)
        );
        assert_eq!(
            resolve_due_without_reminder_trigger_time(due_explicit, &cfg_09),
            due_explicit
        );
    }

    #[test]
    fn test_format_due_text_hides_date_only_times() {
        let due_midnight = local_time(0, 0).with_timezone(&Utc);
        let due_legacy = local_time(23, 59).with_timezone(&Utc);
        let due_explicit = local_time(15, 30).with_timezone(&Utc);

        assert_eq!(format_due_text(due_midnight), "截止 12-13");
        assert_eq!(format_due_text(due_legacy), "截止 12-13");
        assert_eq!(format_due_text(due_explicit), "截止 12-13 15:30");
    }

    #[test]
    fn test_explicit_relative_reminder_uses_raw_due_date() {
        let due_midnight = local_time(0, 0).with_timezone(&Utc);
        let task = json!({
            "due_date": due_midnight.to_rfc3339()
        });
        let rem_on_time = json!({
            "reminder": "0001-01-01T00:00:00Z",
            "relative_to": "due_date",
            "relative_period": 0
        });
        let rem_before_1h = json!({
            "reminder": "0001-01-01T00:00:00Z",
            "relative_to": "due_date",
            "relative_period": -3600
        });

        assert_eq!(
            resolve_reminder_trigger_time(&task, &rem_on_time),
            Some(due_midnight)
        );
        assert_eq!(
            resolve_reminder_trigger_time(&task, &rem_before_1h),
            Some(due_midnight - Duration::hours(1))
        );
    }

    #[test]
    fn test_build_toast_xml_escapes_and_handles_silent_audio() {
        use super::build_toast_xml;

        let xml_sound = build_toast_xml("A & B <1>", "Body \"ok\" 'x'", true);
        assert!(xml_sound.contains("<text>A &amp; B &lt;1&gt;</text>"));
        assert!(xml_sound.contains("<text>Body &quot;ok&quot; &apos;x&apos;</text>"));
        assert!(!xml_sound.contains(r#"<audio silent="true"/>"#));

        let xml_silent = build_toast_xml("Title", "Body", false);
        assert!(xml_silent.contains(r#"<audio silent="true"/>"#));
    }
}
