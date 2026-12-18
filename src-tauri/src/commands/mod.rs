use crate::cherrypick::{CherryPickAnalysis, CherryPickSource};
use crate::cli_explain::explain_operation;
use crate::conflict::{ConflictFileSummary, ConflictManager, ConflictResolution, ConflictStages};
use crate::exec::{ExecutionSnapshot, PlanExecutor};
use crate::git::{
    BranchInfo, CommitFileEntry, CommitNode, ConfigEntry, FileContentPreview, GitAdapter,
    GitError, GitVersion, RemoteBranchInfo, RemoteUrlEntry, RepoLockRegistry, StashEntry,
    TagEntry, WorktreeInfo, WorktreeStatus,
};
use crate::i18n::ApiError;
use crate::log::{CliLogStore, CommandLogEntry};
use crate::models::{GitOperation, OperationExplanation};
use crate::settings::{Settings, SettingsStore};
use crate::sim::{RepoFingerprint, SimulationEngine, SimulationResult};
use crate::terminal::PtyManager;
use crate::watcher::RepoWatcher;
use chrono::Utc;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::State;
use uuid::Uuid;

pub mod github;
pub mod provider;

pub struct AppState {
    pub adapter: GitAdapter,
    pub locks: RepoLockRegistry,
    pub log_store: Arc<CliLogStore>,
    pub executor: PlanExecutor,
    pub watcher: RepoWatcher,
    pub settings: SettingsStore,
    pub gh: Arc<crate::github::GhClient>,
    pub providers: crate::provider::ProviderRuntime,
    pub auth_cancel: Arc<AtomicBool>,
    pub terminal: PtyManager,
}

impl AppState {
    pub fn new(app_data_dir: PathBuf) -> Self {
        let adapter = GitAdapter::new();
        let locks = RepoLockRegistry::new();
        let log_store = Arc::new(CliLogStore::new(app_data_dir.join("cli_logs.jsonl")));
        let journal_dir = app_data_dir.join("journals");

        let store_clone = log_store.clone();
        let adapter_clone = adapter.clone();
        let hook = Arc::new(move |ev: crate::exec::ExecutedCommandEvent| {
            let cmd = format!("git {}", ev.args.join(" "));
            let normalized_repo = adapter_clone
                .get_common_dir(&ev.repo_path)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| ev.repo_path.to_string_lossy().to_string());
            let _ = store_clone.append(CommandLogEntry {
                id: Uuid::new_v4().to_string(),
                timestamp: Utc::now().to_rfc3339(),
                repo_path: normalized_repo,
                op_kind: ev.op_kind,
                summary: ev.summary,
                command: cmd,
                args: ev.args,
                exit_code: ev.exit_code,
                duration_ms: ev.duration_ms,
            });
        });

        let executor = PlanExecutor::new(adapter.clone(), locks.clone(), journal_dir).with_log_hook(hook);
        let gh = Arc::new(crate::github::GhClient::new(Arc::new(crate::github::DefaultGhRunner)));
        let http: Arc<dyn crate::provider::http::HttpClient> =
            Arc::new(crate::provider::http::ReqwestClient);
        let credentials = Arc::new(
            crate::provider::credentials::ProviderCredentialStore::default_store(),
        );
        let providers = crate::provider::ProviderRuntime::new(gh.clone(), http, credentials);

        Self {
            adapter,
            locks,
            log_store,
            executor,
            watcher: RepoWatcher::new(),
            settings: SettingsStore::default_store(),
            gh,
            providers,
            auth_cancel: Arc::new(AtomicBool::new(false)),
            terminal: PtyManager::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSnapshot {
    pub repo_path: String,
    pub common_dir: String,
    pub worktrees: Vec<WorktreeInfo>,
    pub branches: Vec<BranchInfo>,
    pub commits: Vec<CommitNode>,
    pub active_status: WorktreeStatus,
    pub recovery: Option<ExecutionSnapshot>,
    pub remotes: Vec<String>,
    pub remote_branches: Vec<RemoteBranchInfo>,
    pub stashes: Vec<StashEntry>,
    pub tags: Vec<TagEntry>,
}

/// Result of a write operation: the execution snapshot plus everything the
/// workspace needs to converge (refreshed repo snapshot + recent CLI logs),
/// so the caller does not have to ask for them in extra round trips.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanOutcome {
    pub execution: ExecutionSnapshot,
    pub snapshot: RepoSnapshot,
    pub logs: Vec<CommandLogEntry>,
}

fn normalized_repo_path(state: &State<'_, AppState>, repo_path: &str) -> String {
    state
        .adapter
        .get_common_dir(&PathBuf::from(repo_path))
        .ok()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| repo_path.to_string())
}

