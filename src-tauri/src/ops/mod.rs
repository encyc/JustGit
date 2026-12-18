//! 每个 Git 操作对应的规范 argv。
//!
//! 这里是 operation 语义的唯一来源：`cli_explain` 展示给用户的命令与
//! `PlanExecutor` 真正执行的命令都从 [`invocations`] 取，因此不会各说各话。

use crate::git::paths::ensure_relative;
use crate::git::GitError;
use crate::models::{GitOperation, MergeStrategy, OperationKind, PullMode, RebaseStep};
use std::path::Path;

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| item.to_string()).collect()
}

fn with_paths(mut head: Vec<String>, files: &[String]) -> Vec<String> {
    head.push("--".to_string());
    head.extend(files.iter().cloned());
    head
}

/// Reject anything that is not a bare object id (4–64 hex digits), so a
/// commit handed to git can never be read as an option or another ref.
pub fn ensure_oid(rev: &str) -> Result<(), GitError> {
    let plain_object_id =
        (4..=64).contains(&rev.len()) && rev.chars().all(|c| c.is_ascii_hexdigit());
    if plain_object_id {
        Ok(())
    } else {
        Err(GitError::ParseError(format!("invalid commit id: {rev}")))
    }
}

pub fn stash_ref(index: u32) -> String {
    format!("stash@{{{}}}", index)
}

/// The commit message used after `git merge --squash`: the user's text when it
/// has content, otherwise a generated default.
pub fn squash_commit_message(source_branch: &str, squash_message: Option<&str>) -> String {
    squash_message
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("merge: squash {}", source_branch))
}

/// Branch and remote names travel as git arguments, so nothing git could read
/// as an option or a range may pass through.
pub fn ensure_ref_name(name: &str) -> Result<(), GitError> {
    let invalid_char = name.chars().any(|c| {
        c.is_whitespace() || c.is_control() || matches!(c, '~' | '^' | ':' | '?' | '*' | '[' | '\\')
    });
    let invalid_component = name
        .split('/')
        .any(|component| component.is_empty() || component.starts_with('.'));
    let ok = !name.is_empty()
        && !name.starts_with('-')
        && !name.starts_with('+')
        && !name.contains("..")
        && !name.contains("@{")
        && name != "@"
        && !name.ends_with('.')
        && !name.ends_with(".lock")
        && !invalid_char
        && !invalid_component;
    if ok {
        Ok(())
    } else {
        Err(GitError::ParseError(format!("invalid ref name: {name}")))
    }
}

fn ensure_revision(value: &str) -> Result<(), GitError> {
    if value.is_empty()
        || value.starts_with('-')
        || value.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        Err(GitError::ParseError(format!(
            "invalid revision argument: {value}"
        )))
    } else {
        Ok(())
    }
}

fn ensure_cli_path(path: &Path) -> Result<(), GitError> {
    let value = path.to_string_lossy();
    if value.is_empty() || value.starts_with('-') || value.chars().any(|c| c.is_control()) {
        Err(GitError::ParseError(format!(
            "invalid path argument: {}",
            path.display()
        )))
    } else {
        Ok(())
    }
}

fn ensure_relative_paths(files: &[String]) -> Result<(), GitError> {
    files.iter().try_for_each(|file| ensure_relative(file))
}

fn ensure_config_key(key: &str) -> Result<(), GitError> {
    if key.is_empty()
        || key.starts_with('-')
        || key.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        Err(GitError::ParseError(format!("invalid config key: {key}")))
    } else {
        Ok(())
    }
}

