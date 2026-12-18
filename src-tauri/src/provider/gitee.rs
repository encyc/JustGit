use std::path::Path;
use std::sync::Arc;

use serde_json::Value;

use crate::i18n::ApiError;

use super::credentials::ProviderCredentialStore;
use super::http::{HttpClient, HttpRequest, HttpResponse};
use super::types::{
    BoxFuture, PrChecksSummary, PrComment, PrCommentInput, PrCommit, PrCreateInput, PrDetail,
    PrFile, PrSummary, ProviderCapabilities, ProviderKind, ProviderLogEntry, ProviderWrite,
    RepoRef,
};
use super::PrProvider;

const API_PREFIX: &str = "/api/v5";

pub struct GiteeProvider {
    pub http: Arc<dyn HttpClient>,
    pub credentials: Arc<ProviderCredentialStore>,
}

impl GiteeProvider {
    pub fn new(http: Arc<dyn HttpClient>, credentials: Arc<ProviderCredentialStore>) -> Self {
        Self { http, credentials }
    }
}

pub use super::http::encode_component;

fn base_url(repo: &RepoRef) -> String {
    format!("https://{}{}", repo.host, API_PREFIX)
}

fn repo_path(repo: &RepoRef) -> String {
    format!(
        "{}/{}",
        encode_component(&repo.owner),
        encode_component(&repo.name)
    )
}

fn with_token(url: String, token: &str) -> String {
    let sep = if url.contains('?') { '&' } else { '?' };
    format!("{}{}access_token={}", url, sep, encode_component(token))
}

fn redact(error: ApiError, token: &str) -> ApiError {
    if token.is_empty() {
        return error;
    }
    let detail = error.detail.map(|d| d.replace(token, "***"));
    ApiError {
        code: error.code,
        params: error.params,
        detail,
    }
}

fn provider_error(status: u16, body: &str) -> ApiError {
    let detail: String = body.chars().take(300).collect();
    if status == 401 {
        ApiError::new("provider_token_invalid").with_detail(detail)
    } else {
        ApiError::new("provider_http_failed")
            .param("status", status)
            .with_detail(detail)
    }
}

fn parse_body<T: serde::de::DeserializeOwned>(response: &HttpResponse) -> Result<T, ApiError> {
    serde_json::from_str(&response.body)
        .map_err(|e| ApiError::new("provider_parse_failed").with_detail(e.to_string()))
}

fn map_state(raw: &str, merged_at: Option<&Value>) -> String {
    if merged_at.map(|v| !v.is_null()).unwrap_or(false) {
        return "MERGED".to_string();
    }
    match raw.to_ascii_lowercase().as_str() {
        "open" | "opened" => "OPEN".to_string(),
        "merged" => "MERGED".to_string(),
        "closed" => "CLOSED".to_string(),
        other => other.to_ascii_uppercase(),
    }
}

fn author_login(v: &Value) -> String {
    v.get("user")
        .and_then(|u| u.get("login").or_else(|| u.get("name")))
        .and_then(|l| l.as_str())
        .unwrap_or("unknown")
        .to_string()
}

fn str_or_empty(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

fn branch_name(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => {
            // Gitee may report `user:branch`; keep the branch part.
            s.rsplit(':').next().unwrap_or(s).to_string()
        }
        Some(obj) => obj
            .get("ref")
            .and_then(|r| r.as_str())
            .or_else(|| obj.get("label").and_then(|r| r.as_str()))
            .unwrap_or("")
            .to_string(),
        None => String::new(),
    }
}

