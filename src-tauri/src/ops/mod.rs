//! 每个 Git 操作对应的规范 argv。
//!
//! 这里是 operation 语义的唯一来源：`cli_explain` 展示给用户的命令与
//! `PlanExecutor` 真正执行的命令都从 [`invocations`] 取，因此不会各说各话。

use crate::models::{GitOperation, MergeStrategy, OperationKind};

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| item.to_string()).collect()
}

fn with_paths(mut head: Vec<String>, files: &[String]) -> Vec<String> {
    head.push("--".to_string());
    head.extend(files.iter().cloned());
    head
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

/// The exact argv sequence the executor runs for `op`, in order.
/// Each inner `Vec` is one `git` invocation without the leading `git` program.
pub fn invocations(op: &GitOperation) -> Vec<Vec<String>> {
    match &op.kind {
        OperationKind::Commit { files, message } => vec![
            with_paths(s(&["add"]), files),
            {
                let mut args = s(&["commit", "--only", "-m"]);
                args.push(message.clone());
                with_paths(args, files)
            },
        ],
        OperationKind::BranchCreate { name, start_point } => {
            vec![s(&["branch", name.as_str(), start_point.as_str()])]
        }
        OperationKind::BranchSwitch { branch } => vec![s(&["switch", branch.as_str()])],
        OperationKind::BranchDelete { branch, force } => {
            vec![s(&["branch", if *force { "-D" } else { "-d" }, branch.as_str()])]
        }
        OperationKind::Merge {
            source_branch,
            strategy,
            squash_message,
            ..
        } => match strategy {
            MergeStrategy::FfOnly => vec![s(&["merge", "--ff-only", source_branch.as_str()])],
            MergeStrategy::NoFf => {
                vec![s(&["merge", "--no-ff", "--no-edit", source_branch.as_str()])]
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
        OperationKind::Fetch { remote, prune } => {
            let mut args = s(&["fetch"]);
            if *prune {
                args.push("--prune".to_string());
            }
            args.push(remote.clone());
            vec![args]
        }
        OperationKind::Pull { remote } => vec![s(&["pull", "--no-rebase", remote.as_str()])],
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
    }
}

/// Borrow the i-th invocation's args as `&str`, the shape `GitAdapter::run` wants.
pub fn args_of(argv: &[Vec<String>], index: usize) -> Vec<&str> {
    argv[index].iter().map(String::as_str).collect()
}
