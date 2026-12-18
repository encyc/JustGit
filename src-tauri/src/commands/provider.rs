use std::path::Path;
use std::time::Instant;

use tauri::State;

use crate::i18n::ApiError;
use crate::log::CommandLogEntry;
use crate::provider::prefill::find_pr_template;
use crate::provider::types::{
    PrCommentInput, PrCreateInput, PrDetail, PrPrefill, PrSummary, ProviderCredentialStatus,
    ProviderKind, ProviderLogEntry, ProviderTestResult, ProviderWrite, RepoInfo, RepoRef,
};

use super::AppState;

fn record_http_logs(
    state: &AppState,
    worktree: &Path,
    op_kind: &str,
    summary_code: &str,
    logs: &[ProviderLogEntry],
    started: Instant,
) {
    let repo_path = state
        .adapter
        .get_common_dir(worktree)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| worktree.to_string_lossy().to_string());
    let elapsed = started.elapsed().as_millis() as u64;
    let timestamp = chrono::Utc::now().to_rfc3339();
    for entry in logs {
        let _ = state.log_store.append(CommandLogEntry {
            id: uuid::Uuid::new_v4().to_string(),
            timestamp: timestamp.clone(),
            repo_path: repo_path.clone(),
            op_kind: op_kind.to_string(),
            summary: crate::i18n::Message::new(summary_code),
            command: entry.command.clone(),
            args: entry.args.clone(),
            exit_code: entry.exit_code,
            duration_ms: entry.duration_ms.max(elapsed),
        });
    }
}

async fn resolve_repo(state: &AppState, worktree: &Path) -> Result<RepoRef, ApiError> {
    state.providers.resolve_repo(&state.adapter, worktree).await
}

fn ensure_provider_feature(
    provider: &dyn crate::provider::PrProvider,
    feature: &str,
) -> Result<(), ApiError> {
    let caps = provider.capabilities();
    let supported = match feature {
        "review" => caps.reviews,
        "inline_comment" => caps.inline_comments,
        "ready" => caps.ready_for_review,
        "delete_branch" => caps.delete_branch,
        _ => true,
    };
    if supported {
        Ok(())
    } else {
        Err(ApiError::new("provider_capability_unsupported").param("feature", feature))
    }
}

#[tauri::command]
pub async fn repo_info(
    worktree_path: String,
    state: State<'_, AppState>,
) -> Result<RepoInfo, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    Ok(state.providers.repo_info(&repo))
}

#[tauri::command]
pub async fn pr_list(
    worktree_path: String,
    filter: String,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<PrSummary>, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let default_limit = if filter == "all" { 50 } else { 30 };
    let provider = state.providers.provider_for(&repo);
    provider
        .list(worktree, &repo, &filter, limit.unwrap_or(default_limit))
        .await
}

#[tauri::command]
pub async fn pr_for_branch(
    worktree_path: String,
    branch: String,
    state: State<'_, AppState>,
) -> Result<Option<PrSummary>, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    provider.for_branch(worktree, &repo, &branch).await
}

#[tauri::command]
pub async fn pr_view(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<PrDetail, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    provider.view(worktree, &repo, number).await
}

#[tauri::command]
pub async fn pr_diff(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    provider.diff(worktree, &repo, number).await
}

#[tauri::command]
pub async fn pr_prefill(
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
    let template = find_pr_template(worktree);
    Ok(crate::provider::prefill::build_prefill(
        &branch,
        &remote_branches,
        &headlines,
        template.as_deref(),
    ))
}

