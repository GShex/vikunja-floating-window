use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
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
    pub temp_id_map: Mutex<HashMap<i64, i64>>,
    snapshot_path: PathBuf,
}

fn value_id(v: &Value) -> Option<i64> {
    v.get("id").and_then(|x| x.as_i64())
}

fn mutation_id_str(v: &Value) -> Option<&str> {
    v.get("mutationId").and_then(|x| x.as_str())
}

fn dedup_tasks_preserve_order(tasks: Vec<Value>) -> Vec<Value> {
    let mut index_by_id: HashMap<i64, usize> = HashMap::new();
    let mut out: Vec<Value> = Vec::with_capacity(tasks.len());
    for item in tasks {
        if let Some(id) = value_id(&item) {
            if let Some(&idx) = index_by_id.get(&id) {
                out[idx] = item;
            } else {
                index_by_id.insert(id, out.len());
                out.push(item);
            }
        } else {
            out.push(item);
        }
    }
    out
}

fn apply_patch_to_task(task: &mut Value, patch: &Value, next_labels: Option<&Vec<Value>>) {
    if let (Some(task_obj), Some(patch_obj)) = (task.as_object_mut(), patch.as_object()) {
        for (k, v) in patch_obj {
            task_obj.insert(k.clone(), v.clone());
        }
        if let Some(labels) = next_labels {
            task_obj.insert("labels".to_string(), Value::Array(labels.clone()));
        }
    }
}

fn resolve_labels_for_ids(all_labels: &[Value], ids: &[i64]) -> Vec<Value> {
    let id_set: HashSet<i64> = ids.iter().copied().collect();
    all_labels
        .iter()
        .filter(|l| value_id(l).map(|id| id_set.contains(&id)).unwrap_or(false))
        .cloned()
        .collect()
}

fn apply_pending_overlays(tasks: &mut Vec<Value>, pending: &[Value], all_labels: &[Value]) {
    for m in pending {
        let kind = m.get("kind").and_then(|v| v.as_str()).unwrap_or("");
        match kind {
            "update_task" => {
                if let Some(tid) = m.get("taskId").and_then(|v| v.as_i64()) {
                    let patch = m.get("patch").cloned().unwrap_or(Value::Object(Map::new()));
                    let next_labels = m
                        .get("nextLabelIds")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            let ids: Vec<i64> = arr.iter().filter_map(|x| x.as_i64()).collect();
                            resolve_labels_for_ids(all_labels, &ids)
                        });
                    if let Some(existing) = tasks.iter_mut().find(|t| value_id(t) == Some(tid)) {
                        apply_patch_to_task(existing, &patch, next_labels.as_ref());
                    }
                }
            }
            "delete_task" => {
                if let Some(tid) = m.get("taskId").and_then(|v| v.as_i64()) {
                    tasks.retain(|t| value_id(t) != Some(tid));
                }
            }
            _ => {}
        }
    }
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
        snapshot.tasks = dedup_tasks_preserve_order(snapshot.tasks);

        Self {
            snapshot: Mutex::new(snapshot),
            temp_id_map: Mutex::new(HashMap::new()),
            snapshot_path,
        }
    }

    pub fn save_snapshot_value(&self, snap: &VikunjaSnapshot) {
        if let Ok(json) = serde_json::to_string(snap) {
            let _ = fs::write(&self.snapshot_path, json);
        }
    }

    pub fn save_to_disk(&self) {
        if let Ok(guard) = self.snapshot.lock() {
            self.save_snapshot_value(&guard);
        }
    }

    fn resolve_mapped_id(&self, id: i64) -> i64 {
        if id >= 0 {
            return id;
        }
        self.temp_id_map
            .lock()
            .ok()
            .and_then(|m| m.get(&id).copied())
            .unwrap_or(id)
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
pub fn set_vikunja_snapshot(app: AppHandle, mut snapshot: VikunjaSnapshot) -> Result<(), String> {
    snapshot.tasks = dedup_tasks_preserve_order(snapshot.tasks);
    let state = app.state::<SnapshotStoreState>();
    {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;
        *guard = snapshot.clone();
    }
    state.save_snapshot_value(&snapshot);
    let _ = app.emit("vikunja:snapshot-updated", &snapshot);
    Ok(())
}

#[tauri::command]
pub fn set_vikunja_sync_status(
    app: AppHandle,
    is_syncing: bool,
    sync_error: Option<String>,
) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;
        guard.is_syncing = is_syncing;
        guard.sync_error = sync_error;
        guard.clone()
    };
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn enqueue_vikunja_create(
    app: AppHandle,
    optimistic_task: Value,
    mutation: Value,
) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;

        if let Some(mid) = mutation_id_str(&mutation) {
            if guard
                .pending_mutations
                .iter()
                .any(|m| mutation_id_str(m) == Some(mid))
            {
                return Ok(guard.clone());
            }
        }

        if let Some(tid) = value_id(&optimistic_task) {
            guard.tasks.retain(|t| value_id(t) != Some(tid));
        }
        guard.tasks.insert(0, optimistic_task);
        guard.pending_mutations.push(mutation.clone());
        guard.clone()
    };
    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    let _ = crate::window_manager::ensure_sync_leader(&app);
    let _ = app.emit("vikunja:execute-mutation", mutation);
    Ok(snap)
}