fn parse_summary(v: &Value) -> Result<PrSummary, ApiError> {
    let number = v
        .get("number")
        .and_then(|n| n.as_u64())
        .ok_or_else(|| ApiError::new("provider_parse_failed").with_detail("missing PR number"))?;
    let mergeable = v.get("mergeable").and_then(|b| b.as_bool()).map(|ok| {
        if ok {
            "MERGEABLE"
        } else {
            "CONFLICTING"
        }
    });
    Ok(PrSummary {
        number,
        title: str_or_empty(v, "title"),
        state: map_state(&str_or_empty(v, "state"), v.get("merged_at")),
        is_draft: v.get("draft").and_then(|b| b.as_bool()).unwrap_or(false),
        author: author_login(v),
        head_ref_name: branch_name(v.get("head")),
        base_ref_name: branch_name(v.get("base")),
        url: v
            .get("html_url")
            .and_then(|u| u.as_str())
            .or_else(|| v.get("url").and_then(|u| u.as_str()))
            .unwrap_or("")
            .to_string(),
        created_at: str_or_empty(v, "created_at"),
        updated_at: str_or_empty(v, "updated_at"),
        review_decision: None,
        mergeable: mergeable.map(str::to_string),
        checks_summary: PrChecksSummary::default(),
    })
}

fn parse_pull_list(body: &str) -> Result<Vec<PrSummary>, ApiError> {
    let values: Vec<Value> = serde_json::from_str(body)
        .map_err(|e| ApiError::new("provider_parse_failed").with_detail(e.to_string()))?;
    values.iter().map(parse_summary).collect()
}

fn parse_commit(v: &Value) -> PrCommit {
    let commit = v.get("commit");
    let (headline, author, date) = match commit {
        Some(Value::Object(obj)) => {
            let message = obj
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("")
                .lines()
                .next()
                .unwrap_or("")
                .to_string();
            let author = obj
                .get("author")
                .and_then(|a| a.get("name").and_then(|n| n.as_str()))
                .map(str::to_string)
                .or_else(|| {
                    v.get("author")
                        .and_then(|a| a.get("login").and_then(|l| l.as_str()))
                        .map(str::to_string)
                });
            let date = obj
                .get("author")
                .and_then(|a| a.get("date").and_then(|d| d.as_str()))
                .map(str::to_string);
            (message, author, date)
        }
        _ => (
            commit.and_then(|c| c.as_str()).unwrap_or("").to_string(),
            v.get("author")
                .and_then(|a| a.get("login").and_then(|l| l.as_str()))
                .map(str::to_string),
            None,
        ),
    };
    PrCommit {
        oid: v
            .get("sha")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string(),
        headline,
        author,
        date,
    }
}

fn parse_file(v: &Value) -> PrFile {
    let number = |key: &str| -> u32 {
        match v.get(key) {
            Some(Value::Number(n)) => n.as_u64().unwrap_or(0) as u32,
            Some(Value::String(s)) => s.parse().unwrap_or(0),
            _ => 0,
        }
    };
    PrFile {
        path: str_or_empty(v, "filename"),
        additions: number("additions"),
        deletions: number("deletions"),
    }
}

fn parse_comment(v: &Value) -> PrComment {
    PrComment {
        author: author_login(v),
        body: str_or_empty(v, "body"),
        created_at: str_or_empty(v, "created_at"),
    }
}

/// Build a unified diff from Gitee's per-file `patch` fields so the frontend's
/// `splitPrDiff` (which keys on `diff --git a/… b/…`) can consume it.
fn build_diff_from_files(files: &[Value]) -> String {
    let mut out = String::new();
    for file in files {
        let filename = str_or_empty(file, "filename");
        let patch = str_or_empty(file, "patch");
        if filename.is_empty() || patch.is_empty() {
            continue;
        }
        let status = str_or_empty(file, "status");
        let from = if status == "added" {
            "/dev/null".to_string()
        } else {
            format!("a/{}", filename)
        };
        let to = if status == "removed" {
            "/dev/null".to_string()
        } else {
            format!("b/{}", filename)
        };
        out.push_str(&format!("diff --git a/{} b/{}\n", filename, filename));
        out.push_str(&format!("--- {}\n+++ {}\n", from, to));
        out.push_str(&patch);
        if !patch.ends_with('\n') {
            out.push('\n');
        }
    }
    out
}

fn parse_detail(
    v: &Value,
    commits: Vec<PrCommit>,
    files: Vec<PrFile>,
    comments: Vec<PrComment>,
) -> Result<PrDetail, ApiError> {
    let summary = parse_summary(v)?;
    let mut detail = PrDetail::from_summary(summary);
    detail.body = str_or_empty(v, "body");
    detail.head_ref_oid = v
        .get("head")
        .and_then(|h| h.get("sha").and_then(|s| s.as_str()))
        .unwrap_or("")
        .to_string();
    detail.merge_state_status = None;
    detail.is_cross_repository = false;
    detail.commits = commits;
    detail.files = files;
    detail.comments = comments;
    Ok(detail)
}