fn validate_kind(kind: &OperationKind, strict: bool) -> Result<(), GitError> {
    let revision = |value: &str| {
        if strict {
            ensure_ref_name(value)
        } else {
            ensure_revision(value)
        }
    };
    let oid = |value: &str| {
        if strict {
            ensure_oid(value)
        } else {
            ensure_revision(value)
        }
    };
    match kind {
        OperationKind::Commit { files, .. } => ensure_relative_paths(files)?,
        OperationKind::BranchCreate { name, start_point } => {
            revision(name)?;
            revision(start_point)?;
        }
        OperationKind::BranchSwitch { branch } | OperationKind::BranchDelete { branch, .. } => {
            revision(branch)?;
        }
        OperationKind::BranchRename { from, to } => {
            revision(from)?;
            revision(to)?;
        }
        OperationKind::RemoteBranchDelete { remote, branch } => {
            revision(remote)?;
            revision(branch)?;
        }
        OperationKind::Merge {
            source_branch,
            target_branch,
            ..
        } => {
            revision(source_branch)?;
            revision(target_branch)?;
        }
        OperationKind::WorktreeAdd {
            path,
            branch,
            start_point,
            ..
        } => {
            ensure_cli_path(path)?;
            revision(branch)?;
            if let Some(value) = start_point {
                revision(value)?;
            }
        }
        OperationKind::WorktreeRemove { path, .. } => ensure_cli_path(path)?,
        OperationKind::Fetch { remote, .. } => {
            if let Some(value) = remote {
                revision(value)?;
            }
        }
        OperationKind::Pull { remote, .. } => revision(remote)?,
        OperationKind::TagCreate { name, target, .. } => {
            revision(name)?;
            revision(target)?;
        }
        OperationKind::TagDelete { name } => revision(name)?,
        OperationKind::TagPush { remote, tag } => {
            revision(remote)?;
            revision(tag)?;
        }
        OperationKind::Push { remote, branch, .. } => {
            revision(remote)?;
            revision(branch)?;
        }
        OperationKind::StashPush { files, .. } => ensure_relative_paths(files)?,
        OperationKind::Stage { files }
        | OperationKind::Unstage { files }
        | OperationKind::Discard { files } => ensure_relative_paths(files)?,
        OperationKind::StashApply { .. }
        | OperationKind::StashPop { .. }
        | OperationKind::StashDrop { .. }
        | OperationKind::StashClear
        | OperationKind::WorktreePrune => {}
        OperationKind::CherryPick {
            commits,
            target_branch,
            ..
        } => {
            revision(target_branch)?;
            for commit in commits {
                oid(commit)?;
            }
        }
        OperationKind::Revert { commits } => {
            for commit in commits {
                oid(commit)?;
            }
        }
        OperationKind::Reset { target, .. } => oid(target)?,
        OperationKind::Rebase { upstream } => revision(upstream)?,
        OperationKind::RebaseInteractive { upstream, steps } => {
            revision(upstream)?;
            for step in steps {
                let hash = match step {
                    RebaseStep::Pick { hash }
                    | RebaseStep::Squash { hash, .. }
                    | RebaseStep::Fixup { hash }
                    | RebaseStep::Reword { hash, .. }
                    | RebaseStep::Drop { hash } => hash,
                };
                oid(hash)?;
            }
        }
        OperationKind::SetUpstream { branch, upstream } => {
            revision(branch)?;
            if let Some(value) = upstream {
                revision(value)?;
            }
        }
        OperationKind::StashBranch { name, .. } => revision(name)?,
        OperationKind::ConfigSet { key, .. } => ensure_config_key(key)?,
        OperationKind::RemoteAdd { name, url } | OperationKind::RemoteSetUrl { name, url } => {
            revision(name)?;
            if strict
                && (url.is_empty() || url.starts_with('-') || url.chars().any(|c| c.is_control()))
            {
                return Err(GitError::ParseError(format!("invalid remote URL: {url}")));
            }
            if !strict {
                ensure_revision(url)?;
            }
        }
        OperationKind::RemoteRename { from, to } => {
            revision(from)?;
            revision(to)?;
        }
        OperationKind::RemoteDelete { name } => revision(name)?,
        OperationKind::CheckoutCommit { hash } => oid(hash)?,
        OperationKind::PatchApply { files } => {
            for file in files {
                ensure_cli_path(file)?;
            }
        }
        OperationKind::WorktreeLock { path, .. } => ensure_cli_path(path)?,
        OperationKind::WorktreeMove { from, to } => {
            ensure_cli_path(from)?;
            ensure_cli_path(to)?;
        }
    }
    Ok(())
}

/// Validate a write operation immediately before execution. This deliberately
/// rejects malformed revisions/OIDs instead of letting Git interpret them.
pub fn validate(operation: &GitOperation) -> Result<(), GitError> {
    ensure_cli_path(&operation.worktree_path)?;
    validate_kind(&operation.kind, true)
}