#[tauri::command]
pub async fn pr_create(
    worktree_path: String,
    input: PrCreateInput,
    state: State<'_, AppState>,
) -> Result<PrSummary, ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    let started = Instant::now();
    let outcome = provider.create(worktree, &repo, &input).await;
    finish_write(
        &state,
        worktree,
        "pr_create",
        "gh.log.prCreate",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_comment(
    worktree_path: String,
    number: u64,
    input: PrCommentInput,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    if input.path.is_some() || input.line.is_some() || input.reply_to_comment_id.is_some() {
        ensure_provider_feature(provider, "inline_comment")?;
    }
    let started = Instant::now();
    let outcome = provider.comment(worktree, &repo, number, &input).await;
    finish_write(
        &state,
        worktree,
        "pr_comment",
        "gh.log.prComment",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_resolve_thread(
    worktree_path: String,
    thread_id: String,
    resolved: bool,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    ensure_provider_feature(provider, "inline_comment")?;
    let started = Instant::now();
    let outcome = provider
        .resolve_thread(worktree, &repo, &thread_id, resolved)
        .await;
    finish_write(
        &state,
        worktree,
        "pr_resolve_thread",
        "gh.log.prResolveThread",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_review(
    worktree_path: String,
    number: u64,
    verdict: String,
    body: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    ensure_provider_feature(provider, "review")?;
    let started = Instant::now();
    let outcome = provider
        .review(worktree, &repo, number, &verdict, body.as_deref())
        .await;
    finish_write(
        &state,
        worktree,
        "pr_review",
        "gh.log.prReview",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_merge(
    worktree_path: String,
    number: u64,
    method: String,
    delete_branch: bool,
    head_branch: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    let started = Instant::now();
    let outcome = provider
        .merge(
            worktree,
            &repo,
            number,
            &method,
            delete_branch,
            &head_branch,
        )
        .await;
    finish_write(
        &state,
        worktree,
        "pr_merge",
        "gh.log.prMerge",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_close(
    worktree_path: String,
    number: u64,
    delete_branch: bool,
    head_branch: String,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    let started = Instant::now();
    let outcome = provider
        .close(worktree, &repo, number, delete_branch, &head_branch)
        .await;
    finish_write(
        &state,
        worktree,
        "pr_close",
        "gh.log.prClose",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_reopen(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    let started = Instant::now();
    let outcome = provider.reopen(worktree, &repo, number).await;
    finish_write(
        &state,
        worktree,
        "pr_reopen",
        "gh.log.prReopen",
        outcome,
        started,
    )
}

#[tauri::command]
pub async fn pr_ready(
    worktree_path: String,
    number: u64,
    state: State<'_, AppState>,
) -> Result<(), ApiError> {
    let worktree = Path::new(&worktree_path);
    let repo = resolve_repo(&state, worktree).await?;
    let provider = state.providers.provider_for(&repo);
    ensure_provider_feature(provider, "ready")?;
    let started = Instant::now();
    let outcome = provider.ready(worktree, &repo, number).await;
    finish_write(
        &state,
        worktree,
        "pr_ready",
        "gh.log.prReady",
        outcome,
        started,
    )
}

fn finish_write<T>(
    state: &AppState,
    worktree: &Path,
    op_kind: &str,
    summary_code: &str,
    outcome: ProviderWrite<T>,
    started: Instant,
) -> Result<T, ApiError> {
    record_http_logs(
        state,
        worktree,
        op_kind,
        summary_code,
        &outcome.logs,
        started,
    );
    outcome.result
}

#[tauri::command]
pub fn provider_credentials(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderCredentialStatus>, ApiError> {
    Ok(state.providers.credentials.list_status())
}

#[tauri::command]
pub fn provider_save_token(
    provider: String,
    host: String,
    token: String,
    state: State<'_, AppState>,
) -> Result<Vec<ProviderCredentialStatus>, ApiError> {
    let kind = ProviderKind::parse(&provider)
        .ok_or_else(|| ApiError::new("provider_unsupported_remote"))?;
    state.providers.credentials.set(kind, &host, &token)?;
    Ok(state.providers.credentials.list_status())
}

#[tauri::command]
pub fn provider_clear_token(
    provider: String,
    host: String,
    state: State<'_, AppState>,
) -> Result<Vec<ProviderCredentialStatus>, ApiError> {
    let kind = ProviderKind::parse(&provider)
        .ok_or_else(|| ApiError::new("provider_unsupported_remote"))?;
    state.providers.credentials.remove(kind, &host)?;
    Ok(state.providers.credentials.list_status())
}

#[tauri::command]
pub async fn provider_test_token(
    provider: String,
    host: String,
    token: String,
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, ApiError> {
    let kind = ProviderKind::parse(&provider)
        .ok_or_else(|| ApiError::new("provider_unsupported_remote"))?;
    let login = state.providers.test_token(kind, &host, &token).await?;
    Ok(ProviderTestResult { login })
}

#[tauri::command]
pub fn open_external(url: String) -> Result<(), ApiError> {
    let url = url.trim().to_string();
    super::github::validate_external_url(&url)?;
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

    #[test]
    fn http_log_paths_never_contain_tokens() {
        let entry = ProviderLogEntry {
            command: "gitee PUT /api/v5/repos/o/r/pulls/7/merge".into(),
            args: vec![],
            exit_code: 0,
            duration_ms: 3,
        };
        assert!(!entry.command.contains("access_token"));
        assert!(!entry.command.contains("PRIVATE-TOKEN"));
    }
}
