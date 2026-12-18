use std::path::Path;
use std::sync::Arc;

use serde_json::Value;

use crate::i18n::ApiError;

use super::credentials::ProviderCredentialStore;
use super::http::{encode_component, HttpClient, HttpRequest};
use super::types::{
    BoxFuture, PrChecksSummary, PrComment, PrCommentInput, PrCommit, PrCreateInput, PrDetail,
    PrFile, PrSummary, ProviderCapabilities, ProviderKind, ProviderLogEntry, ProviderWrite,
    RepoRef,
};
use super::PrProvider;

const API_PREFIX: &str = "/api/v4";

pub struct GitLabProvider {
    pub http: Arc<dyn HttpClient>,
    pub credentials: Arc<ProviderCredentialStore>,
}

impl GitLabProvider {
    pub fn new(http: Arc<dyn HttpClient>, credentials: Arc<ProviderCredentialStore>) -> Self {
        Self { http, credentials }
    }
}

fn base_url(repo: &RepoRef) -> String {
    format!("https://{}{}", repo.host, API_PREFIX)
}

/// URL-encoded full project path (`group/sub/repo` → `group%2Fsub%2Frepo`).
fn project_id(repo: &RepoRef) -> String {
    encode_component(&repo.path())
}

fn project_path(repo: &RepoRef) -> String {
    format!("/projects/{}/merge_requests", project_id(repo))
}

fn provider_error(status: u16, body: &str) -> ApiError {
    let detail: String = body.chars().take(300).collect();
    match status {
        401 => ApiError::new("provider_token_invalid").with_detail(detail),
        _ => ApiError::new("provider_http_failed")
            .param("status", status)
            .with_detail(detail),
    }
}