fn log_entry(method: &str, path_without_token: &str, status_ok: bool) -> ProviderLogEntry {
    ProviderLogEntry {
        command: format!("gitee {} {}", method, path_without_token),
        args: Vec::new(),
        exit_code: if status_ok { 0 } else { 1 },
        duration_ms: 0,
    }
}

struct GiteeRequest<'a> {
    http: &'a dyn HttpClient,
    repo: &'a RepoRef,
    token: &'a str,
}

impl<'a> GiteeRequest<'a> {
    fn url(&self, path: &str, query: &[(&str, String)]) -> (String, String) {
        let clean = format!("{}{}", API_PREFIX, path);
        let base = format!("{}{}", base_url(self.repo), path);
        let mut full = base.clone();
        let mut first = true;
        for (key, value) in query {
            full.push(if first { '?' } else { '&' });
            first = false;
            full.push_str(key);
            full.push('=');
            full.push_str(&encode_component(value));
        }
        let full = with_token(full, self.token);
        (clean, full)
    }

    async fn get_json(&self, path: &str, query: &[(&str, String)]) -> Result<Value, ApiError> {
        let (clean, full) = self.url(path, query);
        let response = self
            .http
            .send(HttpRequest::new("GET", full))
            .await
            .map_err(|e| {
                redact(
                    ApiError::new("provider_http_failed").with_detail(e),
                    self.token,
                )
            })?;
        if !(200..300).contains(&response.status) {
            return Err(redact(
                provider_error(response.status, &response.body),
                self.token,
            ));
        }
        let value: Value = parse_body(&response)?;
        let _ = clean;
        Ok(value)
    }

    async fn send_json(
        &self,
        method: &str,
        path: &str,
        query: &[(&str, String)],
        body: Value,
    ) -> Result<(String, Option<Value>), ApiError> {
        let (clean, full) = self.url(path, query);
        let request = HttpRequest::new(method, full)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .body(body.to_string());
        let response = self.http.send(request).await.map_err(|e| {
            redact(
                ApiError::new("provider_http_failed").with_detail(e),
                self.token,
            )
        })?;
        if !(200..300).contains(&response.status) {
            return Err(redact(
                provider_error(response.status, &response.body),
                self.token,
            ));
        }
        if response.body.trim().is_empty() {
            return Ok((clean, None));
        }
        let value: Value = serde_json::from_str(&response.body)
            .map_err(|e| ApiError::new("provider_parse_failed").with_detail(e.to_string()))?;
        Ok((clean, Some(value)))
    }
}

fn token_for(credentials: &ProviderCredentialStore, repo: &RepoRef) -> Result<String, ApiError> {
    credentials
        .get(ProviderKind::Gitee, &repo.host)
        .ok_or_else(|| ApiError::new("provider_token_missing").param("provider", "gitee"))
}

fn pr_base_path(repo: &RepoRef) -> String {
    format!("/repos/{}/pulls", repo_path(repo))
}

fn gitee_state_filter(filter: &str) -> &'static str {
    match filter {
        "open" => "open",
        "closed" => "closed",
        "merged" => "merged",
        _ => "all",
    }
}

