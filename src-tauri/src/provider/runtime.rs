use std::path::Path;
use std::sync::Arc;

use crate::git::GitAdapter;
use crate::github::auth;
use crate::github::GhClient;
use crate::i18n::ApiError;

use super::credentials::ProviderCredentialStore;
use super::gitee::GiteeProvider;
use super::github::GitHubProvider;
use super::gitlab::GitLabProvider;
use super::http::HttpClient;
use super::remote;
use super::types::{ProviderKind, RepoInfo, RepoRef};
use super::{PrProvider, ProviderRegistry};

/// Shared provider runtime: dependencies needed to resolve a repo's provider.
pub struct ProviderRuntime {
    pub registry: Arc<ProviderRegistry>,
    pub credentials: Arc<ProviderCredentialStore>,
    pub gh: Arc<GhClient>,
}

impl ProviderRuntime {
    pub fn new(
        gh: Arc<GhClient>,
        http: Arc<dyn HttpClient>,
        credentials: Arc<ProviderCredentialStore>,
    ) -> Self {
        let registry = Arc::new(ProviderRegistry::new(
            Arc::new(GitHubProvider::new(gh.clone())),
            Arc::new(GiteeProvider::new(http.clone(), credentials.clone())),
            Arc::new(GitLabProvider::new(http.clone(), credentials.clone())),
            http,
        ));
        Self {
            registry,
            credentials,
            gh,
        }
    }

    fn gh_hosts(&self) -> Vec<String> {
        auth::status(&self.gh)
            .map(|status| status.hosts.into_iter().map(|h| h.host).collect())
            .unwrap_or_default()
    }

    /// Resolve the repository's remote and provider from `git remote -v`.
    pub async fn resolve_repo(
        &self,
        adapter: &GitAdapter,
        worktree: &Path,
    ) -> Result<RepoRef, ApiError> {
        let out = adapter
            .run_allow_exit(worktree, &["remote", "-v"], &[])
            .map_err(ApiError::from)?;
        if out.code != 0 {
            return Err(ApiError::new("provider_unsupported_remote"));
        }
        let remotes = remote::parse_remote_v(&out.stdout);
        let gh_hosts = self.gh_hosts();
        let credential_hosts = self.credentials.credential_hosts();
        remote::choose_repo_remote(&remotes, &gh_hosts, &credential_hosts)
            .ok_or_else(|| ApiError::new("provider_unsupported_remote"))
    }

    pub fn provider_for(&self, repo: &RepoRef) -> &dyn PrProvider {
        self.registry.provider(repo.provider)
    }

    pub fn repo_info(&self, repo: &RepoRef) -> RepoInfo {
        self.registry.repo_info(repo)
    }

    pub async fn test_token(
        &self,
        provider: ProviderKind,
        host: &str,
        token: &str,
    ) -> Result<String, ApiError> {
        let http = self.registry.http_client();
        match provider {
            ProviderKind::Gitee => super::gitee::test_connection(http, host, token).await,
            ProviderKind::Gitlab => super::gitlab::test_connection(http, host, token).await,
            ProviderKind::Github => Err(ApiError::new("provider_capability_unsupported")
                .param("feature", "github_uses_gh_auth")),
        }
    }
}

impl ProviderRegistry {
    /// Access to the HTTP client used for provider token tests.
    pub fn http_client(&self) -> &dyn HttpClient {
        self.http.as_ref()
    }
}