fn str_or_empty(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

fn author_login(v: &Value) -> String {
    v.get("author")
        .or_else(|| v.get("user"))
        .and_then(|a| a.get("username").or_else(|| a.get("name")))
        .and_then(|l| l.as_str())
        .unwrap_or("unknown")
        .to_string()
}

fn map_state(raw: &str) -> String {
    match raw.to_ascii_lowercase().as_str() {
        "opened" | "open" | "locked" => "OPEN".to_string(),
        "merged" => "MERGED".to_string(),
        "closed" => "CLOSED".to_string(),
        other => other.to_ascii_uppercase(),
    }
}

/// Normalize GitLab's `detailed_merge_status` into the GitHub-style enum the UI knows.
fn map_mergeable(status: Option<&str>, has_conflicts: bool) -> Option<String> {
    if has_conflicts {
        return Some("CONFLICTING".to_string());
    }
    match status {
        Some("mergeable") | Some("not_open") => Some("MERGEABLE".to_string()),
        Some("conflict") => Some("CONFLICTING".to_string()),
        Some("checking") | Some("unchecked") | None => Some("UNKNOWN".to_string()),
        Some(_) => Some("BLOCKED".to_string()),
    }
}

fn map_merge_state(status: Option<&str>, has_conflicts: bool) -> Option<String> {
    if has_conflicts || status == Some("conflict") {
        return Some("DIRTY".to_string());
    }
    match status {
        Some("mergeable") | Some("not_open") => Some("CLEAN".to_string()),
        Some("not_approved")
        | Some("discussions_not_resolved")
        | Some("ci_must_pass")
        | Some("ci_still_running")
        | Some("draft_status")
        | Some("need_rebase")
        | Some("blocked_status")
        | Some("jira_association_missing") => Some("BLOCKED".to_string()),
        Some("checking") | Some("unchecked") | None => Some("UNKNOWN".to_string()),
        Some(_) => Some("BLOCKED".to_string()),
    }
}

fn parse_summary(v: &Value) -> Result<PrSummary, ApiError> {
    let number = v
        .get("iid")
        .or_else(|| v.get("number"))
        .and_then(|n| n.as_u64())
        .ok_or_else(|| ApiError::new("provider_parse_failed").with_detail("missing MR iid"))?;
    let has_conflicts = v
        .get("has_conflicts")
        .and_then(|b| b.as_bool())
        .unwrap_or(false);
    let detailed = v
        .get("detailed_merge_status")
        .and_then(|s| s.as_str())
        .or_else(|| v.get("merge_status").and_then(|s| s.as_str()));
    let title = str_or_empty(v, "title");
    let is_draft = v.get("draft").and_then(|b| b.as_bool()).unwrap_or(false)
        || v.get("work_in_progress")
            .and_then(|b| b.as_bool())
            .unwrap_or(false)
        || title.to_ascii_lowercase().starts_with("draft:")
        || title.to_ascii_lowercase().starts_with("wip:");
    let mergeable = map_mergeable(detailed, has_conflicts);
    let state = map_state(&str_or_empty(v, "state"));
    Ok(PrSummary {
        number,
        title,
        state,
        is_draft,
        author: author_login(v),
        head_ref_name: str_or_empty(v, "source_branch"),
        base_ref_name: str_or_empty(v, "target_branch"),
        url: str_or_empty(v, "web_url"),
        created_at: str_or_empty(v, "created_at"),
        updated_at: str_or_empty(v, "updated_at"),
        review_decision: None,
        mergeable,
        checks_summary: PrChecksSummary::default(),
    })
}

fn parse_list(body: &str) -> Result<Vec<PrSummary>, ApiError> {
    let values: Vec<Value> = serde_json::from_str(body)
        .map_err(|e| ApiError::new("provider_parse_failed").with_detail(e.to_string()))?;
    values.iter().map(parse_summary).collect()
}

fn parse_commit(v: &Value) -> PrCommit {
    let message = {
        let m = str_or_empty(v, "message");
        if m.is_empty() {
            str_or_empty(v, "title")
        } else {
            m
        }
    };
    let headline = if message.is_empty() {
        String::new()
    } else {
        message.lines().next().unwrap_or("").to_string()
    };
    PrCommit {
        oid: str_or_empty(v, "id"),
        headline,
        author: v
            .get("author_name")
            .and_then(|s| s.as_str())
            .or_else(|| v.get("author_email").and_then(|s| s.as_str()))
            .map(str::to_string),
        date: v
            .get("committed_date")
            .or_else(|| v.get("created_at"))
            .and_then(|s| s.as_str())
            .map(str::to_string),
    }
}

fn parse_file(v: &Value) -> PrFile {
    let mut additions = 0u32;
    let mut deletions = 0u32;
    if let Some(diff) = v.get("diff").and_then(|d| d.as_str()) {
        for line in diff.lines() {
            if line.starts_with('+') && !line.starts_with("+++") {
                additions += 1;
            } else if line.starts_with('-') && !line.starts_with("---") {
                deletions += 1;
            }
        }
    }
    PrFile {
        path: v
            .get("new_path")
            .and_then(|p| p.as_str())
            .or_else(|| v.get("old_path").and_then(|p| p.as_str()))
            .unwrap_or("")
            .to_string(),
        additions,
        deletions,
    }
}

fn parse_note(v: &Value) -> Option<PrComment> {
    if v.get("system").and_then(|b| b.as_bool()).unwrap_or(false) {
        return None;
    }
    Some(PrComment {
        author: author_login(v),
        body: str_or_empty(v, "body"),
        created_at: str_or_empty(v, "created_at"),
    })
}

/// Build a unified patch from GitLab MR change entries.
fn build_diff_from_changes(changes: &[Value]) -> String {
    let mut out = String::new();
    for change in changes {
        let old_path = change
            .get("old_path")
            .or_else(|| change.get("new_path"))
            .and_then(|p| p.as_str())
            .unwrap_or("");
        let new_path = change
            .get("new_path")
            .or_else(|| change.get("old_path"))
            .and_then(|p| p.as_str())
            .unwrap_or("");
        let diff = change.get("diff").and_then(|d| d.as_str()).unwrap_or("");
        if old_path.is_empty() || diff.is_empty() {
            continue;
        }
        let new_file = change
            .get("new_file")
            .and_then(|b| b.as_bool())
            .unwrap_or(false);
        let deleted = change
            .get("deleted_file")
            .and_then(|b| b.as_bool())
            .unwrap_or(false);
        let from = if new_file {
            "/dev/null".to_string()
        } else {
            format!("a/{}", old_path)
        };
        let to = if deleted {
            "/dev/null".to_string()
        } else {
            format!("b/{}", new_path)
        };
        out.push_str(&format!("diff --git a/{} b/{}\n", old_path, new_path));
        out.push_str(&format!("--- {}\n+++ {}\n", from, to));
        out.push_str(diff);
        if !diff.ends_with('\n') {
            out.push('\n');
        }
    }
    out
}

fn log_entry(method: &str, path: &str, ok: bool) -> ProviderLogEntry {
    ProviderLogEntry {
        command: format!("gitlab {} {}", method, path),
        args: Vec::new(),
        exit_code: if ok { 0 } else { 1 },
        duration_ms: 0,
    }
}

struct GitLabRequest<'a> {
    http: &'a dyn HttpClient,
    repo: &'a RepoRef,
    token: &'a str,
}

