use crate::desktop_embed::{
    attach_to_desktop_on_main_thread, configure_popover_window_on_main_thread,
    enumerate_system_fonts, evaluate_window_edge_dock, finalize_startup_widgets_on_main_thread,
    find_snapped_widget_cluster, get_primary_work_area_logical, get_widget_dock_state_snapshot,
    get_window_monitor_work_area_logical, is_foreground_owned_by,
    is_left_button_down_over_our_process, is_widget_busy_for_bounds, native_start_move_drag,
    native_start_resize_drag, raise_popover_topmost_on_main_thread, release_all_dock_topmost,
    set_native_interaction_config, set_pinned_state, set_popover_bounds_atomic_on_main_thread,
    set_widget_accent_color, set_widget_edge_hide, set_widget_edge_hide_only, set_widget_min_size,
    set_widget_popup_open, set_widget_snap_group, set_window_visibility_controlled,
    show_popover_window_on_main_thread, unregister_popover_hwnd, DockStatePayload,
    EdgeHideSuppressMode, NativeInteractionConfig,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

pub const SETTINGS_WINDOW_LABEL: &str = "vikunja-settings";
pub const EDITOR_WINDOW_LABEL: &str = "vikunja-task-editor";
pub const FILTER_WINDOW_LABEL: &str = "vikunja-filter-popover";
pub const REMINDER_WINDOW_LABEL: &str = "vikunja-reminder-popup";

static EDITOR_IDLE_SEQ: AtomicU64 = AtomicU64::new(0);
static EDITOR_OPEN_SEQ: AtomicU64 = AtomicU64::new(0);
static EDITOR_READY_SEQ: AtomicU64 = AtomicU64::new(0);
static EDITOR_LOGICAL_VISIBLE: AtomicBool = AtomicBool::new(false);
static EDITOR_WEBVIEW_MOUNTED: AtomicBool = AtomicBool::new(false);
static FILTER_IDLE_SEQ: AtomicU64 = AtomicU64::new(0);
static FILTER_OPEN_SEQ: AtomicU64 = AtomicU64::new(0);
static FILTER_READY_SEQ: AtomicU64 = AtomicU64::new(0);
static FILTER_LOGICAL_VISIBLE: AtomicBool = AtomicBool::new(false);
static FILTER_WEBVIEW_MOUNTED: AtomicBool = AtomicBool::new(false);
static REMINDER_WINDOW_SEQ: AtomicU64 = AtomicU64::new(0);
const AUX_WINDOW_IDLE_RECLAIM_SECS: u64 = 30;

fn should_release_idle_aux_windows(app: &AppHandle) -> bool {
    app.state::<WindowManagerState>()
        .layout
        .lock()
        .map(|g| g.general_config.release_idle_aux_windows)
        .unwrap_or(false)
}

fn cancel_aux_window_reclaim(seq: &AtomicU64) {
    seq.fetch_add(1, Ordering::SeqCst);
}

fn schedule_aux_window_reclaim_if_enabled(
    app: AppHandle,
    label: &'static str,
    seq: &'static AtomicU64,
) {
    if !should_release_idle_aux_windows(&app) {
        return;
    }
    let token = seq.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(AUX_WINDOW_IDLE_RECLAIM_SECS)).await;
        if seq.load(Ordering::SeqCst) != token || !should_release_idle_aux_windows(&app) {
            return;
        }
        if let Some(win) = app.get_webview_window(label) {
            if !win.is_visible().unwrap_or(false) {
                let _ = win.close();
            }
        }
    });
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ViewMode {
    Month,
    Week,
    Today,
}

