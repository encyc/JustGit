use std::path::Path;
use std::sync::Arc;

use crate::github::pr;
use crate::github::GhClient;
use crate::i18n::ApiError;

use super::types::{
    BoxFuture, PrCommentInput, PrCreateInput, PrDetail, PrSummary, ProviderCapabilities,
    ProviderKind, ProviderLogEntry, ProviderWrite, RepoRef,
};
use super::PrProvider;

fn log_entry(args: &[String], exit_code: i32) -> ProviderLogEntry {
    ProviderLogEntry {
        command: format!("gh {}", args.join(" ")),
        args: args.to_vec(),
        exit_code,
        duration_ms: 0,
    }
}

fn outcome_to_write(
    executed: Vec<(Vec<String>, i32)>,
    error: Option<ApiError>,
) -> ProviderWrite<()> {
    let logs = executed
        .into_iter()
        .map(|(args, code)| log_entry(&args, code))
        .collect();
    match error {
        Some(error) => ProviderWrite::err(error, logs),
        None => ProviderWrite::ok((), logs),
    }
}

pub struct GitHubProvider {
    pub gh: Arc<GhClient>,
}

impl GitHubProvider {
    pub fn new(gh: Arc<GhClient>) -> Self {
        Self { gh }
    }
}

impl PrProvider for GitHubProvider {
    fn kind(&self) -> ProviderKind {
        ProviderKind::Github
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            reviews: true,
            inline_comments: true,
            checks: true,
            draft: true,
            ready_for_review: true,
            delete_branch: true,
            merge_methods: vec!["merge".into(), "squash".into(), "rebase".into()],
        }
    }

    fn list<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        filter: &'a str,
        limit: u32,
    ) -> BoxFuture<'a, Result<Vec<PrSummary>, ApiError>> {
        Box::pin(async move { pr::list(&self.gh, worktree, filter, limit) })
    }

    fn for_branch<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        branch: &'a str,
    ) -> BoxFuture<'a, Result<Option<PrSummary>, ApiError>> {
        Box::pin(async move { pr::for_branch(&self.gh, worktree, branch) })
    }

    fn view<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, Result<PrDetail, ApiError>> {
        Box::pin(async move { pr::view(&self.gh, worktree, repo, number) })
    }

    fn diff<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, Result<String, ApiError>> {
        Box::pin(async move { pr::diff(&self.gh, worktree, number) })
    }

    fn create<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        input: &'a PrCreateInput,
    ) -> BoxFuture<'a, ProviderWrite<PrSummary>> {
        Box::pin(async move {
            let args = pr::create_args(input);
            match pr::create(&self.gh, worktree, input) {
                Ok(summary) => ProviderWrite::ok(summary, vec![log_entry(&args, 0)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry(&args, 1)]),
            }
        })
    }

    fn comment<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        input: &'a PrCommentInput,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let args = match pr::comment_argv(repo, number, input) {
                Ok(args) => args,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            match pr::comment(&self.gh, worktree, repo, number, input) {
                Ok(()) => ProviderWrite::ok((), vec![log_entry(&args, 0)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry(&args, 1)]),
            }
        })
    }

    fn merge<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        method: &'a str,
        delete_branch: bool,
        head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let outcome = pr::merge(
                &self.gh,
                worktree,
                repo,
                number,
                method,
                delete_branch,
                head_branch,
            );
            outcome_to_write(outcome.executed, outcome.error)
        })
    }

    fn close<'a>(
        &'a self,
        worktree: &'a Path,
        repo: &'a RepoRef,
        number: u64,
        delete_branch: bool,
        head_branch: &'a str,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let outcome = pr::close(&self.gh, worktree, repo, number, delete_branch, head_branch);
            outcome_to_write(outcome.executed, outcome.error)
        })
    }

    fn reopen<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let args = pr::reopen_args(number);
            match pr::reopen(&self.gh, worktree, number) {
                Ok(()) => ProviderWrite::ok((), vec![log_entry(&args, 0)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry(&args, 1)]),
            }
        })
    }

    fn review<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        number: u64,
        verdict: &'a str,
        body: Option<&'a str>,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let args = match pr::review_args(number, verdict, body) {
                Ok(args) => args,
                Err(error) => return ProviderWrite::err(error, Vec::new()),
            };
            match pr::review(&self.gh, worktree, number, verdict, body) {
                Ok(()) => ProviderWrite::ok((), vec![log_entry(&args, 0)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry(&args, 1)]),
            }
        })
    }

    fn resolve_thread<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        thread_id: &'a str,
        resolved: bool,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let args = pr::resolve_thread_args(thread_id, resolved);
            match pr::resolve_thread(&self.gh, worktree, thread_id, resolved) {
                Ok(()) => ProviderWrite::ok((), vec![log_entry(&args, 0)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry(&args, 1)]),
            }
        })
    }

    fn ready<'a>(
        &'a self,
        worktree: &'a Path,
        _repo: &'a RepoRef,
        number: u64,
    ) -> BoxFuture<'a, ProviderWrite<()>> {
        Box::pin(async move {
            let args = pr::ready_args(number);
            match pr::ready(&self.gh, worktree, number) {
                Ok(()) => ProviderWrite::ok((), vec![log_entry(&args, 0)]),
                Err(error) => ProviderWrite::err(error, vec![log_entry(&args, 1)]),
            }
        })
    }
}

/// Compatibility helper for `commands/github.rs` tests.
pub fn gh_log_entry(
    repo_path: &str,
    op_kind: &str,
    summary_code: &str,
    args: &[String],
    exit_code: i32,
    duration_ms: u64,
) -> crate::log::CommandLogEntry {
    crate::github::gh_log_entry(
        repo_path,
        op_kind,
        summary_code,
        args,
        exit_code,
        duration_ms,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::test_support::{fake_outputs, ok};

    #[test]
    fn github_capabilities_are_full() {
        let gh = Arc::new(GhClient::with_binary(
            Some(std::path::PathBuf::from("/gh")),
            fake_outputs(vec![]),
        ));
        let provider = GitHubProvider::new(gh);
        let caps = provider.capabilities();
        assert!(
            caps.reviews
                && caps.inline_comments
                && caps.checks
                && caps.draft
                && caps.ready_for_review
        );
        assert_eq!(caps.merge_methods, vec!["merge", "squash", "rebase"]);
        assert_eq!(provider.kind(), ProviderKind::Github);
    }

    #[test]
    fn github_ready_returns_log_entry() {
        let gh = Arc::new(GhClient::with_binary(
            Some(std::path::PathBuf::from("/gh")),
            fake_outputs(vec![ok("")]),
        ));
        let provider = GitHubProvider::new(gh);
        let repo = RepoRef {
            provider: ProviderKind::Github,
            host: "github.com".into(),
            owner: "o".into(),
            name: "r".into(),
        };
        let outcome = futures_block(provider.ready(Path::new("/repo"), &repo, 12));
        assert!(outcome.result.is_ok());
        assert_eq!(outcome.logs.len(), 1);
        assert_eq!(outcome.logs[0].command, "gh pr ready 12");
    }

    fn futures_block<F: std::future::Future>(fut: F) -> F::Output {
        // Tests run on a current-thread runtime so no Send requirements leak in.
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        rt.block_on(fut)
    }
}