impl PrProvider for GiteeProvider {
    fn kind(&self) -> ProviderKind {
        ProviderKind::Gitee
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            reviews: false,
            inline_comments: false,
            checks: false,
            draft: true,
            ready_for_review: false,
            // Gitee v5 exposes no branch-delete endpoint; pruning only happens on merge.
            delete_branch: false,
            merge_methods: vec!["merge".into(), "squash".into(), "rebase".into()],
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let query = [
                ("state", gitee_state_filter(filter).to_string()),
                ("per_page", limit.clamp(1, 100).to_string()),
                ("page", "1".to_string()),
            ];
            let value = request.get_json(&pr_base_path(repo), &query).await?;
            let body = value.to_string();
            parse_pull_list(&body)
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let query = [
                ("state", "all".to_string()),
                ("head", branch.to_string()),
                ("per_page", "10".to_string()),
            ];
            let value = request.get_json(&pr_base_path(repo), &query).await?;
            let prs = parse_pull_list(&value.to_string())?;
            Ok(prs.into_iter().find(|pr| pr.state == "OPEN"))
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let base = format!("{}/{}", pr_base_path(repo), number);
            let detail_value = request.get_json(&base, &[]).await?;
            let commits_value = request
                .get_json(&format!("{}/commits", base), &[])
                .await
                .unwrap_or(Value::Array(Vec::new()));
            let files_value = request
                .get_json(&format!("{}/files", base), &[])
                .await
                .unwrap_or(Value::Array(Vec::new()));
            let comments_value = request
                .get_json(
                    &format!("{}/comments", base),
                    &[("per_page", "100".to_string())],
                )
                .await
                .unwrap_or(Value::Array(Vec::new()));
            let commits = commits_value
                .as_array()
                .map(|arr| arr.iter().map(parse_commit).collect())
                .unwrap_or_default();
            let files = files_value
                .as_array()
                .map(|arr| arr.iter().map(parse_file).collect())
                .unwrap_or_default();
            let comments = comments_value
                .as_array()
                .map(|arr| arr.iter().map(parse_comment).collect())
                .unwrap_or_default();
            parse_detail(&detail_value, commits, files, comments)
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/{}/files", pr_base_path(repo), number);
            let value = request.get_json(&path, &[]).await?;
            let files = value.as_array().cloned().unwrap_or_default();
            Ok(build_diff_from_files(&files))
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = pr_base_path(repo);
            let body = serde_json::json!({
                "title": input.title,
                "head": input.head,
                "base": input.base,
                "body": input.body,
                "draft": input.draft,
            });
            match request.send_json("POST", &path, &[], body).await {
                Ok((clean, Some(value))) => match parse_summary(&value) {
                    Ok(summary) => {
                        ProviderWrite::ok(summary, vec![log_entry("POST", &clean, true)])
                    }
                    Err(error) => ProviderWrite::err(error, vec![log_entry("POST", &clean, false)]),
                },
                Ok((clean, None)) => ProviderWrite::err(
                    ApiError::new("provider_parse_failed").with_detail("empty create response"),
                    vec![log_entry("POST", &clean, false)],
                ),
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/{}/comments", pr_base_path(repo), number);
            let mut body = serde_json::json!({ "body": input.body });
            if let Some(commit_id) = input.commit_id.as_deref().filter(|s| !s.is_empty()) {
                body["commit_id"] = serde_json::json!(commit_id);
            }
            if let Some(file_path) = input.path.as_deref().filter(|s| !s.is_empty()) {
                body["path"] = serde_json::json!(file_path);
            }
            match request.send_json("POST", &path, &[], body).await {
                Ok((clean, _)) => ProviderWrite::ok((), vec![log_entry("POST", &clean, true)]),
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
        head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let method = match method {
                "merge" | "squash" | "rebase" => method,
                other => {
                    return ProviderWrite::err(
                        ApiError::new("provider_capability_unsupported")
                            .param("feature", format!("merge_method:{other}")),
                        Vec::new(),
                    )
                }
            };
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/{}/merge", pr_base_path(repo), number);
            let mut body = serde_json::json!({
                "merge_method": method,
                "prune_source_branch": delete_branch && !head_branch.is_empty(),
            });
            if !head_branch.is_empty() {
                body["head"] = serde_json::json!(head_branch);
            }
            match request.send_json("PUT", &path, &[], body).await {
                Ok((clean, _)) => ProviderWrite::ok((), vec![log_entry("PUT", &clean, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("PUT", &path, false)]),
            }
        })
    }

    fn close<'a>(
        &'a self,
        _worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        _delete_branch: bool,
        _head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let token = match token_for(&self.credentials, repo) {
                Ok(token) => token,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/{}", pr_base_path(repo), number);
            let body = serde_json::json!({ "state": "closed" });
            match request.send_json("PATCH", &path, &[], body).await {
                Ok((clean, _)) => ProviderWrite::ok((), vec![log_entry("PATCH", &clean, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("PATCH", &path, false)]),
            }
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
            let request = GiteeRequest {
                http: self.http.as_ref(),
                repo,
                token: &token,
            };
            let path = format!("{}/{}", pr_base_path(repo), number);
            let body = serde_json::json!({ "state": "open" });
            match request.send_json("PATCH", &path, &[], body).await {
                Ok((clean, _)) => ProviderWrite::ok((), vec![log_entry("PATCH", &clean, true)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry("PATCH", &path, false)]),
            }
        })
    }
}

