use crate::desktop_embed::{
    attach_to_desktop_on_main_thread, evaluate_window_edge_dock, find_snapped_widget_cluster,
    is_foreground_owned_by, is_widget_busy_for_bounds, native_start_move_drag,
    native_start_resize_drag, set_native_interaction_config, set_pinned_state,
    set_widget_edge_hide, set_widget_edge_hide_only, set_widget_popup_open, set_widget_snap_group,
    set_window_visibility_controlled, NativeInteractionConfig,
};
use crate::vibrancy::{apply_backdrop_on_main_thread, apply_backdrop, BackdropEffect};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

pub const SETTINGS_WINDOW_LABEL: &str = "vikunja-settings";
pub const EDITOR_WINDOW_LABEL: &str = "vikunja-task-editor";
pub const FILTER_WINDOW_LABEL: &str = "vikunja-filter-popover";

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
    pub backdrop: BackdropEffect,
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
    #[serde(default = "default_rest_badge_color")]
    pub rest_badge_color: String,
    #[serde(default = "default_work_badge_color")]
    pub work_badge_color: String,
    #[serde(default = "default_task_text_opacity")]
    pub task_text_opacity: u8,
    #[serde(default)]
    pub task_text_color: String,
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

fn default_rest_badge_color() -> String {
    "#F8FAFC".to_string()
}

fn default_work_badge_color() -> String {
    "#FCD34D".to_string()
}

impl Default for WidgetThemeConfig {
    fn default() -> Self {
        Self {
            backdrop: BackdropEffect::Transparent,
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
            rest_badge_color: default_rest_badge_color(),
            work_badge_color: default_work_badge_color(),
            task_text_opacity: default_task_text_opacity(),
            task_text_color: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetThemeOverride {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backdrop: Option<BackdropEffect>,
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
    pub rest_badge_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_badge_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_text_opacity: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_text_color: Option<String>,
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
    "nmc".to_string()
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
        }
    }
}

fn default_editor_width() -> u16 {
    388
}

fn default_editor_height() -> u16 {
    620
}

fn default_edge_peek_width() -> u8 {
    6
}

fn default_edge_hide_delay_ms() -> u16 {
    320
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
}

impl Default for GeneralConfig {
    fn default() -> Self {
        Self {
            edge_hide_enabled: true,
            edge_peek_width: default_edge_peek_width(),
            edge_hide_delay_ms: default_edge_hide_delay_ms(),
            magnetic_snap_enabled: true,
            magnetic_snap_threshold: default_magnetic_snap_threshold(),
            magnetic_snap_gap: default_magnetic_snap_gap(),
            default_due_time: default_due_time_str(),
            default_priority: 0,
            create_trigger_mode: default_create_trigger_mode(),
            quick_add_open_details: false,
        }
    }
}

impl GeneralConfig {
    pub fn to_native_interaction(&self) -> NativeInteractionConfig {
        NativeInteractionConfig {
            edge_hide_enabled: self.edge_hide_enabled,
            edge_peek_px: self.edge_peek_width.clamp(3, 16) as i32,
            edge_hide_delay_ms: self.edge_hide_delay_ms.clamp(100, 1500) as u64,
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
    pub project_colors: HashMap<String, String>,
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
            }],
            custom_presets: Vec::new(),
            default_reminder_offsets: Vec::new(),
            editor_width: default_editor_width(),
            editor_height: default_editor_height(),
            editor_title_wrap: true,
            weather_config: WeatherConfig::default(),
            general_config: GeneralConfig::default(),
            project_colors: HashMap::new(),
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterWindowPayload {
    pub source_widget_id: String,
    pub anchor_right_x: f64,
    pub anchor_bottom_y: f64,
    pub anchor_top_y: f64,
}

pub struct WindowManagerState {
    pub layout: Mutex<PersistedLayoutState>,
    pub sync_leader: Mutex<Option<String>>,
    pub dragging_windows: Mutex<HashMap<String, bool>>,
    pub settings_context: Mutex<SettingsContextPayload>,
    pub editor_context: Mutex<Option<EditorWindowPayload>>,
    pub filter_context: Mutex<Option<FilterWindowPayload>>,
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
        if layout.editor_width == 368 && layout.editor_height == 510 {
            layout.editor_width = default_editor_width();
            layout.editor_height = default_editor_height();
        }
        if layout.general_config.default_due_time == "23:59" {
            layout.general_config.default_due_time.clear();
        }
        set_native_interaction_config(layout.general_config.to_native_interaction());