impl<'a> GitLabRequest<'a> {
    fn build(&self, path: &str) -> (String, HttpRequest) {
        let full = format!("{}{}", base_url(self.repo), path);
        let request = HttpRequest::new("GET", full)
            .header("PRIVATE-TOKEN", self.token)
            .header("Accept", "application/json");
        (path.to_string(), request)
    }

    async fn send(
        &self,
        mut request: HttpRequest,
        method: &str,
    ) -> Result<(u16, String), ApiError> {
        request.method = method.to_string();
        let response = self
            .http
            .send(request)
            .await
            .map_err(|e| ApiError::new("provider_http_failed").with_detail(e))?;
        if !(200..300).contains(&response.status) {
            return Err(provider_error(response.status, &response.body));
        }
        Ok((response.status, response.body))
    }

    async fn get_json(&self, path: &str) -> Result<Value, ApiError> {
        let (_, request) = self.build(path);
        let (_, body) = self.send(request, "GET").await?;
        serde_json::from_str(&body)
            .map_err(|e| ApiError::new("provider_parse_failed").with_detail(e.to_string()))
    }

    async fn send_json(&self, method: &str, path: &str, body: Value) -> Result<(), ApiError> {
        let (_, request) = self.build(path);
        let request = request
            .header("Content-Type", "application/json")
            .body(body.to_string());
        self.send(request, method).await.map(|_| ())
    }
}

fn token_for(credentials: &ProviderCredentialStore, repo: &RepoRef) -> Result<String, ApiError> {
    credentials
        .get(ProviderKind::Gitlab, &repo.host)
        .ok_or_else(|| ApiError::new("provider_token_missing").param("provider", "gitlab"))
}

fn gitlab_state_filter(filter: &str) -> &'static str {
    match filter {
        "open" => "opened",
        "closed" => "closed",
        "merged" => "merged",
        _ => "all",
    }
}

fn mr_base(repo: &RepoRef) -> String {
    project_path(repo)
}

fn mr_path(repo: &RepoRef, number: u64) -> String {
    format!("{}/{}", project_path(repo), number)
}

