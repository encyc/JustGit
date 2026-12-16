use serde::{Deserialize, Serialize};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;


pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    Github,
    Gitee,
    Gitlab,
}

impl ProviderKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ProviderKind::Github => "github",
            ProviderKind::Gitee => "gitee",
            ProviderKind::Gitlab => "gitlab",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "github" => Some(ProviderKind::Github),
            "gitee" => Some(ProviderKind::Gitee),
            "gitlab" => Some(ProviderKind::Gitlab),
            _ => None,
        }
    }
}

/// A resolved remote repository and the provider that serves it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub provider: ProviderKind,
    pub host: String,
    pub owner: String,
    pub name: String,
    pub path: String,
    pub capabilities: ProviderCapabilities,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoRef {
    pub provider: ProviderKind,
    pub host: String,
    pub owner: String,
    pub name: String,
}

impl RepoRef {
    /// Full repository path, e.g. `owner/name` or `group/subgroup/name`.
    pub fn path(&self) -> String {
        if self.owner.is_empty() {
            self.name.clone()
        } else {
            format!("{}/{}", self.owner, self.name)
        }
    }

    pub fn to_info(&self, capabilities: ProviderCapabilities) -> RepoInfo {
        RepoInfo {
            provider: self.provider,
            host: self.host.clone(),
            owner: self.owner.clone(),
            name: self.name.clone(),
            path: self.path(),
            capabilities,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub reviews: bool,
    pub inline_comments: bool,
    pub checks: bool,
    pub draft: bool,
    pub ready_for_review: bool,
    pub delete_branch: bool,
    pub merge_methods: Vec<String>,
}

/// One executed write command, ready to be appended to the CLI log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderLogEntry {
    pub command: String,
    pub args: Vec<String>,
    pub exit_code: i32,
    pub duration_ms: u64,
}

use crate::i18n::ApiError;

/// A write operation that may have executed several commands before failing.
pub struct ProviderWrite<T> {
    pub logs: Vec<ProviderLogEntry>,
    pub result: Result<T, ApiError>,
}

impl<T> ProviderWrite<T> {
    pub fn ok(value: T, logs: Vec<ProviderLogEntry>) -> Self {
        Self {
            logs,
            result: Ok(value),
        }
    }

    pub fn err(error: ApiError, logs: Vec<ProviderLogEntry>) -> Self {
        Self {
            logs,
            result: Err(error),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrChecksSummary {
    pub passing: u32,
    pub failing: u32,
    pub pending: u32,
    pub total: u32,
}

impl Default for PrChecksSummary {
    fn default() -> Self {
        Self {
            passing: 0,
            failing: 0,
            pending: 0,
            total: 0,
        }
    }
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

impl PrDetail {
    pub fn from_summary(summary: PrSummary) -> Self {
        Self {
            number: summary.number,
            title: summary.title,
            state: summary.state,
            is_draft: summary.is_draft,
            author: summary.author,
            head_ref_name: summary.head_ref_name,
            base_ref_name: summary.base_ref_name,
            url: summary.url,
            created_at: summary.created_at,
            updated_at: summary.updated_at,
            review_decision: summary.review_decision,
            mergeable: summary.mergeable,
            checks_summary: summary.checks_summary,
            body: String::new(),
            head_ref_oid: String::new(),
            merge_state_status: None,
            is_cross_repository: false,
            commits: Vec::new(),
            files: Vec::new(),
            comments: Vec::new(),
            reviews: Vec::new(),
            threads: Vec::new(),
            checks: Vec::new(),
        }
    }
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCredentialStatus {
    pub provider: ProviderKind,
    pub host: String,
    pub has_token: bool,
    pub token_masked: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestResult {
    pub login: String,
}

#[derive(Debug, Clone)]
pub struct PrContext {
    pub repo: RepoRef,
    pub worktree: PathBuf,
}
