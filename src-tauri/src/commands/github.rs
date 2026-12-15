use crate::github::auth::{self, AuthStatus};
use crate::github::pr::{self, PrDetail, PrPrefill, PrSummary};
use crate::github::remote::{self, GhRepoInfo};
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

pub fn prefill_repo_state(remote_branches: &[String], branch: &str) -> (bool, Vec<String>) {
    let mut options: Vec<String> = remote_branches
        .iter()
        .filter(|name| !name.is_empty() && *name != "HEAD")
        .cloned()
        .collect();
    options.sort();
    options.dedup();
    let head_pushed = remote_branches.iter().any(|name| {
        name == branch || name.rsplit('/').next() == Some(branch)
    });
    (head_pushed, options)
}

pub fn pick_default_base(options: &[String]) -> String {
    let short = |name: &str| -> String {
        name.rsplit('/').next().unwrap_or(name).to_string()
    };
    if options.iter().any(|name| short(name) == "main") {
        return "main".to_string();
    }
    if options.iter().any(|name| short(name) == "master") {
        return "master".to_string();
    }
    options
        .first()
        .map(|name| short(name))
        .unwrap_or_else(|| "main".to_string())
}

/// Resolve the current worktree's GitHub remote, failing with `gh_not_github_repo`.
pub fn locate_repo(state: &AppState, worktree: &Path) -> Result<GhRepoInfo, ApiError> {
    let out = state
        .adapter
        .run_allow_exit(worktree, &["remote", "-v"], &[])
        .map_err(ApiError::from)?;
    if out.code != 0 {
        return Err(ApiError::new("gh_not_github_repo"));
    }
    let remotes = remote::parse_remote_v(&out.stdout);
    let auth_hosts: Vec<String> = auth::status(&state.gh)
        .map(|status| status.hosts.into_iter().map(|host| host.host).collect())
        .unwrap_or_default();
    remote::choose_repo_remote(&remotes, &auth_hosts)
        .ok_or_else(|| ApiError::new("gh_not_github_repo"))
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

pub fn gh_write_log_entry(
    common_dir: &str,
    op_kind: &str,
    summary_code: &str,
    argv: &[String],
    exit_code: i32,
    duration_ms: u64,
) -> crate::log::CommandLogEntry {
    gh_log_entry(common_dir, op_kind, summary_code, argv, exit_code, duration_ms)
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
pub async fn gh_repo_info(
    worktree_path: String,
    state: State<'_, AppState>,
) -> Result<GhRepoInfo, ApiError> {
    locate_repo(&state, Path::new(&worktree_path))
}

#[tauri::command]
pub async fn gh_pr_list(
    worktree_path: String,
    filter: String,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<PrSummary>, ApiError> {
    let default_limit = if filter == "all" { 50 } else { 30 };
    pr::list(
        &state.gh,
        Path::new(&worktree_path),
        &filter,
        limit.unwrap_or(default_limit),
    )
}

#[tauri::command]
pub async fn gh_pr_for_branch(
    worktree_path: String,
    branch: String,
    state: State<'_, AppState>,
) -> Result<Option<PrSummary>, ApiError> {
    pr::for_branch(&state.gh, Path::new(&worktree_path), &branch)
}

#[tauri::command]
pub async fn gh_pr_view(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<PrDetail, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = locate_repo(&state, worktree)?;
    pr::view(&state.gh, worktree, &repo, number)
}

#[tauri::command]
pub async fn gh_pr_diff(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    pr::diff(&state.gh, Path::new(&worktree_path), number)
}

#[tauri::command]
pub async fn gh_pr_prefill(
    worktree_path: String,
    branch: String,
    state: State<'_, AppState>,
) -> Result<PrPrefill, ApiError> {
    let worktree = Path::new(&worktree_path);
    let remote_branches: Vec<String> = state
        .adapter
        .list_remote_branches(worktree)
        .map(|branches| branches.into_iter().map(|info| info.branch).collect())
        .unwrap_or_default();
    let (head_pushed, base_options) = prefill_repo_state(&remote_branches, &branch);
    let base = pick_default_base(&base_options);
    let log = state
        .adapter
        .run_allow_exit(worktree, &["log", "--format=%s", "-20", &branch], &[])
        .map_err(ApiError::from)?;
    let mut headlines: Vec<String> = if log.code == 0 {
        log.stdout
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(str::to_string)
            .collect()
    } else {
        Vec::new()
    };
    headlines.reverse();
    let template = pr::find_pr_template(worktree);
    Ok(PrPrefill {
        title: pr::prefill_title(&branch, &headlines),
        body: pr::compose_body(template.as_deref(), &headlines),
        base,
        base_options,
        head_pushed,
    })
}

#[tauri::command]
pub async fn gh_pr_create(
    worktree_path: String,
    input: crate::github::pr::PrCreateInput,
    state: State<'_, AppState>,
) -> Result<PrSummary, ApiError> {
    let worktree = Path::new(&worktree_path);
    let started = Instant::now();
    let argv = pr::create_args(&input);
    let result = pr::create(&state.gh, worktree, &input);
    let code = if result.is_ok() { 0 } else { 1 };
    log_write(
        &state,
        Some(worktree),
        "gh_pr_create",
        "gh.log.prCreate",
        &argv,
        code,
        started.elapsed().as_millis() as u64,
    );
    result
}

#[tauri::command]
pub async fn gh_pr_comment(
    worktree_path: String,
    number: u64,
    input: crate::github::pr::PrCommentInput,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = locate_repo(&state, worktree)?;
    let argv = pr::comment_argv(&repo, number, &input)?;
    let started = Instant::now();
    let result = pr::comment(&state.gh, worktree, &repo, number, &input);
    let code = if result.is_ok() { 0 } else { 1 };
    log_write(
        &state,
        Some(worktree),
        "gh_pr_comment",
        "gh.log.prComment",
        &argv,
        code,
        started.elapsed().as_millis() as u64,
    );
    result
}

#[tauri::command]
pub async fn gh_pr_resolve_thread(
    worktree_path: String,
    thread_id: String,
    resolved: bool,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let argv = pr::resolve_thread_args(&thread_id, resolved);
    let started = Instant::now();
    let result = pr::resolve_thread(&state.gh, worktree, &thread_id, resolved);
    let code = if result.is_ok() { 0 } else { 1 };
    log_write(
        &state,
        Some(worktree),
        "gh_pr_resolve_thread",
        "gh.log.prResolveThread",
        &argv,
        code,
        started.elapsed().as_millis() as u64,
    );
    result
}

#[tauri::command]
pub async fn gh_pr_review(
    worktree_path: String,
    number: u64,
    verdict: String,
    body: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let argv = pr::review_args(number, &verdict, body.as_deref())?;
    let started = Instant::now();
    let result = pr::review(&state.gh, worktree, number, &verdict, body.as_deref());
    let code = if result.is_ok() { 0 } else { 1 };
    log_write(
        &state,
        Some(worktree),
        "gh_pr_review",
        "gh.log.prReview",
        &argv,
        code,
        started.elapsed().as_millis() as u64,
    );
    result
}

#[tauri::command]
pub async fn gh_pr_merge(
    worktree_path: String,
    number: u64,
    method: String,
    delete_branch: bool,
    head_branch: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = locate_repo(&state, worktree)?;
    let merge_argv = pr::merge_args(number, &method)?;
    let delete_argv = if delete_branch {
        Some(pr::delete_remote_branch_args(&repo, &head_branch))
    } else {
        None
    };
    let started = Instant::now();
    let result = pr::merge(
        &state.gh,
        worktree,
        &repo,
        number,
        &method,
        delete_branch,
        &head_branch,
    );
    let elapsed = started.elapsed().as_millis() as u64;
    match &result {
        Ok(_) => {
            log_write(&state, Some(worktree), "gh_pr_merge", "gh.log.prMerge", &merge_argv, 0, elapsed);
            if let Some(argv) = delete_argv {
                log_write(&state, Some(worktree), "gh_pr_merge", "gh.log.prMerge", &argv, 0, elapsed);
            }
        }
        Err(_) => {
            log_write(&state, Some(worktree), "gh_pr_merge", "gh.log.prMerge", &merge_argv, 1, elapsed);
        }
    }
    result.map(|_| ())
}

#[tauri::command]
pub async fn gh_pr_close(
    worktree_path: String,
    number: u64,
    delete_branch: bool,
    head_branch: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = locate_repo(&state, worktree)?;
    let close_argv = pr::close_args(number);
    let delete_argv = if delete_branch {
        Some(pr::delete_remote_branch_args(&repo, &head_branch))
    } else {
        None
    };
    let started = Instant::now();
    let result = pr::close(&state.gh, worktree, &repo, number, delete_branch, &head_branch);
    let elapsed = started.elapsed().as_millis() as u64;
    match &result {
        Ok(_) => {
            log_write(&state, Some(worktree), "gh_pr_close", "gh.log.prClose", &close_argv, 0, elapsed);
            if let Some(argv) = delete_argv {
                log_write(&state, Some(worktree), "gh_pr_close", "gh.log.prClose", &argv, 0, elapsed);
            }
        }
        Err(_) => {
            log_write(&state, Some(worktree), "gh_pr_close", "gh.log.prClose", &close_argv, 1, elapsed);
        }
    }
    result.map(|_| ())
}

#[tauri::command]
pub async fn gh_pr_reopen(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let argv = pr::reopen_args(number);
    let started = Instant::now();
    let result = pr::reopen(&state.gh, worktree, number);
    let code = if result.is_ok() { 0 } else { 1 };
    log_write(&state, Some(worktree), "gh_pr_reopen", "gh.log.prReopen", &argv, code, started.elapsed().as_millis() as u64);
    result
}

#[tauri::command]
pub async fn gh_pr_ready(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let argv = pr::ready_args(number);
    let started = Instant::now();
    let result = pr::ready(&state.gh, worktree, number);
    let code = if result.is_ok() { 0 } else { 1 };
    log_write(&state, Some(worktree), "gh_pr_ready", "gh.log.prReady", &argv, code, started.elapsed().as_millis() as u64);
    result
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

    #[test]
    fn prefill_reports_head_not_pushed() {
        let (pushed, options) = prefill_repo_state(&["main".to_string(), "develop".to_string()], "feat/x");
        assert!(!pushed);
        assert_eq!(options, vec!["develop".to_string(), "main".to_string()]);
        let (pushed, _) = prefill_repo_state(&["main".to_string(), "feat/x".to_string()], "feat/x");
        assert!(pushed);
    }

    #[test]
    fn pick_default_base_prefers_main_then_master() {
        assert_eq!(pick_default_base(&["main".to_string(), "dev".to_string()]), "main");
        assert_eq!(pick_default_base(&["origin/main".to_string(), "origin/dev".to_string()]), "main");
        assert_eq!(pick_default_base(&["master".to_string(), "dev".to_string()]), "master");
        assert_eq!(pick_default_base(&["dev".to_string()]), "dev");
        assert_eq!(pick_default_base(&[]), "main");
    }

    #[test]
    fn gh_write_log_entry_builds_command_line() {
        let args: Vec<String> = vec![
            "pr".into(), "create".into(), "--base".into(), "main".into(), "--head".into(),
            "feat/x".into(), "--title".into(), "T".into(), "--body".into(), "B".into(),
        ];
        let entry = gh_write_log_entry("/repo/.git", "gh_pr_create", "gh.log.prCreate", &args, 0, 12);
        assert_eq!(entry.repo_path, "/repo/.git");
        assert_eq!(entry.command, "gh pr create --base main --head feat/x --title T --body B");
        assert_eq!(entry.op_kind, "gh_pr_create");
        assert_eq!(entry.summary.code, "gh.log.prCreate");
        assert_eq!(entry.exit_code, 0);
        assert_eq!(entry.duration_ms, 12);
    }
}