impl Default for ViewMode {
    fn default() -> Self {
        Self::Month
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetThemeConfig {
    pub tint_color: String,
    pub tint_opacity: u8,
    pub text_color: String,
    pub text_shadow: bool,
    pub grid_line_opacity: u8,
    pub accent_color: String,
    pub task_bar_opacity: u8,
    #[serde(default = "default_font_scale")]
    pub font_scale: u8,
    #[serde(default)]
    pub blur_intensity: u8,
    #[serde(default = "default_date_font_size")]
    pub date_font_size: u8,
    #[serde(default = "default_task_font_size")]
    pub task_font_size: u8,
    #[serde(default = "default_task_color")]
    pub default_task_color: String,
    #[serde(default = "default_task_color_mode")]
    pub task_color_mode: String,
    #[serde(default = "default_rest_badge_color")]
    pub rest_badge_color: String,
    #[serde(default = "default_work_badge_color")]
    pub work_badge_color: String,
    #[serde(default = "default_task_text_opacity")]
    pub task_text_opacity: u8,
    #[serde(default)]
    pub task_text_color: String,
    #[serde(default)]
    pub calendar_font_family: String,
    #[serde(default)]
    pub task_font_family: String,
}

fn default_task_text_opacity() -> u8 {
    100
}

fn default_font_scale() -> u8 {
    100
}

fn default_date_font_size() -> u8 {
    12
}

fn default_task_font_size() -> u8 {
    11
}

fn default_task_color() -> String {
    "#F4C2D7".to_string()
}

fn default_task_color_mode() -> String {
    "project".to_string()
}

fn default_rest_badge_color() -> String {
    "#F8FAFC".to_string()
}

fn default_work_badge_color() -> String {
    "#FCD34D".to_string()
}

impl Default for WidgetThemeConfig {
    fn default() -> Self {
        Self {
            tint_color: "#0d1410".to_string(),
            tint_opacity: 12,
            text_color: "#FFFFFF".to_string(),
            text_shadow: true,
            grid_line_opacity: 16,
            accent_color: "#F4C2D7".to_string(),
            task_bar_opacity: 78,
            font_scale: 100,
            blur_intensity: 0,
            date_font_size: default_date_font_size(),
            task_font_size: default_task_font_size(),
            default_task_color: default_task_color(),
            task_color_mode: default_task_color_mode(),
            rest_badge_color: default_rest_badge_color(),
            work_badge_color: default_work_badge_color(),
            task_text_opacity: default_task_text_opacity(),
            task_text_color: String::new(),
            calendar_font_family: String::new(),
            task_font_family: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetThemeOverride {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tint_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tint_opacity: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_shadow: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grid_line_opacity: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_bar_opacity: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_scale: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blur_intensity: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_font_size: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_font_size: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_task_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_color_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rest_badge_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_badge_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_text_opacity: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_text_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_font_family: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SelectedProjects {
    All(String), // "ALL"
    Ids(Vec<i64>),
}

impl Default for SelectedProjects {
    fn default() -> Self {
        Self::All("ALL".to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetInstanceConfig {
    pub id: String,
    pub view_mode: ViewMode,
    pub bounds: WindowBounds,
    pub pinned_to_desktop: bool,
    pub selected_project_ids: SelectedProjects,
    pub default_create_project_id: Option<i64>,
    pub show_completed: bool,
    pub show_chinese_calendar: bool,
    #[serde(default = "default_visible")]
    pub show_weather: bool,
    pub use_global_theme: bool,
    #[serde(default)]
    pub custom_theme: Option<WidgetThemeOverride>,
    #[serde(default = "default_visible")]
    pub visible: bool,
    #[serde(default = "default_visible")]
    pub edge_hide_enabled: bool,
    #[serde(default)]
    pub snap_group_id: Option<String>,
    #[serde(default)]
    pub task_bar_height: Option<u8>,
    #[serde(default = "default_visible")]
    pub task_bar_height_auto: bool,
    #[serde(default)]
    pub custom_project_colors: Option<HashMap<String, String>>,
    #[serde(default)]
    pub custom_unified_project_colors: Option<HashMap<String, String>>,
}

fn default_visible() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomThemePreset {
    pub id: String,
    pub name: String,
    pub theme: WidgetThemeConfig,
}

fn default_weather_provider() -> String {
    "tencent".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherConfig {
    #[serde(default = "default_visible")]
    pub enabled: bool,
    #[serde(default = "default_weather_provider")]
    pub provider: String,
    #[serde(default = "default_visible")]
    pub auto_locate: bool,
    #[serde(default)]
    pub station_code: String,
    #[serde(default)]
    pub province_code: String,
    #[serde(default)]
    pub city_name: String,
    #[serde(default)]
    pub province_name: String,
    #[serde(default)]
    pub parent_city_name: String,
    #[serde(default)]
    pub district_short: String,
    #[serde(default)]
    pub latitude: Option<f64>,
    #[serde(default)]
    pub longitude: Option<f64>,
}

impl Default for WeatherConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            provider: default_weather_provider(),
            auto_locate: true,
            station_code: String::new(),
            province_code: String::new(),
            city_name: String::new(),
            province_name: String::new(),
            parent_city_name: String::new(),
            district_short: String::new(),
            latitude: None,
            longitude: None,
        }
    }
}

fn default_editor_width() -> u16 {
    400
}

fn default_editor_height() -> u16 {
    600
}

fn default_edge_peek_width() -> u8 {
    6
}

fn default_edge_hide_delay_ms() -> u16 {
    300
}

fn default_magnetic_snap_threshold() -> u8 {
    14
}

fn default_magnetic_snap_gap() -> u8 {
    6
}

fn default_due_time_str() -> String {
    String::new()
}

fn default_create_trigger_mode() -> String {
    "click_selected".to_string()
}

fn default_week_start_day() -> String {
    "monday".to_string()
}

fn default_project_color_sync_mode() -> String {
    "one_way".to_string()
}

fn default_delivery_mode() -> String {
    "floating_popup".to_string()
}

fn default_popup_position() -> String {
    "bottom_right".to_string()
}

fn default_quiet_hours_start() -> String {
    "23:00".to_string()
}

fn default_due_without_reminder_time() -> String {
    "09:00".to_string()
}

fn normalize_hhmm_or_default(raw: &str, fallback: &str) -> String {
    let mut parts = raw.trim().split(':');
    if let (Some(h_str), Some(m_str), None) = (parts.next(), parts.next(), parts.next()) {
        if let (Ok(h), Ok(m)) = (h_str.parse::<u32>(), m_str.parse::<u32>()) {
            if h < 24 && m < 60 {
                return format!("{h:02}:{m:02}");
            }
        }
    }
    fallback.to_string()
}

fn default_quiet_hours_end() -> String {
    "08:00".to_string()
}

fn default_snooze_minutes() -> u16 {
    10
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationConfig {
    #[serde(default = "default_visible")]
    pub enabled: bool,
    #[serde(default = "default_delivery_mode")]
    pub delivery_mode: String,
    #[serde(default = "default_popup_position")]
    pub popup_position: String,
    #[serde(default)]
    pub auto_dismiss_sec: u16,
    #[serde(default = "default_visible")]
    pub show_dismiss_progress_bar: bool,
    #[serde(default = "default_visible")]
    pub sound_enabled: bool,
    #[serde(default)]
    pub notify_on_due_without_reminder: bool,
    #[serde(default = "default_due_without_reminder_time")]
    pub due_without_reminder_time: String,
    #[serde(default)]
    pub quiet_hours_enabled: bool,
    #[serde(default = "default_quiet_hours_start")]
    pub quiet_hours_start: String,
    #[serde(default = "default_quiet_hours_end")]
    pub quiet_hours_end: String,
    #[serde(default = "default_snooze_minutes")]
    pub default_snooze_minutes: u16,
}

impl Default for NotificationConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            delivery_mode: default_delivery_mode(),
            popup_position: default_popup_position(),
            auto_dismiss_sec: 0,
            show_dismiss_progress_bar: true,
            sound_enabled: true,
            notify_on_due_without_reminder: false,
            due_without_reminder_time: default_due_without_reminder_time(),
            quiet_hours_enabled: false,
            quiet_hours_start: default_quiet_hours_start(),
            quiet_hours_end: default_quiet_hours_end(),
            default_snooze_minutes: default_snooze_minutes(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderAlertPayload {
    pub alert_key: String,
    pub task_id: i64,
    pub title: String,
    pub project_id: i64,
    pub project_title: String,
    pub due_text: String,
    pub trigger_label: String,
    pub is_test: bool,
    pub fired_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneralConfig {
    #[serde(default = "default_visible")]
    pub edge_hide_enabled: bool,
    #[serde(default = "default_edge_peek_width")]
    pub edge_peek_width: u8,
    #[serde(default = "default_edge_hide_delay_ms")]
    pub edge_hide_delay_ms: u16,
    #[serde(default = "default_visible")]
    pub edge_hide_on_outside_click: bool,
    #[serde(default = "default_visible")]
    pub edge_hide_suppress_in_fullscreen: bool,
    #[serde(default)]
    pub edge_hide_suppress_mode: Option<String>,
    #[serde(default = "default_visible")]
    pub magnetic_snap_enabled: bool,
    #[serde(default = "default_magnetic_snap_threshold")]
    pub magnetic_snap_threshold: u8,
    #[serde(default = "default_magnetic_snap_gap")]
    pub magnetic_snap_gap: u8,
    #[serde(default = "default_due_time_str")]
    pub default_due_time: String,
    #[serde(default)]
    pub default_priority: u8,
    #[serde(default = "default_create_trigger_mode")]
    pub create_trigger_mode: String,
    #[serde(default)]
    pub quick_add_open_details: bool,
    #[serde(default = "default_week_start_day")]
    pub week_start_day: String,
    #[serde(default = "default_week_start_day")]
    pub month_week_start_day: String,
    #[serde(default = "default_project_color_sync_mode")]
    pub project_color_sync_mode: String,
    #[serde(default)]
    pub show_common_festivals: bool,
    #[serde(default)]
    pub release_idle_aux_windows: bool,
    #[serde(default = "default_visible")]
    pub auto_check_updates: bool,
}

impl Default for GeneralConfig {
    fn default() -> Self {
        Self {
            edge_hide_enabled: true,
            edge_peek_width: default_edge_peek_width(),
            edge_hide_delay_ms: default_edge_hide_delay_ms(),
            edge_hide_on_outside_click: true,
            edge_hide_suppress_in_fullscreen: true,
            edge_hide_suppress_mode: Some("fullscreen".to_string()),
            magnetic_snap_enabled: true,
            magnetic_snap_threshold: default_magnetic_snap_threshold(),
            magnetic_snap_gap: default_magnetic_snap_gap(),
            default_due_time: default_due_time_str(),
            default_priority: 0,
            create_trigger_mode: default_create_trigger_mode(),
            quick_add_open_details: false,
            week_start_day: default_week_start_day(),
            month_week_start_day: default_week_start_day(),
            project_color_sync_mode: default_project_color_sync_mode(),
            show_common_festivals: false,
            release_idle_aux_windows: false,
            auto_check_updates: true,
        }
    }
}

impl GeneralConfig {
    pub fn effective_edge_hide_suppress_mode(&self) -> EdgeHideSuppressMode {
        match self.edge_hide_suppress_mode.as_deref() {
            Some("none") => EdgeHideSuppressMode::None,
            Some("maximized") => EdgeHideSuppressMode::FullscreenOrMaximized,
            Some("fullscreen") => EdgeHideSuppressMode::FullscreenOnly,
            _ => {
                if self.edge_hide_suppress_in_fullscreen {
                    EdgeHideSuppressMode::FullscreenOnly
                } else {
                    EdgeHideSuppressMode::None
                }
            }
        }
    }

    pub fn to_native_interaction(&self) -> NativeInteractionConfig {
        NativeInteractionConfig {
            edge_hide_enabled: true,
            edge_peek_px: self.edge_peek_width.min(15) as i32,
            edge_hide_delay_ms: self.edge_hide_delay_ms.clamp(100, 30000) as u64,
            edge_hide_on_outside_click: self.edge_hide_on_outside_click,
            edge_hide_suppress_mode: self.effective_edge_hide_suppress_mode(),
            magnetic_snap_enabled: self.magnetic_snap_enabled,
            magnetic_snap_threshold_px: self.magnetic_snap_threshold.clamp(4, 32) as i32,
            magnetic_snap_gap_px: self.magnetic_snap_gap.clamp(0, 20) as i32,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedLayoutState {
    pub global_theme: WidgetThemeConfig,
    pub widgets: Vec<WidgetInstanceConfig>,
    #[serde(default)]
    pub custom_presets: Vec<CustomThemePreset>,
    #[serde(default)]
    pub default_reminder_offsets: Vec<i64>,
    #[serde(default = "default_editor_width")]
    pub editor_width: u16,
    #[serde(default = "default_editor_height")]
    pub editor_height: u16,
    #[serde(default = "default_visible")]
    pub editor_title_wrap: bool,
    #[serde(default)]
    pub weather_config: WeatherConfig,
    #[serde(default)]
    pub general_config: GeneralConfig,
    #[serde(default)]
    pub notification_config: NotificationConfig,
    #[serde(default)]
    pub project_colors: HashMap<String, String>,
    #[serde(default)]
    pub unified_project_colors: HashMap<String, String>,
}

impl Default for PersistedLayoutState {
    fn default() -> Self {
        Self {
            global_theme: WidgetThemeConfig::default(),
            widgets: vec![WidgetInstanceConfig {
                id: "widget-month-default".to_string(),
                view_mode: ViewMode::Month,
                bounds: WindowBounds {
                    x: 80.0,
                    y: 60.0,
                    width: 780.0,
                    height: 560.0,
                },
                pinned_to_desktop: true,
                selected_project_ids: SelectedProjects::All("ALL".to_string()),
                default_create_project_id: None,
                show_completed: true,
                show_chinese_calendar: true,
                show_weather: true,
                use_global_theme: true,
                custom_theme: None,
                visible: true,
                edge_hide_enabled: true,
                snap_group_id: None,
                task_bar_height: None,
                task_bar_height_auto: true,
                custom_project_colors: None,
                custom_unified_project_colors: None,
            }],
            custom_presets: Vec::new(),
            default_reminder_offsets: Vec::new(),
            editor_width: default_editor_width(),
            editor_height: default_editor_height(),
            editor_title_wrap: true,
            weather_config: WeatherConfig::default(),
            general_config: GeneralConfig::default(),
            notification_config: NotificationConfig::default(),
            project_colors: HashMap::new(),
            unified_project_colors: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsContextPayload {
    pub tab: String,
    pub target_widget_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorWindowPayload {
    pub source_widget_id: String,
    pub mode: String,
    pub task: Option<serde_json::Value>,
    pub initial_date_key: Option<String>,
    pub initial_title: Option<String>,
    pub default_project_id: i64,
    pub anchor_right_x: f64,
    pub anchor_left_x: f64,
    pub anchor_y: f64,
    #[serde(default)]
    pub request_id: u64,
}

fn default_popover_kind() -> String {
    "filter".to_string()
}

fn default_popover_align() -> String {
    "right".to_string()
}

static LAST_FILTER_AUTO_HIDDEN: OnceLock<Mutex<Option<(std::time::Instant, String, String)>>> =
    OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterWindowPayload {
    pub source_widget_id: String,
    #[serde(default = "default_popover_kind")]
    pub kind: String,
    #[serde(default = "default_popover_align")]
    pub align: String,
    #[serde(default)]
    pub anchor_left_x: f64,
    pub anchor_right_x: f64,
    pub anchor_bottom_y: f64,
    pub anchor_top_y: f64,
    #[serde(default)]
    pub is_compact_header: bool,
    #[serde(default)]
    pub has_snapped_neighbor: bool,
    #[serde(default)]
    pub anchor_date_iso: Option<String>,
    #[serde(default)]
    pub widget_count: usize,
    #[serde(default)]
    pub request_id: u64,
    #[serde(default)]
    pub bounds_prepared: bool,
}

pub struct WindowManagerState {
    pub layout: Mutex<PersistedLayoutState>,
    pub sync_leader: Mutex<Option<String>>,
    pub settings_context: Mutex<SettingsContextPayload>,
    pub editor_context: Mutex<Option<EditorWindowPayload>>,
    pub filter_context: Mutex<Option<FilterWindowPayload>>,
    pub active_reminders: Mutex<Vec<ReminderAlertPayload>>,
    layout_path: PathBuf,
}

impl WindowManagerState {
    pub fn load_or_init(app: &AppHandle) -> Self {
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let _ = fs::create_dir_all(&dir);
        let layout_path = dir.join("widget_layout.json");

        let mut layout: PersistedLayoutState = fs::read_to_string(&layout_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

        if layout.widgets.is_empty() {
            layout = PersistedLayoutState::default();
        }
        if (layout.editor_width == 368 && layout.editor_height == 510)
            || (layout.editor_width == 388 && layout.editor_height == 620)
        {
            layout.editor_width = default_editor_width();
            layout.editor_height = default_editor_height();
        }
        if layout.general_config.default_due_time == "23:59"
            || layout.general_config.default_due_time == "00:00"
        {
            layout.general_config.default_due_time.clear();
        }
        if layout.general_config.edge_hide_delay_ms == 320 {
            layout.general_config.edge_hide_delay_ms = default_edge_hide_delay_ms();
        }
        set_native_interaction_config(layout.general_config.to_native_interaction());

        Self {
            layout: Mutex::new(layout),
            sync_leader: Mutex::new(None),
            settings_context: Mutex::new(SettingsContextPayload {
                tab: "appearance".to_string(),
                target_widget_id: None,
            }),
            editor_context: Mutex::new(None),
            filter_context: Mutex::new(None),
            active_reminders: Mutex::new(Vec::new()),
            layout_path,
        }
    }

    pub fn save_layout(&self) {
        if let Ok(guard) = self.layout.lock() {
            if let Ok(json) = serde_json::to_string_pretty(&*guard) {
                let _ = fs::write(&self.layout_path, json);
            }
        }
    }

    pub fn effective_theme_for(&self, widget_id: &str) -> WidgetThemeConfig {
        let guard = match self.layout.lock() {
            Ok(g) => g,
            Err(_) => return WidgetThemeConfig::default(),
        };
        let mut theme = guard.global_theme.clone();
        if let Some(widget) = guard.widgets.iter().find(|w| w.id == widget_id) {
            if !widget.use_global_theme {
                if let Some(ov) = &widget.custom_theme {
                    if let Some(ref c) = ov.tint_color {
                        theme.tint_color = c.clone();
                    }
                    if let Some(o) = ov.tint_opacity {
                        theme.tint_opacity = o;
                    }
                    if let Some(ref tc) = ov.text_color {
                        theme.text_color = tc.clone();
                    }
                    if let Some(ts) = ov.text_shadow {
                        theme.text_shadow = ts;
                    }
                    if let Some(gl) = ov.grid_line_opacity {
                        theme.grid_line_opacity = gl;
                    }
                    if let Some(ref ac) = ov.accent_color {
                        theme.accent_color = ac.clone();
                    }
                    if let Some(tbo) = ov.task_bar_opacity {
                        theme.task_bar_opacity = tbo;
                    }
                    if let Some(fs) = ov.font_scale {
                        theme.font_scale = fs;
                    }
                    if let Some(bi) = ov.blur_intensity {
                        theme.blur_intensity = bi;
                    }
                    if let Some(dfs) = ov.date_font_size {
                        theme.date_font_size = dfs;
                    }
                    if let Some(tfs) = ov.task_font_size {
                        theme.task_font_size = tfs;
                    }
                    if let Some(ref dtc) = ov.default_task_color {
                        theme.default_task_color = dtc.clone();
                    }
                    if let Some(ref tcm) = ov.task_color_mode {
                        theme.task_color_mode = if tcm == "unified" {
                            "unified".to_string()
                        } else {
                            "project".to_string()
                        };
                    }
                    if let Some(ref rbc) = ov.rest_badge_color {
                        theme.rest_badge_color = rbc.clone();
                    }
                    if let Some(ref wbc) = ov.work_badge_color {
                        theme.work_badge_color = wbc.clone();
                    }
                    if let Some(tto) = ov.task_text_opacity {
                        theme.task_text_opacity = tto;
                    }
                    if let Some(ref ttc) = ov.task_text_color {
                        theme.task_text_color = ttc.clone();
                    }
                    if let Some(ref cff) = ov.calendar_font_family {
                        theme.calendar_font_family = cff.clone();
                    }
                    if let Some(ref tff) = ov.task_font_family {
                        theme.task_font_family = tff.clone();
                    }
                }
            }
        }
        theme
    }
}

pub fn default_size_for_mode(mode: ViewMode) -> (f64, f64) {
    match mode {
        ViewMode::Month => (780.0, 560.0),
        ViewMode::Week => (780.0, 440.0),
        ViewMode::Today => (320.0, 480.0),
    }
}

pub fn min_size_for_mode(mode: ViewMode) -> (f64, f64) {
    match mode {
        ViewMode::Month => (460.0, 380.0),
        ViewMode::Week => (560.0, 320.0),
        ViewMode::Today => (260.0, 320.0),
    }
}

fn broadcast_layout(app: &AppHandle) {
    let state = app.state::<WindowManagerState>();
    if let Ok(guard) = state.layout.lock() {
        let _ = app.emit("widget:layout-updated", &*guard);
    };
}

pub fn ensure_sync_leader(app: &AppHandle) -> Option<String> {
    let state = app.state::<WindowManagerState>();
    let mut leader_guard = state.sync_leader.lock().ok()?;
    if let Some(ref current) = *leader_guard {
        if app.get_webview_window(current).is_some() {
            return Some(current.clone());
        }
    }
    let next = state
        .layout
        .lock()
        .ok()
        .and_then(|l| {
            l.widgets
                .iter()
                .find(|w| app.get_webview_window(&w.id).is_some())
                .map(|w| w.id.clone())
        })
        .or_else(|| {
            if app.get_webview_window(SETTINGS_WINDOW_LABEL).is_some() {
                Some(SETTINGS_WINDOW_LABEL.to_string())
            } else {
                None
            }
        });
    *leader_guard = next.clone();
    if let Some(ref id) = next {
        let _ = app.emit("vikunja:leader-changed", id);
    }
    next
}

pub fn spawn_widget_window(
    app: &AppHandle,
    config: &WidgetInstanceConfig,
) -> Result<WebviewWindow, String> {
    spawn_widget_window_internal(app, config, true)
}

fn spawn_widget_window_internal(
    app: &AppHandle,
    config: &WidgetInstanceConfig,
    auto_show: bool,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(&config.id) {
        if auto_show {
            let _ = set_window_visibility_controlled(&existing, true);
        }
        return Ok(existing);
    }

    let url_str = format!("index.html?windowLabel={}", config.id);
    let (min_w, min_h) = min_size_for_mode(config.view_mode);
    let init_w = config.bounds.width.max(min_w);
    let init_h = config.bounds.height.max(min_h);

    let builder = WebviewWindowBuilder::new(app, &config.id, WebviewUrl::App(url_str.into()))
        .title(format!("Vikunja Widget ({})", config.id))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .focused(false)
        .visible(false)
        .position(config.bounds.x, config.bounds.y)
        .inner_size(init_w, init_h)
        .min_inner_size(min_w, min_h);

    #[cfg(target_os = "windows")]
    let builder = builder.no_redirection_bitmap(true);

    let window = builder
        .build()
        .map_err(|e| format!("Failed to build widget window {}: {e}", config.id))?;

    let eff_theme = app
        .state::<WindowManagerState>()
        .effective_theme_for(&config.id);
    let init_blur = eff_theme.blur_intensity;
    set_widget_accent_color(&config.id, &eff_theme.accent_color);
    let pinned = config.pinned_to_desktop;
    let widget_edge_hide = config.edge_hide_enabled;
    let snap_group_id = config.snap_group_id.clone();
    let should_show = config.visible;
    let win_for_main = window.clone();
    let app_handle = app.clone();
    let app_for_main = app.clone();
    let widget_id = config.id.clone();
    let wid_for_main = config.id.clone();

    if auto_show {
        let _ = window.run_on_main_thread(move || {
            let _ = attach_to_desktop_on_main_thread(&win_for_main, pinned, widget_edge_hide);
            crate::vibrancy::ensure_window_blur_for_window_on_main_thread(&win_for_main, init_blur);
            set_widget_min_size(&wid_for_main, min_w, min_h);
            set_widget_snap_group(&wid_for_main, snap_group_id.clone());
            if should_show {
                let _ = win_for_main.show();
                let _ = attach_to_desktop_on_main_thread(&win_for_main, pinned, widget_edge_hide);
                crate::vibrancy::sync_blur_bounds_for_window_on_main_thread(&win_for_main);
                set_widget_min_size(&wid_for_main, min_w, min_h);
                set_widget_snap_group(&wid_for_main, snap_group_id);
                evaluate_window_edge_dock(&app_for_main, &wid_for_main);
            }
        });
    }

    // 监听移动与尺寸变更以更新逻辑像素坐标持久化
    let app_for_event = app_handle.clone();
    let id_for_event = widget_id.clone();
    let win_for_event = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            sync_window_bounds(&app_for_event, &win_for_event, &id_for_event);
        }
        WindowEvent::Destroyed => {
            let _ = ensure_sync_leader(&app_for_event);
        }
        _ => {}
    });

    ensure_sync_leader(app);
    Ok(window)
}

fn sync_window_bounds(app: &AppHandle, window: &WebviewWindow, widget_id: &str) {
    if is_widget_busy_for_bounds(widget_id) {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let pos = match window.outer_position() {
        Ok(p) => p.to_logical::<f64>(scale),
        Err(_) => return,
    };
    let size = match window.inner_size() {
        Ok(s) => s.to_logical::<f64>(scale),
        Err(_) => return,
    };
    if size.width < 120.0 || size.height < 120.0 {
        return;
    }

    let state = app.state::<WindowManagerState>();
    let mut changed = false;
    if let Ok(mut guard) = state.layout.lock() {
        if let Some(w) = guard.widgets.iter_mut().find(|item| item.id == widget_id) {
            if (w.bounds.x - pos.x).abs() > 0.5
                || (w.bounds.y - pos.y).abs() > 0.5
                || (w.bounds.width - size.width).abs() > 0.5
                || (w.bounds.height - size.height).abs() > 0.5
            {
                w.bounds = WindowBounds {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                };
                changed = true;
            }
        }
    }
    if changed {
        state.save_layout();
    }
}

pub fn restore_all_widgets(app: &AppHandle) {
    let configs = {
        let state = app.state::<WindowManagerState>();
        let guard = state.layout.lock().ok();
        guard.map(|g| g.widgets.clone()).unwrap_or_default()
    };

    struct StartupInit {
        win: WebviewWindow,
        id: String,
        pinned: bool,
        widget_edge_hide: bool,
        init_blur: u8,
        accent_color: String,
        min_w: f64,
        min_h: f64,
        snap_group_id: Option<String>,
        visible: bool,
    }

    let state = app.state::<WindowManagerState>();
    let mut items: Vec<StartupInit> = Vec::new();
    for cfg in &configs {
        if let Ok(win) = spawn_widget_window_internal(app, cfg, false) {
            let (min_w, min_h) = min_size_for_mode(cfg.view_mode);
            let eff_theme = state.effective_theme_for(&cfg.id);
            items.push(StartupInit {
                win,
                id: cfg.id.clone(),
                pinned: cfg.pinned_to_desktop,
                widget_edge_hide: cfg.edge_hide_enabled,
                init_blur: eff_theme.blur_intensity,
                accent_color: eff_theme.accent_color,
                min_w,
                min_h,
                snap_group_id: cfg.snap_group_id.clone(),
                visible: cfg.visible,
            });
        }
    }

    if !items.is_empty() {
        let app_c = app.clone();
        let _ = app.run_on_main_thread(move || {
            let mut visible_ids: Vec<String> = Vec::new();
            for item in items {
                set_widget_accent_color(&item.id, &item.accent_color);
                let _ = attach_to_desktop_on_main_thread(
                    &item.win,
                    item.pinned,
                    item.widget_edge_hide,
                );
                crate::vibrancy::ensure_window_blur_for_window_on_main_thread(
                    &item.win,
                    item.init_blur,
                );
                set_widget_min_size(&item.id, item.min_w, item.min_h);
                set_widget_snap_group(&item.id, item.snap_group_id);
                if item.visible {
                    visible_ids.push(item.id);
                }
            }
            finalize_startup_widgets_on_main_thread(&app_c, visible_ids);
        });
    }
}

pub fn create_new_widget(app: &AppHandle, view_mode: ViewMode) -> Result<WidgetInstanceConfig, String> {
    let (w, h) = default_size_for_mode(view_mode);
    let prefix = match view_mode {
        ViewMode::Month => "widget-month",
        ViewMode::Week => "widget-week",
        ViewMode::Today => "widget-today",
    };

    let state = app.state::<WindowManagerState>();
    let new_cfg = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout lock poisoned".to_string())?;
        let offset = (guard.widgets.len() as f64) * 28.0;
        let ts = chrono::Utc::now().timestamp_millis() % 100000;
        let id = format!("{prefix}-{ts}");
        let cfg = WidgetInstanceConfig {
            id,
            view_mode,
            bounds: WindowBounds {
                x: 110.0 + offset,
                y: 80.0 + offset,
                width: w,
                height: h,
            },
            pinned_to_desktop: true,
            selected_project_ids: SelectedProjects::All("ALL".to_string()),
            default_create_project_id: None,
            show_completed: true,
            show_chinese_calendar: true,
            show_weather: true,
            use_global_theme: true,
            custom_theme: None,
            visible: true,
            edge_hide_enabled: true,
            snap_group_id: None,
            task_bar_height: None,
            task_bar_height_auto: true,
            custom_project_colors: None,
            custom_unified_project_colors: None,
        };
        guard.widgets.push(cfg.clone());
        cfg
    };

    state.save_layout();
    spawn_widget_window(app, &new_cfg)?;
    broadcast_layout(app);
    Ok(new_cfg)
}

pub fn open_settings_window(
    app: &AppHandle,
    tab: &str,
    target_widget_id: Option<String>,
) -> Result<(), String> {
    release_all_dock_topmost(app);
    let state = app.state::<WindowManagerState>();
    let next_ctx = SettingsContextPayload {
        tab: tab.to_string(),
        target_widget_id,
    };
    if let Ok(mut guard) = state.settings_context.lock() {
        *guard = next_ctx.clone();
    }

    if let Some(existing) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        let _ = existing.show();
        let _ = existing.set_focus();
        let _ = app.emit("settings:switch-tab", &next_ctx);
        return Ok(());
    }

    let title = match tab {
        "auth" => "账号设置",
        "general" => "常规设置",
        "notifications" => "通知设置",
        _ => "外观设置",
    };

    let _win = WebviewWindowBuilder::new(
        app,
        SETTINGS_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(title)
    .decorations(false)
    .transparent(true)
    .background_color(tauri::window::Color(20, 24, 28, 255))
    .shadow(true)
    .skip_taskbar(false)
    .resizable(true)
    .center()
    .inner_size(560.0, 660.0)
    .min_inner_size(460.0, 520.0)
    .build()
    .map_err(|e| format!("Failed to open settings window: {e}"))?;

    ensure_sync_leader(app);
    Ok(())
}

pub fn toggle_all_widgets_visibility(app: &AppHandle, visible: bool) {
    let state = app.state::<WindowManagerState>();
    let ids: Vec<String> = {
        if let Ok(mut guard) = state.layout.lock() {
            for w in &mut guard.widgets {
                w.visible = visible;
            }
            guard.widgets.iter().map(|w| w.id.clone()).collect()
        } else {
            vec![]
        }
    };
    state.save_layout();

    for id in ids {
        if let Some(win) = app.get_webview_window(&id) {
            let _ = set_window_visibility_controlled(&win, visible);
        } else if visible {
            let cfg_opt = state
                .layout
                .lock()
                .ok()
                .and_then(|guard| guard.widgets.iter().find(|w| w.id == id).cloned());
            if let Some(cfg) = cfg_opt {
                let _ = spawn_widget_window(app, &cfg);
            }
        }
    }
    broadcast_layout(app);
}

pub fn set_all_widgets_pinned(app: &AppHandle, pinned: bool) {
    let state = app.state::<WindowManagerState>();
    let updated: Vec<(String, bool)> = {
        let mut res = Vec::new();
        if let Ok(mut guard) = state.layout.lock() {
            for w in &mut guard.widgets {
                w.pinned_to_desktop = pinned;
                res.push((w.id.clone(), w.edge_hide_enabled));
            }
        }
        res
    };
    state.save_layout();

    for (id, eh) in updated {
        if let Some(win) = app.get_webview_window(&id) {
            let _ = set_pinned_state(&win, pinned, eh);
        }
    }
    broadcast_layout(app);
}

pub fn reset_all_widgets_to_center(app: &AppHandle) {
    let state = app.state::<WindowManagerState>();
    let (mut start_x, mut start_y) = (160.0, 90.0);
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let size = monitor.size().to_logical::<f64>(scale);
        start_x = (size.width - 780.0).max(40.0) / 2.0;
        start_y = (size.height - 560.0).max(40.0) / 2.0;
    }

    let updated: Vec<(String, f64, f64, f64, f64, bool, bool)> = {
        let mut res = Vec::new();
        if let Ok(mut guard) = state.layout.lock() {
            for (idx, w) in guard.widgets.iter_mut().enumerate() {
                let offset = (idx as f64) * 32.0;
                w.bounds.x = start_x + offset;
                w.bounds.y = start_y + offset;
                w.visible = true;
                w.snap_group_id = None;
                res.push((
                    w.id.clone(),
                    w.bounds.x,
                    w.bounds.y,
                    w.bounds.width,
                    w.bounds.height,
                    w.pinned_to_desktop,
                    w.edge_hide_enabled,
                ));
            }
        }
        res
    };
    state.save_layout();

    for (id, x, y, w, h, pinned, eh) in updated {
        set_widget_snap_group(&id, None);
        if let Some(win) = app.get_webview_window(&id) {
            let _ = set_window_visibility_controlled(&win, true);
            let _ = win.set_position(Position::Logical(LogicalPosition::new(x, y)));
            let _ = win.set_size(Size::Logical(LogicalSize::new(w, h)));
            let _ = set_pinned_state(&win, pinned, eh);
            evaluate_window_edge_dock(app, &id);
        }
    }
    broadcast_layout(app);
}

pub fn apply_theme_to_all_or_target(app: &AppHandle, target_widget_id: Option<&str>) {
    let state = app.state::<WindowManagerState>();
    let ids: Vec<String> = if let Some(id) = target_widget_id {
        vec![id.to_string()]
    } else {
        state
            .layout
            .lock()
            .ok()
            .map(|g| g.widgets.iter().map(|w| w.id.clone()).collect())
            .unwrap_or_default()
    };

    for id in ids {
        let eff = state.effective_theme_for(&id);
        set_widget_accent_color(&id, &eff.accent_color);
        if let Some(win) = app.get_webview_window(&id) {
            let _ = crate::vibrancy::apply_blur_intensity(&win, eff.blur_intensity);
        }
    }
    broadcast_layout(app);
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
pub fn get_layout_state(app: AppHandle) -> PersistedLayoutState {
    let state = app.state::<WindowManagerState>();
    state
        .layout
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_sync_leader(app: AppHandle) -> Option<String> {
    ensure_sync_leader(&app)
}

fn effective_accent_and_blur(
    global: &WidgetThemeConfig,
    widget: &WidgetInstanceConfig,
) -> (String, u8) {
    let mut accent = global.accent_color.clone();
    let mut blur = global.blur_intensity;
    if !widget.use_global_theme {
        if let Some(ov) = &widget.custom_theme {
            if let Some(ref ac) = ov.accent_color {
                accent = ac.clone();
            }
            if let Some(bi) = ov.blur_intensity {
                blur = bi;
            }
        }
    }
    (accent, blur)
}

fn apply_global_theme_internal(
    app: &AppHandle,
    theme: WidgetThemeConfig,
    persist: bool,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let native_updates: Vec<(String, Option<String>, Option<u8>)> = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        let prev_by_id: HashMap<String, (String, u8)> = guard
            .widgets
            .iter()
            .map(|w| (w.id.clone(), effective_accent_and_blur(&guard.global_theme, w)))
            .collect();
        guard.global_theme = theme;
        guard
            .widgets
            .iter()
            .map(|w| {
                let (next_accent, next_blur) = effective_accent_and_blur(&guard.global_theme, w);
                let prev = prev_by_id.get(&w.id);
                let accent_opt = if prev.map(|p| p.0 != next_accent).unwrap_or(true) {
                    Some(next_accent)
                } else {
                    None
                };
                let blur_opt = if prev.map(|p| p.1 != next_blur).unwrap_or(true) {
                    Some(next_blur)
                } else {
                    None
                };
                (w.id.clone(), accent_opt, blur_opt)
            })
            .collect()
    };
    if persist {
        state.save_layout();
    }
    for (id, accent_opt, blur_opt) in native_updates {
        if let Some(ac) = accent_opt {
            set_widget_accent_color(&id, &ac);
        }
        if let Some(blur) = blur_opt {
            if let Some(win) = app.get_webview_window(&id) {
                let _ = crate::vibrancy::apply_blur_intensity(&win, blur);
            }
        }
    }
    broadcast_layout(app);
    Ok(())
}

#[tauri::command]
pub fn preview_global_theme(app: AppHandle, theme: WidgetThemeConfig) -> Result<(), String> {
    apply_global_theme_internal(&app, theme, false)
}

#[tauri::command]
pub fn update_global_theme(app: AppHandle, theme: WidgetThemeConfig) -> Result<(), String> {
    apply_global_theme_internal(&app, theme, true)
}

fn apply_widget_config_internal(
    app: &AppHandle,
    config: WidgetInstanceConfig,
    persist: bool,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let mut is_new = false;
    let mut prev_pinned = config.pinned_to_desktop;
    let mut prev_edge_hide = config.edge_hide_enabled;
    let mut prev_view_mode = config.view_mode;
    let mut prev_snap_group_id = config.snap_group_id.clone();
    let mut prev_eff_accent = String::new();
    let mut prev_eff_blur = 0u8;
    let next_eff_accent;
    let next_eff_blur;
    let mut synced_group_members: Vec<String> = Vec::new();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        let global_snapshot = guard.global_theme.clone();
        if let Some(existing) = guard.widgets.iter_mut().find(|w| w.id == config.id) {
            prev_pinned = existing.pinned_to_desktop;
            prev_edge_hide = existing.edge_hide_enabled;
            prev_view_mode = existing.view_mode;
            prev_snap_group_id = existing.snap_group_id.clone();
            let (pa, pb) = effective_accent_and_blur(&global_snapshot, existing);
            prev_eff_accent = pa;
            prev_eff_blur = pb;
            *existing = config.clone();
        } else {
            is_new = true;
            guard.widgets.push(config.clone());
        }
        let (na, nb) = effective_accent_and_blur(&global_snapshot, &config);
        next_eff_accent = na;
        next_eff_blur = nb;

        // 若该浮窗处于磁吸绑定组中，贴边自动隐藏开关在组内同步生效
        if prev_edge_hide != config.edge_hide_enabled {
            if let Some(ref gid) = config.snap_group_id {
                for w in &mut guard.widgets {
                    if w.snap_group_id.as_deref() == Some(gid.as_str()) {
                        w.edge_hide_enabled = config.edge_hide_enabled;
                        synced_group_members.push(w.id.clone());
                    }
                }
            }
        }
    }
    if persist {
        state.save_layout();
    }

    let snap_group_changed = is_new || prev_snap_group_id != config.snap_group_id;
    if snap_group_changed {
        set_widget_snap_group(&config.id, config.snap_group_id.clone());
    }

    if !synced_group_members.is_empty() {
        for mid in &synced_group_members {
            set_widget_edge_hide_only(mid, config.edge_hide_enabled);
        }
    }

    if let Some(win) = app.get_webview_window(&config.id) {
        if prev_pinned != config.pinned_to_desktop {
            let _ = set_pinned_state(&win, config.pinned_to_desktop, config.edge_hide_enabled);
        } else if prev_edge_hide != config.edge_hide_enabled && synced_group_members.is_empty() {
            set_widget_edge_hide(app, &config.id, config.edge_hide_enabled);
        }
        if is_new || prev_view_mode != config.view_mode {
            let (min_w, min_h) = min_size_for_mode(config.view_mode);
            let _ = win.set_min_size(Some(Size::Logical(LogicalSize::new(min_w, min_h))));
            set_widget_min_size(&config.id, min_w, min_h);

            let scale = win.scale_factor().unwrap_or(1.0);
            if let Ok(sz) = win.inner_size() {
                let logical = sz.to_logical::<f64>(scale);
                if logical.width < min_w - 0.5 || logical.height < min_h - 0.5 {
                    let target_w = logical.width.max(min_w);
                    let target_h = logical.height.max(min_h);
                    let _ = win.set_size(Size::Logical(LogicalSize::new(target_w, target_h)));
                    if let Ok(mut guard) = state.layout.lock() {
                        if let Some(w) = guard.widgets.iter_mut().find(|w| w.id == config.id) {
                            w.bounds.width = target_w;
                            w.bounds.height = target_h;
                        }
                    }
                    if persist {
                        state.save_layout();
                    }
                }
            }
        }

        if is_new || prev_eff_accent != next_eff_accent {
            set_widget_accent_color(&config.id, &next_eff_accent);
        }
        if is_new || prev_eff_blur != next_eff_blur {
            let _ = crate::vibrancy::apply_blur_intensity(&win, next_eff_blur);
        }
        if is_new
            || prev_pinned != config.pinned_to_desktop
            || prev_edge_hide != config.edge_hide_enabled
            || snap_group_changed
        {
            evaluate_window_edge_dock(app, &config.id);
        }
    }

    broadcast_layout(app);
    Ok(())
}

#[tauri::command]
pub fn preview_widget_config(app: AppHandle, config: WidgetInstanceConfig) -> Result<(), String> {
    apply_widget_config_internal(&app, config, false)
}

#[tauri::command]
pub fn update_widget_config(app: AppHandle, config: WidgetInstanceConfig) -> Result<(), String> {
    apply_widget_config_internal(&app, config, true)
}

#[tauri::command]
pub async fn create_widget_window(
    app: AppHandle,
    view_mode: ViewMode,
) -> Result<WidgetInstanceConfig, String> {
    create_new_widget(&app, view_mode)
}

#[tauri::command]
pub fn hide_widget_window(app: AppHandle, widget_id: String) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        if let Some(w) = guard.widgets.iter_mut().find(|item| item.id == widget_id) {
            w.visible = false;
        }
    }
    state.save_layout();
    if let Some(win) = app.get_webview_window(&widget_id) {
        set_window_visibility_controlled(&win, false)?;
    }
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn close_widget_window(app: AppHandle, widget_id: String) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let count = {
        let guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.widgets.len()
    };
    if count <= 1 {
        // 最后一个浮窗时执行隐藏而非删除配置，确保下次托盘唤起时布局仍在
        return hide_widget_window(app, widget_id);
    }

    let released_ids: Vec<String> = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        let old_group = guard
            .widgets
            .iter()
            .find(|w| w.id == widget_id)
            .and_then(|w| w.snap_group_id.clone());
        guard.widgets.retain(|w| w.id != widget_id);

        let mut released = Vec::new();
        if let Some(gid) = old_group {
            let remaining = guard
                .widgets
                .iter()
                .filter(|w| w.snap_group_id.as_deref() == Some(gid.as_str()))
                .count();
            if remaining <= 1 {
                for w in &mut guard.widgets {
                    if w.snap_group_id.as_deref() == Some(gid.as_str()) {
                        w.snap_group_id = None;
                        released.push(w.id.clone());
                    }
                }
            }
        }
        released
    };
    state.save_layout();

    for rid in &released_ids {
        set_widget_snap_group(rid, None);
    }

    if let Some(win) = app.get_webview_window(&widget_id) {
        let _ = win.close();
    }
    for rid in &released_ids {
        evaluate_window_edge_dock(&app, rid);
    }
    ensure_sync_leader(&app);
    broadcast_layout(&app);
    Ok(())
}

pub fn finalize_window_move_resize(app: &AppHandle, widget_id: &str) {
    finalize_group_move_resize(app, &[widget_id.to_string()]);
}

pub fn finalize_group_move_resize(app: &AppHandle, widget_ids: &[String]) {
    for wid in widget_ids {
        if let Some(win) = app.get_webview_window(wid) {
            sync_window_bounds(app, &win, wid);
        }
    }
    broadcast_layout(app);
    if let Some(first_id) = widget_ids.first() {
        evaluate_window_edge_dock(app, first_id);
    }
}

#[tauri::command]
pub async fn open_settings(
    app: AppHandle,
    tab: String,
    target_widget_id: Option<String>,
) -> Result<(), String> {
    open_settings_window(&app, &tab, target_widget_id)
}

#[tauri::command]
pub fn get_settings_context(app: AppHandle) -> SettingsContextPayload {
    let state = app.state::<WindowManagerState>();
    state
        .settings_context
        .lock()
        .map(|g| g.clone())
        .unwrap_or(SettingsContextPayload {
            tab: "appearance".to_string(),
            target_widget_id: None,
        })
}

#[tauri::command]
pub fn save_custom_theme_preset(
    app: AppHandle,
    preset: CustomThemePreset,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        if let Some(existing) = guard.custom_presets.iter_mut().find(|p| p.id == preset.id) {
            *existing = preset;
        } else {
            guard.custom_presets.push(preset);
        }
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn delete_custom_theme_preset(app: AppHandle, preset_id: String) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.custom_presets.retain(|p| p.id != preset_id);
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn update_default_reminders(app: AppHandle, offsets: Vec<i64>) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.default_reminder_offsets = offsets;
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn update_editor_preferences(
    app: AppHandle,
    editor_width: u16,
    editor_height: u16,
    editor_title_wrap: bool,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.editor_width = editor_width.clamp(300, 560);
        guard.editor_height = editor_height.clamp(340, 820);
        guard.editor_title_wrap = editor_title_wrap;
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn update_weather_config(app: AppHandle, weather_config: WeatherConfig) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.weather_config = weather_config;
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn get_widget_dock_state(widget_id: String) -> DockStatePayload {
    get_widget_dock_state_snapshot(&widget_id)
}

#[tauri::command]
pub fn update_general_config(app: AppHandle, general_config: GeneralConfig) -> Result<(), String> {
    let trimmed_due = general_config.default_due_time.trim().to_string();
    let resolved_mode = general_config.effective_edge_hide_suppress_mode();
    let mode_str = match resolved_mode {
        EdgeHideSuppressMode::None => "none",
        EdgeHideSuppressMode::FullscreenOnly => "fullscreen",
        EdgeHideSuppressMode::FullscreenOrMaximized => "maximized",
    };
    let sanitized = GeneralConfig {
        edge_hide_enabled: true,
        edge_peek_width: general_config.edge_peek_width.min(15),
        edge_hide_delay_ms: general_config.edge_hide_delay_ms.clamp(100, 30000),
        edge_hide_on_outside_click: general_config.edge_hide_on_outside_click,
        edge_hide_suppress_in_fullscreen: resolved_mode != EdgeHideSuppressMode::None,
        edge_hide_suppress_mode: Some(mode_str.to_string()),
        magnetic_snap_enabled: general_config.magnetic_snap_enabled,
        magnetic_snap_threshold: general_config.magnetic_snap_threshold.clamp(4, 32),
        magnetic_snap_gap: general_config.magnetic_snap_gap.clamp(0, 20),
        default_due_time: if trimmed_due == "23:59" || trimmed_due == "00:00" {
            String::new()
        } else {
            trimmed_due
        },
        default_priority: general_config.default_priority.clamp(0, 5),
        create_trigger_mode: if general_config.create_trigger_mode == "double_click" {
            "double_click".to_string()
        } else {
            "click_selected".to_string()
        },
        quick_add_open_details: general_config.quick_add_open_details,
        week_start_day: if general_config.week_start_day == "sunday" {
            "sunday".to_string()
        } else {
            "monday".to_string()
        },
        month_week_start_day: if general_config.month_week_start_day == "sunday" {
            "sunday".to_string()
        } else {
            "monday".to_string()
        },
        project_color_sync_mode: if general_config.project_color_sync_mode == "two_way" {
            "two_way".to_string()
        } else {
            "one_way".to_string()
        },
        show_common_festivals: general_config.show_common_festivals,
        release_idle_aux_windows: general_config.release_idle_aux_windows,
        auto_check_updates: general_config.auto_check_updates,
    };
    let next_release_idle = sanitized.release_idle_aux_windows;
    set_native_interaction_config(sanitized.to_native_interaction());

    let state = app.state::<WindowManagerState>();
    let (ids, prev_release_idle): (Vec<String>, bool) = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        let prev_rel = guard.general_config.release_idle_aux_windows;
        guard.general_config = sanitized;
        (guard.widgets.iter().map(|w| w.id.clone()).collect(), prev_rel)
    };
    state.save_layout();
    if !prev_release_idle && next_release_idle {
        if app.get_webview_window(FILTER_WINDOW_LABEL).is_some()
            && !FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        {
            schedule_aux_window_reclaim_if_enabled(
                app.clone(),
                FILTER_WINDOW_LABEL,
                &FILTER_IDLE_SEQ,
            );
        }
        if app.get_webview_window(EDITOR_WINDOW_LABEL).is_some()
            && !EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        {
            schedule_aux_window_reclaim_if_enabled(
                app.clone(),
                EDITOR_WINDOW_LABEL,
                &EDITOR_IDLE_SEQ,
            );
        }
    } else if prev_release_idle && !next_release_idle {
        cancel_aux_window_reclaim(&FILTER_IDLE_SEQ);
        cancel_aux_window_reclaim(&EDITOR_IDLE_SEQ);
        prewarm_aux_windows(app.clone());
    }
    for id in ids {
        evaluate_window_edge_dock(&app, &id);
    }
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn update_project_colors(
    app: AppHandle,
    project_colors: HashMap<String, String>,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.project_colors = project_colors;
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn update_unified_project_colors(
    app: AppHandle,
    unified_project_colors: HashMap<String, String>,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.unified_project_colors = unified_project_colors;
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn bind_snapped_widgets(app: AppHandle, widget_id: String) -> Result<Vec<String>, String> {
    let cluster = find_snapped_widget_cluster(&widget_id);
    if cluster.len() < 2 {
        return Err("未检测到磁吸相邻的视图".to_string());
    }

    let state = app.state::<WindowManagerState>();
    let (group_id, synced_edge_hide) = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;

        let existing_gid = guard
            .widgets
            .iter()
            .filter(|w| cluster.contains(&w.id))
            .find_map(|w| w.snap_group_id.clone());
        let gid = existing_gid
            .unwrap_or_else(|| format!("snap-group-{}", chrono::Utc::now().timestamp_millis()));

        let trigger_edge_hide = guard
            .widgets
            .iter()
            .find(|w| w.id == widget_id)
            .map(|w| w.edge_hide_enabled)
            .unwrap_or(true);

        for w in &mut guard.widgets {
            if cluster.contains(&w.id) {
                w.snap_group_id = Some(gid.clone());
                w.edge_hide_enabled = trigger_edge_hide;
            }
        }
        (gid, trigger_edge_hide)
    };
    state.save_layout();

    for member_id in &cluster {
        set_widget_snap_group(member_id, Some(group_id.clone()));
        set_widget_edge_hide_only(member_id, synced_edge_hide);
    }
    evaluate_window_edge_dock(&app, &widget_id);
    broadcast_layout(&app);
    Ok(cluster)
}

#[tauri::command]
pub fn unbind_widget_group(app: AppHandle, widget_id: String) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let affected: Vec<String> = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;

        let old_gid = guard
            .widgets
            .iter()
            .find(|w| w.id == widget_id)
            .and_then(|w| w.snap_group_id.clone());

        let mut changed = Vec::new();
        if let Some(w) = guard.widgets.iter_mut().find(|w| w.id == widget_id) {
            if w.snap_group_id.is_some() {
                w.snap_group_id = None;
                changed.push(w.id.clone());
            }
        }

        if let Some(gid) = old_gid {
            let remaining = guard
                .widgets
                .iter()
                .filter(|w| w.snap_group_id.as_deref() == Some(gid.as_str()))
                .count();
            if remaining <= 1 {
                for w in &mut guard.widgets {
                    if w.snap_group_id.as_deref() == Some(gid.as_str()) {
                        w.snap_group_id = None;
                        changed.push(w.id.clone());
                    }
                }
            }
        }
        changed
    };
    state.save_layout();

    for wid in &affected {
        set_widget_snap_group(wid, None);
    }
    for wid in &affected {
        evaluate_window_edge_dock(&app, wid);
    }
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn list_system_fonts() -> Vec<String> {
    enumerate_system_fonts()
}

#[tauri::command]
pub fn set_widget_popup_state(widget_id: String, open: bool) {
    set_widget_popup_open(&widget_id, open);
}

#[tauri::command]
pub fn start_widget_drag(app: AppHandle, widget_id: String) -> Result<(), String> {
    let win = app
        .get_webview_window(&widget_id)
        .ok_or_else(|| format!("Widget {widget_id} not found"))?;
    native_start_move_drag(&win)
}

#[tauri::command]
pub fn start_widget_resize(
    app: AppHandle,
    widget_id: String,
    direction: String,
) -> Result<(), String> {
    let win = app
        .get_webview_window(&widget_id)
        .ok_or_else(|| format!("Widget {widget_id} not found"))?;
    native_start_resize_drag(&win, &direction)
}

fn compute_editor_rect(
    app: &AppHandle,
    payload: &EditorWindowPayload,
    width: f64,
    height: f64,
) -> (f64, f64, f64) {
    let place_in_bounds = |work: (f64, f64, f64, f64)| -> (f64, f64) {
        let (ml, mt, mr, mb) = work;
        let x = if payload.anchor_right_x + width + 10.0 <= mr {
            payload.anchor_right_x + 8.0
        } else if payload.anchor_left_x - width - 10.0 >= ml {
            payload.anchor_left_x - width - 8.0
        } else {
            let max_x = (mr - width - 12.0).max(ml + 12.0);
            payload.anchor_right_x.clamp(ml + 12.0, max_x)
        };
        let max_y = (mb - height - 12.0).max(mt + 12.0);
        let y = payload.anchor_y.clamp(mt + 12.0, max_y);
        (x, y)
    };

    if let Some(src_win) = app.get_webview_window(&payload.source_widget_id) {
        if let Some((wl, wt, wr, wb, sf)) = get_window_monitor_work_area_logical(&src_win) {
            let (x, y) = place_in_bounds((wl, wt, wr, wb));
            return (x, y, sf);
        }
    }

    let mut bounds: Vec<(f64, f64, f64, f64, f64)> = Vec::new();
    if let Ok(list) = app.available_monitors() {
        for m in list {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((
                pos.x,
                pos.y,
                pos.x + sz.width,
                pos.y + sz.height - 42.0,
                s.max(1.0),
            ));
        }
    }
    if bounds.is_empty() {
        if let Ok(Some(m)) = app.primary_monitor() {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((
                pos.x,
                pos.y,
                pos.x + sz.width,
                pos.y + sz.height - 42.0,
                s.max(1.0),
            ));
        }
    }

    let (ml, mt, mr, mb, sf) = bounds
        .iter()
        .find(|&&(l, t, r, b, _)| {
            payload.anchor_right_x >= l
                && payload.anchor_right_x <= r
                && payload.anchor_y >= t
                && payload.anchor_y <= b + 42.0
        })
        .copied()
        .or_else(|| bounds.first().copied())
        .unwrap_or((0.0, 0.0, 1920.0, 1038.0, 1.0));

    let (x, y) = place_in_bounds((ml, mt, mr, mb));
    (x, y, sf)
}

fn build_task_editor_window(
    app: &AppHandle,
    pos_x: f64,
    pos_y: f64,
    ed_w: f64,
    ed_h: f64,
    sf: f64,
) -> Result<WebviewWindow, String> {
    let builder = WebviewWindowBuilder::new(
        app,
        EDITOR_WINDOW_LABEL,
        WebviewUrl::App(format!("index.html?windowLabel={EDITOR_WINDOW_LABEL}").into()),
    )
    .title("编辑待办事项")
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(true)
    .focused(false)
    .visible(false)
    .position(pos_x, pos_y)
    .inner_size(ed_w, ed_h)
    .min_inner_size(320.0, 420.0);

    #[cfg(target_os = "windows")]
    let builder = builder.no_redirection_bitmap(true);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create task editor window: {e}"))?;

    configure_popover_window_on_main_thread(&win);
    set_popover_bounds_atomic_on_main_thread(&win, pos_x, pos_y, ed_w, ed_h, sf, false);

    #[cfg(target_os = "windows")]
    let hwnd_key = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_key: isize = 0;

    let app_ev = app.clone();
    let win_ev = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Resized(_) => {
            if win_ev.is_visible().unwrap_or(false) {
                let scale = win_ev.scale_factor().unwrap_or(1.0);
                if let Ok(sz) = win_ev.inner_size() {
                    let logical = sz.to_logical::<f64>(scale);
                    if logical.width >= 310.0 && logical.height >= 400.0 {
                        let state = app_ev.state::<WindowManagerState>();
                        let mut changed = false;
                        if let Ok(mut guard) = state.layout.lock() {
                            let nw = (logical.width.round() as u16).clamp(320, 580);
                            let nh = (logical.height.round() as u16).clamp(420, 860);
                            if nw != guard.editor_width || nh != guard.editor_height {
                                guard.editor_width = nw;
                                guard.editor_height = nh;
                                changed = true;
                            }
                        }
                        if changed {
                            state.save_layout();
                            broadcast_layout(&app_ev);
                        }
                    }
                }
            }
        }
        WindowEvent::Focused(false) => {
            let blur_seq = EDITOR_OPEN_SEQ.load(Ordering::SeqCst);
            let app_c = app_ev.clone();
            let win_c = win_ev.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(90)).await;
                if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) != blur_seq
                    || !EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    return;
                }
                if !win_c.is_focused().unwrap_or(false) && !is_foreground_owned_by(hwnd_key) {
                    hide_task_editor_clean(&app_c);
                }
            });
        }
        WindowEvent::Destroyed => {
            EDITOR_WEBVIEW_MOUNTED.store(false, Ordering::SeqCst);
            unregister_popover_hwnd(hwnd_key);
        }
        _ => {}
    });

    Ok(win)
}

fn hide_task_editor_clean(app: &AppHandle) {
    if !EDITOR_LOGICAL_VISIBLE.swap(false, Ordering::SeqCst) {
        return;
    }
    let hide_seq = EDITOR_OPEN_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let state = app.state::<WindowManagerState>();
    if let Some(ctx) = state.editor_context.lock().ok().and_then(|g| g.clone()) {
        set_widget_popup_open(&ctx.source_widget_id, false);
    }
    if let Some(win) = app.get_webview_window(EDITOR_WINDOW_LABEL) {
        if win.is_visible().unwrap_or(false) {
            let _ = app.emit("editor:begin-hide", hide_seq);
            let app_c = app.clone();
            let win_c = win.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(260)).await;
                if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) == hide_seq
                    && win_c.is_visible().unwrap_or(false)
                {
                    let _ = win_c.hide();
                    schedule_aux_window_reclaim_if_enabled(
                        app_c,
                        EDITOR_WINDOW_LABEL,
                        &EDITOR_IDLE_SEQ,
                    );
                }
            });
        }
    }
}

#[tauri::command]
pub fn commit_task_editor_ready(app: AppHandle, request_id: u64) -> Result<bool, String> {
    if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) != request_id
        || !EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
    {
        return Ok(false);
    }
    EDITOR_READY_SEQ.store(request_id, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window(EDITOR_WINDOW_LABEL) {
        let was_visible = win.is_visible().unwrap_or(false);
        show_popover_window_on_main_thread(&win, true);
        return Ok(!was_visible);
    }
    Ok(false)
}

#[tauri::command]
pub fn finalize_task_editor_hide(app: AppHandle, hide_seq: u64) {
    if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) != hide_seq {
        return;
    }
    if let Some(win) = app.get_webview_window(EDITOR_WINDOW_LABEL) {
        let _ = win.hide();
        schedule_aux_window_reclaim_if_enabled(app, EDITOR_WINDOW_LABEL, &EDITOR_IDLE_SEQ);
    }
}

#[tauri::command]
pub async fn open_task_editor(
    app: AppHandle,
    mut payload: EditorWindowPayload,
) -> Result<(), String> {
    cancel_aux_window_reclaim(&EDITOR_IDLE_SEQ);
    let request_id = EDITOR_OPEN_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    EDITOR_LOGICAL_VISIBLE.store(true, Ordering::SeqCst);
    payload.request_id = request_id;

    let state = app.state::<WindowManagerState>();
    set_widget_popup_open(&payload.source_widget_id, true);
    if let Ok(mut guard) = state.editor_context.lock() {
        *guard = Some(payload.clone());
    }

    let (ed_w, ed_h) = state
        .layout
        .lock()
        .map(|g| (g.editor_width.max(320) as f64, g.editor_height.max(420) as f64))
        .unwrap_or((400.0, 600.0));

    let (pos_x, pos_y, sf) = compute_editor_rect(&app, &payload, ed_w, ed_h);

    if let Some(existing) = app.get_webview_window(EDITOR_WINDOW_LABEL) {
        let is_mounted = EDITOR_WEBVIEW_MOUNTED.load(Ordering::SeqCst);
        set_popover_bounds_atomic_on_main_thread(&existing, pos_x, pos_y, ed_w, ed_h, sf, false);
        if is_mounted {
            let _ = app.emit("editor:open-target", &payload);
            show_popover_window_on_main_thread(&existing, false);
            let app_fb = app.clone();
            let win_fb = existing.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(240)).await;
                if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) == request_id
                    && EDITOR_READY_SEQ.load(Ordering::SeqCst) != request_id
                    && EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    show_popover_window_on_main_thread(&win_fb, true);
                    let _ = app_fb.emit("editor:force-show", request_id);
                }
            });
        } else {
            let app_fb = app.clone();
            let win_fb = existing.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(700)).await;
                if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) == request_id
                    && EDITOR_READY_SEQ.load(Ordering::SeqCst) != request_id
                    && EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    show_popover_window_on_main_thread(&win_fb, true);
                    let _ = app_fb.emit("editor:force-show", request_id);
                }
            });
        }
        return Ok(());
    }

    let win = build_task_editor_window(&app, pos_x, pos_y, ed_w, ed_h, sf)?;

    let app_fb = app.clone();
    let win_fb = win.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(700)).await;
        if EDITOR_OPEN_SEQ.load(Ordering::SeqCst) == request_id
            && EDITOR_READY_SEQ.load(Ordering::SeqCst) != request_id
            && EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        {
            show_popover_window_on_main_thread(&win_fb, true);
            let _ = app_fb.emit("editor:force-show", request_id);
        }
    });

    Ok(())
}