#[tauri::command]
pub fn enqueue_vikunja_update(
    app: AppHandle,
    task_id: i64,
    patch: Value,
    next_label_ids: Option<Vec<i64>>,
    mut mutation: Value,
) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let resolved_id = state.resolve_mapped_id(task_id);
    if let Some(obj) = mutation.as_object_mut() {
        obj.insert("taskId".to_string(), Value::from(resolved_id));
    }

    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;

        if let Some(mid) = mutation_id_str(&mutation) {
            if guard
                .pending_mutations
                .iter()
                .any(|m| mutation_id_str(m) == Some(mid))
            {
                return Ok(guard.clone());
            }
        }

        let resolved_labels = next_label_ids
            .as_ref()
            .map(|ids| resolve_labels_for_ids(&guard.labels, ids));

        if let Some(existing) = guard
            .tasks
            .iter_mut()
            .find(|t| value_id(t) == Some(resolved_id))
        {
            apply_patch_to_task(existing, &patch, resolved_labels.as_ref());
        } else {
            return Ok(guard.clone());
        }

        guard.pending_mutations.push(mutation.clone());
        guard.clone()
    };
    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    let _ = crate::window_manager::ensure_sync_leader(&app);
    let _ = app.emit("vikunja:execute-mutation", mutation);
    Ok(snap)
}

#[tauri::command]
pub fn enqueue_vikunja_delete(
    app: AppHandle,
    task_id: i64,
    mut mutation: Value,
) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let resolved_id = state.resolve_mapped_id(task_id);
    if let Some(obj) = mutation.as_object_mut() {
        obj.insert("taskId".to_string(), Value::from(resolved_id));
    }

    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;

        if let Some(mid) = mutation_id_str(&mutation) {
            if guard
                .pending_mutations
                .iter()
                .any(|m| mutation_id_str(m) == Some(mid))
            {
                return Ok(guard.clone());
            }
        }

        guard.tasks.retain(|t| value_id(t) != Some(resolved_id));
        guard.pending_mutations.push(mutation.clone());
        guard.clone()
    };
    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    let _ = crate::window_manager::ensure_sync_leader(&app);
    let _ = app.emit("vikunja:execute-mutation", mutation);
    Ok(snap)
}

