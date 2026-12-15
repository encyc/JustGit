use super::remote::GhRepoInfo;
use super::GhClient;
use crate::i18n::ApiError;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const LIST_JSON_FIELDS: &str = "number,title,state,isDraft,author,headRefName,baseRefName,url,createdAt,updatedAt,reviewDecision,mergeable,statusCheckRollup";
pub const VIEW_JSON_FIELDS: &str = "number,title,state,isDraft,author,headRefName,baseRefName,headRefOid,url,createdAt,updatedAt,body,reviewDecision,mergeable,mergeStateStatus,isCrossRepository,commits,files,comments,reviews,statusCheckRollup";
pub const THREADS_QUERY: &str = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{id isResolved isOutdated path line diffSide comments(first:50){nodes{id databaseId author{login} body createdAt}}}}}}}}";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrChecksSummary {
    pub passing: u32,
    pub failing: u32,
    pub pending: u32,
    pub total: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrSummary {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub is_draft: bool,
    pub author: String,
    pub head_ref_name: String,
    pub base_ref_name: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: String,
    pub review_decision: Option<String>,
    pub mergeable: Option<String>,
    pub checks_summary: PrChecksSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrCommit {
    pub oid: String,
    pub headline: String,
    pub author: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrFile {
    pub path: String,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrComment {
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrReview {
    pub author: String,
    pub state: String,
    pub body: String,
    pub submitted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrThreadComment {
    pub id: String,
    pub database_id: Option<u64>,
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrThread {
    pub id: String,
    pub path: String,
    pub line: Option<i64>,
    pub side: String,
    pub is_resolved: bool,
    pub is_outdated: bool,
    pub comments: Vec<PrThreadComment>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrCheck {
    pub name: String,
    pub state: String,
    pub bucket: String,
    pub link: Option<String>,
    pub description: Option<String>,
    pub workflow: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrDetail {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub is_draft: bool,
    pub author: String,
    pub head_ref_name: String,
    pub base_ref_name: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: String,
    pub review_decision: Option<String>,
    pub mergeable: Option<String>,
    pub checks_summary: PrChecksSummary,
    pub body: String,
    pub head_ref_oid: String,
    pub merge_state_status: Option<String>,
    pub is_cross_repository: bool,
    pub commits: Vec<PrCommit>,
    pub files: Vec<PrFile>,
    pub comments: Vec<PrComment>,
    pub reviews: Vec<PrReview>,
    pub threads: Vec<PrThread>,
    pub checks: Vec<PrCheck>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrPrefill {
    pub title: String,
    pub body: String,
    pub base: String,
    pub base_options: Vec<String>,
    pub head_pushed: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCreateInput {
    pub base: String,
    pub head: String,
    pub title: String,
    pub body: String,
    pub draft: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCommentInput {
    pub body: String,
    #[serde(default)]
    pub commit_id: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub line: Option<u32>,
    #[serde(default)]
    pub side: Option<String>,
    #[serde(default)]
    pub reply_to_comment_id: Option<u64>,
}

fn parse_failed(detail: impl Into<String>) -> ApiError {
    ApiError::new("gh_parse_failed").with_detail(detail)
}

fn str_field(v: &serde_json::Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

fn opt_str(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(str::to_string)
}

fn author_of(value: Option<&serde_json::Value>) -> String {
    match value {
        Some(serde_json::Value::String(login)) => login.clone(),
        Some(v) => v
            .get("login")
            .and_then(|login| login.as_str())
            .unwrap_or("unknown")
            .to_string(),
        None => "unknown".to_string(),
    }
}

fn parse_summary(v: &serde_json::Value) -> Result<PrSummary, ApiError> {
    let number = v
        .get("number")
        .and_then(|n| n.as_u64())
        .ok_or_else(|| parse_failed("missing number"))?;
    let checks = checks_from_rollup(v.get("statusCheckRollup"));
    Ok(PrSummary {
        number,
        title: str_field(v, "title"),
        state: str_field(v, "state"),
        is_draft: v.get("isDraft").and_then(|b| b.as_bool()).unwrap_or(false),
        author: author_of(v.get("author")),
        head_ref_name: str_field(v, "headRefName"),
        base_ref_name: str_field(v, "baseRefName"),
        url: str_field(v, "url"),
        created_at: str_field(v, "createdAt"),
        updated_at: str_field(v, "updatedAt"),
        review_decision: opt_str(v, "reviewDecision"),
        mergeable: opt_str(v, "mergeable"),
        checks_summary: checks_summary(&checks),
    })
}

pub fn parse_pr_list(json: &str) -> Result<Vec<PrSummary>, ApiError> {
    let values: Vec<serde_json::Value> =
        serde_json::from_str(json).map_err(|e| parse_failed(e.to_string()))?;
    values.iter().map(parse_summary).collect()
}

pub fn parse_pr_detail(json: &str) -> Result<PrDetail, ApiError> {
    let v: serde_json::Value =
        serde_json::from_str(json).map_err(|e| parse_failed(e.to_string()))?;
    if !v.is_object() {
        return Err(parse_failed("detail is not an object"));
    }
    let number = v
        .get("number")
        .and_then(|n| n.as_u64())
        .ok_or_else(|| parse_failed("missing number"))?;
    let checks = checks_from_rollup(v.get("statusCheckRollup"));
    let commits = v
        .get("commits")
        .and_then(|c| c.as_array())
        .map(|arr| {
            arr.iter()
                .map(|c| PrCommit {
                    oid: str_field(c, "oid"),
                    headline: str_field(c, "messageHeadline"),
                    author: c
                        .get("authors")
                        .and_then(|a| a.as_array())
                        .and_then(|a| a.first())
                        .and_then(|a| {
                            a.get("login")
                                .and_then(|l| l.as_str())
                                .or_else(|| a.get("name").and_then(|n| n.as_str()))
                        })
                        .map(str::to_string),
                    date: opt_str(c, "committedDate").or_else(|| opt_str(c, "authoredDate")),
                })
                .collect()
        })
        .unwrap_or_default();
    let files = v
        .get("files")
        .and_then(|f| f.as_array())
        .map(|arr| {
            arr.iter()
                .map(|f| PrFile {
                    path: str_field(f, "path"),
                    additions: f.get("additions").and_then(|n| n.as_u64()).unwrap_or(0) as u32,
                    deletions: f.get("deletions").and_then(|n| n.as_u64()).unwrap_or(0) as u32,
                })
                .collect()
        })
        .unwrap_or_default();
    let comments = v
        .get("comments")
        .and_then(|c| c.as_array())
        .map(|arr| {
            arr.iter()
                .map(|c| PrComment {
                    author: author_of(c.get("author")),
                    body: str_field(c, "body"),
                    created_at: str_field(c, "createdAt"),
                })
                .collect()
        })
        .unwrap_or_default();
    let reviews = v
        .get("reviews")
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .map(|r| PrReview {
                    author: author_of(r.get("author")),
                    state: str_field(r, "state"),
                    body: str_field(r, "body"),
                    submitted_at: opt_str(r, "submittedAt"),
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(PrDetail {
        number,
        title: str_field(&v, "title"),
        state: str_field(&v, "state"),
        is_draft: v.get("isDraft").and_then(|b| b.as_bool()).unwrap_or(false),
        author: author_of(v.get("author")),
        head_ref_name: str_field(&v, "headRefName"),
        base_ref_name: str_field(&v, "baseRefName"),
        url: str_field(&v, "url"),
        created_at: str_field(&v, "createdAt"),
        updated_at: str_field(&v, "updatedAt"),
        review_decision: opt_str(&v, "reviewDecision"),
        mergeable: opt_str(&v, "mergeable"),
        checks_summary: checks_summary(&checks),
        body: str_field(&v, "body"),
        head_ref_oid: str_field(&v, "headRefOid"),
        merge_state_status: opt_str(&v, "mergeStateStatus"),
        is_cross_repository: v
            .get("isCrossRepository")
            .and_then(|b| b.as_bool())
            .unwrap_or(false),
        commits,
        files,
        comments,
        reviews,
        threads: Vec::new(),
        checks,
    })
}

pub fn parse_threads(json: &str) -> Result<Vec<PrThread>, ApiError> {
    let v: serde_json::Value =
        serde_json::from_str(json).map_err(|e| parse_failed(e.to_string()))?;
    let nodes = v
        .pointer("/data/repository/pullRequest/reviewThreads/nodes")
        .and_then(|n| n.as_array())
        .ok_or_else(|| parse_failed("missing reviewThreads nodes"))?;
    Ok(nodes
        .iter()
        .map(|n| PrThread {
            id: str_field(n, "id"),
            path: str_field(n, "path"),
            line: n.get("line").and_then(|l| l.as_i64()),
            side: str_field(n, "diffSide"),
            is_resolved: n.get("isResolved").and_then(|b| b.as_bool()).unwrap_or(false),
            is_outdated: n.get("isOutdated").and_then(|b| b.as_bool()).unwrap_or(false),
            comments: n
                .pointer("/comments/nodes")
                .and_then(|c| c.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|c| PrThreadComment {
                            id: str_field(c, "id"),
                            database_id: c.get("databaseId").and_then(|d| d.as_u64()),
                            author: author_of(c.get("author")),
                            body: str_field(c, "body"),
                            created_at: str_field(c, "createdAt"),
                        })
                        .collect()
                })
                .unwrap_or_default(),
        })
        .collect())
}

pub fn checks_from_rollup(rollup: Option<&serde_json::Value>) -> Vec<PrCheck> {
    let items = match rollup {
        Some(serde_json::Value::Array(items)) => items,
        _ => return Vec::new(),
    };
    items
        .iter()
        .map(|item| {
            let typename = item
                .get("__typename")
                .and_then(|t| t.as_str())
                .unwrap_or("CheckRun");
            let (name, state, bucket) = if typename == "StatusContext" {
                let state = item
                    .get("state")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let bucket = match state.as_str() {
                    "success" => "pass",
                    "failure" | "error" => "fail",
                    _ => "pending",
                };
                (str_field(item, "context"), state, bucket)
            } else {
                let status = item
                    .get("status")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_ascii_uppercase();
                let conclusion = item
                    .get("conclusion")
                    .and_then(|c| c.as_str())
                    .unwrap_or("")
                    .to_ascii_uppercase();
                let bucket = match conclusion.as_str() {
                    "SUCCESS" => "pass",
                    "FAILURE" | "TIMED_OUT" | "CANCELLED" | "ACTION_REQUIRED"
                    | "STARTUP_FAILURE" | "STALE" => "fail",
                    "SKIPPED" | "NEUTRAL" => "skipping",
                    "" => "pending",
                    _ if status == "COMPLETED" => "skipping",
                    _ => "pending",
                };
                let state = if conclusion.is_empty() {
                    status.to_ascii_lowercase()
                } else {
                    conclusion.to_ascii_lowercase()
                };
                (str_field(item, "name"), state, bucket)
            };
            let link = opt_str(item, "detailsUrl").or_else(|| opt_str(item, "targetUrl"));
            let workflow = item.get("workflow").and_then(|w| {
                w.as_str()
                    .map(str::to_string)
                    .or_else(|| w.get("name").and_then(|n| n.as_str()).map(str::to_string))
            });
            PrCheck {
                name,
                state,
                bucket: bucket.to_string(),
                link,
                description: opt_str(item, "description"),
                workflow,
                started_at: opt_str(item, "startedAt"),
                completed_at: opt_str(item, "completedAt"),
            }
        })
        .collect()
}

pub fn checks_summary(checks: &[PrCheck]) -> PrChecksSummary {
    let mut summary = PrChecksSummary {
        passing: 0,
        failing: 0,
        pending: 0,
        total: checks.len() as u32,
    };
    for check in checks {
        match check.bucket.as_str() {
            "pass" | "skipping" => summary.passing += 1,
            "fail" => summary.failing += 1,
            _ => summary.pending += 1,
        }
    }
    summary
}

pub fn list_args(filter: &str, limit: u32) -> Vec<String> {
    [
        "pr",
        "list",
        "--state",
        filter,
        "--limit",
        &limit.to_string(),
        "--json",
        LIST_JSON_FIELDS,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

pub fn for_branch_args(branch: &str) -> Vec<String> {
    [
        "pr",
        "list",
        "--head",
        branch,
        "--state",
        "all",
        "--limit",
        "5",
        "--json",
        LIST_JSON_FIELDS,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

pub fn view_args(number: u64) -> Vec<String> {

    [
        "pr".to_string(),
        "view".to_string(),
        number.to_string(),
        "--json".to_string(),
        VIEW_JSON_FIELDS.to_string(),
    ].to_vec()
}

pub fn diff_args(number: u64) -> Vec<String> {

    [
        "pr".to_string(),
        "diff".to_string(),
        number.to_string(),
    ].to_vec()
}

pub fn create_args(input: &PrCreateInput) -> Vec<String> {
    let mut args: Vec<String> = [
        "pr",
        "create",
        "--base",
        &input.base,
        "--head",
        &input.head,
        "--title",
        &input.title,
        "--body",
        &input.body,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if input.draft {
        args.push("--draft".to_string());
    }
    args
}

pub fn review_args(
    number: u64,
    verdict: &str,
    body: Option<&str>,
) -> Result<Vec<String>, ApiError> {
    let flag = match verdict {
        "approve" => "--approve",
        "requestChanges" => "--request-changes",
        "comment" => "--comment",
        other => {
            return Err(ApiError::new("gh_command_failed")
                .with_detail(format!("unknown review verdict: {other}")))
        }
    };
    let mut args = vec![
        "pr".to_string(),
        "review".to_string(),
        number.to_string(),
        flag.to_string(),
    ];
    if let Some(text) = body.map(str::trim).filter(|b| !b.is_empty()) {
        args.push("-b".to_string());
        args.push(text.to_string());
    }
    Ok(args)
}

pub fn general_comment_args(number: u64, body: &str) -> Vec<String> {

    [
        "pr".to_string(),
        "comment".to_string(),
        number.to_string(),
        "--body".to_string(),
        body.to_string(),
    ].to_vec()
}

pub fn inline_comment_args(
    repo: &GhRepoInfo,
    number: u64,
    input: &PrCommentInput,
) -> Result<Vec<String>, ApiError> {
    if let Some(comment_id) = input.reply_to_comment_id {
        return Ok(reply_comment_args(repo, number, comment_id, &input.body));
    }
    let commit_id = input.commit_id.as_deref().filter(|s| !s.is_empty()).ok_or_else(|| {
        ApiError::new("gh_command_failed").with_detail("inline comment requires commitId")
    })?;
    let path = input.path.as_deref().filter(|s| !s.is_empty()).ok_or_else(|| {
        ApiError::new("gh_command_failed").with_detail("inline comment requires path")
    })?;
    let line = input.line.ok_or_else(|| {
        ApiError::new("gh_command_failed").with_detail("inline comment requires line")
    })?;
    let side = input.side.as_deref().unwrap_or("RIGHT");
    Ok([
        "api".to_string(),
        "-X".to_string(),
        "POST".to_string(),
        format!("repos/{}/{}/pulls/{}/comments", repo.owner, repo.name, number),
        "-f".to_string(),
        format!("commit_id={commit_id}"),
        "-f".to_string(),
        format!("path={path}"),
        "-F".to_string(),
        format!("line={line}"),
        "-f".to_string(),
        format!("side={side}"),
        "-f".to_string(),
        format!("body={}", input.body),
    ]
    .to_vec())
}

pub fn reply_comment_args(
    repo: &GhRepoInfo,
    number: u64,
    comment_id: u64,
    body: &str,
) -> Vec<String> {

    [
        "api".to_string(),
        "-X".to_string(),
        "POST".to_string(),
        format!(
            "repos/{}/{}/pulls/{}/comments/{}/replies",
            repo.owner, repo.name, number, comment_id
        ),
        "-f".to_string(),
        format!("body={body}"),
    ].to_vec()
}

pub fn resolve_thread_args(thread_id: &str, resolved: bool) -> Vec<String> {
    let query = if resolved {
        "mutation($threadId:ID!,$resolve:Boolean!){resolveReviewThread(input:{threadId:$threadId}){thread{id}}}"
    } else {
        "mutation($threadId:ID!){unresolveReviewThread(input:{threadId:$threadId}){thread{id}}}"
    };
    let mut args = vec![
        "api".to_string(),
        "graphql".to_string(),
        "-f".to_string(),
        format!("query={query}"),
        "-F".to_string(),
        format!("threadId={thread_id}"),
    ];
    if resolved {
        args.push("-F".to_string());
        args.push("resolve=true".to_string());
    }
    args
}

pub fn threads_args(repo: &GhRepoInfo, number: u64) -> Vec<String> {

    [
        "api".to_string(),
        "graphql".to_string(),
        "-f".to_string(),
        format!("query={THREADS_QUERY}"),
        "-F".to_string(),
        format!("owner={}", repo.owner),
        "-F".to_string(),
        format!("name={}", repo.name),
        "-F".to_string(),
        format!("number={number}"),
    ].to_vec()
}

pub fn merge_args(number: u64, method: &str) -> Result<Vec<String>, ApiError> {
    let flag = match method {
        "merge" => "--merge",
        "squash" => "--squash",
        "rebase" => "--rebase",
        other => {
            return Err(ApiError::new("gh_command_failed")
                .with_detail(format!("unknown merge method: {other}")))
        }
    };
    Ok([
        "pr".to_string(),
        "merge".to_string(),
        number.to_string(),
        flag.to_string(),
    ]
    .to_vec())
}

pub fn close_args(number: u64) -> Vec<String> {

    [
        "pr".to_string(),
        "close".to_string(),
        number.to_string(),
    ].to_vec()
}

pub fn reopen_args(number: u64) -> Vec<String> {

    [
        "pr".to_string(),
        "reopen".to_string(),
        number.to_string(),
    ].to_vec()
}

pub fn ready_args(number: u64) -> Vec<String> {

    [
        "pr".to_string(),
        "ready".to_string(),
        number.to_string(),
    ].to_vec()
}

pub fn delete_remote_branch_args(repo: &GhRepoInfo, branch: &str) -> Vec<String> {

    [
        "api".to_string(),
        "-X".to_string(),
        "DELETE".to_string(),
        format!("repos/{}/{}/git/refs/heads/{}", repo.owner, repo.name, branch),
    ].to_vec()
}

pub fn prefill_title(branch: &str, headlines: &[String]) -> String {
    if headlines.len() == 1 {
        headlines[0].clone()
    } else {
        branch.to_string()
    }
}

pub fn compose_body(template: Option<&str>, headlines: &[String]) -> String {
    let block = headlines
        .iter()
        .map(|headline| format!("- {headline}"))
        .collect::<Vec<_>>()
        .join("\n");
    match template {
        Some(text) if !block.is_empty() => format!("{}\n\n{}", text.trim_end(), block),
        Some(text) => text.trim_end().to_string(),
        None => block,
    }
}

pub fn find_pr_template(worktree: &Path) -> Option<String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    for dir in [worktree.join(".github"), worktree.to_path_buf()] {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                if entry
                    .file_name()
                    .to_string_lossy()
                    .eq_ignore_ascii_case("pull_request_template.md")
                {
                    candidates.push(entry.path());
                }
            }
        }
    }
    candidates.push(worktree.join("docs/pull_request_template.md"));
    candidates
        .into_iter()
        .find_map(|path| std::fs::read_to_string(path).ok())
}

pub fn list(
    client: &GhClient,
    cwd: &Path,
    filter: &str,
    limit: u32,
) -> Result<Vec<PrSummary>, ApiError> {
    let args = list_args(filter, limit);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = client.run(&refs, cwd)?;
    parse_pr_list(&out.stdout)
}

pub fn for_branch(client: &GhClient, cwd: &Path, branch: &str) -> Result<Option<PrSummary>, ApiError> {
    let args = for_branch_args(branch);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = client.run(&refs, cwd)?;
    let prs = parse_pr_list(&out.stdout)?;
    Ok(prs.into_iter().find(|pr| pr.state == "OPEN"))
}

pub fn view(
    client: &GhClient,
    cwd: &Path,
    repo: &GhRepoInfo,
    number: u64,
) -> Result<PrDetail, ApiError> {
    let args = view_args(number);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = client.run(&refs, cwd)?;
    let mut detail = parse_pr_detail(&out.stdout)?;
    let thread_args = threads_args(repo, number);
    let thread_refs: Vec<&str> = thread_args.iter().map(String::as_str).collect();
    if let Ok(thread_out) = client.run(&thread_refs, cwd) {
        if let Ok(threads) = parse_threads(&thread_out.stdout) {
            detail.threads = threads;
        }
    }
    Ok(detail)
}

pub fn diff(client: &GhClient, cwd: &Path, number: u64) -> Result<String, ApiError> {
    let args = diff_args(number);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = client.run(&refs, cwd)?;
    Ok(out.stdout)
}

fn run_args(client: &GhClient, cwd: &Path, args: &[String]) -> Result<(), ApiError> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    client.run(&refs, cwd)?;
    Ok(())
}

pub fn create(client: &GhClient, cwd: &Path, input: &PrCreateInput) -> Result<PrSummary, ApiError> {
    let args = create_args(input);
    run_args(client, cwd, &args)?;
    for_branch(client, cwd, &input.head)?
        .ok_or_else(|| parse_failed("created pull request not found for branch"))
}

pub fn review(
    client: &GhClient,
    cwd: &Path,
    number: u64,
    verdict: &str,
    body: Option<&str>,
) -> Result<(), ApiError> {
    let args = review_args(number, verdict, body)?;
    run_args(client, cwd, &args)
}

pub fn comment_argv(
    repo: &GhRepoInfo,
    number: u64,
    input: &PrCommentInput,
) -> Result<Vec<String>, ApiError> {
    if input.reply_to_comment_id.is_some() || input.path.is_some() || input.line.is_some() {
        inline_comment_args(repo, number, input)
    } else {
        Ok(general_comment_args(number, &input.body))
    }
}

pub fn comment(
    client: &GhClient,
    cwd: &Path,
    repo: &GhRepoInfo,
    number: u64,
    input: &PrCommentInput,
) -> Result<(), ApiError> {
    let args = comment_argv(repo, number, input)?;
    run_args(client, cwd, &args)
}

pub fn resolve_thread(
    client: &GhClient,
    cwd: &Path,
    thread_id: &str,
    resolved: bool,
) -> Result<(), ApiError> {
    let args = resolve_thread_args(thread_id, resolved);
    run_args(client, cwd, &args)
}

/// Result of a multi-step write: every command that actually ran with its
/// real exit code (for the CLI log), plus the failure if any step failed.
pub struct WriteOutcome {
    pub executed: Vec<(Vec<String>, i32)>,
    pub error: Option<ApiError>,
}

fn run_logged(client: &GhClient, cwd: &Path, args: &[String]) -> (i32, Option<ApiError>) {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    match client.run_raw(&refs, cwd) {
        Ok(out) if out.code == 0 => (0, None),
        Ok(out) => (out.code, Some(super::gh_command_failed(&out))),
        Err(error) => (1, Some(error)),
    }
}

/// Fork PRs must not delete a branch in the base repo, so the deletion is
/// skipped unless `gh pr view --json isCrossRepository` confirms a same-repo
/// head (a failed check also skips deletion).
fn delete_branch_after(
    client: &GhClient,
    cwd: &Path,
    repo: &GhRepoInfo,
    number: u64,
    head_branch: &str,
) -> Option<(Vec<String>, i32, Option<ApiError>)> {
    #[derive(Deserialize)]
    struct CrossRepo {
        #[serde(rename = "isCrossRepository")]
        is_cross_repository: bool,
    }
    let number_arg = number.to_string();
    let probe = client.run_json::<CrossRepo>(
        &["pr", "view", &number_arg, "--json", "isCrossRepository"],
        cwd,
    );
    if !matches!(probe, Ok(CrossRepo { is_cross_repository: false })) {
        return None;
    }
    let args = delete_remote_branch_args(repo, head_branch);
    let (code, error) = run_logged(client, cwd, &args);
    let error = error.map(|error| {
        let detail = error.detail.unwrap_or_default();
        ApiError::new("gh_command_failed")
            .with_detail(format!("merged but branch delete failed: {detail}"))
    });
    Some((args, code, error))
}

fn finish_write(
    client: &GhClient,
    cwd: &Path,
    repo: &GhRepoInfo,
    number: u64,
    mut executed: Vec<(Vec<String>, i32)>,
    delete_branch: bool,
    head_branch: &str,
) -> WriteOutcome {
    if delete_branch {
        if let Some((args, code, error)) =
            delete_branch_after(client, cwd, repo, number, head_branch)
        {
            executed.push((args, code));
            if let Some(error) = error {
                return WriteOutcome {
                    executed,
                    error: Some(error),
                };
            }
        }
    }
    WriteOutcome {
        executed,
        error: None,
    }
}

pub fn merge(
    client: &GhClient,
    cwd: &Path,
    repo: &GhRepoInfo,
    number: u64,
    method: &str,
    delete_branch: bool,
    head_branch: &str,
) -> WriteOutcome {
    let merge_argv = match merge_args(number, method) {
        Ok(argv) => argv,
        Err(error) => {
            return WriteOutcome {
                executed: Vec::new(),
                error: Some(error),
            }
        }
    };
    let (code, error) = run_logged(client, cwd, &merge_argv);
    let mut executed = vec![(merge_argv, code)];
    if let Some(error) = error {
        return WriteOutcome {
            executed,
            error: Some(error),
        };
    }
    finish_write(client, cwd, repo, number, executed.split_off(0), delete_branch, head_branch)
}

pub fn close(
    client: &GhClient,
    cwd: &Path,
    repo: &GhRepoInfo,
    number: u64,
    delete_branch: bool,
    head_branch: &str,
) -> WriteOutcome {
    let close_argv = close_args(number);
    let (code, error) = run_logged(client, cwd, &close_argv);
    let executed = vec![(close_argv, code)];
    if let Some(error) = error {
        return WriteOutcome {
            executed,
            error: Some(error),
        };
    }
    finish_write(client, cwd, repo, number, executed, delete_branch, head_branch)
}

pub fn reopen(client: &GhClient, cwd: &Path, number: u64) -> Result<(), ApiError> {
    let args = reopen_args(number);
    run_args(client, cwd, &args)
}

pub fn ready(client: &GhClient, cwd: &Path, number: u64) -> Result<(), ApiError> {
    let args = ready_args(number);
    run_args(client, cwd, &args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> GhRepoInfo {
        GhRepoInfo {
            host: "github.com".into(),
            owner: "o".into(),
            name: "r".into(),
        }
    }

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| item.to_string()).collect()
    }

    const SUMMARY_JSON: &str = r#"[{"number":12,"title":"Add login","state":"OPEN","isDraft":false,"author":{"login":"encyc"},"headRefName":"feat/login","baseRefName":"main","url":"u","createdAt":"c","updatedAt":"u2","reviewDecision":null,"mergeable":"MERGEABLE","statusCheckRollup":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"d","startedAt":"s","completedAt":"c","workflow":"CI"},{"__typename":"StatusContext","context":"ci/travis","state":"PENDING","targetUrl":"t"}]}]"#;

    #[test]
    fn parse_pr_list_maps_summary_fields() {
        let list = parse_pr_list(SUMMARY_JSON).unwrap();
        assert_eq!(list.len(), 1);
        let pr = &list[0];
        assert_eq!(pr.number, 12);
        assert_eq!(pr.title, "Add login");
        assert_eq!(pr.state, "OPEN");
        assert_eq!(pr.author, "encyc");
        assert_eq!(pr.head_ref_name, "feat/login");
        assert_eq!(pr.base_ref_name, "main");
        assert_eq!(pr.checks_summary, PrChecksSummary { passing: 1, failing: 0, pending: 1, total: 2 });
        assert_eq!(pr.mergeable.as_deref(), Some("MERGEABLE"));
        assert_eq!(pr.review_decision, None);
    }

    #[test]
    fn checks_tolerate_null_or_missing_rollup() {
        assert!(checks_from_rollup(None).is_empty());
        assert!(checks_from_rollup(Some(&serde_json::Value::Null)).is_empty());
        assert_eq!(
            checks_summary(&[]),
            PrChecksSummary { passing: 0, failing: 0, pending: 0, total: 0 }
        );
        let detail = parse_pr_detail(
            r#"{"number":1,"title":"t","state":"OPEN","isDraft":false,"author":{"login":"a"},"headRefName":"h","baseRefName":"b","url":"u","createdAt":"c","updatedAt":"u","body":"","headRefOid":"oid","statusCheckRollup":null}"#,
        )
        .unwrap();
        assert!(detail.checks.is_empty());
        assert_eq!(detail.checks_summary.total, 0);
    }

    #[test]
    fn check_buckets_map_conclusion_and_state() {
        let rollup = serde_json::json!([
            {"__typename":"CheckRun","name":"fail","status":"COMPLETED","conclusion":"FAILURE"},
            {"__typename":"CheckRun","name":"running","status":"IN_PROGRESS","conclusion":null},
            {"__typename":"CheckRun","name":"skipped","status":"COMPLETED","conclusion":"SKIPPED"},
            {"__typename":"CheckRun","name":"ok","status":"COMPLETED","conclusion":"SUCCESS"},
            {"__typename":"StatusContext","context":"ctx-fail","state":"FAILURE"},
            {"__typename":"StatusContext","context":"ctx-err","state":"ERROR"},
            {"__typename":"StatusContext","context":"ctx-ok","state":"SUCCESS"},
            {"__typename":"StatusContext","context":"ctx-pending","state":"PENDING"}
        ]);
        let checks = checks_from_rollup(Some(&rollup));
        let bucket = |name: &str| checks.iter().find(|c| c.name == name).unwrap().bucket.clone();
        assert_eq!(bucket("fail"), "fail");
        assert_eq!(bucket("running"), "pending");
        assert_eq!(bucket("skipped"), "skipping");
        assert_eq!(bucket("ok"), "pass");
        assert_eq!(bucket("ctx-fail"), "fail");
        assert_eq!(bucket("ctx-err"), "fail");
        assert_eq!(bucket("ctx-ok"), "pass");
        assert_eq!(bucket("ctx-pending"), "pending");
        assert_eq!(
            checks_summary(&checks),
            PrChecksSummary { passing: 3, failing: 3, pending: 2, total: 8 }
        );
    }

    #[test]
    fn parse_pr_detail_reads_body_commits_files_comments_reviews_checks() {
        let json = r##"{"number":7,"title":"T","state":"OPEN","isDraft":true,"author":{"login":"alice"},"headRefName":"feat/x","baseRefName":"main","headRefOid":"sha","url":"url","createdAt":"c1","updatedAt":"u1","body":"# Why\nhi","reviewDecision":"REVIEW_REQUIRED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","commits":[{"oid":"abc123","messageHeadline":"feat: x","authors":[{"login":"alice","name":"Alice"}],"committedDate":"d1"}],"files":[{"path":"a.ts","additions":3,"deletions":1}],"comments":[{"author":{"login":"bob"},"body":"nice","createdAt":"c2"}],"reviews":[{"author":{"login":"carol"},"state":"APPROVED","body":"lgtm","submittedAt":"r1"}],"statusCheckRollup":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]}"##;
        let detail = parse_pr_detail(json).unwrap();
        assert_eq!(detail.number, 7);
        assert!(detail.is_draft);
        assert_eq!(detail.body, "# Why\nhi");
        assert_eq!(detail.head_ref_oid, "sha");
        assert_eq!(detail.merge_state_status.as_deref(), Some("CLEAN"));
        assert_eq!(detail.commits[0].oid, "abc123");
        assert_eq!(detail.commits[0].headline, "feat: x");
        assert_eq!(detail.files[0].path, "a.ts");
        assert_eq!(detail.files[0].additions, 3);
        assert_eq!(detail.comments[0].author, "bob");
        assert_eq!(detail.reviews[0].state, "APPROVED");
        assert_eq!(detail.checks.len(), 1);
        assert_eq!(detail.checks_summary.passing, 1);
        assert!(detail.threads.is_empty());
    }

    #[test]
    fn parse_threads_reads_graphql_nodes() {
        let json = r#"{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[{"id":"T1","isResolved":false,"isOutdated":false,"path":"a.ts","line":3,"diffSide":"RIGHT","comments":{"nodes":[{"id":"c1","databaseId":99,"author":{"login":"alice"},"body":"nit","createdAt":"t"}]}}]}}}}}"#;
        let threads = parse_threads(json).unwrap();
        assert_eq!(threads.len(), 1);
        assert_eq!(threads[0].id, "T1");
        assert_eq!(threads[0].path, "a.ts");
        assert_eq!(threads[0].line, Some(3));
        assert_eq!(threads[0].side, "RIGHT");
        assert_eq!(threads[0].comments[0].database_id, Some(99));
        assert_eq!(threads[0].comments[0].author, "alice");
    }

    #[test]
    fn invalid_json_is_parse_failed() {
        assert_eq!(parse_pr_list("nope").unwrap_err().code, "gh_parse_failed");
        assert_eq!(parse_pr_detail("{}").unwrap_err().code, "gh_parse_failed");
        assert_eq!(parse_threads("{}").unwrap_err().code, "gh_parse_failed");
    }

    #[test]
    fn argv_shapes_match_spec() {
        assert_eq!(
            list_args("open", 30),
            vec!["pr", "list", "--state", "open", "--limit", "30", "--json", LIST_JSON_FIELDS]
        );
        assert_eq!(
            for_branch_args("feat/x"),
            vec!["pr", "list", "--head", "feat/x", "--state", "all", "--limit", "5", "--json", LIST_JSON_FIELDS]
        );
        assert_eq!(view_args(12), vec!["pr", "view", "12", "--json", VIEW_JSON_FIELDS]);
        assert_eq!(diff_args(12), s(&["pr", "diff", "12"]));
        let input = PrCreateInput { base: "main".into(), head: "feat/x".into(), title: "T".into(), body: "B".into(), draft: false };
        assert_eq!(create_args(&input), s(&["pr", "create", "--base", "main", "--head", "feat/x", "--title", "T", "--body", "B"]));
        let draft = PrCreateInput { draft: true, ..input };
        assert_eq!(create_args(&draft), s(&["pr", "create", "--base", "main", "--head", "feat/x", "--title", "T", "--body", "B", "--draft"]));
        assert_eq!(review_args(12, "approve", None).unwrap(), s(&["pr", "review", "12", "--approve"]));
        assert_eq!(review_args(12, "requestChanges", Some("fix")).unwrap(), s(&["pr", "review", "12", "--request-changes", "-b", "fix"]));
        assert_eq!(review_args(12, "comment", None).unwrap(), s(&["pr", "review", "12", "--comment"]));
        assert!(review_args(12, "nope", None).is_err());
        assert_eq!(general_comment_args(12, "hi"), s(&["pr", "comment", "12", "--body", "hi"]));
        let inline = PrCommentInput {
            body: "nit".into(),
            commit_id: Some("sha".into()),
            path: Some("a.ts".into()),
            line: Some(2),
            side: Some("RIGHT".into()),
            reply_to_comment_id: None,
        };
        assert_eq!(
            inline_comment_args(&repo(), 12, &inline).unwrap(),
            s(&["api", "-X", "POST", "repos/o/r/pulls/12/comments", "-f", "commit_id=sha", "-f", "path=a.ts", "-F", "line=2", "-f", "side=RIGHT", "-f", "body=nit"])
        );
        let missing = PrCommentInput { body: "x".into(), commit_id: None, path: None, line: None, side: None, reply_to_comment_id: None };
        assert!(inline_comment_args(&repo(), 12, &missing).is_err());
        assert_eq!(
            reply_comment_args(&repo(), 12, 99, "hi"),
            s(&["api", "-X", "POST", "repos/o/r/pulls/12/comments/99/replies", "-f", "body=hi"])
        );
        assert_eq!(
            resolve_thread_args("T1", true),
            s(&["api", "graphql", "-f", "query=mutation($threadId:ID!,$resolve:Boolean!){resolveReviewThread(input:{threadId:$threadId}){thread{id}}}", "-F", "threadId=T1", "-F", "resolve=true"])
        );
        assert_eq!(
            resolve_thread_args("T1", false),
            s(&["api", "graphql", "-f", "query=mutation($threadId:ID!){unresolveReviewThread(input:{threadId:$threadId}){thread{id}}}", "-F", "threadId=T1"])
        );
        let threads = threads_args(&repo(), 12);
        assert_eq!(&threads[0..3], s(&["api", "graphql", "-f"]).as_slice());
        assert!(threads[3].contains("reviewThreads(first:100)"));
        assert_eq!(threads[4..], s(&["-F", "owner=o", "-F", "name=r", "-F", "number=12"]));
        assert_eq!(merge_args(12, "squash").unwrap(), s(&["pr", "merge", "12", "--squash"]));
        assert_eq!(merge_args(12, "merge").unwrap(), s(&["pr", "merge", "12", "--merge"]));
        assert_eq!(merge_args(12, "rebase").unwrap(), s(&["pr", "merge", "12", "--rebase"]));
        assert!(merge_args(12, "nope").is_err());
        assert_eq!(close_args(12), s(&["pr", "close", "12"]));
        assert_eq!(reopen_args(12), s(&["pr", "reopen", "12"]));
        assert_eq!(ready_args(12), s(&["pr", "ready", "12"]));
        assert_eq!(
            delete_remote_branch_args(&repo(), "feat/x"),
            s(&["api", "-X", "DELETE", "repos/o/r/git/refs/heads/feat/x"])
        );
    }

    #[test]
    fn prefill_title_and_body() {
        assert_eq!(prefill_title("feat/x", &["feat: one".into()]), "feat: one");
        assert_eq!(prefill_title("feat/x", &["a".into(), "b".into()]), "feat/x");
        assert_eq!(prefill_title("feat/x", &[]), "feat/x");
        assert_eq!(compose_body(None, &["a".into(), "b".into()]), "- a\n- b");
        assert_eq!(compose_body(Some("## What\n\n"), &["a".into()]), "## What\n\n- a");
        assert_eq!(compose_body(None, &[]), "");
    }

    #[test]
    fn find_pr_template_checks_github_and_root() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".github")).unwrap();
        std::fs::write(dir.path().join(".github/pull_request_template.md"), "## What\n").unwrap();
        assert_eq!(find_pr_template(dir.path()).as_deref(), Some("## What\n"));
        let empty = tempfile::tempdir().unwrap();
        assert_eq!(find_pr_template(empty.path()), None);
    }

    const DETAIL_JSON: &str = r##"{"number":12,"title":"Add login","state":"OPEN","isDraft":false,"author":{"login":"encyc"},"headRefName":"feat/login","baseRefName":"main","headRefOid":"sha","url":"u","createdAt":"c","updatedAt":"u2","body":"B","reviewDecision":null,"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","commits":[],"files":[],"comments":[],"reviews":[],"statusCheckRollup":null}"##;
    const THREADS_JSON: &str = r#"{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[{"id":"T1","isResolved":false,"isOutdated":false,"path":"a.ts","line":3,"diffSide":"RIGHT","comments":{"nodes":[{"id":"c1","databaseId":99,"author":{"login":"alice"},"body":"nit","createdAt":"t"}]}}]}}}}}"#;

    fn client(outputs: Vec<Result<crate::github::GhOutput, crate::github::GhRunError>>) -> (GhClient, std::sync::Arc<crate::github::test_support::FakeRunner>) {
        let fake = std::sync::Arc::new(crate::github::test_support::FakeRunner::new(outputs));
        (GhClient::with_binary(Some(std::path::PathBuf::from("/gh")), fake.clone()), fake)
    }

    #[test]
    fn list_uses_filter_and_limit_args() {
        let (c, fake) = client(vec![crate::github::test_support::ok(SUMMARY_JSON)]);
        let prs = list(&c, Path::new("/repo"), "closed", 30).unwrap();
        assert_eq!(prs.len(), 1);
        assert_eq!(fake.last_call(), list_args("closed", 30));
    }

    #[test]
    fn for_branch_prefers_open_pr() {
        let json = r#"[{"number":1,"title":"old","state":"CLOSED","isDraft":false,"author":{"login":"a"},"headRefName":"h","baseRefName":"b","url":"u","createdAt":"c","updatedAt":"u","reviewDecision":null,"mergeable":null,"statusCheckRollup":[]},{"number":2,"title":"open","state":"OPEN","isDraft":false,"author":{"login":"a"},"headRefName":"h","baseRefName":"b","url":"u","createdAt":"c","updatedAt":"u","reviewDecision":null,"mergeable":null,"statusCheckRollup":[]}]"#;
        let (c, _) = client(vec![crate::github::test_support::ok(json)]);
        let pr = for_branch(&c, Path::new("/repo"), "feat/x").unwrap().unwrap();
        assert_eq!(pr.number, 2);
        let (c, _) = client(vec![crate::github::test_support::ok("[]")]);
        assert_eq!(for_branch(&c, Path::new("/repo"), "feat/x").unwrap(), None);
        // closed/merged PRs do not count: the branch has no active PR
        let closed = r#"[{"number":1,"title":"old","state":"CLOSED","isDraft":false,"author":{"login":"a"},"headRefName":"h","baseRefName":"b","url":"u","createdAt":"c","updatedAt":"u","reviewDecision":null,"mergeable":null,"statusCheckRollup":[]}]"#;
        let (c, _) = client(vec![crate::github::test_support::ok(closed)]);
        assert_eq!(for_branch(&c, Path::new("/repo"), "feat/x").unwrap(), None);
    }

    #[test]
    fn view_merges_threads_and_tolerates_thread_failure() {
        let (c, fake) = client(vec![
            crate::github::test_support::ok(DETAIL_JSON),
            crate::github::test_support::ok(THREADS_JSON),
        ]);
        let detail = view(&c, Path::new("/repo"), &repo(), 12).unwrap();
        assert_eq!(detail.threads.len(), 1);
        assert_eq!(detail.threads[0].id, "T1");
        assert_eq!(fake.last_call(), threads_args(&repo(), 12));

        let (c, _) = client(vec![
            crate::github::test_support::ok(DETAIL_JSON),
            crate::github::test_support::fail(1, "boom"),
        ]);
        let detail = view(&c, Path::new("/repo"), &repo(), 12).unwrap();
        assert!(detail.threads.is_empty());
        assert_eq!(detail.number, 12);
    }

    #[test]
    fn diff_returns_patch_text() {
        let patch = "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a\n+b\n";
        let (c, fake) = client(vec![crate::github::test_support::ok(patch)]);
        assert_eq!(diff(&c, Path::new("/repo"), 12).unwrap(), patch);
        assert_eq!(fake.last_call(), diff_args(12));
    }

    const NOT_FORK: &str = r#"{"isCrossRepository":false}"#;
    const FORK: &str = r#"{"isCrossRepository":true}"#;

    #[test]
    fn merge_never_passes_delete_branch_flag() {
        let (c, fake) = client(vec![
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(NOT_FORK),
            crate::github::test_support::ok(""),
        ]);
        let outcome = merge(&c, Path::new("/repo"), &repo(), 12, "squash", true, "feat/x");
        assert!(outcome.error.is_none());
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls.len(), 3);
        assert_eq!(calls[0], vec!["pr", "merge", "12", "--squash"]);
        assert_eq!(calls[1], vec!["pr", "view", "12", "--json", "isCrossRepository"]);
        assert_eq!(calls[2], delete_remote_branch_args(&repo(), "feat/x"));
        assert!(calls.iter().all(|call| !call.iter().any(|arg| arg == "--delete-branch")));
        assert_eq!(outcome.executed.len(), 2);
    }

    #[test]
    fn merge_skips_delete_for_fork_prs() {
        let (c, fake) = client(vec![
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(FORK),
        ]);
        let outcome = merge(&c, Path::new("/repo"), &repo(), 12, "squash", true, "feat/x");
        assert!(outcome.error.is_none());
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls.len(), 2);
        assert_eq!(outcome.executed.len(), 1);
    }

    #[test]
    fn merge_without_delete_branch_runs_single_command() {
        let (c, fake) = client(vec![crate::github::test_support::ok("")]);
        let outcome = merge(&c, Path::new("/repo"), &repo(), 12, "squash", false, "feat/x");
        assert!(outcome.error.is_none());
        assert_eq!(fake.calls.lock().unwrap().len(), 1);
    }

    #[test]
    fn merge_failure_does_not_delete_branch() {
        let (c, fake) = client(vec![
            crate::github::test_support::fail(1, "protected branch"),
            crate::github::test_support::ok(""),
        ]);
        let outcome = merge(&c, Path::new("/repo"), &repo(), 12, "squash", true, "feat/x");
        let err = outcome.error.expect("merge failure");
        assert_eq!(err.code, "gh_command_failed");
        assert!(err.detail.unwrap_or_default().contains("protected branch"));
        assert_eq!(fake.calls.lock().unwrap().len(), 1);
        assert_eq!(outcome.executed.len(), 1);
        assert_eq!(outcome.executed[0].1, 1);
    }

    #[test]
    fn delete_failure_reports_merged_but_delete_failed() {
        let (c, _) = client(vec![
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(NOT_FORK),
            crate::github::test_support::fail(1, "404 Not Found"),
        ]);
        let outcome = merge(&c, Path::new("/repo"), &repo(), 12, "squash", true, "feat/x");
        let err = outcome.error.expect("delete failure");
        assert_eq!(err.code, "gh_command_failed");
        assert!(err.detail.unwrap_or_default().starts_with("merged but branch delete failed"));
        assert_eq!(outcome.executed.len(), 2);
        assert_eq!(outcome.executed[0].1, 0);
        assert_eq!(outcome.executed[1].1, 1);
    }

    #[test]
    fn comment_routes_general_inline_and_reply() {
        let (c, fake) = client(vec![
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(""),
        ]);
        let general = PrCommentInput { body: "hi".into(), commit_id: None, path: None, line: None, side: None, reply_to_comment_id: None };
        comment(&c, Path::new("/repo"), &repo(), 12, &general).unwrap();
        let inline = PrCommentInput { body: "nit".into(), commit_id: Some("sha".into()), path: Some("a.ts".into()), line: Some(2), side: Some("RIGHT".into()), reply_to_comment_id: None };
        comment(&c, Path::new("/repo"), &repo(), 12, &inline).unwrap();
        let reply = PrCommentInput { body: "fixed".into(), commit_id: None, path: None, line: None, side: None, reply_to_comment_id: Some(99) };
        comment(&c, Path::new("/repo"), &repo(), 12, &reply).unwrap();
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls[0], general_comment_args(12, "hi"));
        assert_eq!(calls[1], inline_comment_args(&repo(), 12, &inline).unwrap());
        assert_eq!(calls[2], reply_comment_args(&repo(), 12, 99, "fixed"));
    }

    #[test]
    fn review_and_resolve_and_ready_argv() {
        let (c, fake) = client(vec![
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(""),
            crate::github::test_support::ok(""),
        ]);
        review(&c, Path::new("/repo"), 12, "approve", Some("lgtm")).unwrap();
        resolve_thread(&c, Path::new("/repo"), "T1", true).unwrap();
        resolve_thread(&c, Path::new("/repo"), "T1", false).unwrap();
        ready(&c, Path::new("/repo"), 12).unwrap();
        reopen(&c, Path::new("/repo"), 12).unwrap();
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls[0], review_args(12, "approve", Some("lgtm")).unwrap());
        assert_eq!(calls[1], resolve_thread_args("T1", true));
        assert_eq!(calls[2], resolve_thread_args("T1", false));
        assert_eq!(calls[3], ready_args(12));
        assert_eq!(calls[4], reopen_args(12));
    }

    #[test]
    fn create_returns_created_pr_summary() {
        let (c, fake) = client(vec![
            crate::github::test_support::ok("https://github.com/o/r/pull/12\n"),
            crate::github::test_support::ok(SUMMARY_JSON),
        ]);
        let input = PrCreateInput { base: "main".into(), head: "feat/login".into(), title: "T".into(), body: "B".into(), draft: false };
        let pr = create(&c, Path::new("/repo"), &input).unwrap();
        assert_eq!(pr.number, 12);
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls[0], create_args(&input));
        assert_eq!(calls[1], for_branch_args("feat/login"));
    }
}