#[tauri::command]
pub fn get_editor_context(app: AppHandle) -> Option<EditorWindowPayload> {
    EDITOR_WEBVIEW_MOUNTED.store(true, Ordering::SeqCst);
    if !EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst) {
        return None;
    }
    let state = app.state::<WindowManagerState>();
    state.editor_context.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn close_task_editor(app: AppHandle) {
    hide_task_editor_clean(&app);
}

fn initial_size_for_popover(payload: &FilterWindowPayload) -> (f64, f64) {
    match payload.kind.as_str() {
        "weather" => (306.0, 580.0),
        "menu" => {
            if payload.is_compact_header {
                (
                    226.0,
                    if payload.has_snapped_neighbor {
                        476.0
                    } else {
                        440.0
                    },
                )
            } else {
                (216.0, 324.0)
            }
        }
        "period" => (248.0, 276.0),
        "close_prompt" => (184.0, 82.0),
        "quickadd_project" => (196.0, 210.0),
        _ => (292.0, 532.0),
    }
}

fn compute_filter_rect_in_bounds(
    work_bounds: (f64, f64, f64, f64),
    align: &str,
    anchor_left_x: f64,
    anchor_right_x: f64,
    anchor_top_y: f64,
    anchor_bottom_y: f64,
    req_w: f64,
    req_h: f64,
) -> (f64, f64, f64, f64) {
    let (wl, wt, wr, wb) = work_bounds;
    let margin = 8.0;
    let max_w = (wr - wl - margin * 2.0).max(160.0);
    let max_h = (wb - wt - margin * 2.0).max(140.0);
    let width = req_w.min(max_w);
    let height = req_h.clamp(64.0, max_h);

    let max_x = (wr - width - margin).max(wl + margin);
    let x = if align == "left" {
        anchor_left_x.clamp(wl + margin, max_x)
    } else {
        (anchor_right_x - width).clamp(wl + margin, max_x)
    };

    let y = if anchor_bottom_y + 6.0 + height <= wb - margin {
        anchor_bottom_y + 6.0
    } else if anchor_top_y - 6.0 - height >= wt + margin {
        anchor_top_y - 6.0 - height
    } else {
        let max_y = (wb - height - margin).max(wt + margin);
        (anchor_bottom_y + 6.0).clamp(wt + margin, max_y)
    };
    (x, y, width, height)
}