/// Simulation may report a malformed target as a normal `Invalid` step (for
/// example Reset onto "main"); only option injection must fail before any Git
/// invocation. Keep that UX while still refusing strings Git could read as a
/// flag.
pub fn validate_for_simulation(operation: &GitOperation) -> Result<(), GitError> {
    ensure_cli_path(&operation.worktree_path)?;
    validate_kind(&operation.kind, false)
}

fn discard_restore_args(files: &[String]) -> Vec<String> {
    with_paths(
        s(&["restore", "--source=HEAD", "--staged", "--worktree"]),
        files,
    )
}

/// `git restore` invocation that discards one file's index + worktree changes.
pub fn discard_restore_file(file: &str) -> Vec<String> {
    discard_restore_args(&[file.to_string()])
}

/// `git cherry-pick` up to the commit arguments. Empty picks are kept with
/// `--allow-empty`, which only means something when commits are made.
pub fn cherry_pick_args(
    no_commit: bool,
    keep_empty: bool,
    mainline_parent: Option<u32>,
) -> Vec<String> {
    let mut args = s(&["cherry-pick"]);
    if no_commit {
        args.push("--no-commit".to_string());
    }
    if keep_empty && !no_commit {
        args.push("--allow-empty".to_string());
    }
    if let Some(n) = mainline_parent {
        args.push("-m".to_string());
        args.push(n.to_string());
    }
    args
}

/// The message that amends the single picked commit, when the caller asked
/// for one. Nothing to amend in `--no-commit` mode, which creates no commit.
pub fn amend_message(no_commit: bool, message: Option<&str>) -> Option<String> {
    if no_commit {
        return None;
    }
    message
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
}