impl PrProvider for GitLabProvider {
    fn kind(&self) -> ProviderKind {
        ProviderKind::Gitlab
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            reviews: false,
            inline_comments: false,
            checks: false,
            draft: true,
            ready_for_review: true,
            delete_branch: true,
            merge_methods: vec!["merge".into(), "squash".into()],
        }
    }

    fn list<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        filter: &'a str,
        limit: u32,
    ) -> BoxFuture<'a, Result<Vec<PrSummary>, ApiError>> {
        Box::pin(async move {
            let token = token_for(&self.credentials, repo)?;
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!(
                "{}?state={}&per_page={}&page=1&order_by=updated_at",
                mr_base(repo),
                gitlab_state_filter(filter),
                limit.clamp(1, 100)
            );
            let (_, req) = request.build(&path);
            let (_, body) = request.send(req, "GET").await?;
            parse_list(&body)
        })
    }

    fn for_branch<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        branch: &'a str,
    ) -> BoxFuture<'a, Result<Option<PrSummary>, ApiError>> {
        Box::pin(async move {
            let token = token_for(&self.credentials, repo)?;
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!(
                "{}?state=all&source_branch={}&per_page=10",
                mr_base(repo),
                encode_component(branch)
            );
            let (_, req) = request.build(&path);
            let (_, body) = request.send(req, "GET").await?;
            let mrs = parse_list(&body)?;
            Ok(mrs.into_iter().find(|mr| mr.state == "OPEN"))
        })
    }

    fn view<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, Result<PrDetail, ApiError>> {
        Box::pin(async move {
            let token = token_for(&self.credentials, repo)?;
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let base = mr_path(repo, number);
            let value = request.get_json(&base).await?;
            let summary = parse_summary(&value)?;
            let mut detail = PrDetail::from_summary(summary);
            detail.body = str_or_empty(&value, "description");
            detail.head_ref_oid = value
                .get("sha")
                .or_else(|| value.get("merge_commit_sha"))
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let detailed = value
                .get("detailed_merge_status")
                .and_then(|s| s.as_str())
                .or_else(|| value.get("merge_status").and_then(|s| s.as_str()));
            let has_conflicts = value
                .get("has_conflicts")
                .and_then(|b| b.as_bool())
                .unwrap_or(false);
            detail.merge_state_status = map_merge_state(detailed, has_conflicts);
            detail.is_cross_repository = false;

            detail.commits = request
                .get_json(&format!("{}/commits", base))
                .await
                .ok()
                .and_then(|v| v.as_array().cloned())
                .map(|arr| arr.iter().map(parse_commit).collect())
                .unwrap_or_default();

            let changes = request.get_json(&format!("{}/changes", base)).await.ok();
            if let Some(changes) = changes
                .as_ref()
                .and_then(|v| v.get("changes"))
                .and_then(|c| c.as_array())
            {
                detail.files = changes.iter().map(parse_file).collect();
            }

            detail.comments = request
                .get_json(&format!("{}/notes?per_page=100&sort=asc", base))
                .await
                .ok()
                .and_then(|v| v.as_array().cloned())
                .map(|arr| arr.iter().filter_map(parse_note).collect())
                .unwrap_or_default();

            Ok(detail)
        })
    }

    fn diff<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, Result<String, ApiError>> {
        Box::pin(async move {
            let token = token_for(&self.credentials, repo)?;
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let value = request
                .get_json(&format!("{}/changes", mr_path(repo, number)))
                .await?;
            let changes = value
                .get("changes")
                .and_then(|c| c.as_array())
                .cloned()
                .unwrap_or_default();
            Ok(build_diff_from_changes(&changes))
        })
    }

    fn create<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        input: &'a PrCreateInput,
    ) -> BoxFuture<'a, ProviderWrite<PrSummary>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let title = if input.draft && !input.title.to_ascii_lowercase().starts_with("draft:") {
                format!("Draft: {}", input.title)
            } else {
                input.title.clone()
            };
            let body = serde_json::json!({
                "source_branch": input.head,
                "target_branch": input.base,
                "title": title,
                "description": input.body,
                "remove_source_branch": false,
            });
            let path = mr_base(repo);
            match request.send_json("POST", &path, body).await {
                Ok(()) => {
                    // GitLab create returns the MR; re-read the list to get the summary
                    // in one shape rather than depending on create's response body.
                    match request
                        .get_json(&format!(
                            "{}?state=all&source_branch={}&per_page=1",
                            path,
                            encode_component(&input.head)
                        ))
                        .await
                    {
                        Ok(value) => match value
                            .as_array()
                            .and_then(|arr| arr.first())
                            .ok_or_else(|| {
                                ApiError::new("provider_parse_failed")
                                    .with_detail("created MR not found")
                            })
                            .and_then(parse_summary)
                        {
                            Ok(summary) => {
                                ProviderWrite::ok(summary, vec![log_entry("POST", &path, true)])
                            }
                            Err(error) => {
                                ProviderWrite::err(error, vec![log_entry("POST", &path, false)])
                            }
                        },
                        Err(error) => {
                            ProviderWrite::err(error, vec![log_entry("POST", &path, false)])
                        }
                    }
                }
                Err(error) => ProviderWrite::err(error, vec![log_entry("POST", &path, false)]),
            }
        })
    }

    fn comment<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        input: &'a PrCommentInput,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/notes", mr_path(repo, number));
            let body = serde_json::json!({ "body": input.body });
            match request.send_json("POST", &path, body).await {
                Ok(()) => ProviderWrite::ok((), vec![log_entry("POST", &path, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("POST", &path, false)]),
            }
        })
    }

    fn merge<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        method: &'a str,
        delete_branch: bool,
        _head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            if !matches!(method, "merge" | "squash") {
                return ProviderWrite::err(
                    ApiError::new("provider_capability_unsupported")
                        .param("feature", format!("merge_method:{method}")),
                    Vec::new(),
                );
            }
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/merge", mr_path(repo, number));
            let body = serde_json::json!({
                "squash": method == "squash",
                "should_remove_source_branch": delete_branch,
            });
            match request.send_json("PUT", &path, body).await {
                Ok(()) => ProviderWrite::ok((), vec![log_entry("PUT", &path, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("PUT", &path, false)]),
            }
        })
    }

    fn close<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        delete_branch: bool,
        head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = mr_path(repo, number);
            let mut logs = Vec::new();
            let body = serde_json::json!({ "state_event": "close" });
            match request.send_json("PUT", &path, body).await {
                Ok(()) => logs.push(log_entry("PUT", &path, true)),
                Err(error) => {
                    logs.push(log_entry("PUT", &path, false));
                    return ProviderWrite::err(error, logs);
                }
            }
            if delete_branch && !head_branch.is_empty() {
                let branch_path = format!(
                    "/projects/{}/repository/branches/{}",
                    project_id(repo),
                    encode_component(head_branch)
                );
                match request
                    .send_json("DELETE", &branch_path, serde_json::json!({}))
                    .await
                {
                    Ok(()) => logs.push(log_entry("DELETE", &branch_path, true)),
                    Err(error) => {
                        logs.push(log_entry("DELETE", &branch_path, false));
                        return ProviderWrite::err(
                            ApiError::new("provider_http_failed").with_detail(format!(
                                "closed but branch delete failed: {:?}",
                                error.detail
                            )),
                            logs,
                        );
                    }
                }
            }
            ProviderWrite::ok((), logs)
        })
    }

    fn reopen<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = mr_path(repo, number);
            let body = serde_json::json!({ "state_event": "reopen" });
            match request.send_json("PUT", &path, body).await {
                Ok(()) => ProviderWrite::ok((), vec![log_entry("PUT", &path, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("PUT", &path, false)]),
            }
        })
    }

    fn ready<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let request = GitLabRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let current = match request.get_json(&mr_path(repo, number)).await {
                Ok(value) => value,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let path = mr_path(repo, number);
            let body = serde_json::json!({ "title": str_or_empty(&current, "title") });
            match request.send_json("PUT", &path, body).await {
                Ok(()) => ProviderWrite::ok((), vec![log_entry("PUT", &path, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("PUT", &path, false)]),
            }
        })
    }
}

