pub mod credentials;
pub mod gitee;
pub mod github;
pub mod gitlab;
pub mod http;
pub mod prefill;
pub mod remote;
pub mod runtime;
pub mod types;

use std::path::Path;
use std::sync::Arc;

use crate::i18n::ApiError;

use types::{
    BoxFuture, PrCommentInput, PrCreateInput, PrDetail, PrPrefill, PrSummary, ProviderCapabilities,
    ProviderKind, ProviderWrite, RepoRef,
};

/// A code-hosting provider (GitHub, Gitee, GitLab).
///
/// Implementations own remote PR reads/writes. Capability-gated operations
/// (`review`, `resolve_thread`, `ready`) have default implementations that
/// return `provider_capability_unsupported` unless a provider overrides them.
pub trait PrProvider: Send + Sync {
    fn kind(&self) -> ProviderKind;

    fn capabilities(&self) -> ProviderCapabilities;

    fn list<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        filter: &'a str,
        limit: u32,
    ) -> BoxFuture<'a, Result<Vec<PrSummary>, ApiError>>;

    fn for_branch<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        branch: &'a str,
    ) -> BoxFuture<'a, Result<Option<PrSummary>, ApiError>>;

    fn view<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, Result<PrDetail, ApiError>>;

    fn diff<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, Result<String, ApiError>>;

    fn create<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        input: &'a PrCreateInput,
    ) -> BoxFuture<'a, ProviderWrite<PrSummary>>;

    fn comment<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        input: &'a PrCommentInput,
    ) -> BoxFuture<'a, ProviderWrite<()>>;

    fn merge<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        method: &'a str,
        delete_branch: bool,
        head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>>;

    fn close<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        delete_branch: bool,
        head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>>;

    fn reopen<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, ProviderWrite<()>>;

    fn review<'a>(
        &'a self,
        _worktree: &'a Path,
        _repo: &'a RepoRef,
        _number: u64,
        _verdict: &'a str,
        _body: Option<&'a str>,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        unsupported("review")
    }

    fn resolve_thread<'a>(
        &'a self,
        _worktree: &'a Path,
        _repo: &'a RepoRef,
        _thread_id: &'a str,
        _resolved: bool,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        unsupported("resolve_thread")
    }

    fn ready<'a>(
        &'a self,
        _worktree: &'a Path,
        _repo: &'a RepoRef,
        _number: u64,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        unsupported("ready")
    }
}

fn unsupported<T: Send + 'static>(_feature: &'static str) -> BoxFuture<'static, ProviderWrite<T>> {
    Box::pin(async move {
        ProviderWrite::err(
            ApiError::new("provider_capability_unsupported")
                .param("feature", _feature),
            Vec::new(),
        )
    })
}

/// Everything per-provider capabilities need: shared dependencies + the registry of providers.
pub struct ProviderRegistry {
    pub github: Arc<dyn PrProvider>,
    pub gitee: Arc<dyn PrProvider>,
    pub gitlab: Arc<dyn PrProvider>,
    pub http: Arc<dyn http::HttpClient>,
}

impl ProviderRegistry {
    pub fn new(
        github: Arc<dyn PrProvider>,
        gitee: Arc<dyn PrProvider>,
        gitlab: Arc<dyn PrProvider>,
        http: Arc<dyn http::HttpClient>,
    ) -> Self {
        Self {
            github,
            gitee,
            gitlab,
            http,
        }
    }

    pub fn provider(&self, kind: ProviderKind) -> &dyn PrProvider {
        match kind {
            ProviderKind::Github => self.github.as_ref(),
            ProviderKind::Gitee => self.gitee.as_ref(),
            ProviderKind::Gitlab => self.gitlab.as_ref(),
        }
    }

    pub fn capabilities(&self, kind: ProviderKind) -> ProviderCapabilities {
        self.provider(kind).capabilities()
    }

    pub fn repo_info(&self, repo: &RepoRef) -> types::RepoInfo {
        repo.to_info(self.capabilities(repo.provider))
    }
}

/// Format a provider HTTP write log line without leaking credentials.
pub fn http_log_command(provider: ProviderKind, method: &str, path: &str) -> String {
    format!("{} {} {}", provider.as_str(), method, path)
}

/// Helper to run an async provider call from commands.
pub async fn run_pr_prefill(
    worktree: &Path,
    branch: &str,
    remote_branches: Vec<String>,
    headlines: Vec<String>,
    template: Option<String>,
) -> PrPrefill {
    let _ = worktree;
    prefill::build_prefill(branch, &remote_branches, &headlines, template.as_deref())
}

pub use runtime::ProviderRuntime;
