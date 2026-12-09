use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

pub const DEFAULT_HOLIDAY_SUBSCRIPTION_URL: &str =
    "https://registry.npmmirror.com/chinese-days/latest/files/dist/holidays.ics";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HolidayDayEntry {
    pub badge: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HolidaySubscriptionData {
    #[serde(default = "default_sub_url")]
    pub subscription_url: String,
    #[serde(default = "default_auto_update")]
    pub auto_update: bool,
    pub last_updated_at: Option<String>,
    pub source_title: Option<String>,
    #[serde(default)]
    pub covered_years: Vec<i32>,
    #[serde(default)]
    pub days: HashMap<String, HolidayDayEntry>,
}

fn default_sub_url() -> String {
    DEFAULT_HOLIDAY_SUBSCRIPTION_URL.to_string()
}

fn default_auto_update() -> bool {
    true
}

impl Default for HolidaySubscriptionData {
    fn default() -> Self {
        Self {
            subscription_url: default_sub_url(),
            auto_update: true,
            last_updated_at: None,
            source_title: None,
            covered_years: Vec::new(),
            days: HashMap::new(),
        }
    }
}

pub struct HolidayStoreState {
    pub data: Mutex<HolidaySubscriptionData>,
    file_path: PathBuf,
}

impl HolidayStoreState {
    pub fn load_or_init(app: &AppHandle) -> Self {
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let _ = fs::create_dir_all(&dir);
        let file_path = dir.join("holiday_subscription.json");

        let data: HolidaySubscriptionData = fs::read_to_string(&file_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

        Self {
            data: Mutex::new(data),
            file_path,
        }
    }

    pub fn save_to_disk(&self) {
        if let Ok(guard) = self.data.lock() {
            if let Ok(json) = serde_json::to_string(&*guard) {
                let _ = fs::write(&self.file_path, json);
            }
        }
    }
}

#[tauri::command]
pub fn get_holiday_subscription(app: AppHandle) -> HolidaySubscriptionData {
    let state = app.state::<HolidayStoreState>();
    state.data.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn save_holiday_subscription(
    app: AppHandle,
    data: HolidaySubscriptionData,
) -> Result<(), String> {
    let state = app.state::<HolidayStoreState>();
    {
        let mut guard = state
            .data
            .lock()
            .map_err(|_| "Holiday store mutex poisoned".to_string())?;
        *guard = data.clone();
    }
    state.save_to_disk();
    let _ = app.emit("calendar:holiday-updated", &data);
    Ok(())
}