fn compute_filter_rect_with_extra_bottom_in_bounds(
    work_bounds: (f64, f64, f64, f64),
    align: &str,
    anchor_left_x: f64,
    anchor_right_x: f64,
    anchor_top_y: f64,
    anchor_bottom_y: f64,
    req_w: f64,
    card_req_h: f64,
    extra_bottom: f64,
) -> (f64, f64, f64, f64, f64) {
    let (_, _, _, wb) = work_bounds;
    let (x, y, w, card_h) = compute_filter_rect_in_bounds(
        work_bounds,
        align,
        anchor_left_x,
        anchor_right_x,
        anchor_top_y,
        anchor_bottom_y,
        req_w,
        card_req_h,
    );
    let extra = if extra_bottom.is_finite() && extra_bottom > 0.0 {
        let avail_below = (wb - 4.0 - (y + card_h)).max(0.0);
        extra_bottom.clamp(0.0, 260.0).min(avail_below)
    } else {
        0.0
    };
    (x, y, w, card_h + extra, extra)
}

fn resolve_filter_work_bounds(
    app: &AppHandle,
    payload: &FilterWindowPayload,
) -> (f64, f64, f64, f64, f64) {
    if let Some(src_win) = app.get_webview_window(&payload.source_widget_id) {
        if let Some((wl, wt, wr, wb, sf)) = get_window_monitor_work_area_logical(&src_win) {
            return (wl, wt, wr, wb, sf);
        }
    }

    let mut bounds: Vec<(f64, f64, f64, f64, f64)> = Vec::new();
    if let Ok(list) = app.available_monitors() {
        for m in list {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((
                pos.x,
                pos.y,
                pos.x + sz.width,
                pos.y + sz.height - 44.0,
                s.max(1.0),
            ));
        }
    }
    if bounds.is_empty() {
        if let Ok(Some(m)) = app.primary_monitor() {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((
                pos.x,
                pos.y,
                pos.x + sz.width,
                pos.y + sz.height - 44.0,
                s.max(1.0),
            ));
        }
    }

    bounds
        .iter()
        .find(|&&(l, t, r, b, _)| {
            ((payload.anchor_right_x >= l && payload.anchor_right_x <= r)
                || (payload.anchor_left_x >= l && payload.anchor_left_x <= r))
                && payload.anchor_bottom_y >= t
                && payload.anchor_bottom_y <= b + 44.0
        })
        .copied()
        .or_else(|| bounds.first().copied())
        .unwrap_or((0.0, 0.0, 1920.0, 1036.0, 1.0))
}