/// Validate a stored token against `GET /v5/user`; returns the login name.
pub async fn test_connection(
    http: &dyn HttpClient,
    host: &str,
    token: &str,
) -> Result<String, ApiError> {
    let url = with_token(format!("https://{}{}/user", host, API_PREFIX), token);
    let response = http
        .send(HttpRequest::new("GET", url))
        .await
        .map_err(|e| ApiError::new("provider_http_failed").with_detail(e))?;
    if !(200..300).contains(&response.status) {
        return Err(provider_error(response.status, &response.body));
    }
    let value: Value = parse_body(&response)?;
    value
        .get("login")
        .or_else(|| value.get("name"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| ApiError::new("provider_parse_failed").with_detail("missing login"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::http::test_support::FakeHttpClient;
    use crate::provider::http::HttpResponse;
    use tempfile::TempDir;

    fn repo() -> RepoRef {
        RepoRef {
            provider: ProviderKind::Gitee,
            host: "gitee.com".into(),
            owner: "o".into(),
            name: "r".into(),
        }
    }

    fn provider_with(
        responses: Vec<Result<HttpResponse, String>>,
    ) -> (GiteeProvider, Arc<FakeHttpClient>, TempDir) {
        let http = Arc::new(FakeHttpClient::new(responses));
        let dir = TempDir::new().unwrap();
        let creds = Arc::new(ProviderCredentialStore::new(dir.path().join("creds.json")));
        creds.set(ProviderKind::Gitee, "gitee.com", "tok").unwrap();
        (GiteeProvider::new(http.clone(), creds), http, dir)
    }

    fn block<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(f)
    }

    const LIST_JSON: &str = r#"[{"number":7,"title":"Add login","state":"open","draft":false,"user":{"login":"alice"},"head":"feat/x","base":"main","html_url":"https://gitee.com/o/r/pulls/7","created_at":"c","updated_at":"u","mergeable":true,"merged_at":null}]"#;

    #[test]
    fn list_calls_pulls_endpoint_with_token_and_parses() {
        let (p, http, _d) = provider_with(vec![Ok(HttpResponse::ok(LIST_JSON))]);
        let prs = block(p.list(Path::new("/repo"), &repo(), "open", 30)).unwrap();
        assert_eq!(prs.len(), 1);
        assert_eq!(prs[0].number, 7);
        assert_eq!(prs[0].state, "OPEN");
        assert_eq!(prs[0].head_ref_name, "feat/x");
        assert_eq!(prs[0].author, "alice");
        assert_eq!(prs[0].mergeable.as_deref(), Some("MERGEABLE"));
        let req = http.last_request().unwrap();
        assert!(req
            .url
            .starts_with("https://gitee.com/api/v5/repos/o/r/pulls?"));
        assert!(req.url.contains("state=open"));
        assert!(req.url.contains("access_token=tok"));
    }

    #[test]
    fn missing_token_is_reported() {
        let http = Arc::new(FakeHttpClient::new(vec![]));
        let dir = TempDir::new().unwrap();
        let creds = Arc::new(ProviderCredentialStore::new(dir.path().join("creds.json")));
        let p = GiteeProvider::new(http, creds);
        let err = block(p.list(Path::new("/repo"), &repo(), "open", 30)).unwrap_err();
        assert_eq!(err.code, "provider_token_missing");
    }

    #[test]
    fn diff_builds_unified_patch_from_files() {
        let files = vec![
            serde_json::json!({"filename":"a.ts","status":"modified","patch":"@@ -1 +1 @@\n-a\n+b"}),
            serde_json::json!({"filename":"new.ts","status":"added","patch":"@@ -0,0 +1 @@\n+n"}),
        ];
        let diff = build_diff_from_files(&files);
        assert!(diff.contains("diff --git a/a.ts b/a.ts"));
        assert!(diff.contains("--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@"));
        assert!(diff.contains("--- /dev/null\n+++ b/new.ts"));
    }

    #[test]
    fn view_merges_commits_files_comments() {
        let (p, http, _d) = provider_with(vec![
            Ok(HttpResponse::ok(
                r#"{"number":7,"title":"T","state":"open","user":{"login":"a"},"head":"h","base":"b","url":"u","created_at":"c","updated_at":"u","body":"B"}"#,
            )),
            Ok(HttpResponse::ok(
                r#"[{"sha":"abc","commit":{"message":"Fix bug\n\nbody","author":{"name":"A","date":"d"}}}]"#,
            )),
            Ok(HttpResponse::ok(
                r#"[{"filename":"a.ts","additions":"2","deletions":"1"}]"#,
            )),
            Ok(HttpResponse::ok(
                r#"[{"user":{"login":"bob"},"body":"nit","created_at":"c"}]"#,
            )),
        ]);
        let detail = block(p.view(Path::new("/repo"), &repo(), 7)).unwrap();
        assert_eq!(detail.body, "B");
        assert_eq!(detail.commits[0].headline, "Fix bug");
        assert_eq!(detail.files[0].additions, 2);
        assert_eq!(detail.comments[0].author, "bob");
        assert_eq!(http.requests().len(), 4);
    }

    #[test]
    fn merge_and_close_map_to_expected_requests() {
        let (p, http, _d) =
            provider_with(vec![Ok(HttpResponse::ok("{}")), Ok(HttpResponse::ok("{}"))]);
        assert!(
            block(p.merge(Path::new("/repo"), &repo(), 7, "squash", true, "feat/x"))
                .result
                .is_ok()
        );
        let req = http.last_request().unwrap();
        assert_eq!(req.method, "PUT");
        assert!(req.url.contains("/pulls/7/merge"));
        let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
        assert_eq!(body["merge_method"], "squash");
        assert_eq!(body["prune_source_branch"], true);

        assert!(
            block(p.close(Path::new("/repo"), &repo(), 7, false, "feat/x"))
                .result
                .is_ok()
        );
        let req = http.last_request().unwrap();
        assert_eq!(req.method, "PATCH");
        assert!(req.url.contains("/pulls/7"));
        let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
        assert_eq!(body["state"], "closed");
    }

    #[test]
    fn http_error_maps_to_provider_error_without_leaking_token() {
        let (p, _http, _d) = provider_with(vec![Ok(HttpResponse::status(
            401,
            "{\"message\":\"bad credential\"}",
        ))]);
        let err = block(p.list(Path::new("/repo"), &repo(), "open", 30)).unwrap_err();
        assert_eq!(err.code, "provider_token_invalid");
        let detail = err.detail.unwrap_or_default();
        assert!(!detail.contains("tok"));
        assert!(detail.contains("bad credential"));
    }

    #[test]
    fn log_command_never_includes_token() {
        let (p, _http, _d) = provider_with(vec![Ok(HttpResponse::ok("{}"))]);
        let outcome = block(p.reopen(Path::new("/repo"), &repo(), 7));
        assert_eq!(outcome.logs.len(), 1);
        assert!(!outcome.logs[0].command.contains("tok"));
        assert!(outcome.logs[0]
            .command
            .starts_with("gitee PATCH /api/v5/repos/o/r/pulls/7"));
    }

    #[test]
    fn test_connection_returns_login() {
        let http = FakeHttpClient::new(vec![Ok(HttpResponse::ok(r#"{"login":"alice"}"#))]);
        let login = block(test_connection(&http, "gitee.com", "tok")).unwrap();
        assert_eq!(login, "alice");
        assert!(http
            .last_request()
            .unwrap()
            .url
            .contains("access_token=tok"));
    }
}
