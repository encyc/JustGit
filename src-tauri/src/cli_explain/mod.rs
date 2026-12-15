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

fn spec(args: Vec<String>, summary_zh: impl Into<String>, flags: Vec<FlagExplanation>) -> CliCommandSpec {
    let display = format_display(&args);
    CliCommandSpec {
        program: "git".to_string(),
        args,
        display,
        summary_zh: summary_zh.into(),
        flags,
    }
}

fn flag(f: &str, meaning_zh: &str) -> FlagExplanation {
    FlagExplanation {
        flag: f.to_string(),
        meaning_zh: meaning_zh.to_string(),
    }
}

pub fn explain_operation(op: &GitOperation) -> OperationExplanation {
    match &op.kind {
        OperationKind::Commit { files, message } => {
            let mut add_args = vec!["add".to_string(), "--".to_string()];
            add_args.extend(files.iter().cloned());
            let commit_args = vec!["commit".to_string(), "-m".to_string(), message.clone()];
            OperationExplanation {
                title_zh: format!("Commit 提交 {} 个文件", files.len()),
                consequence_zh: "将勾选的文件改动打包为一个新的 Commit 记录到当前分支，不会影响其他分支或远程仓库。".to_string(),
                reversibility: Reversibility::Safe,
                commands: vec![
                    spec(add_args, "将选中的文件加入暂存区（Index）", vec![flag("--", "分隔参数与文件路径，防止文件名被误认为选项")]),
                    spec(commit_args, "生成新的 Commit 提交记录", vec![flag("-m", "直接指定本次提交的说明文字")]),
                ],
            }
        }
        OperationKind::BranchCreate { name, start_point } => {
            let args = vec!["branch".to_string(), name.clone(), start_point.clone()];
            OperationExplanation {
                title_zh: format!("创建 Branch `{}`", name),
                consequence_zh: format!("从 `{}` 所在位置创建新分支 `{}`，不会切换当前工作区。", start_point, name),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, "创建新分支指针", vec![])],
            }
        }
        OperationKind::BranchSwitch { branch } => {
            let args = vec!["switch".to_string(), branch.clone()];
            OperationExplanation {
                title_zh: format!("切换到 Branch `{}`", branch),
                consequence_zh: format!("将当前工作区切换到分支 `{}`（要求工作区先保持干净）。", branch),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, "安全切换当前工作区所在分支", vec![])],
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
                title_zh: format!("删除 Branch `{}`", branch),
                consequence_zh: if *force {
                    format!("强制删除分支 `{}`（即使它还有未合并的提交；后续可通过 reflog 找回）。", branch)
                } else {
                    format!("安全删除已合并的分支 `{}`（如果还有未合并提交，Git 会阻止删除）。", branch)
                },
                reversibility: rev,
                commands: vec![spec(
                    args,
                    "删除本地分支引用",
                    vec![flag(
                        delete_flag,
                        if *force {
                            "强制删除分支，忽略是否已经合并"
                        } else {
                            "仅在分支已完全合并时才允许删除"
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
                title_zh: format!("Merge（Fast-Forward）：`{}` → `{}`", source_branch, target_branch),
                consequence_zh: format!(
                    "直接把 `{}` 的指针快进移动到 `{}`，不产生额外的合并提交；如果两条分支已经分叉，会拒绝执行。",
                    target_branch, source_branch
                ),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    vec!["merge".to_string(), "--ff-only".to_string(), source_branch.clone()],
                    "仅允许 Fast-Forward 快进合并，保持线性历史",
                    vec![flag("--ff-only", "若无法直接快进则中止合并，绝不产生分叉合并节点")],
                )],
            },
            MergeStrategy::NoFf => OperationExplanation {
                title_zh: format!("Merge（No-FF）：`{}` → `{}`", source_branch, target_branch),
                consequence_zh: format!(
                    "无论是否能快进，都在 `{}` 上创建一个双父合并提交，完整保留 `{}` 的分支开发轨迹。",
                    target_branch, source_branch
                ),
                reversibility: Reversibility::Safe,
                commands: vec![spec(
                    vec!["merge".to_string(), "--no-ff".to_string(), source_branch.clone()],
                    "强制生成合并提交（保留分支历史）",
                    vec![flag("--no-ff", "禁止快进，强制创建一个双父 Merge Commit")],
                )],
            },
            MergeStrategy::Squash => {
                let msg = squash_message
                    .clone()
                    .unwrap_or_else(|| format!("merge: squash {}", source_branch));
                OperationExplanation {
                    title_zh: format!("Merge（Squash）：`{}` → `{}`", source_branch, target_branch),
                    consequence_zh: format!(
                        "把 `{}` 上的多个零碎提交压缩成 1 个干净的新提交合入 `{}`。",
                        source_branch, target_branch
                    ),
                    reversibility: Reversibility::Safe,
                    commands: vec![
                        spec(
                            vec!["merge".to_string(), "--squash".to_string(), source_branch.clone()],
                            "将来源分支的所有改动压缩到暂存区",
                            vec![flag("--squash", "压缩所有来源提交的改动，不保留合并父节点")],
                        ),
                        spec(
                            vec!["commit".to_string(), "-m".to_string(), msg],
                            "将压缩后的改动生成 1 个新 Commit",
                            vec![flag("-m", "指定压缩合并后的单一提交说明")],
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
                flags.push(flag("-b", "在创建 Worktree 的同时新建一个本地分支"));
            } else {
                args.push(path_str);
                args.push(branch.clone());
            }
            OperationExplanation {
                title_zh: format!("新建 Worktree（分支 `{}`）", branch),
                consequence_zh: format!(
                    "在独立目录 `{}` 检出分支 `{}`，可同时开另一个编辑器或 AI Agent 并行开发而互不干扰。",
                    path.display(),
                    branch
                ),
                reversibility: Reversibility::Safe,
                commands: vec![spec(args, "创建独立的关联工作区目录", flags)],
            }
        }
        OperationKind::WorktreeRemove { path, force } => {
            let mut args = vec!["worktree".to_string(), "remove".to_string()];
            let mut flags = Vec::new();
            if *force {
                args.push("--force".to_string());
                flags.push(flag("--force", "强制删除即使存在未提交改动的工作区目录（不可逆！）"));
            }
            args.push(path.to_string_lossy().to_string());
            OperationExplanation {
                title_zh: format!("移除 Worktree `{}`", path.display()),
                consequence_zh: format!(
                    "从磁盘删除工作区目录 `{}`（对应的分支本身不会被删除，但未提交文件将永久丢失）。",
                    path.display()
                ),
                reversibility: Reversibility::Destructive,
                commands: vec![spec(args, "移除不再需要的 Worktree 目录", flags)],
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
            .any(|f| f.flag == "--no-ff" && !f.meaning_zh.is_empty()));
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