        Self {
            layout: Mutex::new(layout),
            sync_leader: Mutex::new(None),
            dragging_windows: Mutex::new(HashMap::new()),
            settings_context: Mutex::new(SettingsContextPayload {
                tab: "appearance".to_string(),
                target_widget_id: None,
            }),
            editor_context: Mutex::new(None),
            filter_context: Mutex::new(None),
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
                    if let Some(b) = ov.backdrop {
                        theme.backdrop = b;
                    }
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
        ViewMode::Week => (320.0, 320.0),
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

pub fn spawn_widget_window(app: &AppHandle, config: &WidgetInstanceConfig) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(&config.id) {
        let _ = set_window_visibility_controlled(&existing, true);
        return Ok(existing);
    }

    let url_str = format!("index.html?windowLabel={}", config.id);
    let (min_w, min_h) = min_size_for_mode(config.view_mode);

    let builder = WebviewWindowBuilder::new(app, &config.id, WebviewUrl::App(url_str.into()))
        .title(format!("Vikunja Widget ({})", config.id))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .visible(false)
        .position(config.bounds.x, config.bounds.y)
        .inner_size(config.bounds.width, config.bounds.height)
        .min_inner_size(min_w, min_h);

    let window = builder
        .build()
        .map_err(|e| format!("Failed to build widget window {}: {e}", config.id))?;

    let state = app.state::<WindowManagerState>();
    let theme = state.effective_theme_for(&config.id);
    let pinned = config.pinned_to_desktop;
    let widget_edge_hide = config.edge_hide_enabled;
    let snap_group_id = config.snap_group_id.clone();
    let should_show = config.visible;
    let win_for_main = window.clone();
    let app_handle = app.clone();
    let app_for_main = app.clone();
    let widget_id = config.id.clone();
    let wid_for_main = config.id.clone();

    let _ = window.run_on_main_thread(move || {
        let _ = attach_to_desktop_on_main_thread(&win_for_main, pinned, widget_edge_hide);
        set_widget_snap_group(&wid_for_main, snap_group_id.clone());
        apply_backdrop_on_main_thread(
            &win_for_main,
            theme.backdrop,
            &theme.tint_color,
            theme.tint_opacity,
            theme.blur_intensity,
        );
        if should_show {
            let _ = win_for_main.show();
            let _ = attach_to_desktop_on_main_thread(&win_for_main, pinned, widget_edge_hide);
            set_widget_snap_group(&wid_for_main, snap_group_id);
            evaluate_window_edge_dock(&app_for_main, &wid_for_main);
        }
    });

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

    let mut group_leaders: Vec<String> = Vec::new();
    let mut seen_groups: std::collections::HashSet<String> = std::collections::HashSet::new();
    for cfg in &configs {
        let _ = spawn_widget_window(app, cfg);
        if cfg.visible {
            if let Some(ref gid) = cfg.snap_group_id {
                if seen_groups.insert(gid.clone()) {
                    group_leaders.push(cfg.id.clone());
                }
            }
        }
    }

    if !group_leaders.is_empty() {
        let app_c = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(180)).await;
            for wid in group_leaders {
                evaluate_window_edge_dock(&app_c, &wid);
            }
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
    let state = app.state::<WindowManagerState>();
    let resolved_target = target_widget_id.or_else(|| {
        state
            .layout
            .lock()
            .ok()
            .and_then(|l| l.widgets.first().map(|w| w.id.clone()))
    });
    let next_ctx = SettingsContextPayload {
        tab: tab.to_string(),
        target_widget_id: resolved_target,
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
        "auth" => "账号与同步",
        "general" => "常规设置",
        _ => "外观设置",
    };

    let win = WebviewWindowBuilder::new(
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

    let win_clone = win.clone();
    let _ = win.run_on_main_thread(move || {
        apply_backdrop_on_main_thread(&win_clone, BackdropEffect::Acrylic, "#14181c", 72, 75);
    });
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
            if let Ok(guard) = state.layout.lock() {
                if let Some(cfg) = guard.widgets.iter().find(|w| w.id == id) {
                    let _ = spawn_widget_window(app, cfg);
                }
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
        if let Some(win) = app.get_webview_window(&id) {
            let theme = state.effective_theme_for(&id);
            let _ = apply_backdrop(
                &win,
                theme.backdrop,
                theme.tint_color,
                theme.tint_opacity,
                theme.blur_intensity,
            );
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

#[tauri::command]
pub fn preview_global_theme(app: AppHandle, theme: WidgetThemeConfig) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.global_theme = theme;
    }
    apply_theme_to_all_or_target(&app, None);
    Ok(())
}

#[tauri::command]
pub fn update_global_theme(app: AppHandle, theme: WidgetThemeConfig) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.global_theme = theme;
    }
    state.save_layout();
    apply_theme_to_all_or_target(&app, None);
    Ok(())
}

fn apply_widget_config_internal(
    app: &AppHandle,
    config: WidgetInstanceConfig,
    persist: bool,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let mut prev_pinned = config.pinned_to_desktop;
    let mut prev_edge_hide = config.edge_hide_enabled;
    let mut synced_group_members: Vec<String> = Vec::new();
    {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        if let Some(existing) = guard.widgets.iter_mut().find(|w| w.id == config.id) {
            prev_pinned = existing.pinned_to_desktop;
            prev_edge_hide = existing.edge_hide_enabled;
            *existing = config.clone();
        } else {
            guard.widgets.push(config.clone());
        }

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

    set_widget_snap_group(&config.id, config.snap_group_id.clone());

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
        let (min_w, min_h) = min_size_for_mode(config.view_mode);
        let _ = win.set_min_size(Some(Size::Logical(LogicalSize::new(min_w, min_h))));
        let theme = state.effective_theme_for(&config.id);
        let _ = apply_backdrop(
            &win,
            theme.backdrop,
            theme.tint_color,
            theme.tint_opacity,
            theme.blur_intensity,
        );
        evaluate_window_edge_dock(app, &config.id);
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

#[tauri::command]
pub fn set_window_backdrop(
    app: AppHandle,
    widget_id: String,
    backdrop: BackdropEffect,
    tint_color: String,
    tint_opacity: u8,
    blur_intensity: u8,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&widget_id) {
        apply_backdrop(&win, backdrop, tint_color, tint_opacity, blur_intensity)?;
    }
    Ok(())
}

#[tauri::command]
pub fn begin_interactive_move_resize(app: AppHandle, widget_id: String) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    if let Ok(mut map) = state.dragging_windows.lock() {
        map.insert(widget_id.clone(), true);
    }
    let theme = state.effective_theme_for(&widget_id);
    if theme.blur_intensity > 0 || matches!(theme.backdrop, BackdropEffect::Acrylic) {
        if let Some(win) = app.get_webview_window(&widget_id) {
            crate::vibrancy::clear_for_drag(&win)?;
        }
    }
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
pub fn end_interactive_move_resize(app: AppHandle, widget_id: String) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    if let Ok(mut map) = state.dragging_windows.lock() {
        map.remove(&widget_id);
    }
    if let Some(win) = app.get_webview_window(&widget_id) {
        sync_window_bounds(&app, &win, &widget_id);
        evaluate_window_edge_dock(&app, &widget_id);
        let theme = state.effective_theme_for(&widget_id);
        apply_backdrop(
            &win,
            theme.backdrop,
            theme.tint_color,
            theme.tint_opacity,
            theme.blur_intensity,
        )?;
    }
    Ok(())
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
pub fn update_general_config(app: AppHandle, general_config: GeneralConfig) -> Result<(), String> {
    let trimmed_due = general_config.default_due_time.trim().to_string();
    let sanitized = GeneralConfig {
        edge_hide_enabled: general_config.edge_hide_enabled,
        edge_peek_width: general_config.edge_peek_width.clamp(3, 16),
        edge_hide_delay_ms: general_config.edge_hide_delay_ms.clamp(100, 1500),
        magnetic_snap_enabled: general_config.magnetic_snap_enabled,
        magnetic_snap_threshold: general_config.magnetic_snap_threshold.clamp(4, 32),
        magnetic_snap_gap: general_config.magnetic_snap_gap.clamp(0, 20),
        default_due_time: if trimmed_due == "23:59" {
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
    };
    set_native_interaction_config(sanitized.to_native_interaction());

    let state = app.state::<WindowManagerState>();
    let ids: Vec<String> = {
        let mut guard = state
            .layout
            .lock()
            .map_err(|_| "Layout mutex poisoned".to_string())?;
        guard.general_config = sanitized;
        guard.widgets.iter().map(|w| w.id.clone()).collect()
    };
    state.save_layout();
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

fn compute_editor_position(
    app: &AppHandle,
    payload: &EditorWindowPayload,
    width: f64,
    height: f64,
) -> (f64, f64) {
    let mut bounds: Vec<(f64, f64, f64, f64)> = Vec::new();
    if let Ok(list) = app.available_monitors() {
        for m in list {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((pos.x, pos.y, pos.x + sz.width, pos.y + sz.height));
        }
    }
    if bounds.is_empty() {
        if let Ok(Some(m)) = app.primary_monitor() {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((pos.x, pos.y, pos.x + sz.width, pos.y + sz.height));
        }
    }

    let (ml, mt, mr, mb) = bounds
        .iter()
        .find(|&&(l, t, r, b)| {
            payload.anchor_right_x >= l
                && payload.anchor_right_x <= r
                && payload.anchor_y >= t
                && payload.anchor_y <= b
        })
        .copied()
        .or_else(|| bounds.first().copied())
        .unwrap_or((0.0, 0.0, 1920.0, 1080.0));

    let x = if payload.anchor_right_x + width + 10.0 <= mr {
        payload.anchor_right_x + 8.0
    } else if payload.anchor_left_x - width - 10.0 >= ml {
        payload.anchor_left_x - width - 8.0
    } else {
        let max_x = (mr - width - 12.0).max(ml + 12.0);
        payload.anchor_right_x.clamp(ml + 12.0, max_x)
    };
    let max_y = (mb - height - 42.0).max(mt + 12.0);
    let y = payload.anchor_y.clamp(mt + 12.0, max_y);
    (x, y)
}

#[tauri::command]
pub async fn open_task_editor(
    app: AppHandle,
    payload: EditorWindowPayload,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    set_widget_popup_open(&payload.source_widget_id, true);
    if let Ok(mut guard) = state.editor_context.lock() {
        *guard = Some(payload.clone());
    }

    let (ed_w, ed_h) = state
        .layout
        .lock()
        .map(|g| (g.editor_width.max(320) as f64, g.editor_height.max(420) as f64))
        .unwrap_or((388.0, 620.0));

    let (pos_x, pos_y) = compute_editor_position(&app, &payload, ed_w, ed_h);

    if let Some(existing) = app.get_webview_window(EDITOR_WINDOW_LABEL) {
        let _ = existing.set_size(Size::Logical(LogicalSize::new(ed_w, ed_h)));
        let _ = existing.set_position(Position::Logical(LogicalPosition::new(pos_x, pos_y)));
        let _ = app.emit("editor:open-target", &payload);
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        &app,
        EDITOR_WINDOW_LABEL,
        WebviewUrl::App(format!("index.html?windowLabel={EDITOR_WINDOW_LABEL}").into()),
    )
    .title("编辑待办事项")
    .decorations(false)
    .transparent(true)
    .background_color(tauri::window::Color(22, 26, 31, 255))
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(true)
    .position(pos_x, pos_y)
    .inner_size(ed_w, ed_h)
    .min_inner_size(320.0, 420.0)
    .build()
    .map_err(|e| format!("Failed to create task editor window: {e}"))?;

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
            let app_c = app_ev.clone();
            let win_c = win_ev.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(90)).await;
                if !win_c.is_focused().unwrap_or(false) && !is_foreground_owned_by(hwnd_key) {
                    let _ = win_c.hide();
                    let state = app_c.state::<WindowManagerState>();
                    if let Some(ctx) = state.editor_context.lock().ok().and_then(|g| g.clone()) {
                        set_widget_popup_open(&ctx.source_widget_id, false);
                    }
                }
            });
        }
        _ => {}
    });

