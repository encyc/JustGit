use crate::i18n::{msg, Message};
use crate::models::{
    CliCommandSpec, FlagExplanation, GitOperation, MergeStrategy, OperationExplanation,
    OperationKind, Reversibility,
};

fn format_display(args: &[String]) -> String {
    let quoted: Vec<String> = args
        .iter()
        .map(|a| {
            if a.contains(' ') || a.is_empty() {
                format!("\"{}\"", a.replace('"', "\\\""))
            } else {
                a.clone()
            }
        })
        .collect();
    format!("git {}", quoted.join(" "))
}

fn spec(args: Vec<String>, summary: Message, flags: Vec<FlagExplanation>) -> CliCommandSpec {
    let display = format_display(&args);
    CliCommandSpec {
        program: "git".to_string(),
        args,
        display,
        summary,
        flags,
    }
}

fn flag(f: &str, meaning: Message) -> FlagExplanation {
    FlagExplanation {
        flag: f.to_string(),
        meaning,
    }
}

pub fn explain_operation(op: &GitOperation) -> OperationExplanation {
    match &op.kind {
        OperationKind::Commit { files, message } => {
            let mut add_args = vec!["add".to_string(), "--".to_string()];
            add_args.extend(files.iter().cloned());
            let commit_args = vec!["commit".to_string(), "-m".to_string(), message.clone()];
            OperationExplanation {
                title: msg("cli.commit.title").param("count", files.len()),
                consequence: msg("cli.commit.consequence"),
                reversibility: Reversibility::Safe,
                commands: vec![
                    spec(
                        add_args,
                        msg("cli.commit.addSummary"),
                        vec![flag("--", msg("cli.commit.addFlagSep"))],
                    ),
                    spec(
                        commit_args,
                        msg("cli.commit.commitSummary"),
                        vec![flag("-m", msg("cli.commit.flagM"))],
                    ),
                ],
            }
        }
        OperationKind::BranchCreate { name, start_point } => {
            let args = vec!["branch".to_string(), name.clone(), start_point.clone()];
            OperationExplanation {
                title: msg("cli.branchCreate.title").param("name", name),
                consequence: msg("cli.branchCreate.consequence")
                    .param("startPoint", start_point)
                    .param("name", name),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.branchCreate.summary"), vec![])],
            }
        }
        OperationKind::BranchSwitch { branch } => {
            let args = vec!["switch".to_string(), branch.clone()];
            OperationExplanation {
                title: msg("cli.branchSwitch.title").param("branch", branch),
                consequence: msg("cli.branchSwitch.consequence").param("branch", branch),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.branchSwitch.summary"), vec![])],
            }
        }
        OperationKind::BranchDelete { branch, force } => {
            let delete_flag = if *force { "-D" } else { "-d" };
            let args = vec!["branch".to_string(), delete_flag.to_string(), branch.clone()];
            let rev = if *force {
                Reversibility::RecoverableViaReflog
            } else {
                Reversibility::Safe
            };
            OperationExplanation {
                title: msg("cli.branchDelete.title").param("branch", branch),
                consequence: if *force {
                    msg("cli.branchDelete.consequenceForce").param("branch", branch)
                } else {
                    msg("cli.branchDelete.consequenceSafe").param("branch", branch)
                },
                reversibility: rev,
                commands: vec![spec(
                    args,
                    msg("cli.branchDelete.summary"),
                    vec![flag(
                        delete_flag,
                        if *force {
                            msg("cli.branchDelete.flagForce")
                        } else {
                            msg("cli.branchDelete.flagSafe")
                        },
                    )],
                )],
            }
        }
        OperationKind::Merge {
            source_branch,
            target_branch,
            strategy,
            squash_message,
        } => match strategy {
            MergeStrategy::FfOnly => OperationExplanation {
                title: msg("cli.merge.ff.title")
                    .param("source", source_branch)
                    .param("target", target_branch),
                consequence: msg("cli.merge.ff.consequence")
                    .param("target", target_branch)
                    .param("source", source_branch),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    vec!["merge".to_string(), "--ff-only".to_string(), source_branch.clone()],
                    msg("cli.merge.ff.summary"),
                    vec![flag("--ff-only", msg("cli.merge.ff.flag"))],
                )],
            },
            MergeStrategy::NoFf => OperationExplanation {
                title: msg("cli.merge.noff.title")
                    .param("source", source_branch)
                    .param("target", target_branch),
                consequence: msg("cli.merge.noff.consequence")
                    .param("target", target_branch)
                    .param("source", source_branch),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    vec!["merge".to_string(), "--no-ff".to_string(), source_branch.clone()],
                    msg("cli.merge.noff.summary"),
                    vec![flag("--no-ff", msg("cli.merge.noff.flag"))],
                )],
            },
            MergeStrategy::Squash => {
                let commit_msg = squash_message
                    .clone()
                    .unwrap_or_else(|| format!("merge: squash {}", source_branch));
                OperationExplanation {
                    title: msg("cli.merge.squash.title")
                        .param("source", source_branch)
                        .param("target", target_branch),
                    consequence: msg("cli.merge.squash.consequence")
                        .param("source", source_branch)
                        .param("target", target_branch),
                    reversibility: Reversibility::Safe,
                    commands: vec![
                        spec(
                            vec!["merge".to_string(), "--squash".to_string(), source_branch.clone()],
                            msg("cli.merge.squash.mergeSummary"),
                            vec![flag("--squash", msg("cli.merge.squash.flag"))],
                        ),
                        spec(
                            vec!["commit".to_string(), "-m".to_string(), commit_msg],
                            msg("cli.merge.squash.commitSummary"),
                            vec![flag("-m", msg("cli.commit.flagM"))],
                        ),
                    ],
                }
            }
        },
        OperationKind::WorktreeAdd {
            path,
            branch,
            create_branch,
            start_point,
        } => {
            let path_str = path.to_string_lossy().to_string();
            let mut args = vec!["worktree".to_string(), "add".to_string()];
            let mut flags = Vec::new();
            if *create_branch {
                args.push("-b".to_string());
                args.push(branch.clone());
                args.push(path_str);
                if let Some(sp) = start_point {
                    args.push(sp.clone());
                }
                flags.push(flag("-b", msg("cli.worktreeAdd.flagNewBranch")));
            } else {
                args.push(path_str);
                args.push(branch.clone());
            }
            OperationExplanation {
                title: msg("cli.worktreeAdd.title").param("branch", branch),
                consequence: msg("cli.worktreeAdd.consequence")
                    .param("path", path.display())
                    .param("branch", branch),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.worktreeAdd.summary"), flags)],
            }
        }
        OperationKind::WorktreeRemove { path, force } => {
            let mut args = vec!["worktree".to_string(), "remove".to_string()];
            let mut flags = Vec::new();
            if *force {
                args.push("--force".to_string());
                flags.push(flag("--force", msg("cli.worktreeRemove.flagForce")));
            }
            args.push(path.to_string_lossy().to_string());
            OperationExplanation {
                title: msg("cli.worktreeRemove.title").param("path", path.display()),
                consequence: msg("cli.worktreeRemove.consequence").param("path", path.display()),
                reversibility: Reversibility::Destructive,
                commands: vec![spec(args, msg("cli.worktreeRemove.summary"), flags)],
            }
        }
        OperationKind::Fetch { remote, prune } => {
            let mut args = vec!["fetch".to_string()];
            let mut flags = Vec::new();
            if *prune {
                args.push("--prune".to_string());
                flags.push(flag("--prune", msg("cli.fetch.flagPrune")));
            }
            args.push(remote.clone());
            OperationExplanation {
                title: msg("cli.fetch.title").param("remote", remote),
                consequence: msg("cli.fetch.consequence").param("remote", remote),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.fetch.summary"), flags)],
            }
        }
        OperationKind::Pull { remote } => {
            let args = vec![
                "pull".to_string(),
                "--no-rebase".to_string(),
                remote.clone(),
            ];
            OperationExplanation {
                title: msg("cli.pull.title").param("remote", remote),
                consequence: msg("cli.pull.consequence").param("remote", remote),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    args,
                    msg("cli.pull.summary"),
                    vec![flag("--no-rebase", msg("cli.pull.flagNoRebase"))],
                )],
            }
        }
        OperationKind::Push {
            remote,
            branch,
            set_upstream,
        } => {
            let mut args = vec!["push".to_string()];
            let mut flags = Vec::new();
            if *set_upstream {
                args.push("--set-upstream".to_string());
                flags.push(flag("--set-upstream", msg("cli.push.flagUpstream")));
            }
            args.push(remote.clone());
            args.push(branch.clone());
            OperationExplanation {
                title: msg("cli.push.title")
                    .param("remote", remote)
                    .param("branch", branch),
                consequence: msg("cli.push.consequence")
                    .param("remote", remote)
                    .param("branch", branch),
                reversibility: Reversibility::RecoverableViaReflog,
                commands: vec![spec(args, msg("cli.push.summary"), flags)],
            }
        }
        OperationKind::StashPush {
            message,
            include_untracked,
            files,
        } => {
            let mut args = vec!["stash".to_string(), "push".to_string()];
            let mut flags = Vec::new();
            if *include_untracked {
                args.push("--include-untracked".to_string());
                flags.push(flag("-u", msg("cli.stashPush.flagUntracked")));
            }
            if let Some(msg_text) = message.as_ref().filter(|m| !m.trim().is_empty()) {
                args.push("-m".to_string());
                args.push(msg_text.clone());
                flags.push(flag("-m", msg("cli.commit.flagM")));
            }
            if !files.is_empty() {
                args.push("--".to_string());
                args.extend(files.iter().cloned());
            }
            OperationExplanation {
                title: msg("cli.stashPush.title"),
                consequence: msg("cli.stashPush.consequence"),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.stashPush.summary"), flags)],
            }
        }
        OperationKind::StashApply { index } => {
            let refname = format!("stash@{{{}}}", index);
            OperationExplanation {
                title: msg("cli.stashApply.title").param("index", index),
                consequence: msg("cli.stashApply.consequence").param("index", index),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    vec!["stash".to_string(), "apply".to_string(), refname],
                    msg("cli.stashApply.summary"),
                    vec![],
                )],
            }
        }
        OperationKind::StashPop { index } => {
            let refname = format!("stash@{{{}}}", index);
            OperationExplanation {
                title: msg("cli.stashPop.title").param("index", index),
                consequence: msg("cli.stashPop.consequence").param("index", index),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    vec!["stash".to_string(), "pop".to_string(), refname],
                    msg("cli.stashPop.summary"),
                    vec![],
                )],
            }
        }
        OperationKind::Stage { files } => {
            let mut args = vec!["add".to_string(), "--".to_string()];
            args.extend(files.iter().cloned());
            OperationExplanation {
                title: msg("cli.stage.title").param("count", files.len()),
                consequence: msg("cli.stage.consequence"),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.stage.summary"), vec![])],
            }
        }
        OperationKind::Unstage { files } => {
            let mut args = vec!["reset".to_string(), "--".to_string()];
            args.extend(files.iter().cloned());
            OperationExplanation {
                title: msg("cli.unstage.title").param("count", files.len()),
                consequence: msg("cli.unstage.consequence"),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, msg("cli.unstage.summary"), vec![])],
            }
        }
        OperationKind::Discard { files } => {
            let mut args = vec![
                "restore".to_string(),
                "--source=HEAD".to_string(),
                "--staged".to_string(),
                "--worktree".to_string(),
                "--".to_string(),
            ];
            args.extend(files.iter().cloned());
            OperationExplanation {
                title: msg("cli.discard.title").param("count", files.len()),
                consequence: msg("cli.discard.consequence"),
                reversibility: Reversibility::Destructive,
                commands: vec![spec(
                    args,
                    msg("cli.discard.summary"),
                    vec![flag("--worktree", msg("cli.discard.flagWorktree"))],
                )],
            }
        }
        OperationKind::StashDrop { index } => {
            let refname = format!("stash@{{{}}}", index);
            OperationExplanation {
                title: msg("cli.stashDrop.title").param("index", index),
                consequence: msg("cli.stashDrop.consequence").param("index", index),
                reversibility: Reversibility::Destructive,
                commands: vec![spec(
                    vec!["stash".to_string(), "drop".to_string(), refname],
                    msg("cli.stashDrop.summary"),
                    vec![],
                )],
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{GitOperation, MergeStrategy, OperationKind, Reversibility};
    use std::path::PathBuf;

    #[test]
    fn explain_merge_no_ff_includes_flag_explanation_and_exact_args() {
        let op = GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind: OperationKind::Merge {
                source_branch: "feat/a".into(),
                target_branch: "main".into(),
                strategy: MergeStrategy::NoFf,
                squash_message: None,
            },
        };
        let exp = explain_operation(&op);
        assert_eq!(exp.commands.len(), 1);
        assert_eq!(exp.commands[0].args, vec!["merge", "--no-ff", "feat/a"]);
        assert!(exp.commands[0]
            .flags
            .iter()
            .any(|f| f.flag == "--no-ff" && f.meaning.code == "cli.merge.noff.flag"));
        assert_eq!(exp.title.code, "cli.merge.noff.title");
        assert_eq!(exp.title.params["source"], "feat/a");
    }

    #[test]
    fn explain_merge_squash_emits_two_commands_merge_and_commit() {
        let op = GitOperation {
            id: "2".into(),
            worktree_path: PathBuf::from("/repo"),
            kind: OperationKind::Merge {
                source_branch: "feat/a".into(),
                target_branch: "main".into(),
                strategy: MergeStrategy::Squash,
                squash_message: Some("feat: squash a".into()),
            },
        };
        let exp = explain_operation(&op);
        assert_eq!(exp.commands.len(), 2);
        assert_eq!(exp.commands[0].args, vec!["merge", "--squash", "feat/a"]);
        assert_eq!(exp.commands[1].args, vec!["commit", "-m", "feat: squash a"]);
    }

    #[test]
    fn explain_worktree_remove_marks_destructive() {
        let op = GitOperation {
            id: "3".into(),
            worktree_path: PathBuf::from("/repo"),
            kind: OperationKind::WorktreeRemove {
                path: PathBuf::from("/repo-wt"),
                force: false,
            },
        };
        let exp = explain_operation(&op);
        assert_eq!(exp.reversibility, Reversibility::Destructive);
    }
}