fn compute_filter_rect(
    app: &AppHandle,
    payload: &FilterWindowPayload,
    req_w: f64,
    req_h: f64,
) -> (f64, f64, f64, f64, f64) {
    let (wl, wt, wr, wb, sf) = resolve_filter_work_bounds(app, payload);
    let (x, y, w, h) = compute_filter_rect_in_bounds(
        (wl, wt, wr, wb),
        &payload.align,
        payload.anchor_left_x,
        payload.anchor_right_x,
        payload.anchor_top_y,
        payload.anchor_bottom_y,
        req_w,
        req_h,
    );
    (x, y, w, h, sf)
}

fn build_filter_popover_window(
    app: &AppHandle,
    pos_x: f64,
    pos_y: f64,
    fw: f64,
    fh: f64,
    sf: f64,
) -> Result<WebviewWindow, String> {
    let builder = WebviewWindowBuilder::new(
        app,
        FILTER_WINDOW_LABEL,
        WebviewUrl::App(format!("index.html?windowLabel={FILTER_WINDOW_LABEL}").into()),
    )
    .title("项目过滤与视图选项")
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .position(pos_x, pos_y)
    .inner_size(fw, fh);

    #[cfg(target_os = "windows")]
    let builder = builder.no_redirection_bitmap(true);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create filter popover window: {e}"))?;

    configure_popover_window_on_main_thread(&win);
    set_popover_bounds_atomic_on_main_thread(&win, pos_x, pos_y, fw, fh, sf, false);

    #[cfg(target_os = "windows")]
    let hwnd_key = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_key: isize = 0;

    let app_ev = app.clone();
    let win_ev = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            let blur_seq = FILTER_OPEN_SEQ.load(Ordering::SeqCst);
            let app_c = app_ev.clone();
            let win_c = win_ev.clone();
            tauri::async_runtime::spawn(async move {
                if is_left_button_down_over_our_process() {
                    for _ in 0..20 {
                        tokio::time::sleep(Duration::from_millis(15)).await;
                        if FILTER_OPEN_SEQ.load(Ordering::SeqCst) != blur_seq {
                            return;
                        }
                        if !is_left_button_down_over_our_process() {
                            break;
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(75)).await;
                } else {
                    tokio::time::sleep(Duration::from_millis(90)).await;
                }

                if FILTER_OPEN_SEQ.load(Ordering::SeqCst) != blur_seq
                    || !FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    return;
                }
                if !win_c.is_focused().unwrap_or(false) && !is_foreground_owned_by(hwnd_key) {
                    hide_filter_popover_clean(&app_c, true);
                }
            });
        }
        WindowEvent::Destroyed => {
            FILTER_WEBVIEW_MOUNTED.store(false, Ordering::SeqCst);
            unregister_popover_hwnd(hwnd_key);
        }
        _ => {}
    });

    Ok(win)
}

