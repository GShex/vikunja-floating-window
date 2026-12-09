use crate::snapshot_store::SnapshotStoreState;
use chrono::{DateTime, Datelike, Duration, Local, Utc};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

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

pub fn start_reminder_daemon(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let history_path = history_file_path(&app);
        let mut history = load_history(&history_path);
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(30));

        loop {
            ticker.tick().await;
            let now = Utc::now();
            let now_ts = now.timestamp();
            let window_start = now - Duration::minutes(15);

            // 清理 7 天前历史记录
            history.retain(|_, ts| now_ts - *ts < 7 * 86400);

            let (tasks, projects) = {
                let state = app.state::<SnapshotStoreState>();
                let guard = match state.snapshot.lock() {
                    Ok(g) => g,
                    Err(_) => continue,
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

                let reminders = match task.get("reminders").and_then(|v| v.as_array()) {
                    Some(arr) => arr,
                    None => continue,
                };

                for rem in reminders {
                    if let Some(trigger_at) = resolve_reminder_trigger_time(task, rem) {
                        if trigger_at >= window_start && trigger_at <= now {
                            let trig_ts = trigger_at.timestamp();
                            let key = format!("{task_id}:{trig_ts}");
                            if !history.contains_key(&key) {
                                let due_text = parse_valid_rfc3339(
                                    task.get("due_date").and_then(|v| v.as_str()),
                                )
                                .map(|dt| {
                                    dt.with_timezone(&Local)
                                        .format("%m-%d %H:%M")
                                        .to_string()
                                })
                                .unwrap_or_else(|| "即将到期".to_string());

                                let body = format!("[{project_label}] 截止：{due_text}");
                                let _ = app
                                    .notification()
                                    .builder()
                                    .title(format!("⏰ {title}"))
                                    .body(body)
                                    .show();

                                history.insert(key, now_ts);
                                modified = true;
                            }
                        }
                    }
                }
            }

            if modified {
                save_history(&history_path, &history);
            }
        }
    });
}