/// The exact argv sequence the executor runs for `op`, in order.
/// Each inner `Vec` is one `git` invocation without the leading `git` program.
pub fn invocations(op: &GitOperation) -> Vec<Vec<String>> {
    match &op.kind {
        OperationKind::Commit {
            files,
            message,
            amend,
            allow_empty,
            sign,
        } => {
            let mut commit_args = s(&["commit"]);
            if *amend {
                commit_args.push("--amend".into());
            }
            if *sign {
                commit_args.push("-S".into());
            }
            if *allow_empty && files.is_empty() && !*amend {
                // No paths to scope `--only` to; the commit is the point.
                commit_args.push("--allow-empty".into());
                commit_args.push("-m".into());
                commit_args.push(message.clone());
                vec![commit_args]
            } else {
                commit_args.push("--only".into());
                commit_args.push("-m".into());
                commit_args.push(message.clone());
                if *amend && files.is_empty() {
                    vec![commit_args]
                } else {
                    vec![
                        with_paths(s(&["add"]), files),
                        with_paths(commit_args, files),
                    ]
                }
            }
        }
        OperationKind::BranchCreate { name, start_point } => {
            vec![s(&["branch", name.as_str(), start_point.as_str()])]
        }
        OperationKind::BranchSwitch { branch } => vec![s(&["switch", branch.as_str()])],
        OperationKind::BranchRename { from, to } => {
            vec![s(&["branch", "-m", from.as_str(), to.as_str()])]
        }
        OperationKind::BranchDelete { branch, force } => {
            vec![s(&[
                "branch",
                if *force { "-D" } else { "-d" },
                branch.as_str(),
            ])]
        }
        OperationKind::RemoteBranchDelete { remote, branch } => {
            vec![s(&["push", remote.as_str(), "--delete", branch.as_str()])]
        }
        OperationKind::Merge {
            source_branch,
            strategy,
            squash_message,
            ..
        } => match strategy {
            MergeStrategy::FfOnly => vec![s(&["merge", "--ff-only", source_branch.as_str()])],
            MergeStrategy::NoFf => {
                vec![s(&[
                    "merge",
                    "--no-ff",
                    "--no-edit",
                    source_branch.as_str(),
                ])]
            }
            MergeStrategy::Squash => vec![
                s(&["merge", "--squash", source_branch.as_str()]),
                s(&[
                    "commit",
                    "-m",
                    squash_commit_message(source_branch, squash_message.as_deref()).as_str(),
                ]),
            ],
        },
        OperationKind::WorktreeAdd {
            path,
            branch,
            create_branch,
            start_point,
        } => {
            let path_str = path.to_string_lossy().to_string();
            let mut args = s(&["worktree", "add"]);
            if *create_branch {
                args.push("-b".to_string());
                args.push(branch.clone());
                args.push(path_str);
                if let Some(sp) = start_point {
                    args.push(sp.clone());
                }
            } else {
                args.push(path_str);
                args.push(branch.clone());
            }
            vec![args]
        }
        OperationKind::WorktreeRemove { path, force } => {
            let mut args = s(&["worktree", "remove"]);
            if *force {
                args.push("--force".to_string());
            }
            args.push(path.to_string_lossy().to_string());
            vec![args]
        }
        OperationKind::Fetch {
            remote,
            prune,
            tags,
        } => {
            let mut args = s(&["fetch"]);
            if remote.is_none() {
                args.push("--all".to_string());
            }
            if *prune {
                args.push("--prune".to_string());
            }
            if *tags {
                args.push("--tags".to_string());
            }
            if let Some(r) = remote {
                args.push(r.clone());
            }
            vec![args]
        }
        OperationKind::Pull { remote, mode } => {
            let mut args = match mode {
                PullMode::Rebase => s(&["pull", "--rebase"]),
                PullMode::FfOnly => s(&["pull", "--no-rebase", "--ff-only"]),
                PullMode::Merge => s(&["pull", "--no-rebase"]),
            };
            args.push(remote.clone());
            vec![args]
        }
        OperationKind::TagCreate {
            name,
            target,
            message,
        } => {
            let mut args = s(&["tag"]);
            if let Some(text) = message.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
                args.push("-a".to_string());
                args.push("-m".to_string());
                args.push(text.to_string());
            }
            args.push(name.clone());
            args.push(target.clone());
            vec![args]
        }
        OperationKind::TagDelete { name } => {
            vec![s(&["tag", "-d", name.as_str()])]
        }
        OperationKind::TagPush { remote, tag } => {
            vec![s(&[
                "push",
                remote.as_str(),
                &format!("refs/tags/{}:refs/tags/{}", tag, tag),
            ])]
        }
        OperationKind::Push {
            remote,
            branch,
            set_upstream,
        } => {
            let mut args = s(&["push"]);
            if *set_upstream {
                args.push("--set-upstream".to_string());
            }
            args.push(remote.clone());
            args.push(branch.clone());
            vec![args]
        }
        OperationKind::StashPush {
            message,
            include_untracked,
            files,
        } => {
            let mut args = s(&["stash", "push"]);
            if *include_untracked {
                args.push("--include-untracked".to_string());
            }
            if let Some(text) = message.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
                args.push("-m".to_string());
                args.push(text.to_string());
            }
            if !files.is_empty() {
                args.push("--".to_string());
                args.extend(files.iter().cloned());
            }
            vec![args]
        }
        OperationKind::Stage { files } => vec![with_paths(s(&["add"]), files)],
        OperationKind::Unstage { files } => vec![with_paths(s(&["reset"]), files)],
        OperationKind::Discard { files } => vec![discard_restore_args(files)],
        OperationKind::StashApply { index } => vec![s(&["stash", "apply", &stash_ref(*index)])],
        OperationKind::StashPop { index } => vec![s(&["stash", "pop", &stash_ref(*index)])],
        OperationKind::StashDrop { index } => vec![s(&["stash", "drop", &stash_ref(*index)])],
        OperationKind::CherryPick {
            commits,
            mainline_parent,
            no_commit,
            message,
            keep_empty,
            ..
        } => {
            let base = cherry_pick_args(*no_commit, *keep_empty, *mainline_parent);
            let mut invocations: Vec<Vec<String>> = if *no_commit {
                // `git cherry-pick --continue` refuses to go on once `-n` has
                // left changes staged, so each commit is one invocation (which
                // `-n` allows on a dirty index) and conflicts resume with the
                // next one.
                commits
                    .iter()
                    .map(|c| {
                        let mut args = base.clone();
                        args.push(c.clone());
                        args
                    })
                    .collect()
            } else {
                let mut args = base;
                args.extend(commits.iter().cloned());
                vec![args]
            };
            if let Some(text) = amend_message(*no_commit, message.as_deref()) {
                let mut args = s(&["commit", "--amend", "-m"]);
                args.push(text);
                invocations.push(args);
            }
            invocations
        }
        OperationKind::Revert { commits } => {
            vec![with_oids(s(&["revert", "--no-edit"]), commits)]
        }
        OperationKind::Reset { target, mode } => {
            vec![s(&["reset", mode.flag(), target.as_str()])]
        }
        OperationKind::Rebase { upstream } => {
            vec![s(&["rebase", "--empty=drop", upstream.as_str()])]
        }
        OperationKind::RebaseInteractive { upstream, steps } => {
            // The executor moves the branch onto upstream first, then replays
            // kept commits with cherry-pick and folds squash/fixup/reword in
            // with commit --amend; the commands below are that happy path.
            let mut out = vec![s(&["reset", "--hard", upstream.as_str()])];
            for step in steps {
                match step {
                    RebaseStep::Drop { .. } => {}
                    // Folding steps replay without committing: the resolved
                    // change sits staged and the amend stacks it onto the
                    // previous kept commit.
                    RebaseStep::Squash { hash, .. } | RebaseStep::Fixup { hash } => {
                        out.push(s(&["cherry-pick", "--no-commit", hash.as_str()]));
                        out.push(s(&["cherry-pick", "--quit"]));
                    }
                    RebaseStep::Pick { hash } | RebaseStep::Reword { hash, .. } => {
                        out.push(s(&["cherry-pick", hash.as_str()]));
                    }
                }
                match step {
                    RebaseStep::Reword { message, .. } | RebaseStep::Squash { message, .. } => {
                        let mut amend = s(&["commit", "--amend", "-m"]);
                        amend.push(message.clone());
                        out.push(amend);
                    }
                    RebaseStep::Fixup { .. } => {
                        out.push(s(&["commit", "--amend", "--no-edit"]));
                    }
                    _ => {}
                }
            }
            out
        }
        OperationKind::SetUpstream { branch, upstream } => match upstream {
            Some(u) => vec![s(&["branch", "-u", u.as_str(), branch.as_str()])],
            None => vec![s(&["branch", "--unset-upstream", branch.as_str()])],
        },
        OperationKind::WorktreePrune => vec![s(&["worktree", "prune"])],
        OperationKind::StashBranch { name, index } => {
            vec![s(&["stash", "branch", name.as_str(), &stash_ref(*index)])]
        }
        OperationKind::StashClear => vec![s(&["stash", "clear"])],
        OperationKind::ConfigSet { key, value } => match value {
            Some(v) => vec![s(&["config", key.as_str(), v.as_str()])],
            None => vec![s(&["config", "--unset", key.as_str()])],
        },
        OperationKind::RemoteAdd { name, url } => {
            vec![s(&["remote", "add", name.as_str(), url.as_str()])]
        }
        OperationKind::RemoteSetUrl { name, url } => {
            vec![s(&["remote", "set-url", name.as_str(), url.as_str()])]
        }
        OperationKind::RemoteRename { from, to } => {
            vec![s(&["remote", "rename", from.as_str(), to.as_str()])]
        }
        OperationKind::RemoteDelete { name } => {
            vec![s(&["remote", "remove", name.as_str()])]
        }
        OperationKind::CheckoutCommit { hash } => {
            vec![s(&["switch", "--detach", hash.as_str()])]
        }
        OperationKind::WorktreeLock { path, locked } => {
            let mut args = s(&["worktree"]);
            args.push(if *locked { "lock" } else { "unlock" }.to_string());
            args.push(path.to_string_lossy().to_string());
            vec![args]
        }
        OperationKind::WorktreeMove { from, to } => vec![s(&[
            "worktree",
            "move",
            from.to_string_lossy().as_ref(),
            to.to_string_lossy().as_ref(),
        ])],
        OperationKind::PatchApply { files } => {
            let mut args = s(&["am", "-3"]);
            args.extend(files.iter().map(|f| f.to_string_lossy().to_string()));
            vec![args]
        }
    }
}