pub fn prewarm_aux_windows(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(900)).await;
        if should_release_idle_aux_windows(&app) {
            return;
        }
        let sf = app
            .primary_monitor()
            .ok()
            .flatten()
            .map(|m| m.scale_factor().max(1.0))
            .unwrap_or(1.0);
        let (wl, wt) = get_primary_work_area_logical(sf)
            .map(|(x, y, _, _)| (x, y))
            .unwrap_or((0.0, 0.0));

        if app.get_webview_window(FILTER_WINDOW_LABEL).is_none()
            && !FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        {
            let _ = build_filter_popover_window(&app, wl + 20.0, wt + 20.0, 292.0, 532.0, sf);
        }

        tokio::time::sleep(Duration::from_millis(350)).await;
        if should_release_idle_aux_windows(&app) {
            return;
        }

        if app.get_webview_window(EDITOR_WINDOW_LABEL).is_none()
            && !EDITOR_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        {
            let (ed_w, ed_h) = app
                .state::<WindowManagerState>()
                .layout
                .lock()
                .map(|g| (g.editor_width.max(320) as f64, g.editor_height.max(420) as f64))
                .unwrap_or((400.0, 600.0));
            let _ = build_task_editor_window(&app, wl + 20.0, wt + 20.0, ed_w, ed_h, sf);
        }
    });
}

fn hide_filter_popover_clean(app: &AppHandle, record_auto_hidden: bool) {
    FILTER_LOGICAL_VISIBLE.store(false, Ordering::SeqCst);
    let hide_seq = FILTER_OPEN_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let state = app.state::<WindowManagerState>();
    if let Some(ctx) = state.filter_context.lock().ok().and_then(|g| g.clone()) {
        if record_auto_hidden {
            if let Ok(mut g) = LAST_FILTER_AUTO_HIDDEN
                .get_or_init(|| Mutex::new(None))
                .lock()
            {
                *g = Some((
                    std::time::Instant::now(),
                    ctx.source_widget_id.clone(),
                    ctx.kind.clone(),
                ));
            }
        }
        set_widget_popup_open(&ctx.source_widget_id, false);
    }

    if let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) {
        if win.is_visible().unwrap_or(false) {
            let _ = app.emit("filter:begin-hide", hide_seq);
            let app_c = app.clone();
            let win_c = win.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(260)).await;
                if FILTER_OPEN_SEQ.load(Ordering::SeqCst) == hide_seq
                    && win_c.is_visible().unwrap_or(false)
                {
                    let _ = win_c.hide();
                    schedule_aux_window_reclaim_if_enabled(
                        app_c,
                        FILTER_WINDOW_LABEL,
                        &FILTER_IDLE_SEQ,
                    );
                }
            });
        }
    }
}

