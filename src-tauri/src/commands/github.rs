use crate::github::auth::{self, AuthStatus};
use crate::github::{gh_log_entry, GhClient};
use crate::i18n::ApiError;
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::Instant;
use tauri::{Emitter, State};

use super::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub too_old: bool,
    pub auth: AuthStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhAuthCodeEvent {
    pub host: String,
    pub code: String,
}

pub fn validate_external_url(url: &str) -> Result<(), ApiError> {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Ok(())
    } else {
        Err(ApiError::new("gh_invalid_url")
            .with_detail(trimmed.chars().take(120).collect::<String>()))
    }
}

pub fn build_gh_status(client: &GhClient) -> GhStatus {
    if client.binary().is_err() {
        return GhStatus {
            installed: false,
            version: None,
            too_old: false,
            auth: AuthStatus::default(),
        };
    }
    match client.version() {
        Ok(version) => GhStatus {
            installed: true,
            version: Some(crate::github::gh_version_string(version)),
            too_old: version < crate::github::MIN_GH_VERSION,
            auth: auth::status(client).unwrap_or_default(),
        },
        Err(_) => GhStatus {
            installed: true,
            version: None,
            too_old: false,
            auth: AuthStatus::default(),
        },
    }
}

pub fn log_write(
    state: &AppState,
    worktree: Option<&Path>,
    op_kind: &str,
    summary_code: &str,
    argv: &[String],
    exit_code: i32,
    duration_ms: u64,
) {
    let repo_path = match worktree {
        Some(path) => state
            .adapter
            .get_common_dir(path)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| path.to_string_lossy().to_string()),
        None => "-".to_string(),
    };
    let entry = gh_log_entry(&repo_path, op_kind, summary_code, argv, exit_code, duration_ms);
    let _ = state.log_store.append(entry);
}

#[tauri::command]
pub async fn gh_status(state: State<'_, AppState>) -> Result<GhStatus, ApiError> {
    Ok(build_gh_status(&state.gh))
}

#[tauri::command]
pub async fn gh_auth_status(state: State<'_, AppState>) -> Result<AuthStatus, ApiError> {
    auth::status(&state.gh)
}

#[tauri::command]
pub async fn gh_auth_login(
    host: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<AuthStatus, ApiError> {
    state.auth_cancel.store(false, Ordering::SeqCst);
    let started = Instant::now();
    let host_for_event = host.clone();
    let result = auth::login_flow(
        &state.gh,
        &host,
        &move |code| {
            let _ = app.emit(
                "gh-auth-code",
                GhAuthCodeEvent {
                    host: host_for_event.clone(),
                    code: code.to_string(),
                },
            );
        },
        &state.auth_cancel,
    );
    let elapsed = started.elapsed().as_millis() as u64;
    let argv = auth::login_args(&host);
    match result {
        Ok(status) => {
            log_write(&state, None, "gh_auth_login", "gh.log.authLogin", &argv, 0, elapsed);
            Ok(status)
        }
        Err(error) => {
            log_write(&state, None, "gh_auth_login", "gh.log.authLogin", &argv, 1, elapsed);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn gh_auth_cancel(state: State<'_, AppState>) -> Result<(), ApiError> {
    state.auth_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn gh_auth_logout(
    host: String,
    login: String,
    state: State<'_, AppState>,
) -> Result<AuthStatus, ApiError> {
    let started = Instant::now();
    let result = auth::logout(&state.gh, &host, &login);
    let elapsed = started.elapsed().as_millis() as u64;
    let argv = auth::logout_args(&host, &login);
    match result {
        Ok(status) => {
            log_write(&state, None, "gh_auth_logout", "gh.log.authLogout", &argv, 0, elapsed);
            Ok(status)
        }
        Err(error) => {
            log_write(&state, None, "gh_auth_logout", "gh.log.authLogout", &argv, 1, elapsed);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn gh_auth_switch(
    host: String,
    login: String,
    state: State<'_, AppState>,
) -> Result<AuthStatus, ApiError> {
    let started = Instant::now();
    let result = auth::switch(&state.gh, &host, &login);
    let elapsed = started.elapsed().as_millis() as u64;
    let argv = auth::switch_args(&host, &login);
    match result {
        Ok(status) => {
            log_write(&state, None, "gh_auth_switch", "gh.log.authSwitch", &argv, 0, elapsed);
            Ok(status)
        }
        Err(error) => {
            log_write(&state, None, "gh_auth_switch", "gh.log.authSwitch", &argv, 1, elapsed);
            Err(error)
        }
    }
}

#[tauri::command]
pub fn open_external(url: String) -> Result<(), ApiError> {
    validate_external_url(&url)?;
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(not(target_os = "macos"))]
    let mut command = std::process::Command::new("xdg-open");
    command
        .arg(&url)
        .spawn()
        .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::test_support::{fake_outputs, ok};
    use crate::github::MIN_GH_VERSION;
    use std::path::PathBuf;

    const SINGLE: &str = "github.com\n  ✓ Logged in to github.com account encyc (keyring)\n  - Active account: true\n  - Token: gho_****\n  - Token scopes: 'repo'\n";

    #[test]
    fn gh_status_reports_missing_installation() {
        let client = GhClient::with_binary(None, fake_outputs(vec![]));
        let status = build_gh_status(&client);
        assert!(!status.installed);
        assert_eq!(status.version, None);
        assert!(!status.too_old);
        assert!(status.auth.hosts.is_empty());
    }

    #[test]
    fn gh_status_reports_too_old_and_auth() {
        let client = GhClient::with_binary(
            Some(PathBuf::from("/gh")),
            fake_outputs(vec![ok("gh version 2.39.0 (2024-01-01)\n"), ok(SINGLE)]),
        );
        let status = build_gh_status(&client);
        assert!(status.installed);
        assert_eq!(status.version.as_deref(), Some("2.39.0"));
        assert!(status.too_old);
        assert_eq!(status.auth.hosts.len(), 1);
        assert_eq!(MIN_GH_VERSION, (2, 40, 0));
    }

    #[test]
    fn external_url_only_allows_http_and_https() {
        assert!(validate_external_url("https://github.com/o/r/pull/1").is_ok());
        assert!(validate_external_url("http://example.com").is_ok());
        assert_eq!(validate_external_url("file:///etc/passwd").unwrap_err().code, "gh_invalid_url");
        assert_eq!(validate_external_url("javascript:alert(1)").unwrap_err().code, "gh_invalid_url");
    }
}
