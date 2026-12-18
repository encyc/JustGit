use crate::i18n::{msg, Message};
use crate::models::{
    CliCommandSpec, FlagExplanation, GitOperation, MergeStrategy, OperationExplanation,
    OperationKind, PullMode, RebaseStep, ResetMode, Reversibility,
};
use crate::ops::{amend_message, invocations};

/// The argv on one line. An argument with whitespace in it is quoted, and
/// line breaks inside it show as `\n`, so a multi-line commit message keeps
/// the command it belongs to on a single line.
fn format_display(args: &[String]) -> String {
    let quoted: Vec<String> = args
        .iter()
        .map(|a| {
            if a.chars().any(char::is_whitespace) || a.is_empty() {
                // Backslashes stay as written: a Windows path should read the
                // way the user typed it.
                let escaped = a
                    .replace('"', "\\\"")
                    .replace('\n', "\\n")
                    .replace('\r', "\\r")
                    .replace('\t', "\\t");
                format!("\"{escaped}\"")
            } else {
                a.clone()
            }
        })
        .collect();
    format!("git {}", quoted.join(" "))
}

fn spec(args: &[String], summary: Message, flags: Vec<FlagExplanation>) -> CliCommandSpec {
    let display = format_display(args);
    CliCommandSpec {
        program: "git".to_string(),
        args: args.to_vec(),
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

/// Narrates an operation. The argv shown here is the same argv the executor
/// runs: both read [`crate::ops::invocations`].
pub fn explain_operation(op: &GitOperation) -> OperationExplanation {
    let argv = invocations(op);
    match &op.kind {
        OperationKind::Commit {
            files,
            amend,
            allow_empty,
            sign,
            ..
        } => {
            if *amend {
                let mut commands = Vec::new();
                if !files.is_empty() {
                    commands.push(spec(
                        &argv[0],
                        msg("cli.commit.addSummary"),
                        vec![flag("--", msg("cli.commit.addFlagSep"))],
                    ));
                }
                let amend_cmd = if files.is_empty() { &argv[0] } else { &argv[1] };
                let mut amend_flags = vec![flag("--amend", msg("cli.commit.flagAmend"))];
                if *sign {
                    amend_flags.push(flag("-S", msg("cli.commit.flagSign")));
                }
                amend_flags.push(flag("-m", msg("cli.commit.flagM")));
                commands.push(spec(amend_cmd, msg("cli.commit.amendSummary"), amend_flags));
                OperationExplanation {
                    title: if files.is_empty() {
                        msg("cli.commit.amendRewordTitle")
                    } else {
                        msg("cli.commit.amendTitle").param("count", files.len())
                    },
                    consequence: msg("cli.commit.amendConsequence"),
                    reversibility: Reversibility::RecoverableViaReflog,
                    commands,
                }
            } else {
                // An empty commit carries no paths: a single command.
                let offset = if *allow_empty && files.is_empty() {
                    0
                } else {
                    1
                };
                let mut commit_flags = Vec::new();
                if *sign {
                    commit_flags.push(flag("-S", msg("cli.commit.flagSign")));
                }
                if offset == 0 {
                    commit_flags.push(flag("--allow-empty", msg("cli.commit.flagAllowEmpty")));
                }
                commit_flags.push(flag("-m", msg("cli.commit.flagM")));
                let mut commands = Vec::new();
                if offset == 1 {
                    commands.push(spec(
                        &argv[0],
                        msg("cli.commit.addSummary"),
                        vec![flag("--", msg("cli.commit.addFlagSep"))],
                    ));
                }
                commands.push(spec(
                    &argv[offset],
                    msg("cli.commit.commitSummary"),
                    commit_flags,
                ));
                OperationExplanation {
                    title: msg("cli.commit.title").param("count", files.len()),
                    consequence: msg("cli.commit.consequence"),
                    reversibility: Reversibility::Safe,
                    commands,
                }
            }
        }
        OperationKind::BranchCreate { name, start_point } => OperationExplanation {
            title: msg("cli.branchCreate.title").param("name", name),
            consequence: msg("cli.branchCreate.consequence")
                .param("startPoint", start_point)
                .param("name", name),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.branchCreate.summary"), vec![])],
        },
        OperationKind::BranchSwitch { branch } => OperationExplanation {
            title: msg("cli.branchSwitch.title").param("branch", branch),
            consequence: msg("cli.branchSwitch.consequence").param("branch", branch),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.branchSwitch.summary"), vec![])],
        },
        OperationKind::BranchDelete { branch, force } => {
            let delete_flag = if *force { "-D" } else { "-d" };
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
                    &argv[0],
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
        OperationKind::BranchRename { from, to } => OperationExplanation {
            title: msg("cli.branchRename.title").param("from", from),
            consequence: msg("cli.branchRename.consequence")
                .param("from", from)
                .param("to", to),
            reversibility: Reversibility::Safe,
            commands: vec![spec(
                &argv[0],
                msg("cli.branchRename.summary"),
                vec![flag("-m", msg("cli.branchRename.flagM"))],
            )],
        },
        OperationKind::RemoteBranchDelete { remote, branch } => OperationExplanation {
            title: msg("cli.remoteBranchDelete.title")
                .param("remote", remote)
                .param("branch", branch),
            consequence: msg("cli.remoteBranchDelete.consequence")
                .param("remote", remote)
                .param("branch", branch),
            reversibility: Reversibility::Destructive,
            commands: vec![spec(
                &argv[0],
                msg("cli.remoteBranchDelete.summary"),
                vec![flag("--delete", msg("cli.remoteBranchDelete.flagDelete"))],
            )],
        },
        OperationKind::Merge {
            source_branch,
            target_branch,
            strategy,
            ..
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
                    &argv[0],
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
                    &argv[0],
                    msg("cli.merge.noff.summary"),
                    vec![flag("--no-ff", msg("cli.merge.noff.flag"))],
                )],
            },
            MergeStrategy::Squash => OperationExplanation {
                title: msg("cli.merge.squash.title")
                    .param("source", source_branch)
                    .param("target", target_branch),
                consequence: msg("cli.merge.squash.consequence")
                    .param("source", source_branch)
                    .param("target", target_branch),
                reversibility: Reversibility::Safe,
                commands: vec![
                    spec(
                        &argv[0],
                        msg("cli.merge.squash.mergeSummary"),
                        vec![flag("--squash", msg("cli.merge.squash.flag"))],
                    ),
                    spec(
                        &argv[1],
                        msg("cli.merge.squash.commitSummary"),
                        vec![flag("-m", msg("cli.commit.flagM"))],
                    ),
                ],
            },
        },
        OperationKind::WorktreeAdd {
            path,
            branch,
            create_branch,
            ..
        } => {
            let mut flags = Vec::new();
            if *create_branch {
                flags.push(flag("-b", msg("cli.worktreeAdd.flagNewBranch")));
            }
            OperationExplanation {
                title: msg("cli.worktreeAdd.title").param("branch", branch),
                consequence: msg("cli.worktreeAdd.consequence")
                    .param("path", path.display())
                    .param("branch", branch),
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.worktreeAdd.summary"), flags)],
            }
        }
        OperationKind::WorktreeRemove { path, force } => {
            let mut flags = Vec::new();
            if *force {
                flags.push(flag("--force", msg("cli.worktreeRemove.flagForce")));
            }
            OperationExplanation {
                title: msg("cli.worktreeRemove.title").param("path", path.display()),
                consequence: msg("cli.worktreeRemove.consequence").param("path", path.display()),
                reversibility: Reversibility::Destructive,
                commands: vec![spec(&argv[0], msg("cli.worktreeRemove.summary"), flags)],
            }
        }
        OperationKind::Fetch {
            remote,
            prune,
            tags,
        } => {
            let mut flags = Vec::new();
            if remote.is_none() {
                flags.push(flag("--all", msg("cli.fetch.flagAll")));
            }
            if *prune {
                flags.push(flag("--prune", msg("cli.fetch.flagPrune")));
            }
            if *tags {
                flags.push(flag("--tags", msg("cli.fetch.flagTags")));
            }
            let (title, consequence) = match remote {
                Some(r) => (
                    msg("cli.fetch.title").param("remote", r.clone()),
                    msg("cli.fetch.consequence").param("remote", r),
                ),
                None => (msg("cli.fetchAll.title"), msg("cli.fetchAll.consequence")),
            };
            OperationExplanation {
                title,
                consequence,
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.fetch.summary"), flags)],
            }
        }
        OperationKind::Pull { remote, mode } => {
            let (flags, consequence) = match mode {
                PullMode::FfOnly => (
                    vec![
                        flag("--no-rebase", msg("cli.pull.flagNoRebase")),
                        flag("--ff-only", msg("cli.pull.flagFfOnly")),
                    ],
                    msg("cli.pull.consequenceFfOnly").param("remote", remote),
                ),
                PullMode::Rebase => (
                    vec![flag("--rebase", msg("cli.pull.flagRebase"))],
                    msg("cli.pull.consequenceRebase").param("remote", remote),
                ),
                PullMode::Merge => (
                    vec![flag("--no-rebase", msg("cli.pull.flagNoRebase"))],
                    msg("cli.pull.consequence").param("remote", remote),
                ),
            };
            OperationExplanation {
                title: msg("cli.pull.title").param("remote", remote),
                consequence,
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.pull.summary"), flags)],
            }
        }
        OperationKind::TagCreate {
            name,
            target,
            message,
        } => {
            let annotated = message
                .as_deref()
                .map(str::trim)
                .filter(|m| !m.is_empty())
                .is_some();
            let mut flags = Vec::new();
            if annotated {
                flags.push(flag("-a", msg("cli.tagCreate.flagAnnotated")));
                flags.push(flag("-m", msg("cli.commit.flagM")));
            }
            OperationExplanation {
                title: msg("cli.tagCreate.title").param("name", name),
                consequence: if annotated {
                    msg("cli.tagCreate.consequenceAnnotated")
                        .param("name", name)
                        .param("target", target)
                } else {
                    msg("cli.tagCreate.consequenceLightweight")
                        .param("name", name)
                        .param("target", target)
                },
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.tagCreate.summary"), flags)],
            }
        }
        OperationKind::TagDelete { name } => OperationExplanation {
            title: msg("cli.tagDelete.title").param("name", name),
            consequence: msg("cli.tagDelete.consequence").param("name", name),
            reversibility: Reversibility::Destructive,
            commands: vec![spec(
                &argv[0],
                msg("cli.tagDelete.summary"),
                vec![flag("-d", msg("cli.tagDelete.flagDelete"))],
            )],
        },
        OperationKind::TagPush { remote, tag } => OperationExplanation {
            title: msg("cli.tagPush.title")
                .param("remote", remote)
                .param("tag", tag),
            consequence: msg("cli.tagPush.consequence")
                .param("remote", remote)
                .param("tag", tag),
            reversibility: Reversibility::Safe,
            commands: vec![spec(
                &argv[0],
                msg("cli.tagPush.summary"),
                vec![flag(
                    "refs/tags/…:refs/tags/…",
                    msg("cli.tagPush.flagRefspec"),
                )],
            )],
        },
        OperationKind::Push {
            remote,
            branch,
            set_upstream,
        } => {
            let mut flags = Vec::new();
            if *set_upstream {
                flags.push(flag("--set-upstream", msg("cli.push.flagUpstream")));
            }
            OperationExplanation {
                title: msg("cli.push.title")
                    .param("remote", remote)
                    .param("branch", branch),
                consequence: msg("cli.push.consequence")
                    .param("remote", remote)
                    .param("branch", branch),
                reversibility: Reversibility::RecoverableViaReflog,
                commands: vec![spec(&argv[0], msg("cli.push.summary"), flags)],
            }
        }
        OperationKind::StashPush {
            include_untracked,
            message,
            ..
        } => {
            let mut flags = Vec::new();
            if *include_untracked {
                flags.push(flag("-u", msg("cli.stashPush.flagUntracked")));
            }
            if message
                .as_deref()
                .map(str::trim)
                .is_some_and(|m| !m.is_empty())
            {
                flags.push(flag("-m", msg("cli.commit.flagM")));
            }
            OperationExplanation {
                title: msg("cli.stashPush.title"),
                consequence: msg("cli.stashPush.consequence"),
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.stashPush.summary"), flags)],
            }
        }
        OperationKind::StashApply { index } => OperationExplanation {
            title: msg("cli.stashApply.title").param("index", index),
            consequence: msg("cli.stashApply.consequence").param("index", index),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.stashApply.summary"), vec![])],
        },
        OperationKind::StashPop { index } => OperationExplanation {
            title: msg("cli.stashPop.title").param("index", index),
            consequence: msg("cli.stashPop.consequence").param("index", index),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.stashPop.summary"), vec![])],
        },
        OperationKind::Stage { files } => OperationExplanation {
            title: msg("cli.stage.title").param("count", files.len()),
            consequence: msg("cli.stage.consequence"),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.stage.summary"), vec![])],
        },
        OperationKind::Unstage { files } => OperationExplanation {
            title: msg("cli.unstage.title").param("count", files.len()),
            consequence: msg("cli.unstage.consequence"),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.unstage.summary"), vec![])],
        },
        OperationKind::Discard { files } => OperationExplanation {
            title: msg("cli.discard.title").param("count", files.len()),
            consequence: msg("cli.discard.consequence"),
            reversibility: Reversibility::Destructive,
            commands: vec![spec(
                &argv[0],
                msg("cli.discard.summary"),
                vec![flag("--worktree", msg("cli.discard.flagWorktree"))],
            )],
        },
        OperationKind::StashDrop { index } => OperationExplanation {
            title: msg("cli.stashDrop.title").param("index", index),
            consequence: msg("cli.stashDrop.consequence").param("index", index),
            reversibility: Reversibility::Destructive,
            commands: vec![spec(&argv[0], msg("cli.stashDrop.summary"), vec![])],
        },
        OperationKind::CherryPick {
            commits,
            target_branch,
            mainline_parent,
            no_commit,
            message,
            keep_empty,
        } => {
            let mut flags = Vec::new();
            if *no_commit {
                flags.push(flag("--no-commit", msg("cli.cherryPick.flagNoCommit")));
            }
            if *keep_empty && !*no_commit {
                flags.push(flag("--allow-empty", msg("cli.cherryPick.flagAllowEmpty")));
            }
            if let Some(n) = mainline_parent {
                flags.push(flag(&format!("-m {n}"), msg("cli.cherryPick.flagMainline")));
            }
            let mut commands = Vec::new();
            if *no_commit {
                // one invocation per commit: explain the flag once, on the first
                for (i, args) in argv.iter().enumerate() {
                    commands.push(spec(
                        args,
                        msg("cli.cherryPick.summary"),
                        if i == 0 { flags.clone() } else { vec![] },
                    ));
                }
            } else {
                commands.push(spec(&argv[0], msg("cli.cherryPick.summary"), flags.clone()));
            }
            if amend_message(*no_commit, message.as_deref()).is_some() {
                commands.push(spec(
                    argv.last().expect("amend invocation"),
                    msg("cli.cherryPick.amendSummary"),
                    vec![
                        flag("--amend", msg("cli.cherryPick.flagAmend")),
                        flag("-m", msg("cli.commit.flagM")),
                    ],
                ));
            }
            OperationExplanation {
                title: msg("cli.cherryPick.title")
                    .param("count", commits.len())
                    .param("target", target_branch),
                consequence: if *no_commit {
                    msg("cli.cherryPick.consequenceNoCommit").param("target", target_branch)
                } else {
                    msg("cli.cherryPick.consequence").param("target", target_branch)
                },
                reversibility: Reversibility::Safe,
                commands,
            }
        }
        OperationKind::Revert { commits } => OperationExplanation {
            title: msg("cli.revert.title").param("count", commits.len()),
            consequence: msg("cli.revert.consequence").param("count", commits.len()),
            reversibility: Reversibility::Safe,
            commands: vec![spec(
                &argv[0],
                msg("cli.revert.summary"),
                vec![flag("--no-edit", msg("cli.revert.flagNoEdit"))],
            )],
        },
        OperationKind::Reset { target, mode } => OperationExplanation {
            title: msg("cli.reset.title")
                .param("mode", mode_text(*mode))
                .param("target", target),
            consequence: match mode {
                ResetMode::Soft => msg("cli.reset.consequenceSoft"),
                ResetMode::Mixed => msg("cli.reset.consequenceMixed"),
                ResetMode::Hard => msg("cli.reset.consequenceHard"),
            },
            reversibility: Reversibility::RecoverableViaReflog,
            commands: vec![spec(
                &argv[0],
                msg("cli.reset.summary"),
                vec![flag(
                    mode.flag(),
                    msg(match mode {
                        ResetMode::Soft => "cli.reset.flagSoft",
                        ResetMode::Mixed => "cli.reset.flagMixed",
                        ResetMode::Hard => "cli.reset.flagHard",
                    }),
                )],
            )],
        },
        OperationKind::Rebase { upstream } => OperationExplanation {
            title: msg("cli.rebase.title").param("branch", upstream),
            consequence: msg("cli.rebase.consequence").param("upstream", upstream),
            reversibility: Reversibility::RecoverableViaReflog,
            commands: vec![spec(
                &argv[0],
                msg("cli.rebase.summary"),
                vec![flag("--empty=drop", msg("cli.rebase.flagEmpty"))],
            )],
        },
        OperationKind::SetUpstream { branch, upstream } => {
            let (title, consequence, flags) = match upstream {
                Some(u) => (
                    msg("cli.setUpstream.title")
                        .param("branch", branch)
                        .param("upstream", u),
                    msg("cli.setUpstream.consequence")
                        .param("branch", branch)
                        .param("upstream", u),
                    vec![flag("-u", msg("cli.setUpstream.flagU"))],
                ),
                None => (
                    msg("cli.setUpstream.unsetTitle").param("branch", branch),
                    msg("cli.setUpstream.unsetConsequence").param("branch", branch),
                    vec![flag("--unset-upstream", msg("cli.setUpstream.flagUnset"))],
                ),
            };
            OperationExplanation {
                title,
                consequence,
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.setUpstream.summary"), flags)],
            }
        }
        OperationKind::WorktreePrune => OperationExplanation {
            title: msg("cli.worktreePrune.title"),
            consequence: msg("cli.worktreePrune.consequence"),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.worktreePrune.summary"), vec![])],
        },
        OperationKind::StashBranch { name, index } => OperationExplanation {
            title: msg("cli.stashBranch.title")
                .param("name", name)
                .param("index", index),
            consequence: msg("cli.stashBranch.consequence")
                .param("name", name)
                .param("index", index),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.stashBranch.summary"), vec![])],
        },
        OperationKind::StashClear => OperationExplanation {
            title: msg("cli.stashClear.title"),
            consequence: msg("cli.stashClear.consequence"),
            reversibility: Reversibility::Destructive,
            commands: vec![spec(&argv[0], msg("cli.stashClear.summary"), vec![])],
        },
        OperationKind::ConfigSet { key, value } => {
            let (title, consequence, flags) = match value {
                Some(v) => (
                    msg("cli.configSet.title")
                        .param("key", key)
                        .param("value", v),
                    msg("cli.configSet.consequence")
                        .param("key", key)
                        .param("value", v),
                    vec![],
                ),
                None => (
                    msg("cli.configSet.unsetTitle").param("key", key),
                    msg("cli.configSet.unsetConsequence").param("key", key),
                    vec![flag("--unset", msg("cli.configSet.flagUnset"))],
                ),
            };
            OperationExplanation {
                title,
                consequence,
                reversibility: Reversibility::Safe,
                commands: vec![spec(&argv[0], msg("cli.configSet.summary"), flags)],
            }
        }
        OperationKind::RebaseInteractive { upstream, steps } => {
            let kept = steps
                .iter()
                .filter(|st| !matches!(st, RebaseStep::Drop { .. }))
                .count();
            let dropped = steps.len() - kept;
            let mut commands = vec![spec(
                &argv[0],
                msg("cli.rebaseI.resetSummary"),
                vec![flag("--hard", msg("cli.reset.flagHard"))],
            )];
            let argv: &[Vec<String>] = &argv;
            let mut ai = 1usize;
            for step in steps {
                match step {
                    RebaseStep::Drop { .. } => {}
                    RebaseStep::Pick { .. }
                    | RebaseStep::Squash { .. }
                    | RebaseStep::Fixup { .. }
                    | RebaseStep::Reword { .. } => {
                        commands.push(spec(&argv[ai], msg("cli.rebaseI.pickSummary"), vec![]));
                        ai += 1;
                    }
                }
                match step {
                    RebaseStep::Squash { .. } | RebaseStep::Fixup { .. } => {
                        // --no-commit pick, then the marker cleanup.
                        commands.push(spec(&argv[ai], msg("cli.rebaseI.quitSummary"), vec![]));
                        ai += 1;
                    }
                    _ => {}
                }
                match step {
                    RebaseStep::Reword { .. } => {
                        commands.push(spec(
                            &argv[ai],
                            msg("cli.rebaseI.rewordSummary"),
                            vec![flag("--amend", msg("cli.cherryPick.flagAmend"))],
                        ));
                        ai += 1;
                    }
                    RebaseStep::Squash { .. } => {
                        commands.push(spec(
                            &argv[ai],
                            msg("cli.rebaseI.squashSummary"),
                            vec![flag("--amend", msg("cli.cherryPick.flagAmend"))],
                        ));
                        ai += 1;
                    }
                    RebaseStep::Fixup { .. } => {
                        commands.push(spec(
                            &argv[ai],
                            msg("cli.rebaseI.fixupSummary"),
                            vec![flag("--no-edit", msg("cli.rebaseI.flagNoEdit"))],
                        ));
                        ai += 1;
                    }
                    _ => {}
                }
            }
            OperationExplanation {
                title: msg("cli.rebaseI.title")
                    .param("count", kept)
                    .param("upstream", upstream),
                consequence: if dropped > 0 {
                    msg("cli.rebaseI.consequenceDrop")
                        .param("upstream", upstream)
                        .param("dropped", dropped)
                } else {
                    msg("cli.rebaseI.consequence").param("upstream", upstream)
                },
                reversibility: Reversibility::RecoverableViaReflog,
                commands,
            }
        }
        OperationKind::PatchApply { files } => OperationExplanation {
            title: msg("cli.patchApply.title").param("count", files.len()),
            consequence: msg("cli.patchApply.consequence"),
            reversibility: Reversibility::Safe,
            commands: vec![spec(
                &argv[0],
                msg("cli.patchApply.summary"),
                vec![flag("-3", msg("cli.patchApply.flag3way"))],
            )],
        },
        OperationKind::RemoteAdd { name, url } => OperationExplanation {
            title: msg("cli.remoteAdd.title")
                .param("name", name)
                .param("url", url),
            consequence: msg("cli.remoteAdd.consequence")
                .param("name", name)
                .param("url", url),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.remoteAdd.summary"), vec![])],
        },
        OperationKind::RemoteSetUrl { name, url } => OperationExplanation {
            title: msg("cli.remoteSetUrl.title")
                .param("name", name)
                .param("url", url),
            consequence: msg("cli.remoteSetUrl.consequence")
                .param("name", name)
                .param("url", url),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.remoteSetUrl.summary"), vec![])],
        },
        OperationKind::RemoteRename { from, to } => OperationExplanation {
            title: msg("cli.remoteRename.title")
                .param("from", from)
                .param("to", to),
            consequence: msg("cli.remoteRename.consequence")
                .param("from", from)
                .param("to", to),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.remoteRename.summary"), vec![])],
        },
        OperationKind::RemoteDelete { name } => OperationExplanation {
            title: msg("cli.remoteDelete.title").param("name", name),
            consequence: msg("cli.remoteDelete.consequence").param("name", name),
            reversibility: Reversibility::Destructive,
            commands: vec![spec(&argv[0], msg("cli.remoteDelete.summary"), vec![])],
        },
        OperationKind::CheckoutCommit { hash } => OperationExplanation {
            title: msg("cli.checkoutCommit.title")
                .param("hash", hash.chars().take(7).collect::<String>()),
            consequence: msg("cli.checkoutCommit.consequence")
                .param("hash", hash.chars().take(7).collect::<String>()),
            reversibility: Reversibility::Safe,
            commands: vec![spec(
                &argv[0],
                msg("cli.checkoutCommit.summary"),
                vec![flag("--detach", msg("cli.checkoutCommit.flagDetach"))],
            )],
        },
        OperationKind::WorktreeLock { path, locked } => {
            let (title, consequence, summary, flag_name) = if *locked {
                (
                    msg("cli.worktreeLock.title").param("path", path.display()),
                    msg("cli.worktreeLock.consequence").param("path", path.display()),
                    msg("cli.worktreeLock.summary"),
                    "lock",
                )
            } else {
                (
                    msg("cli.worktreeUnlock.title").param("path", path.display()),
                    msg("cli.worktreeUnlock.consequence").param("path", path.display()),
                    msg("cli.worktreeUnlock.summary"),
                    "unlock",
                )
            };
            OperationExplanation {
                title,
                consequence,
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    &argv[0],
                    summary,
                    vec![flag(
                        flag_name,
                        msg(if *locked {
                            "cli.worktreeLock.flag"
                        } else {
                            "cli.worktreeUnlock.flag"
                        }),
                    )],
                )],
            }
        }
        OperationKind::WorktreeMove { from, to } => OperationExplanation {
            title: msg("cli.worktreeMove.title")
                .param("from", from.display())
                .param("to", to.display()),
            consequence: msg("cli.worktreeMove.consequence")
                .param("from", from.display())
                .param("to", to.display()),
            reversibility: Reversibility::Safe,
            commands: vec![spec(&argv[0], msg("cli.worktreeMove.summary"), vec![])],
        },
    }
}