#[tauri::command]
pub async fn toggle_filter_popover(
    app: AppHandle,
    mut payload: FilterWindowPayload,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let prev_ctx = state
        .filter_context
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let win_visible = app
        .get_webview_window(FILTER_WINDOW_LABEL)
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false);
    let same_visible = FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        && win_visible
        && prev_ctx
            .as_ref()
            .map(|c| c.source_widget_id == payload.source_widget_id && c.kind == payload.kind)
            .unwrap_or(false);

    if same_visible {
        hide_filter_popover_clean(&app, false);
        return Ok(());
    }

    // 避免失焦自动隐藏与点击同一触发按钮之间的竞态重开
    let suppressed = LAST_FILTER_AUTO_HIDDEN
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|mut g| {
            let hit = g.as_ref().is_some_and(|(ts, wid, kind)| {
                ts.elapsed() < Duration::from_millis(250)
                    && wid == &payload.source_widget_id
                    && kind == &payload.kind
            });
            if hit {
                *g = None;
            }
            Some(hit)
        })
        .unwrap_or(false);
    if suppressed {
        return Ok(());
    }

    if let Some(ref prev) = prev_ctx {
        if prev.source_widget_id != payload.source_widget_id {
            set_widget_popup_open(&prev.source_widget_id, false);
        }
    }

    cancel_aux_window_reclaim(&FILTER_IDLE_SEQ);
    let request_id = FILTER_OPEN_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    FILTER_LOGICAL_VISIBLE.store(true, Ordering::SeqCst);
    set_widget_popup_open(&payload.source_widget_id, true);

    let (req_w, req_h) = initial_size_for_popover(&payload);
    let (pos_x, pos_y, fw, fh, sf) = compute_filter_rect(&app, &payload, req_w, req_h);

    if let Some(existing) = app.get_webview_window(FILTER_WINDOW_LABEL) {
        let is_currently_visible = existing.is_visible().unwrap_or(false);
        let is_mounted = FILTER_WEBVIEW_MOUNTED.load(Ordering::SeqCst);
        payload.request_id = request_id;
        payload.bounds_prepared = !(is_currently_visible && is_mounted);
        if let Ok(mut guard) = state.filter_context.lock() {
            *guard = Some(payload.clone());
        }

        if is_currently_visible && is_mounted {
            // 切换路径：先确保位于最前，让前端渲染全透明空帧，再由 prepare_filter_popover_bounds 原子改位+改尺寸
            raise_popover_topmost_on_main_thread(&existing);
            let _ = app.emit("filter:open-target", &payload);
            let app_fb = app.clone();
            let win_fb = existing.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(240)).await;
                if FILTER_OPEN_SEQ.load(Ordering::SeqCst) == request_id
                    && FILTER_READY_SEQ.load(Ordering::SeqCst) != request_id
                    && FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    set_popover_bounds_atomic_on_main_thread(&win_fb, pos_x, pos_y, fw, fh, sf, true);
                    let _ = app_fb.emit("filter:force-show", request_id);
                }
            });
        } else if is_mounted {
            // 隐藏态重开：窗口上次关闭时已清屏为全透明，先在隐藏态原子落位，再 show 唤醒 WebView rAF
            set_popover_bounds_atomic_on_main_thread(&existing, pos_x, pos_y, fw, fh, sf, false);
            let _ = app.emit("filter:open-target", &payload);
            show_popover_window_on_main_thread(&existing, false);
            let app_fb = app.clone();
            let win_fb = existing.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(240)).await;
                if FILTER_OPEN_SEQ.load(Ordering::SeqCst) == request_id
                    && FILTER_READY_SEQ.load(Ordering::SeqCst) != request_id
                    && FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    set_popover_bounds_atomic_on_main_thread(&win_fb, pos_x, pos_y, fw, fh, sf, true);
                    let _ = app_fb.emit("filter:force-show", request_id);
                }
            });
        } else {
            // 预热窗口尚未完成 React 挂载：先落位，前端挂载后通过 get_filter_context 拉取并触发显示
            set_popover_bounds_atomic_on_main_thread(&existing, pos_x, pos_y, fw, fh, sf, false);
            let app_fb = app.clone();
            let win_fb = existing.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(700)).await;
                if FILTER_OPEN_SEQ.load(Ordering::SeqCst) == request_id
                    && FILTER_READY_SEQ.load(Ordering::SeqCst) != request_id
                    && FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
                {
                    set_popover_bounds_atomic_on_main_thread(&win_fb, pos_x, pos_y, fw, fh, sf, true);
                    let _ = app_fb.emit("filter:force-show", request_id);
                }
            });
        }
        return Ok(());
    }

    payload.request_id = request_id;
    payload.bounds_prepared = true;
    if let Ok(mut guard) = state.filter_context.lock() {
        *guard = Some(payload.clone());
    }

    let win = build_filter_popover_window(&app, pos_x, pos_y, fw, fh, sf)?;

    let app_fb = app.clone();
    let win_fb = win.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(700)).await;
        if FILTER_OPEN_SEQ.load(Ordering::SeqCst) == request_id
            && FILTER_READY_SEQ.load(Ordering::SeqCst) != request_id
            && FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
        {
            set_popover_bounds_atomic_on_main_thread(&win_fb, pos_x, pos_y, fw, fh, sf, true);
            let _ = app_fb.emit("filter:force-show", request_id);
        }
    });

    Ok(())
}

#[tauri::command]
pub fn prepare_filter_popover_bounds(app: AppHandle, request_id: u64) -> Result<(), String> {
    if FILTER_OPEN_SEQ.load(Ordering::SeqCst) != request_id {
        return Ok(());
    }
    let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) else {
        return Ok(());
    };
    let state = app.state::<WindowManagerState>();
    let Some(ctx) = state.filter_context.lock().ok().and_then(|g| g.clone()) else {
        return Ok(());
    };
    if ctx.request_id != request_id {
        return Ok(());
    }
    let (req_w, req_h) = initial_size_for_popover(&ctx);
    let (pos_x, pos_y, cw, ch, sf) = compute_filter_rect(&app, &ctx, req_w, req_h);
    set_popover_bounds_atomic_on_main_thread(&win, pos_x, pos_y, cw, ch, sf, false);
    Ok(())
}

#[tauri::command]
pub fn commit_filter_popover_ready(
    app: AppHandle,
    request_id: u64,
    height: Option<f64>,
) -> Result<bool, String> {
    if FILTER_OPEN_SEQ.load(Ordering::SeqCst) != request_id
        || !FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
    {
        return Ok(false);
    }
    let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) else {
        return Ok(false);
    };
    let state = app.state::<WindowManagerState>();
    let Some(ctx) = state.filter_context.lock().ok().and_then(|g| g.clone()) else {
        return Ok(false);
    };
    if ctx.request_id != request_id {
        return Ok(false);
    }
    FILTER_READY_SEQ.store(request_id, Ordering::SeqCst);

    let (req_w, default_h) = initial_size_for_popover(&ctx);
    let target_h = if ctx.kind == "filter" {
        default_h
    } else if let Some(h) = height {
        if h.is_finite() && h >= 44.0 {
            h
        } else {
            default_h
        }
    } else {
        default_h
    };
    let (pos_x, pos_y, cw, ch, sf) = compute_filter_rect(&app, &ctx, req_w, target_h);

    let was_visible = win.is_visible().unwrap_or(false);
    let scale = win.scale_factor().unwrap_or(sf);
    let bounds_changed = win
        .inner_size()
        .ok()
        .map(|sz| {
            let cur = sz.to_logical::<f64>(scale);
            (cur.width - cw).abs() > 1.5 || (cur.height - ch).abs() > 1.5
        })
        .unwrap_or(true)
        || win
            .outer_position()
            .ok()
            .map(|pos| {
                let cur = pos.to_logical::<f64>(scale);
                (cur.x - pos_x).abs() > 1.5 || (cur.y - pos_y).abs() > 1.5
            })
            .unwrap_or(true);

    set_popover_bounds_atomic_on_main_thread(&win, pos_x, pos_y, cw, ch, sf, true);
    Ok(!was_visible || bounds_changed)
}

#[tauri::command]
pub fn finalize_filter_popover_hide(app: AppHandle, hide_seq: u64) -> Result<(), String> {
    if FILTER_OPEN_SEQ.load(Ordering::SeqCst) != hide_seq {
        return Ok(());
    }
    if let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) {
        let _ = win.hide();
        schedule_aux_window_reclaim_if_enabled(app, FILTER_WINDOW_LABEL, &FILTER_IDLE_SEQ);
    }
    Ok(())
}

#[tauri::command]
pub fn resize_filter_popover(
    app: AppHandle,
    request_id: u64,
    kind: String,
    height: f64,
    extra_bottom: Option<f64>,
) -> Result<f64, String> {
    if !height.is_finite() || height < 44.0 {
        return Ok(0.0);
    }
    if FILTER_OPEN_SEQ.load(Ordering::SeqCst) != request_id
        || !FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst)
    {
        return Ok(0.0);
    }
    let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) else {
        return Ok(0.0);
    };
    if !win.is_visible().unwrap_or(false) {
        return Ok(0.0);
    }
    let state = app.state::<WindowManagerState>();
    let Some(ctx) = state.filter_context.lock().ok().and_then(|g| g.clone()) else {
        return Ok(0.0);
    };
    if ctx.request_id != request_id || ctx.kind != kind || ctx.kind == "filter" {
        return Ok(0.0);
    }
    let (req_w, _) = initial_size_for_popover(&ctx);
    let (wl, wt, wr, wb, sf) = resolve_filter_work_bounds(&app, &ctx);
    let (pos_x, pos_y, cw, ch, applied_extra) = compute_filter_rect_with_extra_bottom_in_bounds(
        (wl, wt, wr, wb),
        &ctx.align,
        ctx.anchor_left_x,
        ctx.anchor_right_x,
        ctx.anchor_top_y,
        ctx.anchor_bottom_y,
        req_w,
        height,
        extra_bottom.unwrap_or(0.0),
    );

    let scale = win.scale_factor().unwrap_or(sf);
    let needs_resize = win
        .inner_size()
        .ok()
        .map(|sz| {
            let cur = sz.to_logical::<f64>(scale);
            (cur.width - cw).abs() > 0.8 || (cur.height - ch).abs() > 0.8
        })
        .unwrap_or(true)
        || win
            .outer_position()
            .ok()
            .map(|pos| {
                let cur = pos.to_logical::<f64>(scale);
                (cur.x - pos_x).abs() > 0.8 || (cur.y - pos_y).abs() > 0.8
            })
            .unwrap_or(true);

    if needs_resize {
        set_popover_bounds_atomic_on_main_thread(&win, pos_x, pos_y, cw, ch, sf, false);
    }
    Ok(applied_extra)
}

#[tauri::command]
pub fn get_filter_context(app: AppHandle) -> Option<FilterWindowPayload> {
    FILTER_WEBVIEW_MOUNTED.store(true, Ordering::SeqCst);
    if !FILTER_LOGICAL_VISIBLE.load(Ordering::SeqCst) {
        return None;
    }
    let state = app.state::<WindowManagerState>();
    state.filter_context.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn close_filter_popover(app: AppHandle) {
    hide_filter_popover_clean(&app, false);
}

fn compute_reminder_popup_position(
    app: &AppHandle,
    corner: &str,
    w: f64,
    h: f64,
) -> (f64, f64) {
    let primary_scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);

    let (work_left, work_top, work_w, work_h) =
        get_primary_work_area_logical(primary_scale).unwrap_or_else(|| {
            if let Ok(Some(mon)) = app.primary_monitor() {
                let sf = mon.scale_factor().max(1.0);
                let pos = mon.position();
                let sz = mon.size();
                (
                    pos.x as f64 / sf,
                    pos.y as f64 / sf,
                    sz.width as f64 / sf,
                    (sz.height as f64 / sf - 48.0).max(240.0),
                )
            } else {
                (0.0, 0.0, 1440.0, 860.0)
            }
        });

    let margin = 16.0;
    match corner {
        "top_right" => (
            (work_left + work_w - w - margin).max(work_left + 8.0),
            work_top + margin,
        ),
        "center" => (
            work_left + ((work_w - w) * 0.5).max(8.0),
            work_top + ((work_h - h) * 0.42).max(16.0),
        ),
        _ => (
            (work_left + work_w - w - margin).max(work_left + 8.0),
            (work_top + work_h - h - margin).max(work_top + 16.0),
        ),
    }
}

fn reminder_popup_size(count: usize) -> (f64, f64) {
    let visible_cards = count.max(1).min(3) as f64;
    let h = (visible_cards * 138.0 + 48.0).clamp(186.0, 462.0);
    (348.0, h)
}

pub fn push_reminder_alerts(
    app: &AppHandle,
    alerts: Vec<ReminderAlertPayload>,
) -> Result<(), String> {
    if alerts.is_empty() {
        return Ok(());
    }

    let state = app.state::<WindowManagerState>();
    let popup_pos_pref = state
        .layout
        .lock()
        .map(|g| g.notification_config.popup_position.clone())
        .unwrap_or_else(|_| default_popup_position());

    let snapshot = {
        let mut guard = state
            .active_reminders
            .lock()
            .map_err(|_| "Reminder mutex poisoned".to_string())?;
        for alert in alerts {
            if let Some(idx) = guard.iter().position(|a| a.alert_key == alert.alert_key) {
                guard.remove(idx);
            }
            guard.push(alert);
        }
        if guard.len() > 20 {
            let overflow = guard.len() - 20;
            guard.drain(0..overflow);
        }
        guard.clone()
    };

    let (pw, ph) = reminder_popup_size(snapshot.len());
    let (pos_x, pos_y) = compute_reminder_popup_position(app, &popup_pos_pref, pw, ph);

    REMINDER_WINDOW_SEQ.fetch_add(1, Ordering::SeqCst);

    if let Some(existing) = app.get_webview_window(REMINDER_WINDOW_LABEL) {
        let _ = existing.set_size(Size::Logical(LogicalSize::new(pw, ph)));
        let _ = existing.set_position(Position::Logical(LogicalPosition::new(pos_x, pos_y)));
        let _ = app.emit("reminder:alerts-updated", &snapshot);
        show_popover_window_on_main_thread(&existing, false);
        return Ok(());
    }

    let builder = WebviewWindowBuilder::new(
        app,
        REMINDER_WINDOW_LABEL,
        WebviewUrl::App(format!("index.html?windowLabel={REMINDER_WINDOW_LABEL}").into()),
    )
    .title("待办提醒")
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .position(pos_x, pos_y)
    .inner_size(pw, ph);

    #[cfg(target_os = "windows")]
    let builder = builder.no_redirection_bitmap(true);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create reminder popup window: {e}"))?;

    #[cfg(target_os = "windows")]
    let hwnd_key = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_key: isize = 0;
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            unregister_popover_hwnd(hwnd_key);
        }
    });

    configure_popover_window_on_main_thread(&win);
    let _ = app.emit("reminder:alerts-updated", &snapshot);
    show_popover_window_on_main_thread(&win, false);
    Ok(())
}