fn recent_logs(state: &State<'_, AppState>, repo_path: &str) -> Vec<CommandLogEntry> {
    let normalized = normalized_repo_path(state, repo_path);
    state
        .log_store
        .query(Some(normalized.as_str()), None, 100)
        .unwrap_or_default()
}

async fn plan_outcome(
    state: &State<'_, AppState>,
    repo_path: &str,
    active_worktree: Option<String>,
    execution: ExecutionSnapshot,
) -> Result<PlanOutcome, ApiError> {
    let path = PathBuf::from(repo_path);
    let snapshot = build_snapshot(state, &path, active_worktree.map(PathBuf::from)).await?;
    let logs = recent_logs(state, repo_path);
    Ok(PlanOutcome {
        execution,
        snapshot,
        logs,
    })
}

#[tauri::command]
pub fn pick_repository_folder(
    state: State<'_, AppState>,
    title: Option<String>,
) -> Result<Option<String>, ApiError> {
    #[cfg(target_os = "macos")]
    {
        let locale = state.settings.load().global.locale;
        let fallback = if locale == "en-US" {
            "Select a local Git repository folder"
        } else {
            "选择本地 Git 仓库目录"
        };
        let prompt = title
            .as_deref()
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .unwrap_or(fallback);
        let script = format!(
            "POSIX path of (choose folder with prompt \"{}\")",
            prompt.replace('"', "\\\"")
        );
        let out = std::process::Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| ApiError::new("folder_picker_failed").with_detail(e.to_string()))?;
        if !out.status.success() {
            return Ok(None);
        }
        let path = String::from_utf8_lossy(&out.stdout).trim().trim_end_matches('/').to_string();
        if path.is_empty() {
            Ok(None)
        } else {
            Ok(Some(path))
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (state, title);
        Ok(None)
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<Settings, ApiError> {
    Ok(state.settings.load())
}

#[tauri::command]
pub fn get_settings_path() -> String {
    crate::settings::default_settings_path()
        .to_string_lossy()
        .to_string()
}

#[tauri::command]
pub fn save_settings(settings: Settings, state: State<'_, AppState>) -> Result<(), ApiError> {
    state.settings.save(&settings)
}

#[tauri::command]
pub fn check_git_version(state: State<'_, AppState>) -> Result<GitVersion, ApiError> {
    state.adapter.check_version().map_err(ApiError::from)
}

#[tauri::command]
pub async fn open_repository(
    repo_path: String,
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<RepoSnapshot, ApiError> {
    let path = PathBuf::from(&repo_path);
    let mut watch_roots = vec![path.clone()];
    if let Ok(common_dir) = state.adapter.get_common_dir(&path) {
        watch_roots.push(common_dir);
    }
    if let Ok(wts) = state.adapter.list_worktrees(&path) {
        for wt in wts {
            if !wt.is_bare {
                watch_roots.push(wt.path);
            }
        }
    }
    state.watcher.watch(watch_roots, repo_path, app_handle);
    build_snapshot(&state, &path, None).await
}

/// `git clone <url>` into a folder under `parent_dir`, then open it. The
/// URL must be http(s) or ssh; git runs with the terminal prompt disabled so
/// a missing credential fails fast instead of hanging.
#[tauri::command]
pub async fn clone_repository(
    url: String,
    parent_dir: String,
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<RepoSnapshot, ApiError> {
    let url_trimmed = url.trim().to_string();
    let allowed = url_trimmed.starts_with("https://")
        || url_trimmed.starts_with("http://")
        || url_trimmed.starts_with("ssh://")
        || url_trimmed.starts_with("git@");
    if !allowed {
        return Err(ApiError::new("clone_invalid_url"));
    }
    // The folder name comes from the URL's last path segment, `git@host:path`
    // included, with `.git` stripped and junk replaced.
    let raw_name = url_trimmed
        .trim_end_matches('/')
        .rsplit(&['/', ':'][..])
        .next()
        .unwrap_or("")
        .to_string();
    let name: String = raw_name
        .trim_end_matches(".git")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' })
        .collect();
    let name = name.trim_matches(|c| c == '-' || c == '.').to_string();
    if name.is_empty() {
        return Err(ApiError::new("clone_invalid_url"));
    }
    let parent = PathBuf::from(parent_dir.trim());
    let target = parent.join(&name);
    if target.exists() {
        return Err(ApiError::new("clone_target_exists").param("path", target.display().to_string()));
    }
    std::fs::create_dir_all(&parent).map_err(ApiError::from)?;
    let adapter = state.adapter.clone();
    let url_for_git = url_trimmed.clone();
    let target_for_git = target.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        adapter.run_allow_exit(
            &parent,
            &["clone", &url_for_git, &target_for_git.to_string_lossy()],
            &[("GIT_TERMINAL_PROMPT", "0")],
        )
    })
    .await
    .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?
    .map_err(ApiError::from)?;
    if out.code != 0 {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim().to_string()
        } else {
            out.stdout.trim().to_string()
        };
        return Err(ApiError::new("clone_failed").with_detail(detail));
    }
    open_repository(target.to_string_lossy().to_string(), app_handle, state).await
}

/// `git init -b main` in the picked folder, then open it like any repository.
#[tauri::command]
pub async fn init_repository(
    repo_path: String,
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<RepoSnapshot, ApiError> {
    state
        .adapter
        .init_repository(&PathBuf::from(&repo_path))
        .map_err(ApiError::from)?;
    open_repository(repo_path, app_handle, state).await
}

#[tauri::command]
pub async fn get_repo_snapshot(
    repo_path: String,
    active_worktree: Option<String>,
    state: State<'_, AppState>,
) -> Result<RepoSnapshot, ApiError> {
    let path = PathBuf::from(&repo_path);
    let wt = active_worktree.map(PathBuf::from);
    build_snapshot(&state, &path, wt).await
}

async fn build_snapshot(
    state: &State<'_, AppState>,
    repo_path: &PathBuf,
    active_wt: Option<PathBuf>,
) -> Result<RepoSnapshot, ApiError> {
    let common_dir = state
        .adapter
        .get_common_dir(repo_path)
        .map_err(ApiError::from)?;
    let worktrees = state
        .adapter
        .list_worktrees(repo_path)
        .map_err(ApiError::from)?;
    let branches = state
        .adapter
        .list_branches(repo_path)
        .map_err(ApiError::from)?;
    let commits = state
        .adapter
        .list_commits(repo_path, 1000)
        .map_err(ApiError::from)?;
    let status_wt = active_wt.unwrap_or_else(|| repo_path.clone());
    let active_status = state
        .adapter
        .status(&status_wt)
        .map_err(ApiError::from)?;
    let recovery = state
        .executor
        .detect_recovery_state(repo_path)
        .await
        .map_err(ApiError::from)?;
    let remotes = state
        .adapter
        .list_remotes(repo_path)
        .map_err(ApiError::from)?;
    let remote_branches = state
        .adapter
        .list_remote_branches(repo_path)
        .map_err(ApiError::from)?;
    let stashes = state
        .adapter
        .list_stashes(repo_path)
        .map_err(ApiError::from)?;
    let tags = state
        .adapter
        .list_tags(repo_path)
        .map_err(ApiError::from)?;

    Ok(RepoSnapshot {
        repo_path: repo_path.to_string_lossy().to_string(),
        common_dir: common_dir.to_string_lossy().to_string(),
        worktrees,
        branches,
        commits,
        active_status,
        recovery,
        remotes,
        remote_branches,
        stashes,
        tags,
    })
}

/// Status only. Used when a watcher event shows that only worktree files
/// changed, so refs and commits cannot have moved.
#[tauri::command]
pub fn get_worktree_status(
    worktree_path: String,
    state: State<'_, AppState>,
) -> Result<WorktreeStatus, ApiError> {
    state
        .adapter
        .status(&PathBuf::from(worktree_path))
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn get_file_diff(
    worktree_path: String,
    file_path: String,
    staged: bool,
    full_context: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    state
        .adapter
        .get_file_diff_with_context(
            &PathBuf::from(worktree_path),
            &file_path,
            staged,
            full_context.unwrap_or(false),
        )
        .map_err(ApiError::from)
}

/// Per-commit history of one file (`--follow`).
#[tauri::command]
pub fn get_file_history(
    repo_path: String,
    file_path: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<CommitNode>, ApiError> {
    state
        .adapter
        .get_file_history(
            &PathBuf::from(repo_path),
            &file_path,
            limit.unwrap_or(100).clamp(1, 500),
        )
        .map_err(ApiError::from)
}

/// Line-by-line authorship of one file: the worktree version by default, or
/// the version at a commit.
#[tauri::command]
pub fn get_blame(
    repo_path: String,
    file_path: String,
    commit_hash: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::git::BlameLine>, ApiError> {
    state
        .adapter
        .get_blame(
            &PathBuf::from(repo_path),
            &file_path,
            commit_hash.as_deref(),
        )
        .map_err(ApiError::from)
}

/// The branch's movement history for the recovery panel.
#[tauri::command]
pub fn get_reflog(
    repo_path: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::git::ReflogEntry>, ApiError> {
    state
        .adapter
        .get_reflog(&PathBuf::from(repo_path), limit.unwrap_or(200).clamp(1, 500))
        .map_err(ApiError::from)
}

/// The commits and files separating two refs (`base...head`).
#[tauri::command]
pub fn compare_refs(
    repo_path: String,
    base: String,
    head: String,
    state: State<'_, AppState>,
) -> Result<crate::git::CompareResult, ApiError> {
    state
        .adapter
        .compare_refs(&PathBuf::from(repo_path), &base, &head)
        .map_err(ApiError::from)
}

/// One file's diff across a ref range (`base...head`).
#[tauri::command]
pub fn get_compare_file_diff(
    repo_path: String,
    base: String,
    head: String,
    file_path: String,
    full_context: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    let mut argv: Vec<String> = vec!["diff".into(), format!("{}...{}", base, head)];
    if full_context.unwrap_or(false) {
        argv.push("--unified=999999".into());
    }
    argv.push("--".into());
    argv.push(file_path);
    let argv_ref: Vec<&str> = argv.iter().map(String::as_str).collect();
    let out = state
        .adapter
        .run_allow_exit(&PathBuf::from(repo_path), &argv_ref, &[])
        .map_err(ApiError::from)?;
    Ok(out.stdout)
}

/// History-wide commit search for the graph panel: message, author and
/// hash-prefix matches, paged.
#[tauri::command]
pub fn search_commits(
    repo_path: String,
    query: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<CommitNode>, ApiError> {
    state
        .adapter
        .search_commits(
            &PathBuf::from(repo_path),
            query.as_deref().unwrap_or(""),
            limit.unwrap_or(50).clamp(1, 200),
            offset.unwrap_or(0),
        )
        .map_err(ApiError::from)
}

/// Local tags, lightweight and annotated.
#[tauri::command]
pub fn list_tags(
    repo_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<TagEntry>, ApiError> {
    state
        .adapter
        .list_tags(&PathBuf::from(repo_path))
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn get_commit_files(
    repo_path: String,
    commit_hash: String,
    state: State<'_, AppState>,
) -> Result<Vec<CommitFileEntry>, ApiError> {
    state
        .adapter
        .get_commit_files(&PathBuf::from(repo_path), &commit_hash)
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn get_commit_diff(
    repo_path: String,
    commit_hash: String,
    file_path: String,
    full_context: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    state
        .adapter
        .get_commit_diff_with_context(
            &PathBuf::from(repo_path),
            &commit_hash,
            &file_path,
            full_context.unwrap_or(false),
        )
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn get_commit_to_worktree_diff(
    worktree_path: String,
    commit_hash: String,
    file_path: String,
    full_context: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    if commit_hash.starts_with('-') || commit_hash.trim().is_empty() {
        return Err(ApiError::new("git_command_failed").with_detail("invalid commit hash"));
    }
    let mut args = vec!["diff", "--no-color"];
    if full_context.unwrap_or(false) {
        args.push("-U999999");
    }
    args.push(&commit_hash);
    args.push("--");
    args.push(&file_path);
    let output = state
        .adapter
        .run(&PathBuf::from(&worktree_path), &args, &[])
        .map_err(ApiError::from)?;
    if output.code != 0 {
        return Err(ApiError::new("git_command_failed")
            .with_detail(output.stderr.trim().to_string()));
    }
    Ok(output.stdout)
}

#[tauri::command]
pub fn restore_file_from_commit(
    worktree_path: String,
    commit_hash: String,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    if commit_hash.starts_with('-') || commit_hash.trim().is_empty() {
        return Err(ApiError::new("git_command_failed").with_detail("invalid commit hash"));
    }
    let wt = PathBuf::from(&worktree_path);
    let spec = format!("{commit_hash}:{file_path}");
    let exists = state
        .adapter
        .run(&wt, &["cat-file", "-e", &spec], &[])
        .map_err(ApiError::from)?;
    if exists.code == 0 {
        let output = state
            .adapter
            .run(
                &wt,
                &["restore", "--source", &commit_hash, "--worktree", "--", &file_path],
                &[],
            )
            .map_err(ApiError::from)?;
        if output.code != 0 {
            return Err(ApiError::new("git_command_failed")
                .with_detail(output.stderr.trim().to_string()));
        }
    } else {
        let target = wt.join(&file_path);
        if target.exists() {
            std::fs::remove_file(&target).map_err(|e| {
                ApiError::new("git_command_failed").with_detail(e.to_string())
            })?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn revert_file_in_commit(
    worktree_path: String,
    commit_hash: String,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    if commit_hash.starts_with('-') || commit_hash.trim().is_empty() {
        return Err(ApiError::new("git_command_failed").with_detail("invalid commit hash"));
    }
    let wt = PathBuf::from(&worktree_path);
    let parent_ref = format!("{commit_hash}^");
    let spec = format!("{parent_ref}:{file_path}");
    let exists = state
        .adapter
        .run(&wt, &["cat-file", "-e", &spec], &[])
        .map_err(ApiError::from)?;
    if exists.code == 0 {
        let output = state
            .adapter
            .run(
                &wt,
                &["restore", "--source", &parent_ref, "--worktree", "--", &file_path],
                &[],
            )
            .map_err(ApiError::from)?;
        if output.code != 0 {
            return Err(ApiError::new("git_command_failed")
                .with_detail(output.stderr.trim().to_string()));
        }
    } else {
        let target = wt.join(&file_path);
        if target.exists() {
            std::fs::remove_file(&target).map_err(|e| {
                ApiError::new("git_command_failed").with_detail(e.to_string())
            })?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), ApiError> {
    let target = PathBuf::from(&path);
    let resolved = if target.exists() {
        target
    } else if let Some(parent) = target.parent().filter(|p| p.exists()) {
        parent.to_path_buf()
    } else {
        return Err(ApiError::new("git_command_failed")
            .with_detail(format!("path does not exist: {path}")));
    };

    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open")
        .arg("-R")
        .arg(&resolved)
        .spawn();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("explorer")
        .arg(format!("/select,{}", resolved.display()))
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = {
        let dir = if resolved.is_dir() {
            resolved.as_path()
        } else {
            resolved.parent().unwrap_or(resolved.as_path())
        };
        std::process::Command::new("xdg-open").arg(dir).spawn()
    };

    status.map_err(|e| ApiError::new("git_command_failed").with_detail(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub fn get_worktree_file_content(
    worktree_path: String,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<FileContentPreview, ApiError> {
    state
        .adapter
        .get_worktree_file_content(&PathBuf::from(worktree_path), &file_path)
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn get_commit_file_content(
    repo_path: String,
    commit_hash: String,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<FileContentPreview, ApiError> {
    state
        .adapter
        .get_commit_file_content(&PathBuf::from(repo_path), &commit_hash, &file_path)
        .map_err(ApiError::from)
}

/// Subject and body of one commit; the amend form starts from it.
#[tauri::command]
pub fn get_commit_message(
    repo_path: String,
    commit_hash: String,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    state
        .adapter
        .get_commit_message(&PathBuf::from(repo_path), &commit_hash)
        .map_err(ApiError::from)
}

/// The patch one stash carries, for the stash panel's preview.
#[tauri::command]
pub fn get_stash_diff(
    repo_path: String,
    index: u32,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    state
        .adapter
        .get_stash_diff(&PathBuf::from(repo_path), index)
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn explain_git_operation(op: GitOperation) -> OperationExplanation {
    explain_operation(&op)
}

/// The repository's local config (`git config --local`), for the settings panel.
#[tauri::command]
pub fn get_local_config(
    repo_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<ConfigEntry>, ApiError> {
    state
        .adapter
        .get_local_config(&PathBuf::from(repo_path))
        .map_err(ApiError::from)
}

/// Export commits as mail-formatted patch files into `dir` (`git format-patch
/// -o`). A pure file write: no repository state changes, so no plan needed.
#[tauri::command]
pub fn export_patch(
    repo_path: String,
    hashes: Vec<String>,
    dir: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, ApiError> {
    if hashes.is_empty() {
        return Ok(Vec::new());
    }
    let mut args: Vec<&str> = vec!["format-patch", "-o", dir.as_str()];
    let refs: Vec<String> = hashes
        .iter()
        .filter(|h| !crate::ops::ensure_oid(h).is_err())
        .cloned()
        .collect();
    if refs.len() != hashes.len() {
        return Err(ApiError::from(GitError::ParseError(
            "patch export needs bare commit ids".into(),
        )));
    }
    for r in &refs {
        args.push(r.as_str());
    }
    let out = state
        .adapter
        .run(&PathBuf::from(repo_path), &args, &[])
        .map_err(ApiError::from)?;
    if out.code != 0 {
        return Err(ApiError::from(GitError::CommandFailed {
            code: out.code,
            stderr: out.stderr,
            stdout: out.stdout,
        }));
    }
    Ok(out.stdout.lines().map(String::from).collect())
}

/// Pick one or more patch files (macOS file dialog; other platforms return
/// an empty list).
#[tauri::command]
pub fn pick_patch_files(
    state: State<'_, AppState>,
) -> Result<Vec<String>, ApiError> {
    #[cfg(target_os = "macos")]
    {
        let _ = state;
        let script = r#"choose file with multiple selections allowed"#;
        let out = std::process::Command::new("osascript")
            .args(["-e", script])
            .output()
            .map_err(|e| ApiError::new("folder_picker_failed").with_detail(e.to_string()))?;
        if !out.status.success() {
            return Ok(Vec::new());
        }
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            return Ok(Vec::new());
        }
        // AppleScript lists POSIX paths comma-separated inside braces.
        let inner = raw.trim_start_matches('{').trim_end_matches('}');
        let files = inner
            .split(',')
            .map(|p| p.trim().trim_matches('"').to_string())
            .filter(|p| !p.is_empty())
            .collect();
        Ok(files)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        Ok(Vec::new())
    }
}

/// The non-merge commits `upstream..head`, oldest first, for the interactive
/// rebase editor.
#[tauri::command]
pub fn get_rebase_steps(
    repo_path: String,
    upstream: String,
    head: String,
    state: State<'_, AppState>,
) -> Result<Vec<CommitNode>, ApiError> {
    state
        .adapter
        .list_commits_between(&PathBuf::from(repo_path), &upstream, &head)
        .map_err(ApiError::from)
}

/// Each remote's fetch URL, for the remote management dialog.
#[tauri::command]
pub fn get_remote_urls(
    repo_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteUrlEntry>, ApiError> {
    state
        .adapter
        .list_remote_urls(&PathBuf::from(repo_path))
        .map_err(ApiError::from)
}

/// Recent distinct commit messages, for reuse in the commit box.
#[tauri::command]
pub fn get_recent_commit_messages(
    repo_path: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<String>, ApiError> {
    state
        .adapter
        .recent_commit_messages(&PathBuf::from(repo_path), limit.unwrap_or(10).clamp(1, 30))
        .map_err(ApiError::from)
}

/// Append one ignore pattern to the main worktree's `.gitignore`, or to
/// `.git/info/exclude` when `local_only`. An app-side file edit, not a git
/// operation: it takes effect immediately, no plan needed.
#[tauri::command]
pub fn add_ignore_entry(
    repo_path: String,
    pattern: String,
    local_only: bool,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    let pattern = pattern.trim();
    if pattern.is_empty() || pattern.contains(['\n', '\r']) {
        return Err(ApiError::from(GitError::ParseError(format!(
            "invalid ignore pattern: {pattern}"
        ))));
    }
    crate::git::exclude::append_ignore_entry(
        &state.adapter,
        &PathBuf::from(repo_path),
        pattern,
        local_only,
    )
    .map(|p| p.to_string_lossy().to_string())
    .map_err(ApiError::from)
}

#[tauri::command]
pub fn simulate_plan(
    repo_path: String,
    ops: Vec<GitOperation>,
    state: State<'_, AppState>,
) -> Result<SimulationResult, ApiError> {
    let engine = SimulationEngine::new(state.adapter.clone());
    engine
        .simulate_plan(&PathBuf::from(repo_path), &ops)
        .map_err(ApiError::from)
}

#[tauri::command]
pub async fn apply_plan(
    repo_path: String,
    expected_fingerprint: RepoFingerprint,
    ops: Vec<GitOperation>,
    active_worktree: Option<String>,
    state: State<'_, AppState>,
) -> Result<PlanOutcome, ApiError> {
    let execution = state
        .executor
        .apply_plan(&PathBuf::from(&repo_path), &expected_fingerprint, ops)
        .await
        .map_err(ApiError::from)?;
    plan_outcome(&state, &repo_path, active_worktree, execution).await
}

#[tauri::command]
pub fn get_conflicts(
    worktree_path: String,
    state: State<'_, AppState>,
) -> Result<Vec<ConflictFileSummary>, ApiError> {
    let cm = ConflictManager::new(state.adapter.clone());
    cm.list_conflicts(&PathBuf::from(worktree_path))
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn get_conflict_stages(
    worktree_path: String,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<ConflictStages, ApiError> {
    let cm = ConflictManager::new(state.adapter.clone());
    cm.get_stages(&PathBuf::from(worktree_path), &file_path)
        .map_err(ApiError::from)
}

#[tauri::command]
pub fn resolve_conflict_file(
    worktree_path: String,
    file_path: String,
    resolution: ConflictResolution,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let cm = ConflictManager::new(state.adapter.clone());
    cm.resolve_file(&PathBuf::from(worktree_path), &file_path, resolution)
        .map_err(ApiError::from)
}

#[tauri::command]
pub async fn continue_plan(
    repo_path: String,
    active_worktree: Option<String>,
    state: State<'_, AppState>,
) -> Result<PlanOutcome, ApiError> {
    let execution = state
        .executor
        .continue_after_conflict(&PathBuf::from(&repo_path))
        .await
        .map_err(ApiError::from)?;
    plan_outcome(&state, &repo_path, active_worktree, execution).await
}

#[tauri::command]
pub async fn abort_current_step(
    repo_path: String,
    active_worktree: Option<String>,
    state: State<'_, AppState>,
) -> Result<PlanOutcome, ApiError> {
    let execution = state
        .executor
        .abort_current_step(&PathBuf::from(&repo_path))
        .await
        .map_err(ApiError::from)?;
    plan_outcome(&state, &repo_path, active_worktree, execution).await
}

#[tauri::command]
pub async fn rollback_whole_plan(
    repo_path: String,
    active_worktree: Option<String>,
    state: State<'_, AppState>,
) -> Result<PlanOutcome, ApiError> {
    let execution = state
        .executor
        .rollback_whole_plan(&PathBuf::from(&repo_path))
        .await
        .map_err(ApiError::from)?;
    plan_outcome(&state, &repo_path, active_worktree, execution).await
}

#[tauri::command]
pub fn analyze_cherry_pick(
    repo_path: String,
    source: CherryPickSource,
    target_branch: String,
    state: State<'_, AppState>,
) -> Result<CherryPickAnalysis, ApiError> {
    crate::cherrypick::analyze(
        &state.adapter,
        &PathBuf::from(&repo_path),
        &source,
        &target_branch,
    )
    .map_err(ApiError::from)
}

/// Patch-level "possibly equivalent" pass. It diffs up to
/// `EQUIVALENT_WINDOW` commits on both sides, so it runs off the command
/// thread and returns only the hashes that match.
#[tauri::command]
pub async fn find_cherry_pick_equivalents(
    repo_path: String,
    target_branch: String,
    hashes: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<String>, ApiError> {
    let adapter = state.adapter.clone();
    let path = PathBuf::from(repo_path);
    tauri::async_runtime::spawn_blocking(move || {
        crate::cherrypick::find_equivalents(&adapter, &path, &target_branch, &hashes)
    })
    .await
    .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?
    .map_err(ApiError::from)
}

#[tauri::command]
pub fn query_cli_logs(
    repo_path: Option<String>,
    search: Option<String>,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<CommandLogEntry>, ApiError> {
    let normalized = repo_path.map(|rp| normalized_repo_path(&state, &rp));
    state
        .log_store
        .query(normalized.as_deref(), search.as_deref(), limit.unwrap_or(100))
        .map_err(ApiError::from)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCommandResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub cwd: String,
    pub duration_ms: u64,
}

#[tauri::command]
pub async fn run_terminal_command(
    cwd: String,
    command: String,
) -> Result<TerminalCommandResult, ApiError> {
    let started = std::time::Instant::now();
    let trimmed = command.trim();
    let base_dir = PathBuf::from(&cwd);

    // Handle standalone `cd` commands so directory changes persist in the terminal panel.
    if trimmed == "cd" || trimmed.starts_with("cd ") {
        let arg = trimmed.strip_prefix("cd").unwrap_or("").trim();
        let target = if arg.is_empty() || arg == "~" {
            std::env::var("HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|_| base_dir.clone())
        } else if let Some(rest) = arg.strip_prefix("~/") {
            std::env::var("HOME")
                .map(|h| PathBuf::from(h).join(rest))
                .unwrap_or_else(|_| base_dir.join(arg))
        } else {
            let unquoted = arg.trim_matches(|c| c == '"' || c == '\'');
            let p = PathBuf::from(unquoted);
            if p.is_absolute() { p } else { base_dir.join(p) }
        };

        return match std::fs::canonicalize(&target) {
            Ok(resolved) if resolved.is_dir() => Ok(TerminalCommandResult {
                stdout: String::new(),
                stderr: String::new(),
                exit_code: 0,
                cwd: resolved.to_string_lossy().to_string(),
                duration_ms: started.elapsed().as_millis() as u64,
            }),
            _ => Ok(TerminalCommandResult {
                stdout: String::new(),
                stderr: format!("cd: no such directory: {}", arg),
                exit_code: 1,
                cwd,
                duration_ms: started.elapsed().as_millis() as u64,
            }),
        };
    }

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/C", trimmed]);
        c
    };

    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let mut c = tokio::process::Command::new(shell);
        c.args(["-c", trimmed]);
        c
    };

    if base_dir.is_dir() {
        cmd.current_dir(&base_dir);
    }

    let output = cmd
        .output()
        .await
        .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;

    Ok(TerminalCommandResult {
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        exit_code: output.status.code().unwrap_or(-1),
        cwd,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub fn apply_hunk_patch(
    worktree_path: String,
    patch: String,
    mode: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let args: &[&str] = match mode.as_str() {
        "stage" => &["apply", "--cached", "--unidiff-zero", "--whitespace=nowarn", "-"],
        "unstage" => &["apply", "--cached", "-R", "--unidiff-zero", "--whitespace=nowarn", "-"],
        "discard" => &["apply", "-R", "--unidiff-zero", "--whitespace=nowarn", "-"],
        other => {
            return Err(
                ApiError::new("git_command_failed").with_detail(format!("unknown hunk mode: {other}"))
            );
        }
    };
    let output = state
        .adapter
        .run_with_stdin(&PathBuf::from(&worktree_path), args, &[], patch.as_bytes())
        .map_err(ApiError::from)?;
    if output.code != 0 {
        return Err(ApiError::new("git_command_failed")
            .with_detail(output.stderr.trim().to_string()));
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_spawn(
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    state.terminal.spawn(app, cwd, cols, rows)
}

#[tauri::command]
pub fn terminal_write(
    session_id: String,
    data: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    state.terminal.write(&session_id, &data)
}

#[tauri::command]
pub fn terminal_resize(
    session_id: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    state.terminal.resize(&session_id, cols, rows)
}

#[tauri::command]
pub fn terminal_kill(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    state.terminal.kill(&session_id)
}

#[cfg(test)]
mod tests {
    #[test]
    fn settings_path_is_under_home_dot_justgit() {
        assert!(super::get_settings_path().ends_with(".justgit/settings.json"));
    }
}