/// Validate token against `GET /api/v4/user`.
pub async fn test_connection(
    http: &dyn HttpClient,
    host: &str,
    token: &str,
) -> Result<String, ApiError> {
    let request = HttpRequest::new("GET", format!("https://{}{}/user", host, API_PREFIX))
        .header("PRIVATE-TOKEN", token);
    let response = http
        .send(request)
        .await
        .map_err(|e| ApiError::new("provider_http_failed").with_detail(e))?;
    if !(200..300).contains(&response.status) {
        return Err(provider_error(response.status, &response.body));
    }
    let value: Value = serde_json::from_str(&response.body)
        .map_err(|e| ApiError::new("provider_parse_failed").with_detail(e.to_string()))?;
    value
        .get("username")
        .or_else(|| value.get("name"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| ApiError::new("provider_parse_failed").with_detail("missing username"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::http::test_support::FakeHttpClient;
    use crate::provider::http::HttpResponse;
    use tempfile::TempDir;

    fn repo() -> RepoRef {
        RepoRef {
            provider: ProviderKind::Gitlab,
            host: "gitlab.com".into(),
            owner: "group/sub".into(),
            name: "r".into(),
        }
    }

    fn provider_with(
        responses: Vec<Result<HttpResponse, String>>,
    ) -> (GitLabProvider, Arc<FakeHttpClient>, TempDir) {
        let http = Arc::new(FakeHttpClient::new(responses));
        let dir = TempDir::new().unwrap();
        let creds = Arc::new(ProviderCredentialStore::new(dir.path().join("creds.json")));
        creds
            .set(ProviderKind::Gitlab, "gitlab.com", "glpat-tok")
            .unwrap();
        (GitLabProvider::new(http.clone(), creds), http, dir)
    }

    fn block<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(f)
    }

    const LIST_JSON: &str = r#"[{"iid":9,"title":"Add login","state":"opened","draft":false,"author":{"username":"alice"},"source_branch":"feat/x","target_branch":"main","web_url":"u","created_at":"c","updated_at":"u","detailed_merge_status":"mergeable","has_conflicts":false}]"#;

    #[test]
    fn list_uses_encoded_project_path_and_private_token_header() {
        let (p, http, _d) = provider_with(vec![Ok(HttpResponse::ok(LIST_JSON))]);
        let mrs = block(p.list(Path::new("/repo"), &repo(), "open", 30)).unwrap();
        assert_eq!(mrs.len(), 1);
        assert_eq!(mrs[0].number, 9);
        assert_eq!(mrs[0].state, "OPEN");
        assert_eq!(mrs[0].mergeable.as_deref(), Some("MERGEABLE"));
        let req = http.last_request().unwrap();
        assert!(req.url.contains("/projects/group%2Fsub%2Fr/merge_requests"));
        assert!(req.url.contains("state=opened"));
        assert!(req
            .headers
            .iter()
            .any(|(k, v)| k == "PRIVATE-TOKEN" && v == "glpat-tok"));
        assert!(!req.url.contains("glpat-tok"));
    }

    #[test]
    fn capabilities_hide_review_and_rebase() {
        let (p, _, _) = provider_with(vec![]);
        let caps = p.capabilities();
        assert!(!caps.reviews && !caps.inline_comments && !caps.checks);
        assert!(caps.draft && caps.ready_for_review && caps.delete_branch);
        assert_eq!(caps.merge_methods, vec!["merge", "squash"]);
    }

    #[test]
    fn map_state_and_mergeability() {
        assert_eq!(map_state("opened"), "OPEN");
        assert_eq!(map_state("merged"), "MERGED");
        assert_eq!(map_state("closed"), "CLOSED");
        assert_eq!(map_state("locked"), "OPEN");
        assert_eq!(
            map_mergeable(Some("mergeable"), false).as_deref(),
            Some("MERGEABLE")
        );
        assert_eq!(
            map_mergeable(Some("conflict"), false).as_deref(),
            Some("CONFLICTING")
        );
        assert_eq!(
            map_mergeable(Some("not_approved"), false).as_deref(),
            Some("BLOCKED")
        );
        assert_eq!(
            map_mergeable(Some("mergeable"), true).as_deref(),
            Some("CONFLICTING")
        );
    }

    #[test]
    fn diff_builds_patch_and_counts_file_stats() {
        let value = serde_json::json!({
            "changes": [
                {"old_path":"a.ts","new_path":"a.ts","diff":"@@ -1 +1 @@\n-a\n+b\n+c","new_file":false,"deleted_file":false},
                {"old_path":"gone.ts","new_path":"gone.ts","diff":"@@ -1 +0,0 @@\n-x","deleted_file":true}
            ]
        });
        let changes = value["changes"].as_array().unwrap();
        let diff = build_diff_from_changes(changes);
        assert!(diff.contains("diff --git a/a.ts b/a.ts"));
        assert!(diff.contains("--- a/a.ts\n+++ b/a.ts"));
        assert!(diff.contains("+++ /dev/null"));
        let file = parse_file(&changes[0]);
        assert_eq!(file.path, "a.ts");
        assert_eq!(file.additions, 2);
        assert_eq!(file.deletions, 1);
    }

    #[test]
    fn filters_system_notes_and_reads_detail() {
        let (p, http, _d) = provider_with(vec![
            Ok(HttpResponse::ok(
                r#"{"iid":9,"title":"T","state":"opened","author":{"username":"alice"},"source_branch":"h","target_branch":"b","web_url":"u","created_at":"c","updated_at":"u","description":"D","detailed_merge_status":"mergeable","sha":"abc"}"#,
            )),
            Ok(HttpResponse::ok(
                r#"[{"id":"abc","title":"Commit one","message":"Commit one\n\nbody","author_name":"A","committed_date":"d"}]"#,
            )),
            Ok(HttpResponse::ok(
                r#"{"changes":[{"old_path":"a.ts","new_path":"a.ts","diff":"@@ -1 +1 @@\n-a\n+b"}]}"#,
            )),
            Ok(HttpResponse::ok(
                r#"[{"body":"system note","system":true,"author":{"username":"bot"}},{"body":"nice","system":false,"author":{"username":"bob"},"created_at":"c"}]"#,
            )),
        ]);
        let detail = block(p.view(Path::new("/repo"), &repo(), 9)).unwrap();
        assert_eq!(detail.body, "D");
        assert_eq!(detail.commits[0].headline, "Commit one");
        assert_eq!(detail.files.len(), 1);
        assert_eq!(detail.comments.len(), 1);
        assert_eq!(detail.comments[0].body, "nice");
        assert_eq!(detail.merge_state_status.as_deref(), Some("CLEAN"));
        assert_eq!(http.requests().len(), 4);
    }

    #[test]
    fn create_prefixes_draft_and_reads_back_summary() {
        let (p, http, _d) = provider_with(vec![
            Ok(HttpResponse::status(201, r#"{"iid":9}"#)),
            Ok(HttpResponse::ok(LIST_JSON)),
        ]);
        let input = PrCreateInput {
            base: "main".into(),
            head: "feat/x".into(),
            title: "Add login".into(),
            body: "B".into(),
            draft: true,
        };
        let outcome = block(p.create(Path::new("/repo"), &repo(), &input));
        assert!(outcome.result.is_ok());
        let reqs = http.requests();
        let body: Value = serde_json::from_str(reqs[0].body.as_deref().unwrap()).unwrap();
        assert_eq!(body["title"], "Draft: Add login");
        assert_eq!(body["source_branch"], "feat/x");
        assert_eq!(body["target_branch"], "main");
        assert!(reqs[1].url.contains("source_branch=feat%2Fx"));
    }

    #[test]
    fn merge_close_reopen_and_ready() {
        let (p, http, _d) = provider_with(vec![
            Ok(HttpResponse::ok("{}")),
            Ok(HttpResponse::ok("{}")),
            Ok(HttpResponse::ok("{}")),
            Ok(HttpResponse::ok("{}")),
            Ok(HttpResponse::ok(
                r#"{"iid":9,"title":"Draft: done","state":"opened"}"#,
            )),
            Ok(HttpResponse::ok("{}")),
        ]);
        let merged = block(p.merge(Path::new("/repo"), &repo(), 9, "squash", true, "feat/x"));
        assert!(merged.result.is_ok());
        let req = http.last_request().unwrap();
        let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
        assert_eq!(body["squash"], true);
        assert_eq!(body["should_remove_source_branch"], true);

        let closed = block(p.close(Path::new("/repo"), &repo(), 9, true, "feat/x"));
        assert!(closed.result.is_ok());
        let reqs = http.requests();
        assert!(reqs[2].url.contains("/repository/branches/feat%2Fx"));
        assert_eq!(reqs[2].method, "DELETE");

        assert!(block(p.reopen(Path::new("/repo"), &repo(), 9))
            .result
            .is_ok());
        assert!(block(p.ready(Path::new("/repo"), &repo(), 9))
            .result
            .is_ok());
    }

    #[test]
    fn unsupported_merge_method_and_missing_token() {
        let (p, _, _d) = provider_with(vec![]);
        let outcome = block(p.merge(Path::new("/repo"), &repo(), 9, "rebase", false, "h"));
        assert_eq!(
            outcome.result.unwrap_err().code,
            "provider_capability_unsupported"
        );

        let http = Arc::new(FakeHttpClient::new(vec![]));
        let dir = TempDir::new().unwrap();
        let creds = Arc::new(ProviderCredentialStore::new(dir.path().join("creds.json")));
        let p = GitLabProvider::new(http, creds);
        assert_eq!(
            block(p.list(Path::new("/repo"), &repo(), "open", 30))
                .unwrap_err()
                .code,
            "provider_token_missing"
        );
    }

    #[test]
    fn test_connection_returns_username() {
        let http = FakeHttpClient::new(vec![Ok(HttpResponse::ok(r#"{"username":"alice"}"#))]);
        assert_eq!(
            block(test_connection(&http, "gitlab.com", "glpat-tok")).unwrap(),
            "alice"
        );
        assert!(http
            .last_request()
            .unwrap()
            .headers
            .iter()
            .any(|(k, _)| k == "PRIVATE-TOKEN"));
    }
}