#[tauri::command]
pub fn commit_vikunja_mutation(
    app: AppHandle,
    mutation_id: String,
    temp_id: Option<i64>,
    real_task: Option<Value>,
    updated_task: Option<Value>,
    deleted_task_id: Option<i64>,
    drop_temp_on_error: Option<bool>,
    last_synced_at: Option<String>,
) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;

        guard
            .pending_mutations
            .retain(|m| mutation_id_str(m) != Some(mutation_id.as_str()));

        if let (Some(tid), Some(created)) = (temp_id, real_task) {
            if let Some(real_id) = value_id(&created) {
                if let Ok(mut map) = state.temp_id_map.lock() {
                    map.insert(tid, real_id);
                }

                // Remap any remaining pending mutations referencing tempId -> realId
                for pm in &mut guard.pending_mutations {
                    let kind = pm.get("kind").and_then(|v| v.as_str()).unwrap_or("");
                    if (kind == "update_task" || kind == "delete_task")
                        && pm.get("taskId").and_then(|v| v.as_i64()) == Some(tid)
                    {
                        if let Some(obj) = pm.as_object_mut() {
                            obj.insert("taskId".to_string(), Value::from(real_id));
                        }
                    }
                }

                // Replace tempId with real_task and deduplicate any existing real_id
                let mut replaced = false;
                let mut next_tasks: Vec<Value> = Vec::with_capacity(guard.tasks.len() + 1);
                for t in guard.tasks.drain(..) {
                    let cur_id = value_id(&t);
                    if cur_id == Some(tid) || cur_id == Some(real_id) {
                        if !replaced {
                            next_tasks.push(created.clone());
                            replaced = true;
                        }
                    } else {
                        next_tasks.push(t);
                    }
                }
                if !replaced {
                    next_tasks.insert(0, created);
                }
                guard.tasks = next_tasks;
            }
        } else if drop_temp_on_error.unwrap_or(false) {
            if let Some(tid) = temp_id {
                guard.tasks.retain(|t| value_id(t) != Some(tid));
                guard.pending_mutations.retain(|pm| {
                    pm.get("taskId").and_then(|v| v.as_i64()) != Some(tid)
                });
            }
        }

        if let Some(updated) = updated_task {
            if let Some(uid) = value_id(&updated) {
                let mut replaced = false;
                let mut next_tasks: Vec<Value> = Vec::with_capacity(guard.tasks.len());
                for t in guard.tasks.drain(..) {
                    if value_id(&t) == Some(uid) {
                        if !replaced {
                            next_tasks.push(updated.clone());
                            replaced = true;
                        }
                    } else {
                        next_tasks.push(t);
                    }
                }
                if !replaced {
                    next_tasks.push(updated);
                }
                guard.tasks = next_tasks;
            }
        }

        if let Some(del_id) = deleted_task_id {
            guard.tasks.retain(|t| value_id(t) != Some(del_id));
        }

        // Re-apply any still-pending local updates/deletes so UI never flashes stale server values
        let pending_clone = guard.pending_mutations.clone();
        let labels_clone = guard.labels.clone();
        apply_pending_overlays(&mut guard.tasks, &pending_clone, &labels_clone);
        guard.tasks = dedup_tasks_preserve_order(std::mem::take(&mut guard.tasks));

        if let Some(ts) = last_synced_at {
            guard.last_synced_at = Some(ts);
        }
        guard.sync_error = None;
        guard.is_syncing = !guard.pending_mutations.is_empty();
        guard.clone()
    };

    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn merge_vikunja_server_snapshot(
    app: AppHandle,
    tasks: Vec<Value>,
    projects: Vec<Value>,
    labels: Vec<Value>,
    last_synced_at: String,
) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;

        // Only preserve temporary negative-ID tasks that still have an active pending create_task
        let active_temp_ids: HashSet<i64> = guard
            .pending_mutations
            .iter()
            .filter(|m| m.get("kind").and_then(|v| v.as_str()) == Some("create_task"))
            .filter_map(|m| m.get("tempId").and_then(|v| v.as_i64()))
            .collect();

        let pending_temp_tasks: Vec<Value> = guard
            .tasks
            .iter()
            .filter(|t| {
                value_id(t)
                    .map(|id| id < 0 && active_temp_ids.contains(&id))
                    .unwrap_or(false)
            })
            .cloned()
            .collect();

        let mut merged = Vec::with_capacity(pending_temp_tasks.len() + tasks.len());
        merged.extend(pending_temp_tasks);
        merged.extend(tasks);
        merged = dedup_tasks_preserve_order(merged);

        let pending_clone = guard.pending_mutations.clone();
        apply_pending_overlays(&mut merged, &pending_clone, &labels);

        guard.tasks = dedup_tasks_preserve_order(merged);
        guard.projects = projects;
        guard.labels = labels;
        guard.last_synced_at = Some(last_synced_at);
        guard.sync_error = None;
        guard.is_syncing = !guard.pending_mutations.is_empty();
        guard.clone()
    };

    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn append_vikunja_label(app: AppHandle, label: Value) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;
        if let Some(lid) = value_id(&label) {
            guard.labels.retain(|l| value_id(l) != Some(lid));
        }
        guard.labels.push(label);
        guard.clone()
    };
    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn update_vikunja_project(app: AppHandle, project: Value) -> Result<VikunjaSnapshot, String> {
    let state = app.state::<SnapshotStoreState>();
    let snap = {
        let mut guard = state
            .snapshot
            .lock()
            .map_err(|_| "Snapshot mutex poisoned".to_string())?;
        if let Some(pid) = value_id(&project) {
            if let Some(existing) = guard.projects.iter_mut().find(|p| value_id(p) == Some(pid)) {
                *existing = project;
            } else {
                guard.projects.push(project);
            }
        } else {
            guard.projects.push(project);
        }
        guard.clone()
    };
    state.save_snapshot_value(&snap);
    let _ = app.emit("vikunja:snapshot-updated", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn dispatch_vikunja_mutation(app: AppHandle, mutation: Value) -> Result<(), String> {
    let _ = crate::window_manager::ensure_sync_leader(&app);
    let _ = app.emit("vikunja:execute-mutation", mutation);
    Ok(())
}
