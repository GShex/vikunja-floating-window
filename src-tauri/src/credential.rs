use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

const KEYRING_SERVICE: &str = "io.vikunja.desktop.widget";
const KEYRING_ACCOUNT: &str = "vikunja-primary-secret";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AuthMode {
    Token,
    Password,
}

impl Default for AuthMode {
    fn default() -> Self {
        Self::Token
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TasksEndpointMode {
    Auto,
    V1,
    LegacyAll,
}

impl Default for TasksEndpointMode {
    fn default() -> Self {
        Self::Auto
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VikunjaAuthMeta {
    pub server_url: String,
    pub auth_mode: AuthMode,
    pub username: String,
    pub allow_insecure_certs: bool,
    pub server_version: Option<String>,
    #[serde(default)]
    pub tasks_endpoint_mode: TasksEndpointMode,
    pub logged_in: bool,
    #[serde(default = "default_sync_interval_sec")]
    pub sync_interval_sec: u64,
}

fn default_sync_interval_sec() -> u64 {
    60
}

impl Default for VikunjaAuthMeta {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            auth_mode: AuthMode::default(),
            username: String::new(),
            allow_insecure_certs: false,
            server_version: None,
            tasks_endpoint_mode: TasksEndpointMode::default(),
            logged_in: false,
            sync_interval_sec: default_sync_interval_sec(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VikunjaSecretBundle {
    pub token: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub refresh_token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VikunjaCredentialsPayload {
    pub meta: VikunjaAuthMeta,
    pub secret: VikunjaSecretBundle,
}

fn meta_path(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&dir);
    dir.join("vikunja_auth_meta.json")
}

#[tauri::command]
pub fn save_vikunja_credentials(
    app: AppHandle,
    payload: VikunjaCredentialsPayload,
    silent: Option<bool>,
) -> Result<(), String> {
    let entry =
        Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).map_err(|e| format!("Keyring init failed: {e}"))?;
    let secret_json = serde_json::to_string(&payload.secret)
        .map_err(|e| format!("Failed to serialize secrets: {e}"))?;
    entry
        .set_password(&secret_json)
        .map_err(|e| format!("Failed to store credentials in Windows Credential Manager: {e}"))?;

    let meta_json = serde_json::to_string_pretty(&payload.meta)
        .map_err(|e| format!("Failed to serialize auth metadata: {e}"))?;
    fs::write(meta_path(&app), meta_json)
        .map_err(|e| format!("Failed to persist auth metadata: {e}"))?;

    if !silent.unwrap_or(false) {
        let _ = app.emit("vikunja:auth-updated", &payload.meta);
    }
    Ok(())
}

#[tauri::command]
pub fn load_vikunja_credentials(app: AppHandle) -> Result<VikunjaCredentialsPayload, String> {
    let meta: VikunjaAuthMeta = fs::read_to_string(meta_path(&app))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let secret = match Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
        Ok(entry) => match entry.get_password() {
            Ok(raw) => serde_json::from_str::<VikunjaSecretBundle>(&raw).unwrap_or_default(),
            Err(_) => VikunjaSecretBundle::default(),
        },
        Err(_) => VikunjaSecretBundle::default(),
    };

    Ok(VikunjaCredentialsPayload { meta, secret })
}

#[tauri::command]
pub fn clear_vikunja_credentials(app: AppHandle) -> Result<(), String> {
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
        let _ = entry.delete_credential();
    }
    let empty_meta = VikunjaAuthMeta::default();
    let _ = fs::remove_file(meta_path(&app));
    let _ = app.emit("vikunja:auth-updated", &empty_meta);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::VikunjaSecretBundle;

    #[test]
    fn secret_bundle_refresh_token_defaults_and_roundtrips() {
        let legacy: VikunjaSecretBundle =
            serde_json::from_str(r#"{"token":"t","password":"p"}"#).unwrap();
        assert_eq!(legacy.token, "t");
        assert_eq!(legacy.password, "p");
        assert_eq!(legacy.refresh_token, "");

        let modern: VikunjaSecretBundle =
            serde_json::from_str(r#"{"token":"t","password":"p","refreshToken":"r123"}"#).unwrap();
        assert_eq!(modern.refresh_token, "r123");

        let json = serde_json::to_string(&modern).unwrap();
        assert!(json.contains(r#""refreshToken":"r123""#));
    }
}