    Ok(())
}

#[tauri::command]
pub fn get_editor_context(app: AppHandle) -> Option<EditorWindowPayload> {
    let state = app.state::<WindowManagerState>();
    state.editor_context.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn close_task_editor(app: AppHandle) {
    if let Some(win) = app.get_webview_window(EDITOR_WINDOW_LABEL) {
        let _ = win.hide();
    }
    let state = app.state::<WindowManagerState>();
    if let Some(ctx) = state.editor_context.lock().ok().and_then(|g| g.clone()) {
        set_widget_popup_open(&ctx.source_widget_id, false);
    }
}

fn compute_filter_position(
    app: &AppHandle,
    payload: &FilterWindowPayload,
    width: f64,
    height: f64,
) -> (f64, f64) {
    let mut bounds: Vec<(f64, f64, f64, f64)> = Vec::new();
    if let Ok(list) = app.available_monitors() {
        for m in list {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((pos.x, pos.y, pos.x + sz.width, pos.y + sz.height));
        }
    }
    if bounds.is_empty() {
        if let Ok(Some(m)) = app.primary_monitor() {
            let s = m.scale_factor();
            let pos = m.position().to_logical::<f64>(s);
            let sz = m.size().to_logical::<f64>(s);
            bounds.push((pos.x, pos.y, pos.x + sz.width, pos.y + sz.height));
        }
    }

    let (ml, mt, mr, mb) = bounds
        .iter()
        .find(|&&(l, t, r, b)| {
            payload.anchor_right_x >= l
                && payload.anchor_right_x <= r
                && payload.anchor_bottom_y >= t
                && payload.anchor_bottom_y <= b
        })
        .copied()
        .or_else(|| bounds.first().copied())
        .unwrap_or((0.0, 0.0, 1920.0, 1080.0));

    let max_x = (mr - width - 8.0).max(ml + 8.0);
    let x = (payload.anchor_right_x - width).clamp(ml + 8.0, max_x);

    let y = if payload.anchor_bottom_y + 6.0 + height <= mb - 36.0 {
        payload.anchor_bottom_y + 6.0
    } else if payload.anchor_top_y - 6.0 - height >= mt + 8.0 {
        payload.anchor_top_y - 6.0 - height
    } else {
        let max_y = (mb - height - 36.0).max(mt + 8.0);
        (payload.anchor_bottom_y + 6.0).clamp(mt + 8.0, max_y)
    };
    (x, y)
}

#[tauri::command]
pub async fn toggle_filter_popover(
    app: AppHandle,
    payload: FilterWindowPayload,
) -> Result<(), String> {
    let state = app.state::<WindowManagerState>();
    let same_visible = app
        .get_webview_window(FILTER_WINDOW_LABEL)
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false)
        && state
            .filter_context
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|c| c.source_widget_id == payload.source_widget_id))
            .unwrap_or(false);

    if same_visible {
        if let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) {
            let _ = win.hide();
        }
        set_widget_popup_open(&payload.source_widget_id, false);
        return Ok(());
    }

    set_widget_popup_open(&payload.source_widget_id, true);
    if let Ok(mut guard) = state.filter_context.lock() {
        *guard = Some(payload.clone());
    }

    let (fw, fh) = (292.0, 476.0);
    let (pos_x, pos_y) = compute_filter_position(&app, &payload, fw, fh);

    if let Some(existing) = app.get_webview_window(FILTER_WINDOW_LABEL) {
        let _ = existing.set_size(Size::Logical(LogicalSize::new(fw, fh)));
        let _ = existing.set_position(Position::Logical(LogicalPosition::new(pos_x, pos_y)));
        let _ = app.emit("filter:open-target", &payload);
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        &app,
        FILTER_WINDOW_LABEL,
        WebviewUrl::App(format!("index.html?windowLabel={FILTER_WINDOW_LABEL}").into()),
    )
    .title("项目过滤与视图选项")
    .decorations(false)
    .transparent(true)
    .background_color(tauri::window::Color(22, 26, 31, 255))
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(false)
    .position(pos_x, pos_y)
    .inner_size(fw, fh)
    .build()
    .map_err(|e| format!("Failed to create filter popover window: {e}"))?;

    #[cfg(target_os = "windows")]
    let hwnd_key = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_key: isize = 0;

    let app_ev = app.clone();
    let win_ev = win.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            let app_c = app_ev.clone();
            let win_c = win_ev.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(90)).await;
                if !win_c.is_focused().unwrap_or(false) && !is_foreground_owned_by(hwnd_key) {
                    let _ = win_c.hide();
                    let state = app_c.state::<WindowManagerState>();
                    if let Some(ctx) = state.filter_context.lock().ok().and_then(|g| g.clone()) {
                        set_widget_popup_open(&ctx.source_widget_id, false);
                    }
                }
            });
        }
    });

    Ok(())
}

#[tauri::command]
pub fn get_filter_context(app: AppHandle) -> Option<FilterWindowPayload> {
    let state = app.state::<WindowManagerState>();
    state.filter_context.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn close_filter_popover(app: AppHandle) {
    if let Some(win) = app.get_webview_window(FILTER_WINDOW_LABEL) {
        let _ = win.hide();
    }
    let state = app.state::<WindowManagerState>();
    if let Some(ctx) = state.filter_context.lock().ok().and_then(|g| g.clone()) {
        set_widget_popup_open(&ctx.source_widget_id, false);
    }
}
