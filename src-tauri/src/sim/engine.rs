use crate::cli_explain::explain_operation;
use crate::git::{GitAdapter, GitError};
use crate::models::{GitOperation, MergeStrategy, OperationExplanation, OperationKind};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use tempfile::TempDir;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RepoFingerprint {
    pub branch_heads: BTreeMap<String, String>,
    pub worktree_statuses: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum StepStatus {
    Ready,
    Warning,
    ConflictPredicted,
    BlockedByPrevious,
    Invalid,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiffStat {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VirtualCommitNode {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub message: String,
    pub branch: String,
    pub step_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepSimulation {
    pub op_id: String,
    pub status: StepStatus,
    pub message_zh: String,
    pub predicted_conflicts: Vec<String>,
    pub diff_summary: Vec<FileDiffStat>,
    pub created_commit_hash: Option<String>,
    pub explanation: OperationExplanation,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationResult {
    pub fingerprint: RepoFingerprint,
    pub steps: Vec<StepSimulation>,
    pub virtual_commits: Vec<VirtualCommitNode>,
    pub virtual_refs: HashMap<String, String>,
    pub can_apply: bool,
}

struct EphemeralOdb {
    _dir: TempDir,
    objects_dir: PathBuf,
    alternate_objects_dir: PathBuf,
}

impl EphemeralOdb {
    fn new(common_dir: &Path) -> Result<Self, GitError> {
        let dir = TempDir::new()?;
        let objects_dir = dir.path().join("objects");
        std::fs::create_dir_all(&objects_dir)?;
        let alternate_objects_dir = common_dir.join("objects");
        Ok(Self {
            _dir: dir,
            objects_dir,
            alternate_objects_dir,
        })
    }

    fn envs(&self) -> [(&str, &str); 2] {
        [
            ("GIT_OBJECT_DIRECTORY", self.objects_dir.to_str().unwrap_or("")),
            (
                "GIT_ALTERNATE_OBJECT_DIRECTORIES",
                self.alternate_objects_dir.to_str().unwrap_or(""),
            ),
        ]
    }
}

#[derive(Debug, Clone)]
struct VirtualWorktree {
    path: PathBuf,
    branch: Option<String>,
    dirty_files: BTreeSet<String>,
}

struct VirtualRepoState {
    refs: HashMap<String, String>,
    worktrees: HashMap<PathBuf, VirtualWorktree>,
    halted: bool,
    has_invalid: bool,
}

pub struct SimulationEngine {
    adapter: GitAdapter,
}

impl SimulationEngine {
    pub fn new(adapter: GitAdapter) -> Self {
        Self { adapter }
    }

    pub fn compute_fingerprint(&self, repo_path: &Path) -> Result<RepoFingerprint, GitError> {
        let branches = self.adapter.list_branches(repo_path)?;
        let mut branch_heads = BTreeMap::new();
        for b in branches {
            branch_heads.insert(b.name, b.head_oid);
        }

        let worktrees = self.adapter.list_worktrees(repo_path)?;
        let mut worktree_statuses = BTreeMap::new();
        for wt in worktrees {
            if !wt.is_bare && wt.path.exists() {
                let out = self.adapter.run(
                    &wt.path,
                    &["status", "--porcelain=v2", "--branch", "-uall"],
                    &[],
                )?;
                worktree_statuses.insert(wt.path.to_string_lossy().to_string(), out.stdout);
            }
        }

        Ok(RepoFingerprint {
            branch_heads,
            worktree_statuses,
        })
    }

    pub fn simulate_plan(
        &self,
        repo_path: &Path,
        ops: &[GitOperation],
    ) -> Result<SimulationResult, GitError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let fingerprint = self.compute_fingerprint(repo_path)?;
        let odb = EphemeralOdb::new(&common_dir)?;

        let branches = self.adapter.list_branches(repo_path)?;
        let mut refs = HashMap::new();
        for b in branches {
            refs.insert(b.name, b.head_oid);
        }

        let real_wts = self.adapter.list_worktrees(repo_path)?;
        let mut worktrees = HashMap::new();
        for wt in real_wts {
            let dirty_files = if !wt.is_bare && wt.path.exists() {
                self.adapter
                    .status(&wt.path)?
                    .files
                    .into_iter()
                    .map(|f| f.path)
                    .collect()
            } else {
                BTreeSet::new()
            };
            let canonical = std::fs::canonicalize(&wt.path).unwrap_or(wt.path);
            worktrees.insert(
                canonical.clone(),
                VirtualWorktree {
                    path: canonical,
                    branch: wt.branch,
                    dirty_files,
                },
            );
        }

        let mut state = VirtualRepoState {
            refs,
            worktrees,
            halted: false,
            has_invalid: false,
        };

        let mut steps = Vec::with_capacity(ops.len());
        let mut virtual_commits = Vec::new();

        for (idx, op) in ops.iter().enumerate() {
            let explanation = explain_operation(op);
            if state.halted {
                steps.push(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::BlockedByPrevious,
                    message_zh: "前置步骤预计发生冲突或无法执行，需在 Apply 解决前置步骤后继续。".to_string(),
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                });
                continue;
            }

            let step = self.simulate_step(idx, op, explanation, repo_path, &odb, &mut state, &mut virtual_commits)?;
            if step.status == StepStatus::ConflictPredicted {
                state.halted = true;
            } else if step.status == StepStatus::Invalid {
                state.halted = true;
                state.has_invalid = true;
            }
            steps.push(step);
        }

        let can_apply = !state.has_invalid;
        Ok(SimulationResult {
            fingerprint,
            steps,
            virtual_commits,
            virtual_refs: state.refs,
            can_apply,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_step(
        &self,
        idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let wt_key = std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let odb_envs = odb.envs();

        match &op.kind {
            OperationKind::Commit { files, message } => {
                if files.is_empty() {
                    return Ok(invalid_step(op, explanation, "未勾选任何要提交的文件。"));
                }
                if message.trim().is_empty() {
                    return Ok(invalid_step(op, explanation, "请填写 Commit 提交说明。"));
                }
                let Some(wt) = state.worktrees.get(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, "目标 Worktree 不存在。"));
                };
                let Some(branch) = wt.branch.clone() else {
                    return Ok(invalid_step(op, explanation, "当前处于游离 HEAD，暂不支持直接 Commit。"));
                };
                let parent_oid = state.refs.get(&branch).cloned();

                let tmp_index = odb._dir.path().join(format!("index_{}", idx));
                let tmp_index_str = tmp_index.to_str().unwrap_or("");
                let envs = [odb_envs[0], odb_envs[1], ("GIT_INDEX_FILE", tmp_index_str)];

                if let Some(ref p) = parent_oid {
                    self.adapter.run(repo_path, &["read-tree", p], &envs)?;
                }

                let mut diff_summary = Vec::new();
                for f in files {
                    let full_path = wt.path.join(f);
                    if full_path.exists() {
                        let hash_out = self.adapter.run(
                            &wt.path,
                            &["hash-object", "-w", "--", full_path.to_str().unwrap_or("")],
                            &envs,
                        )?;
                        let blob_oid = hash_out.stdout.trim();
                        self.adapter.run(
                            repo_path,
                            &["update-index", "--add", "--cacheinfo", &format!("100644,{},{}", blob_oid, f)],
                            &envs,
                        )?;
                        diff_summary.push(FileDiffStat {
                            path: f.clone(),
                            status: "modified".to_string(),
                        });
                    } else {
                        self.adapter.run_allow_exit(repo_path, &["update-index", "--force-remove", "--", f], &envs)?;
                        diff_summary.push(FileDiffStat {
                            path: f.clone(),
                            status: "deleted".to_string(),
                        });
                    }
                }

                let tree_oid = self.adapter.run(repo_path, &["write-tree"], &envs)?.stdout.trim().to_string();
                let mut commit_args = vec!["commit-tree", &tree_oid, "-m", message];
                if let Some(ref p) = parent_oid {
                    commit_args.push("-p");
                    commit_args.push(p);
                }
                let new_oid = self.adapter.run(repo_path, &commit_args, &envs)?.stdout.trim().to_string();
                let short_hash = new_oid.chars().take(7).collect();

                state.refs.insert(branch.clone(), new_oid.clone());
                if let Some(w) = state.worktrees.get_mut(&wt_key) {
                    for f in files {
                        w.dirty_files.remove(f);
                    }
                }
                virtual_commits.push(VirtualCommitNode {
                    hash: new_oid.clone(),
                    short_hash,
                    parents: parent_oid.into_iter().collect(),
                    message: message.clone(),
                    branch,
                    step_id: op.id.clone(),
                });

                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message_zh: format!("预计创建新提交（{} 个文件）", files.len()),
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash: Some(new_oid),
                    explanation,
                })
            }

            OperationKind::BranchCreate { name, start_point } => {
                if name.trim().is_empty() {
                    return Ok(invalid_step(op, explanation, "分支名称不能为空。"));
                }
                if state.refs.contains_key(name) {
                    return Ok(invalid_step(op, explanation, &format!("分支 `{}` 已存在。", name)));
                }
                let oid = if let Some(v) = state.refs.get(start_point) {
                    v.clone()
                } else {
                    let rev = self.adapter.run_allow_exit(
                        repo_path,
                        &["rev-parse", "--verify", start_point],
                        &odb_envs,
                    )?;
                    if rev.code != 0 {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            &format!("起点引用 `{}` 不存在或无效。", start_point),
                        ));
                    }
                    rev.stdout.trim().to_string()
                };
                state.refs.insert(name.clone(), oid);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message_zh: format!("将从 `{}` 创建分支 `{}`", start_point, name),
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }

            OperationKind::BranchSwitch { branch } => {
                if !state.refs.contains_key(branch) {
                    return Ok(invalid_step(op, explanation, &format!("分支 `{}` 不存在。", branch)));
                }
                if let Some(other) = state
                    .worktrees
                    .values()
                    .find(|w| w.path != wt_key && w.branch.as_deref() == Some(branch.as_str()))
                {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!("分支 `{}` 已在另一个 Worktree（{}）中检出。", branch, other.path.display()),
                    ));
                }
                let Some(wt) = state.worktrees.get(&wt_key) else {
                    return Ok(invalid_step(op, explanation, "目标 Worktree 不存在。"));
                };
                if !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!(
                            "当前工作区还有 {} 个未提交改动，切换分支前请先在队列前排入 Commit。",
                            wt.dirty_files.len()
                        ),
                    ));
                }
                if let Some(w) = state.worktrees.get_mut(&wt_key) {
                    w.branch = Some(branch.clone());
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message_zh: format!("将切换工作区到分支 `{}`", branch),
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }

            OperationKind::BranchDelete { branch, force } => {
                if !state.refs.contains_key(branch) {
                    return Ok(invalid_step(op, explanation, &format!("分支 `{}` 不存在。", branch)));
                }
                if state
                    .worktrees
                    .values()
                    .any(|w| w.branch.as_deref() == Some(branch.as_str()))
                {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!("分支 `{}` 当前正被某个 Worktree 检出，无法删除。", branch),
                    ));
                }
                let target_oid = state.refs.get(branch).cloned().unwrap_or_default();
                let main_wt_key = std::fs::canonicalize(repo_path).unwrap_or_else(|_| repo_path.to_path_buf());
                let head_branch = state
                    .worktrees
                    .get(&main_wt_key)
                    .and_then(|w| w.branch.as_ref())
                    .and_then(|b| state.refs.get(b));
                let is_merged = if let Some(head_oid) = head_branch {
                    self.adapter
                        .run_allow_exit(
                            repo_path,
                            &["merge-base", "--is-ancestor", &target_oid, head_oid],
                            &odb_envs,
                        )?
                        .code
                        == 0
                } else {
                    false
                };
                if !is_merged && !*force {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!("分支 `{}` 尚有未合并提交，安全删除会被 Git 阻止（可改选强制删除）。", branch),
                    ));
                }
                state.refs.remove(branch);
                let status = if !is_merged {
                    StepStatus::Warning
                } else {
                    StepStatus::Ready
                };
                let msg = if !is_merged {
                    format!("警告：分支 `{}` 存在未合并提交，将强制删除（可通过 reflog 恢复）。", branch)
                } else {
                    format!("将安全删除已合并分支 `{}`", branch)
                };
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status,
                    message_zh: msg,
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }

            OperationKind::Merge {
                source_branch,
                target_branch,
                strategy,
                squash_message,
            } => {
                let Some(source_oid) = state.refs.get(source_branch).cloned() else {
                    return Ok(invalid_step(op, explanation, &format!("来源分支 `{}` 不存在。", source_branch)));
                };
                let Some(target_oid) = state.refs.get(target_branch).cloned() else {
                    return Ok(invalid_step(op, explanation, &format!("目标分支 `{}` 不存在。", target_branch)));
                };
                let Some(target_wt) = state
                    .worktrees
                    .values()
                    .find(|w| w.branch.as_deref() == Some(target_branch.as_str()))
                    .cloned()
                else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!(
                            "目标分支 `{}` 尚未在任何 Worktree 中检出。请先在队列前排入 Branch Switch 或 Worktree Add。",
                            target_branch
                        ),
                    ));
                };
                if !target_wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!(
                            "目标分支 `{}` 所在工作区有 {} 个未提交改动，合并前请先 Commit。",
                            target_branch,
                            target_wt.dirty_files.len()
                        ),
                    ));
                }

                // Check fast-forward eligibility
                let is_ff = self
                    .adapter
                    .run_allow_exit(repo_path, &["merge-base", "--is-ancestor", &target_oid, &source_oid], &odb_envs)?
                    .code
                    == 0;

                if *strategy == MergeStrategy::FfOnly && !is_ff {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        &format!(
                            "`{}` 与 `{}` 已经分叉，无法使用 Fast-Forward（--ff-only）合并。建议改用 No-FF 或 Squash。",
                            target_branch, source_branch
                        ),
                    ));
                }

                if *strategy == MergeStrategy::FfOnly && is_ff {
                    let diff_summary = self.diff_trees(repo_path, &target_oid, &source_oid, &odb_envs)?;
                    state.refs.insert(target_branch.clone(), source_oid.clone());
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Ready,
                        message_zh: format!("Fast-Forward 快进合并：`{}` 指针将直接前移至 `{}`", target_branch, source_branch),
                        predicted_conflicts: vec![],
                        diff_summary,
                        created_commit_hash: Some(source_oid),
                        explanation,
                    });
                }

                // Run zero-copy `git merge-tree --write-tree`
                let mt = self.adapter.run_allow_exit(
                    repo_path,
                    &["merge-tree", "--write-tree", &target_oid, &source_oid],
                    &odb_envs,
                )?;

                if mt.code == 1 {
                    let conflicts = parse_merge_tree_conflicts(&mt.stdout);
                    if !conflicts.is_empty() {
                        return Ok(StepSimulation {
                            op_id: op.id.clone(),
                            status: StepStatus::ConflictPredicted,
                            message_zh: format!(
                                "预检发现 {} 个文件存在合并冲突，Apply 时将暂停并进入三方冲突解决器。",
                                conflicts.len()
                            ),
                            predicted_conflicts: conflicts,
                            diff_summary: vec![],
                            created_commit_hash: None,
                            explanation,
                        });
                    }
                }
                if mt.code != 0 {
                    return Err(GitError::CommandFailed {
                        code: mt.code,
                        stderr: mt.stderr,
                        stdout: mt.stdout,
                    });
                }

                let merged_tree = mt.stdout.lines().next().unwrap_or("").trim().to_string();
                let diff_summary = self.diff_trees(repo_path, &target_oid, &merged_tree, &odb_envs)?;

                let msg = match strategy {
                    MergeStrategy::Squash => squash_message
                        .clone()
                        .filter(|m| !m.trim().is_empty())
                        .unwrap_or_else(|| format!("merge: squash {}", source_branch)),
                    _ => format!("Merge branch '{}' into {}", source_branch, target_branch),
                };

                let mut commit_args = vec!["commit-tree", &merged_tree, "-m", &msg, "-p", &target_oid];
                if *strategy == MergeStrategy::NoFf {
                    commit_args.push("-p");
                    commit_args.push(&source_oid);
                }
                let new_oid = self.adapter.run(repo_path, &commit_args, &odb_envs)?.stdout.trim().to_string();
                let short_hash = new_oid.chars().take(7).collect();

                state.refs.insert(target_branch.clone(), new_oid.clone());
                virtual_commits.push(VirtualCommitNode {
                    hash: new_oid.clone(),
                    short_hash,
                    parents: if *strategy == MergeStrategy::NoFf {
                        vec![target_oid, source_oid]
                    } else {
                        vec![target_oid]
                    },
                    message: msg,
                    branch: target_branch.clone(),
                    step_id: op.id.clone(),
                });

                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message_zh: format!("预计无冲突合入 `{}`（{} 个文件变更）", target_branch, diff_summary.len()),
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash: Some(new_oid),
                    explanation,
                })
            }

            OperationKind::WorktreeAdd {
                path,
                branch,
                create_branch,
                start_point,
            } => {
                if path.exists() {
                    return Ok(invalid_step(op, explanation, &format!("目录 `{}` 已存在。", path.display())));
                }
                if *create_branch && state.refs.contains_key(branch) {
                    return Ok(invalid_step(op, explanation, &format!("分支 `{}` 已存在。", branch)));
                }
                if !*create_branch && !state.refs.contains_key(branch) {
                    return Ok(invalid_step(op, explanation, &format!("分支 `{}` 不存在。", branch)));
                }
                if state
                    .worktrees
                    .values()
                    .any(|w| w.branch.as_deref() == Some(branch.as_str()))
                {
                    return Ok(invalid_step(op, explanation, &format!("分支 `{}` 已被其他 Worktree 检出。", branch)));
                }
                if *create_branch {
                    let sp = start_point.as_deref().unwrap_or("HEAD");
                    let oid = if let Some(v) = state.refs.get(sp) {
                        v.clone()
                    } else {
                        let rev = self.adapter.run_allow_exit(
                            repo_path,
                            &["rev-parse", "--verify", sp],
                            &odb_envs,
                        )?;
                        if rev.code != 0 {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                &format!("起点引用 `{}` 不存在或无效。", sp),
                            ));
                        }
                        rev.stdout.trim().to_string()
                    };
                    state.refs.insert(branch.clone(), oid);
                }
                state.worktrees.insert(
                    path.clone(),
                    VirtualWorktree {
                        path: path.clone(),
                        branch: Some(branch.clone()),
                        dirty_files: BTreeSet::new(),
                    },
                );
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message_zh: format!("将新建 Worktree 目录 `{}` 并检出 `{}`", path.display(), branch),
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }

            OperationKind::WorktreeRemove { path, force } => {
                let key = std::fs::canonicalize(path).unwrap_or_else(|_| path.clone());
                let Some(wt) = state.worktrees.get(&key).cloned() else {
                    return Ok(invalid_step(op, explanation, "要移除的 Worktree 不存在。"));
                };
                if !wt.dirty_files.is_empty() && !*force {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        "该 Worktree 存在未提交改动，安全移除会被阻止（需先 Commit 或勾选强制移除）。",
                    ));
                }
                state.worktrees.remove(&key);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message_zh: format!("注意：将从磁盘永久移除 Worktree `{}`（不可逆操作）。", path.display()),
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
        }
    }

    fn diff_trees(
        &self,
        repo_path: &Path,
        a: &str,
        b: &str,
        envs: &[(&str, &str)],
    ) -> Result<Vec<FileDiffStat>, GitError> {
        let out = self.adapter.run(repo_path, &["diff-tree", "--no-commit-id", "-r", "--name-status", a, b], envs)?;
        let mut stats = Vec::new();
        for line in out.stdout.lines() {
            let mut parts = line.splitn(2, '\t');
            if let (Some(st), Some(p)) = (parts.next(), parts.next()) {
                stats.push(FileDiffStat {
                    path: p.to_string(),
                    status: st.to_string(),
                });
            }
        }
        Ok(stats)
    }
}