/// Append the revert targets, rejecting anything that is not a bare object id.
fn with_oids(mut head: Vec<String>, commits: &[String]) -> Vec<String> {
    for commit in commits {
        ensure_oid(commit).expect("revert targets are validated before this runs");
    }
    head.extend(commits.iter().cloned());
    head
}

/// Borrow the i-th invocation's args as `&str`, the shape `GitAdapter::run` wants.
pub fn args_of(argv: &[Vec<String>], index: usize) -> Vec<&str> {
    argv[index].iter().map(String::as_str).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn commit_ids_must_be_bare_hex_so_they_cannot_pose_as_options() {
        assert!(ensure_oid("9bf51ea").is_ok());
        assert!(ensure_oid(&"a".repeat(40)).is_ok());
        assert!(ensure_oid(&"b".repeat(64)).is_ok());
        for sneaky in ["--abort", "-m", "main", "HEAD", "a..b", "123", "", "abc"] {
            assert!(ensure_oid(sneaky).is_err(), "{sneaky} should be rejected");
        }
    }

    #[test]
    fn validate_rejects_option_like_refs_and_relative_path_escapes() {
        let op = |kind| GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind,
        };
        assert!(validate(&op(OperationKind::Rebase {
            upstream: "--exec=touch /tmp/pwned".into(),
        }))
        .is_err());
        assert!(validate(&op(OperationKind::Stage {
            files: vec!["../outside".into()],
        }))
        .is_err());
        assert!(validate(&op(OperationKind::Push {
            remote: "origin".into(),
            branch: "+main".into(),
            set_upstream: false,
        }))
        .is_err());
        for bad in [
            ":main",
            "main:other",
            "*",
            "main?",
            "main[0]",
            "main\\x",
            "main~1",
            "main^",
            "main@{1}",
            "main.lock",
            "foo/.bar",
            "foo//bar",
            "foo/",
            "foo.",
        ] {
            assert!(ensure_ref_name(bad).is_err(), "{bad} should be rejected");
        }
        for good in ["feat/x", "release-1.2", "main", "topic/sub", "foo+bar"] {
            assert!(ensure_ref_name(good).is_ok(), "{good} should be allowed");
        }
        assert!(validate(&op(OperationKind::BranchCreate {
            name: "feat/x".into(),
            start_point: "main".into(),
        }))
        .is_ok());

        // Simulation keeps producing structured Invalid steps for an
        // unresolvable, but option-safe, target ("main" is not an OID).
        assert!(validate_for_simulation(&op(OperationKind::Reset {
            target: "main".into(),
            mode: crate::models::ResetMode::Mixed,
        }))
        .is_ok());
        assert!(validate_for_simulation(&op(OperationKind::Rebase {
            upstream: "--exec=true".into(),
        }))
        .is_err());
    }

    #[test]
    fn cherry_pick_invocation_passes_commits_in_order_with_their_options() {
        let op = |kind| GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind,
        };
        let plain = invocations(&op(OperationKind::CherryPick {
            commits: vec!["aaa".into(), "bbb".into()],
            target_branch: "main".into(),
            mainline_parent: None,
            no_commit: false,
            message: None,
            keep_empty: false,
        }));
        assert_eq!(plain, vec![s(&["cherry-pick", "aaa", "bbb"])]);

        let merge_keep = invocations(&op(OperationKind::CherryPick {
            commits: vec!["mmm".into()],
            target_branch: "main".into(),
            mainline_parent: Some(2),
            no_commit: false,
            message: None,
            keep_empty: true,
        }));
        assert_eq!(
            merge_keep,
            vec![s(&["cherry-pick", "--allow-empty", "-m", "2", "mmm"])]
        );
    }

    #[test]
    fn no_commit_cherry_pick_is_one_invocation_per_commit_and_never_amends() {
        let op = GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind: OperationKind::CherryPick {
                commits: vec!["aaa".into(), "bbb".into()],
                target_branch: "main".into(),
                mainline_parent: None,
                no_commit: true,
                message: Some("ignored".into()),
                keep_empty: true,
            },
        };
        assert_eq!(
            invocations(&op),
            vec![
                s(&["cherry-pick", "--no-commit", "aaa"]),
                s(&["cherry-pick", "--no-commit", "bbb"]),
            ]
        );
    }

    #[test]
    fn custom_message_amends_the_pick_and_blank_messages_are_dropped() {
        let op = |message: &str| GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind: OperationKind::CherryPick {
                commits: vec!["aaa".into()],
                target_branch: "main".into(),
                mainline_parent: None,
                no_commit: false,
                message: Some(message.into()),
                keep_empty: false,
            },
        };
        assert_eq!(
            invocations(&op("  feat: reworded ")),
            vec![
                s(&["cherry-pick", "aaa"]),
                s(&["commit", "--amend", "-m", "feat: reworded"]),
            ]
        );
        assert_eq!(invocations(&op("   ")), vec![s(&["cherry-pick", "aaa"])]);
        assert!(amend_message(true, Some("x")).is_none());
    }

    #[test]
    fn revert_reset_and_rebase_build_their_git_commands() {
        let op = |kind| GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind,
        };
        // Newest first, exactly as the caller must pass them.
        assert_eq!(
            invocations(&op(OperationKind::Revert {
                commits: vec!["bbb2222".into(), "aaa1111".into()],
            })),
            vec![s(&["revert", "--no-edit", "bbb2222", "aaa1111"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Reset {
                target: "aaa".into(),
                mode: crate::models::ResetMode::Hard,
            })),
            vec![s(&["reset", "--hard", "aaa"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Reset {
                target: "aaa".into(),
                mode: crate::models::ResetMode::Mixed,
            })),
            vec![s(&["reset", "--mixed", "aaa"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Rebase {
                upstream: "main".into(),
            })),
            vec![s(&["rebase", "--empty=drop", "main"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::BranchRename {
                from: "feat/a".into(),
                to: "feat/b".into(),
            })),
            vec![s(&["branch", "-m", "feat/a", "feat/b"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::RemoteBranchDelete {
                remote: "origin".into(),
                branch: "feat/a".into(),
            })),
            vec![s(&["push", "origin", "--delete", "feat/a"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Pull {
                remote: "origin".into(),
                mode: PullMode::FfOnly,
            })),
            vec![s(&["pull", "--no-rebase", "--ff-only", "origin"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Pull {
                remote: "origin".into(),
                mode: PullMode::Rebase,
            })),
            vec![s(&["pull", "--rebase", "origin"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::TagCreate {
                name: "v0.1.10".into(),
                target: "aaa1111".into(),
                message: Some("release".into()),
            })),
            vec![s(&["tag", "-a", "-m", "release", "v0.1.10", "aaa1111"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::TagCreate {
                name: "v0.1.10".into(),
                target: "aaa1111".into(),
                message: None,
            })),
            vec![s(&["tag", "v0.1.10", "aaa1111"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::TagDelete {
                name: "v0.1.10".into(),
            })),
            vec![s(&["tag", "-d", "v0.1.10"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::TagPush {
                remote: "origin".into(),
                tag: "v0.1.10".into(),
            })),
            vec![s(&[
                "push",
                "origin",
                "refs/tags/v0.1.10:refs/tags/v0.1.10"
            ])]
        );
    }

    #[test]
    fn batch6_invocations_build_their_git_commands() {
        let op = |kind| GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind,
        };
        // fetch --all drops the remote argument; --tags slots in before it
        assert_eq!(
            invocations(&op(OperationKind::Fetch {
                remote: None,
                prune: true,
                tags: true,
            })),
            vec![s(&["fetch", "--all", "--prune", "--tags"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Fetch {
                remote: Some("origin".into()),
                prune: false,
                tags: false,
            })),
            vec![s(&["fetch", "origin"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::SetUpstream {
                branch: "feat/a".into(),
                upstream: Some("origin/main".into()),
            })),
            vec![s(&["branch", "-u", "origin/main", "feat/a"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::SetUpstream {
                branch: "feat/a".into(),
                upstream: None,
            })),
            vec![s(&["branch", "--unset-upstream", "feat/a"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::WorktreePrune)),
            vec![s(&["worktree", "prune"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::StashBranch {
                name: "rescue".into(),
                index: 2,
            })),
            vec![s(&["stash", "branch", "rescue", "stash@{2}"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::StashClear)),
            vec![s(&["stash", "clear"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::ConfigSet {
                key: "user.name".into(),
                value: Some("Justin".into()),
            })),
            vec![s(&["config", "user.name", "Justin"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::ConfigSet {
                key: "user.name".into(),
                value: None,
            })),
            vec![s(&["config", "--unset", "user.name"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::RemoteAdd {
                name: "upstream".into(),
                url: "https://example.com/x.git".into(),
            })),
            vec![s(&[
                "remote",
                "add",
                "upstream",
                "https://example.com/x.git"
            ])]
        );
        assert_eq!(
            invocations(&op(OperationKind::RemoteSetUrl {
                name: "origin".into(),
                url: "git@host:x.git".into(),
            })),
            vec![s(&["remote", "set-url", "origin", "git@host:x.git"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::RemoteRename {
                from: "origin".into(),
                to: "upstream".into(),
            })),
            vec![s(&["remote", "rename", "origin", "upstream"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::RemoteDelete {
                name: "origin".into(),
            })),
            vec![s(&["remote", "remove", "origin"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::CheckoutCommit {
                hash: "aaa1111".into(),
            })),
            vec![s(&["switch", "--detach", "aaa1111"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::RebaseInteractive {
                upstream: "main".into(),
                steps: vec![
                    RebaseStep::Pick {
                        hash: "aaa1111".into()
                    },
                    RebaseStep::Drop {
                        hash: "bbb2222".into()
                    },
                    RebaseStep::Fixup {
                        hash: "ccc3333".into()
                    },
                    RebaseStep::Reword {
                        hash: "ddd4444".into(),
                        message: "feat: reworded".into(),
                    },
                    RebaseStep::Squash {
                        hash: "eee5555".into(),
                        message: "combined subject".into(),
                    },
                ],
            })),
            vec![
                s(&["reset", "--hard", "main"]),
                s(&["cherry-pick", "aaa1111"]),
                s(&["cherry-pick", "--no-commit", "ccc3333"]),
                s(&["cherry-pick", "--quit"]),
                s(&["commit", "--amend", "--no-edit"]),
                s(&["cherry-pick", "ddd4444"]),
                s(&["commit", "--amend", "-m", "feat: reworded"]),
                s(&["cherry-pick", "--no-commit", "eee5555"]),
                s(&["cherry-pick", "--quit"]),
                s(&["commit", "--amend", "-m", "combined subject"]),
            ]
        );
        assert_eq!(
            invocations(&op(OperationKind::Commit {
                files: vec![],
                message: "empty but real".into(),
                amend: false,
                allow_empty: true,
                sign: true,
            })),
            vec![s(&[
                "commit",
                "-S",
                "--allow-empty",
                "-m",
                "empty but real"
            ])]
        );
        assert_eq!(
            invocations(&op(OperationKind::Commit {
                files: vec!["a.ts".into()],
                message: "signed".into(),
                amend: false,
                allow_empty: false,
                sign: true,
            })),
            vec![
                s(&["add", "--", "a.ts"]),
                s(&["commit", "-S", "--only", "-m", "signed", "--", "a.ts"]),
            ]
        );
        assert_eq!(
            invocations(&op(OperationKind::PatchApply {
                files: vec![
                    PathBuf::from("/tmp/0001-x.patch"),
                    PathBuf::from("/tmp/0002-y.patch"),
                ],
            })),
            vec![s(&["am", "-3", "/tmp/0001-x.patch", "/tmp/0002-y.patch"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::WorktreeLock {
                path: PathBuf::from("/repo/.worktrees/wt"),
                locked: true,
            })),
            vec![s(&["worktree", "lock", "/repo/.worktrees/wt"])]
        );
        assert_eq!(
            invocations(&op(OperationKind::WorktreeMove {
                from: PathBuf::from("/repo/.worktrees/wt"),
                to: PathBuf::from("/repo/.worktrees/wt2"),
            })),
            vec![s(&[
                "worktree",
                "move",
                "/repo/.worktrees/wt",
                "/repo/.worktrees/wt2"
            ])]
        );
    }

    #[test]
    fn ref_names_cannot_pose_as_options() {
        for sneaky in ["-m", "--delete", "a..b", "with space", ""] {
            assert!(
                ensure_ref_name(sneaky).is_err(),
                "{sneaky} should be rejected"
            );
        }
        assert!(ensure_ref_name("feat/a").is_ok());
        assert!(ensure_ref_name("main.v2").is_ok());
    }

    #[test]
    #[should_panic(expected = "invalid commit id")]
    fn revert_targets_are_object_ids_too() {
        let op = GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind: OperationKind::Revert {
                commits: vec!["main".into()],
            },
        };
        let _ = invocations(&op);
    }
}
