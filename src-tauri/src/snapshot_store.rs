use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VikunjaSnapshot {
    pub tasks: Vec<Value>,
    pub projects: Vec<Value>,
    pub labels: Vec<Value>,
    pub pending_mutations: Vec<Value>,
    pub last_synced_at: Option<String>,
    pub sync_error: Option<String>,
    #[serde(default)]
    pub is_syncing: bool,
}

pub struct SnapshotStoreState {
    pub snapshot: Mutex<VikunjaSnapshot>,
    snapshot_path: PathBuf,
}

impl SnapshotStoreState {
    pub fn load_or_init(app: &AppHandle) -> Self {
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let _ = fs::create_dir_all(&dir);
        let snapshot_path = dir.join("vikunja_snapshot.json");

        let mut snapshot: VikunjaSnapshot = fs::read_to_string(&snapshot_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        snapshot.is_syncing = false;

        Self {
            snapshot: Mutex::new(snapshot),
            snapshot_path,
        }
    }

    pub fn save_to_disk(&self) {
        if let Ok(guard) = self.snapshot.lock() {
            if let Ok(json) = serde_json::to_string(&*guard) {
                let _ = fs::write(&self.snapshot_path, json);
            }
        }
    }
}

#[tauri::command]
pub fn get_vikunja_snapshot(app: AppHandle) -> VikunjaSnapshot {
    let state = app.state::<SnapshotStoreState>();
    state
        .snapshot
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn set_vikunja_snapshot(app: AppHandle, snapshot: VikunjaSnapshot) -> Result<(), String> {
    let state = app.state::<SnapshotStoreState>();
    {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;
        *guard = snapshot.clone();
    }
    state.save_to_disk();
    let _ = app.emit("vikunja:snapshot-updated", &snapshot);
    Ok(())
}

#[tauri::command]
pub fn dispatch_vikunja_mutation(app: AppHandle, mutation: Value) -> Result<(), String> {
    let _ = crate::window_manager::ensure_sync_leader(&app);
    let _ = app.emit("vikunja:execute-mutation", mutation);
    Ok(())
}