fn invalid_step(op: &GitOperation, explanation: OperationExplanation, msg: &str) -> StepSimulation {
    StepSimulation {
        op_id: op.id.clone(),
        status: StepStatus::Invalid,
        message_zh: msg.to_string(),
        predicted_conflicts: vec![],
        diff_summary: vec![],
        created_commit_hash: None,
        explanation,
    }
}

fn parse_merge_tree_conflicts(stdout: &str) -> Vec<String> {
    let mut set = BTreeSet::new();
    for line in stdout.lines().skip(1) {
        if line.is_empty() {
            break;
        }
        if let Some((_, path)) = line.split_once('\t') {
            set.insert(path.to_string());
        }
    }
    set.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{GitOperation, MergeStrategy, OperationKind};
    use tempfile::TempDir;

    fn count_objects(objects_dir: &Path) -> usize {
        let mut count = 0;
        if let Ok(entries) = std::fs::read_dir(objects_dir) {
            for e in entries.flatten() {
                if e.path().is_dir() {
                    if let Ok(sub) = std::fs::read_dir(e.path()) {
                        count += sub.flatten().count();
                    }
                }
            }
        }
        count
    }

    fn setup_diverged_repo(conflict: bool) -> (TempDir, GitAdapter) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("auth.ts"), "export const v = 1;\n").unwrap();
        adapter.run(dir, &["add", "auth.ts"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(dir, &["switch", "-c", "feat/a"], &[]).unwrap();
        if conflict {
            std::fs::write(dir.join("auth.ts"), "export const v = 2;\n").unwrap();
            adapter.run(dir, &["add", "auth.ts"], &[]).unwrap();
        } else {
            std::fs::write(dir.join("feat.ts"), "export const f = true;\n").unwrap();
            adapter.run(dir, &["add", "feat.ts"], &[]).unwrap();
        }
        adapter.run(dir, &["commit", "-m", "feat work"], &[]).unwrap();

        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        if conflict {
            std::fs::write(dir.join("auth.ts"), "export const v = 3;\n").unwrap();
            adapter.run(dir, &["add", "auth.ts"], &[]).unwrap();
            adapter.run(dir, &["commit", "-m", "main diverge"], &[]).unwrap();
        }
        (tmp, adapter)
    }

    #[test]
    fn simulate_commit_then_merge_no_ff_leaves_repo_odb_and_index_untouched() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        std::fs::write(dir.join("notes.txt"), "local work\n").unwrap();

        let before_objs = count_objects(&dir.join(".git/objects"));
        let before_index = std::fs::read(dir.join(".git/index")).unwrap();

        let engine = SimulationEngine::new(adapter);
        let ops = vec![
            GitOperation {
                id: "1".into(),
                worktree_path: dir.to_path_buf(),
                kind: OperationKind::Commit {
                    files: vec!["notes.txt".into()],
                    message: "wip notes".into(),
                },
            },
            GitOperation {
                id: "2".into(),
                worktree_path: dir.to_path_buf(),
                kind: OperationKind::Merge {
                    source_branch: "feat/a".into(),
                    target_branch: "main".into(),
                    strategy: MergeStrategy::NoFf,
                    squash_message: None,
                },
            },
        ];

        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert!(res.can_apply);
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[1].status, StepStatus::Ready);
        assert_eq!(res.virtual_commits.len(), 2);

        let after_objs = count_objects(&dir.join(".git/objects"));
        let after_index = std::fs::read(dir.join(".git/index")).unwrap();
        assert_eq!(before_objs, after_objs);
        assert_eq!(before_index, after_index);
    }

    #[test]
    fn simulate_merge_conflict_marks_step_conflict_predicted_and_blocks_next_step() {
        let (tmp, adapter) = setup_diverged_repo(true);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let ops = vec![
            GitOperation {
                id: "1".into(),
                worktree_path: dir.to_path_buf(),
                kind: OperationKind::Merge {
                    source_branch: "feat/a".into(),
                    target_branch: "main".into(),
                    strategy: MergeStrategy::NoFf,
                    squash_message: None,
                },
            },
            GitOperation {
                id: "2".into(),
                worktree_path: dir.to_path_buf(),
                kind: OperationKind::BranchDelete {
                    branch: "feat/a".into(),
                    force: false,
                },
            },
        ];

        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::ConflictPredicted);
        assert_eq!(res.steps[0].predicted_conflicts, vec!["auth.ts"]);
        assert_eq!(res.steps[1].status, StepStatus::BlockedByPrevious);
    }

    #[test]
    fn simulate_merge_ff_only_fails_invalid_when_diverged() {
        let (tmp, adapter) = setup_diverged_repo(true);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let ops = vec![GitOperation {
            id: "1".into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::Merge {
                source_branch: "feat/a".into(),
                target_branch: "main".into(),
                strategy: MergeStrategy::FfOnly,
                squash_message: None,
            },
        }];

        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert!(!res.can_apply);
    }

    #[test]
    fn simulate_branch_switch_invalid_when_worktree_dirty_but_valid_after_queued_commit() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        std::fs::write(dir.join("dirty.txt"), "dirty\n").unwrap();
        let engine = SimulationEngine::new(adapter);

        let invalid_res = engine
            .simulate_plan(
                dir,
                &[GitOperation {
                    id: "1".into(),
                    worktree_path: dir.to_path_buf(),
                    kind: OperationKind::BranchSwitch {
                        branch: "feat/a".into(),
                    },
                }],
            )
            .unwrap();
        assert_eq!(invalid_res.steps[0].status, StepStatus::Invalid);

        let valid_res = engine
            .simulate_plan(
                dir,
                &[
                    GitOperation {
                        id: "1".into(),
                        worktree_path: dir.to_path_buf(),
                        kind: OperationKind::Commit {
                            files: vec!["dirty.txt".into()],
                            message: "save dirty".into(),
                        },
                    },
                    GitOperation {
                        id: "2".into(),
                        worktree_path: dir.to_path_buf(),
                        kind: OperationKind::BranchSwitch {
                            branch: "feat/a".into(),
                        },
                    },
                ],
            )
            .unwrap();
        assert_eq!(valid_res.steps[0].status, StepStatus::Ready);
        assert_eq!(valid_res.steps[1].status, StepStatus::Ready);
    }

    #[test]
    fn simulate_merge_requires_target_branch_checked_out_in_some_worktree() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let ops = vec![GitOperation {
            id: "1".into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::Merge {
                source_branch: "main".into(),
                target_branch: "feat/a".into(),
                strategy: MergeStrategy::NoFf,
                squash_message: None,
            },
        }];

        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
    }

    #[test]
    fn invalid_start_point_marks_step_invalid_instead_of_crashing() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let ops = vec![GitOperation {
            id: "1".into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::BranchCreate {
                name: "feat/new".into(),
                start_point: "nonexistent-ref".into(),
            },
        }];

        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert!(!res.can_apply);
    }
}