/// Lowercase mode word for the reset titles and logs.
fn mode_text(mode: ResetMode) -> &'static str {
    match mode {
        ResetMode::Soft => "soft",
        ResetMode::Mixed => "mixed",
        ResetMode::Hard => "hard",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{GitOperation, MergeStrategy, OperationKind, Reversibility};
    use std::path::PathBuf;

    fn op(kind: OperationKind) -> GitOperation {
        GitOperation {
            id: "1".into(),
            worktree_path: PathBuf::from("/repo"),
            kind,
        }
    }

    #[test]
    fn explain_merge_no_ff_includes_flag_explanation_and_exact_args() {
        let exp = explain_operation(&op(OperationKind::Merge {
            source_branch: "feat/a".into(),
            target_branch: "main".into(),
            strategy: MergeStrategy::NoFf,
            squash_message: None,
        }));
        assert_eq!(exp.commands.len(), 1);
        assert_eq!(
            exp.commands[0].args,
            vec!["merge", "--no-ff", "--no-edit", "feat/a"]
        );
        assert!(exp.commands[0]
            .flags
            .iter()
            .any(|f| f.flag == "--no-ff" && f.meaning.code == "cli.merge.noff.flag"));
        assert_eq!(exp.title.code, "cli.merge.noff.title");
        assert_eq!(exp.title.params["source"], "feat/a");
    }

    #[test]
    fn explain_merge_squash_emits_two_commands_merge_and_commit() {
        let exp = explain_operation(&op(OperationKind::Merge {
            source_branch: "feat/a".into(),
            target_branch: "main".into(),
            strategy: MergeStrategy::Squash,
            squash_message: Some("feat: squash a".into()),
        }));
        assert_eq!(exp.commands.len(), 2);
        assert_eq!(exp.commands[0].args, vec!["merge", "--squash", "feat/a"]);
        assert_eq!(exp.commands[1].args, vec!["commit", "-m", "feat: squash a"]);
    }

    #[test]
    fn explain_worktree_remove_marks_destructive() {
        let exp = explain_operation(&op(OperationKind::WorktreeRemove {
            path: PathBuf::from("/repo-wt"),
            force: false,
        }));
        assert_eq!(exp.reversibility, Reversibility::Destructive);
    }

    #[test]
    fn a_multiline_commit_message_stays_on_one_line_in_the_display() {
        let exp = explain_operation(&op(OperationKind::Commit {
            files: vec!["a.ts".into()],
            message: "feat: x\n\nbody\tline".into(),
            amend: false,
            allow_empty: false,
            sign: false,
        }));

        // the shown command keeps its line, while the argv still carries the real message
        assert_eq!(
            exp.commands[1].display,
            "git commit --only -m \"feat: x\\n\\nbody\\tline\" -- a.ts"
        );
        assert_eq!(exp.commands[1].args[3], "feat: x\n\nbody\tline");
        // an argument without whitespace is shown as is
        assert_eq!(exp.commands[0].display, "git add -- a.ts");
    }

    #[test]
    fn explain_cherry_pick_narrates_flags_and_the_trailing_amend() {
        let exp = explain_operation(&op(OperationKind::CherryPick {
            commits: vec!["aaa1111".into()],
            target_branch: "main".into(),
            mainline_parent: Some(2),
            no_commit: false,
            message: Some("feat: reworded".into()),
            keep_empty: true,
        }));
        assert_eq!(exp.title.code, "cli.cherryPick.title");
        assert_eq!(exp.title.params["target"], "main");
        assert_eq!(exp.commands.len(), 2);
        let flag_codes: Vec<&str> = exp.commands[0]
            .flags
            .iter()
            .map(|f| f.meaning.code.as_str())
            .collect();
        assert_eq!(
            flag_codes,
            vec![
                "cli.cherryPick.flagAllowEmpty",
                "cli.cherryPick.flagMainline"
            ]
        );
        assert_eq!(
            exp.commands[1].args,
            vec!["commit", "--amend", "-m", "feat: reworded"]
        );

        let staged = explain_operation(&op(OperationKind::CherryPick {
            commits: vec!["aaa1111".into(), "bbb2222".into()],
            target_branch: "main".into(),
            mainline_parent: None,
            no_commit: true,
            message: None,
            keep_empty: true,
        }));
        assert_eq!(staged.commands.len(), 2);
        assert_eq!(staged.commands[0].flags[0].flag, "--no-commit");
        assert!(staged.commands[1].flags.is_empty());
        assert_eq!(
            staged.consequence.code,
            "cli.cherryPick.consequenceNoCommit"
        );
    }

    /// Every operation kind's explanation shows exactly the argv the executor runs.
    #[test]
    fn explained_commands_are_the_executor_invocations() {
        let samples = vec![
            OperationKind::Commit {
                files: vec!["src/a.ts".into(), "src/b.ts".into()],
                message: "feat: x".into(),
                amend: false,
                allow_empty: false,
                sign: false,
            },
            OperationKind::Commit {
                files: vec!["src/a.ts".into()],
                message: "feat: amend x".into(),
                amend: true,
                allow_empty: false,
                sign: true,
            },
            OperationKind::Commit {
                files: vec![],
                message: "feat: reword x".into(),
                amend: true,
                allow_empty: false,
                sign: false,
            },
            OperationKind::Commit {
                files: vec![],
                message: "feat: empty x".into(),
                amend: false,
                allow_empty: true,
                sign: true,
            },
            OperationKind::BranchCreate {
                name: "feat/b".into(),
                start_point: "main".into(),
            },
            OperationKind::BranchSwitch {
                branch: "feat/b".into(),
            },
            OperationKind::BranchDelete {
                branch: "feat/b".into(),
                force: false,
            },
            OperationKind::Merge {
                source_branch: "feat/a".into(),
                target_branch: "main".into(),
                strategy: MergeStrategy::FfOnly,
                squash_message: None,
            },
            OperationKind::Merge {
                source_branch: "feat/a".into(),
                target_branch: "main".into(),
                strategy: MergeStrategy::Squash,
                squash_message: None,
            },
            OperationKind::WorktreeAdd {
                path: PathBuf::from("/repo/.worktrees/wt"),
                branch: "feat/wt".into(),
                create_branch: true,
                start_point: Some("main".into()),
            },
            OperationKind::WorktreeRemove {
                path: PathBuf::from("/repo/.worktrees/wt"),
                force: true,
            },
            OperationKind::Fetch {
                remote: Some("origin".into()),
                prune: true,
                tags: false,
            },
            OperationKind::Fetch {
                remote: None,
                prune: true,
                tags: true,
            },
            OperationKind::Pull {
                remote: "origin".into(),
                mode: PullMode::Merge,
            },
            OperationKind::Push {
                remote: "origin".into(),
                branch: "feat/a".into(),
                set_upstream: true,
            },
            OperationKind::StashPush {
                message: Some("wip".into()),
                include_untracked: true,
                files: vec!["src/a.ts".into()],
            },
            OperationKind::Stage {
                files: vec!["src/a.ts".into()],
            },
            OperationKind::Unstage {
                files: vec!["src/a.ts".into()],
            },
            OperationKind::Discard {
                files: vec!["src/a.ts".into()],
            },
            OperationKind::StashApply { index: 0 },
            OperationKind::StashPop { index: 1 },
            OperationKind::StashDrop { index: 2 },
            OperationKind::CherryPick {
                commits: vec!["aaa1111".into(), "bbb2222".into()],
                target_branch: "main".into(),
                mainline_parent: None,
                no_commit: false,
                message: None,
                keep_empty: false,
            },
            OperationKind::CherryPick {
                commits: vec!["aaa1111".into()],
                target_branch: "main".into(),
                mainline_parent: Some(2),
                no_commit: false,
                message: Some("feat: reworded".into()),
                keep_empty: true,
            },
            OperationKind::CherryPick {
                commits: vec!["aaa1111".into(), "bbb2222".into()],
                target_branch: "main".into(),
                mainline_parent: None,
                no_commit: true,
                message: None,
                keep_empty: true,
            },
            OperationKind::Revert {
                commits: vec!["bbb2222".into(), "aaa1111".into()],
            },
            OperationKind::Reset {
                target: "aaa1111".into(),
                mode: crate::models::ResetMode::Mixed,
            },
            OperationKind::Reset {
                target: "aaa1111".into(),
                mode: crate::models::ResetMode::Hard,
            },
            OperationKind::Rebase {
                upstream: "main".into(),
            },
            OperationKind::BranchRename {
                from: "feat/a".into(),
                to: "feat/b".into(),
            },
            OperationKind::RemoteBranchDelete {
                remote: "origin".into(),
                branch: "feat/a".into(),
            },
            OperationKind::Pull {
                remote: "origin".into(),
                mode: PullMode::Rebase,
            },
            OperationKind::TagCreate {
                name: "v1".into(),
                target: "aaa1111".into(),
                message: Some("release".into()),
            },
            OperationKind::TagCreate {
                name: "v1".into(),
                target: "aaa1111".into(),
                message: None,
            },
            OperationKind::TagDelete { name: "v1".into() },
            OperationKind::TagPush {
                remote: "origin".into(),
                tag: "v1".into(),
            },
            OperationKind::SetUpstream {
                branch: "feat/a".into(),
                upstream: Some("origin/main".into()),
            },
            OperationKind::SetUpstream {
                branch: "feat/a".into(),
                upstream: None,
            },
            OperationKind::WorktreePrune,
            OperationKind::StashBranch {
                name: "rescue".into(),
                index: 0,
            },
            OperationKind::StashClear,
            OperationKind::ConfigSet {
                key: "user.name".into(),
                value: Some("Justin".into()),
            },
            OperationKind::ConfigSet {
                key: "user.name".into(),
                value: None,
            },
            OperationKind::RemoteAdd {
                name: "upstream".into(),
                url: "https://example.com/x.git".into(),
            },
            OperationKind::RemoteSetUrl {
                name: "origin".into(),
                url: "git@host:x.git".into(),
            },
            OperationKind::RemoteRename {
                from: "origin".into(),
                to: "upstream".into(),
            },
            OperationKind::RemoteDelete {
                name: "origin".into(),
            },
            OperationKind::CheckoutCommit {
                hash: "aaa1111".into(),
            },
            OperationKind::WorktreeLock {
                path: PathBuf::from("/repo/.worktrees/wt"),
                locked: true,
            },
            OperationKind::WorktreeLock {
                path: PathBuf::from("/repo/.worktrees/wt"),
                locked: false,
            },
            OperationKind::WorktreeMove {
                from: PathBuf::from("/repo/.worktrees/wt"),
                to: PathBuf::from("/repo/.worktrees/wt2"),
            },
            OperationKind::RebaseInteractive {
                upstream: "main".into(),
                steps: vec![
                    RebaseStep::Pick {
                        hash: "aaa1111".into(),
                    },
                    RebaseStep::Drop {
                        hash: "bbb2222".into(),
                    },
                    RebaseStep::Fixup {
                        hash: "ccc3333".into(),
                    },
                    RebaseStep::Reword {
                        hash: "ddd4444".into(),
                        message: "feat: reworded".into(),
                    },
                    RebaseStep::Squash {
                        hash: "eee5555".into(),
                        message: "combined".into(),
                    },
                ],
            },
            OperationKind::RebaseInteractive {
                upstream: "main".into(),
                steps: vec![RebaseStep::Pick {
                    hash: "aaa1111".into(),
                }],
            },
            OperationKind::PatchApply {
                files: vec![
                    PathBuf::from("/tmp/0001-x.patch"),
                    PathBuf::from("/tmp/0002-y.patch"),
                ],
            },
        ];
        for kind in samples {
            let operation = op(kind);
            let expected = invocations(&operation);
            let exp = explain_operation(&operation);
            let shown: Vec<Vec<String>> = exp.commands.iter().map(|c| c.args.clone()).collect();
            assert_eq!(
                shown, expected,
                "explanation drifted for {:?}",
                operation.kind
            );
        }
    }
}