#[tauri::command]
pub fn update_notification_config(
    app: AppHandle,
    mut notification_config: NotificationConfig,
) -> Result<(), String> {
    notification_config.auto_dismiss_sec = notification_config.auto_dismiss_sec.min(300);
    notification_config.default_snooze_minutes =
        notification_config.default_snooze_minutes.clamp(1, 240);
    notification_config.due_without_reminder_time =
        normalize_hhmm_or_default(&notification_config.due_without_reminder_time, "09:00");

    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.notification_config = notification_config;
    }
    state.save_layout();
    broadcast_layout(&app);
    Ok(())
}

#[tauri::command]
pub fn get_active_reminders(app: AppHandle) -> Vec<ReminderAlertPayload> {
    let state = app.state::<WindowManagerState>();
    state
        .active_reminders
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

fn request_close_reminder_window(app: &AppHandle) {
    let close_seq = REMINDER_WINDOW_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(win) = app.get_webview_window(REMINDER_WINDOW_LABEL) {
        let _ = app.emit("reminder:begin-close", close_seq);
        let win_c = win.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(560)).await;
            if REMINDER_WINDOW_SEQ.load(Ordering::SeqCst) == close_seq {
                let _ = win_c.close();
            }
        });
    }
}

#[tauri::command]
pub fn finalize_reminder_popup_close(app: AppHandle, close_seq: u64) {
    if REMINDER_WINDOW_SEQ.load(Ordering::SeqCst) != close_seq {
        return;
    }
    if let Some(win) = app.get_webview_window(REMINDER_WINDOW_LABEL) {
        let _ = win.close();
    }
}

fn sync_or_close_reminder_window(app: &AppHandle, remaining: Vec<ReminderAlertPayload>) {
    if remaining.is_empty() {
        request_close_reminder_window(app);
        return;
    }

    let state = app.state::<WindowManagerState>();
    let popup_pos_pref = state
        .layout
        .lock()
        .map(|g| g.notification_config.popup_position.clone())
        .unwrap_or_else(|_| default_popup_position());
    let (pw, ph) = reminder_popup_size(remaining.len());
    let (pos_x, pos_y) = compute_reminder_popup_position(app, &popup_pos_pref, pw, ph);

    if let Some(win) = app.get_webview_window(REMINDER_WINDOW_LABEL) {
        let _ = win.set_size(Size::Logical(LogicalSize::new(pw, ph)));
        let _ = win.set_position(Position::Logical(LogicalPosition::new(pos_x, pos_y)));
    }
    let _ = app.emit("reminder:alerts-updated", &remaining);
}

#[tauri::command]
pub fn dismiss_reminder_alert(app: AppHandle, alert_key: String) {
    let state = app.state::<WindowManagerState>();
    let remaining = {
        let Ok(mut guard) = state.active_reminders.lock() else {
            return;
        };
        guard.retain(|a| a.alert_key != alert_key);
        guard.clone()
    };
    sync_or_close_reminder_window(&app, remaining);
}

#[tauri::command]
pub fn clear_reminder_alerts(app: AppHandle) {
    let state = app.state::<WindowManagerState>();
    if let Ok(mut guard) = state.active_reminders.lock() {
        guard.clear();
    };
    request_close_reminder_window(&app);
}

#[tauri::command]
pub fn snooze_reminder_alert(app: AppHandle, alert_key: String, snooze_minutes: u16) {
    let state = app.state::<WindowManagerState>();
    let (popped, remaining) = {
        let Ok(mut guard) = state.active_reminders.lock() else {
            return;
        };
        let found = guard
            .iter()
            .position(|a| a.alert_key == alert_key)
            .map(|idx| guard.remove(idx));
        (found, guard.clone())
    };
    if let Some(alert) = popped {
        crate::reminder_daemon::enqueue_snoozed_reminder(alert, snooze_minutes.clamp(1, 240));
    }
    sync_or_close_reminder_window(&app, remaining);
}

#[tauri::command]
pub async fn send_test_reminder(app: AppHandle) -> Result<(), String> {
    crate::reminder_daemon::trigger_test_reminder(&app)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://github.com/GShex/vikunja-floating-window") {
        return Err("仅允许打开本项目的 GitHub Release 链接".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("打开浏览器失败: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = trimmed;
        Err("当前系统暂不支持外部链接调用".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        compute_filter_rect_in_bounds, compute_filter_rect_with_extra_bottom_in_bounds,
        normalize_hhmm_or_default, GeneralConfig, NotificationConfig,
    };

    #[test]
    fn notification_config_due_without_reminder_time_defaults_and_normalizes() {
        let legacy: NotificationConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(legacy.due_without_reminder_time, "09:00");

        let explicit: NotificationConfig =
            serde_json::from_str(r#"{"dueWithoutReminderTime":"15:00"}"#).unwrap();
        assert_eq!(explicit.due_without_reminder_time, "15:00");
        let json = serde_json::to_string(&explicit).unwrap();
        assert!(json.contains(r#""dueWithoutReminderTime":"15:00""#));

        assert_eq!(normalize_hhmm_or_default("9:5", "09:00"), "09:05");
        assert_eq!(normalize_hhmm_or_default("00:00", "09:00"), "00:00");
        assert_eq!(normalize_hhmm_or_default("", "09:00"), "09:00");
        assert_eq!(normalize_hhmm_or_default("25:99", "09:00"), "09:00");
    }

    #[test]
    fn general_config_month_week_start_day_defaults_and_roundtrips() {
        let legacy: GeneralConfig = serde_json::from_str(r#"{"weekStartDay":"sunday"}"#).unwrap();
        assert_eq!(legacy.week_start_day, "sunday");
        assert_eq!(legacy.month_week_start_day, "monday");

        let explicit: GeneralConfig =
            serde_json::from_str(r#"{"weekStartDay":"monday","monthWeekStartDay":"sunday"}"#)
                .unwrap();
        assert_eq!(explicit.week_start_day, "monday");
        assert_eq!(explicit.month_week_start_day, "sunday");

        let json = serde_json::to_string(&explicit).unwrap();
        assert!(json.contains(r#""monthWeekStartDay":"sunday""#));
    }

    #[test]
    fn general_config_release_idle_aux_windows_defaults_false_and_roundtrips() {
        let legacy: GeneralConfig = serde_json::from_str("{}").unwrap();
        assert!(!legacy.release_idle_aux_windows);
        assert!(!GeneralConfig::default().release_idle_aux_windows);

        let explicit: GeneralConfig =
            serde_json::from_str(r#"{"releaseIdleAuxWindows":true}"#).unwrap();
        assert!(explicit.release_idle_aux_windows);

        let json = serde_json::to_string(&explicit).unwrap();
        assert!(json.contains(r#""releaseIdleAuxWindows":true"#));
    }

    #[test]
    fn project_color_modes_and_sync_default_and_roundtrip() {
        use super::{PersistedLayoutState, WidgetThemeConfig, WidgetThemeOverride};

        let legacy_gen: GeneralConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(legacy_gen.project_color_sync_mode, "one_way");
        assert!(!legacy_gen.show_common_festivals);

        let explicit_gen: GeneralConfig =
            serde_json::from_str(r#"{"projectColorSyncMode":"two_way","showCommonFestivals":true}"#)
                .unwrap();
        assert_eq!(explicit_gen.project_color_sync_mode, "two_way");
        assert!(explicit_gen.show_common_festivals);
        let gen_json = serde_json::to_string(&explicit_gen).unwrap();
        assert!(gen_json.contains(r#""projectColorSyncMode":"two_way""#));
        assert!(gen_json.contains(r#""showCommonFestivals":true"#));

        let legacy_theme: WidgetThemeConfig = serde_json::from_str(
            r##"{"tintColor":"#0d1410","tintOpacity":12,"textColor":"#FFFFFF","textShadow":true,"gridLineOpacity":16,"accentColor":"#F4C2D7","taskBarOpacity":78}"##,
        )
        .unwrap();
        assert_eq!(legacy_theme.task_color_mode, "project");

        let explicit_theme_json = serde_json::to_string(&WidgetThemeConfig {
            task_color_mode: "unified".to_string(),
            ..WidgetThemeConfig::default()
        })
        .unwrap();
        assert!(explicit_theme_json.contains(r#""taskColorMode":"unified""#));

        let ov: WidgetThemeOverride =
            serde_json::from_str(r#"{"taskColorMode":"unified"}"#).unwrap();
        assert_eq!(ov.task_color_mode.as_deref(), Some("unified"));

        let layout = PersistedLayoutState::default();
        assert!(layout.unified_project_colors.is_empty());
        assert!(layout.widgets[0].custom_project_colors.is_none());
        assert!(layout.widgets[0].custom_unified_project_colors.is_none());
        let layout_json = serde_json::to_string(&layout).unwrap();
        let roundtrip: PersistedLayoutState = serde_json::from_str(&layout_json).unwrap();
        assert!(roundtrip.unified_project_colors.is_empty());
        assert!(roundtrip.widgets[0].custom_project_colors.is_none());
        assert!(roundtrip.widgets[0].custom_unified_project_colors.is_none());
    }

    #[test]
    fn weather_config_defaults_to_tencent_and_roundtrips_district_fields() {
        use super::WeatherConfig;

        let legacy: WeatherConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(legacy.provider, "tencent");
        assert!(legacy.province_name.is_empty());
        assert!(legacy.parent_city_name.is_empty());
        assert!(legacy.district_short.is_empty());
        assert!(legacy.latitude.is_none());
        assert!(legacy.longitude.is_none());

        let explicit: WeatherConfig = serde_json::from_str(
            r#"{"enabled":true,"provider":"tencent","autoLocate":false,"stationCode":"101070606","cityName":"振兴区","provinceName":"辽宁省","parentCityName":"丹东市","districtShort":"振兴","latitude":40.103,"longitude":124.361}"#,
        )
        .unwrap();
        assert_eq!(explicit.provider, "tencent");
        assert_eq!(explicit.city_name, "振兴区");
        assert_eq!(explicit.province_name, "辽宁省");
        assert_eq!(explicit.parent_city_name, "丹东市");
        assert_eq!(explicit.district_short, "振兴");
        assert_eq!(explicit.latitude, Some(40.103));
        assert_eq!(explicit.longitude, Some(124.361));

        let json = serde_json::to_string(&explicit).unwrap();
        assert!(json.contains(r#""provinceName":"辽宁省""#));
        assert!(json.contains(r#""parentCityName":"丹东市""#));
        assert!(json.contains(r#""districtShort":"振兴""#));
    }

    #[test]
    fn filter_popover_rect_preserves_full_height_and_shifts_within_work_area() {
        // 1) 在底部附近打开（下方不足 532px、上方足够）：上翻至按钮上方并保持完整 532px 高度
        let work = (0.0, 0.0, 1920.0, 1032.0);
        let (x, y, w, h) = compute_filter_rect_in_bounds(
            work,
            "right",
            1780.0,
            1880.0,
            760.0,
            796.0,
            292.0,
            532.0,
        );
        assert_eq!(w, 292.0);
        assert_eq!(h, 532.0);
        assert_eq!(x, 1880.0 - 292.0);
        assert_eq!(y, 760.0 - 6.0 - 532.0);

        // 2) 在较矮屏幕中部打开（上下均不足 532px）：贴工作区底部对齐且仍保持完整 532px 高度
        let short_work = (0.0, 0.0, 1280.0, 760.0);
        let (sx, sy, sw, sh) = compute_filter_rect_in_bounds(
            short_work,
            "right",
            1140.0,
            1240.0,
            400.0,
            436.0,
            292.0,
            532.0,
        );
        assert_eq!(sw, 292.0);
        assert_eq!(sh, 532.0);
        assert_eq!(sx, 1240.0 - 292.0);
        assert_eq!(sy, 760.0 - 532.0 - 8.0);
    }

    #[test]
    fn filter_popover_extra_bottom_keeps_card_position_and_clamps_to_work_area() {
        let work = (0.0, 0.0, 1920.0, 1032.0);
        // 1) 下方空间充足：x/y/w 不变，总高度精确增加 extra_bottom
        let (bx, by, bw, bh) =
            compute_filter_rect_in_bounds(work, "right", 1400.0, 1600.0, 100.0, 132.0, 306.0, 580.0);
        let (ex, ey, ew, eh, applied) = compute_filter_rect_with_extra_bottom_in_bounds(
            work, "right", 1400.0, 1600.0, 100.0, 132.0, 306.0, 580.0, 200.0,
        );
        assert_eq!((ex, ey, ew), (bx, by, bw));
        assert_eq!(applied, 200.0);
        assert_eq!(eh, bh + 200.0);

        // 2) 下方剩余空间不足：保持卡片 y 不上移，透明延伸高度截断至工作区底边 - 4px
        let (nx, ny, nw, nh) =
            compute_filter_rect_in_bounds(work, "right", 1400.0, 1600.0, 300.0, 332.0, 306.0, 580.0);
        let (cx, cy, cw, ch, clamped_extra) = compute_filter_rect_with_extra_bottom_in_bounds(
            work, "right", 1400.0, 1600.0, 300.0, 332.0, 306.0, 580.0, 220.0,
        );
        let expected_extra = 1032.0 - 4.0 - (ny + nh);
        assert_eq!((cx, cy, cw), (nx, ny, nw));
        assert_eq!(clamped_extra, expected_extra);
        assert_eq!(ch, nh + expected_extra);
    }
}
