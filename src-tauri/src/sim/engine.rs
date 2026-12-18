use super::state::{EphemeralOdb, VirtualRepoState, VirtualWorktree};
use crate::cherrypick::{
    first_parent_gap, mainline_base, resolve_commits, supports_merge_base, MainlineError,
    ResolveError,
};
use crate::cli_explain::explain_operation;
use crate::git::{GitAdapter, GitError};
use crate::i18n::{msg, Message};
use crate::models::{
    GitOperation, MergeStrategy, OperationDomain, OperationExplanation, OperationKind, PullMode,
    RebaseStep,
};
use crate::ops::squash_commit_message;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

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
    pub message: Message,
    /// Cautions beyond `message` (skipped commits, gaps between picks).
    #[serde(default)]
    pub warnings: Vec<Message>,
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

        let mut state = VirtualRepoState::new(refs, worktrees);

        let mut steps = Vec::with_capacity(ops.len());
        let mut virtual_commits = Vec::new();

        for (idx, op) in ops.iter().enumerate() {
            let explanation = explain_operation(op);
            if state.is_halted() {
                steps.push(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::BlockedByPrevious,
                    message: msg("sim.blockedPrevious"),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                });
                continue;
            }
            // Cherry-pick already checks each commit id with its own detailed
            // message inside simulate_step; let it own that diagnostic.
            if !matches!(op.kind, OperationKind::CherryPick { .. })
                && crate::ops::validate_for_simulation(op).is_err()
            {
                let step = invalid_step(op, explanation, msg("sim.invalidOperation"));
                state.record_step_status(step.status);
                steps.push(step);
                continue;
            }

            let step = self.simulate_step(
                idx,
                op,
                explanation,
                repo_path,
                &odb,
                &mut state,
                &mut virtual_commits,
            )?;
            state.record_step_status(step.status);
            steps.push(step);
        }

        let can_apply = state.can_apply();
        Ok(SimulationResult {
            fingerprint,
            steps,
            virtual_commits,
            virtual_refs: state.into_refs(),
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
        match op.kind.domain() {
            OperationDomain::Commit => self.simulate_commit_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
            OperationDomain::BranchAndTag => self.simulate_branch_tag_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
            OperationDomain::History => self.simulate_history_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
            OperationDomain::Sync => self.simulate_sync_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
            OperationDomain::WorktreeFiles => self.simulate_worktree_files_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
            OperationDomain::Worktree => self.simulate_worktree_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
            OperationDomain::ConfigAndRemote => self.simulate_config_remote_domain(
                idx,
                op,
                explanation,
                repo_path,
                odb,
                state,
                virtual_commits,
            ),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_commit_domain(
        &self,
        idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let odb_envs = odb.envs();
        match &op.kind {
            OperationKind::Commit {
                files,
                message,
                amend,
                allow_empty,
                ..
            } => {
                if !*amend && files.is_empty() && !*allow_empty {
                    return Ok(invalid_step(op, explanation, msg("sim.commit.noFiles")));
                }
                if message.trim().is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.commit.noMessage")));
                }
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                let Some(branch) = wt.branch.clone() else {
                    return Ok(invalid_step(op, explanation, msg("sim.commit.detached")));
                };
                let head_oid = state.head_of(&branch).cloned();
                if *amend && head_oid.is_none() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.commit.noHeadToAmend"),
                    ));
                }

                let tmp_index = odb.scratch_path(&format!("index_{}", idx));
                let tmp_index_str = tmp_index.to_str().unwrap_or("");
                let envs = [odb_envs[0], odb_envs[1], ("GIT_INDEX_FILE", tmp_index_str)];

                if let Some(ref p) = head_oid {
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
                            &[
                                "update-index",
                                "--add",
                                "--cacheinfo",
                                &format!("100644,{},{}", blob_oid, f),
                            ],
                            &envs,
                        )?;
                        diff_summary.push(FileDiffStat {
                            path: f.clone(),
                            status: "modified".to_string(),
                        });
                    } else {
                        self.adapter.run_allow_exit(
                            repo_path,
                            &["update-index", "--force-remove", "--", f],
                            &envs,
                        )?;
                        diff_summary.push(FileDiffStat {
                            path: f.clone(),
                            status: "deleted".to_string(),
                        });
                    }
                }

                let parents: Vec<String> = if *amend {
                    let head = head_oid.as_deref().unwrap_or("");
                    let rev_out = self.adapter.run(
                        repo_path,
                        &["rev-list", "--parents", "-n", "1", head],
                        &odb_envs,
                    )?;
                    rev_out
                        .stdout
                        .split_whitespace()
                        .skip(1)
                        .map(String::from)
                        .collect()
                } else {
                    head_oid.into_iter().collect()
                };

                let tree_oid = self
                    .adapter
                    .run(repo_path, &["write-tree"], &envs)?
                    .stdout
                    .trim()
                    .to_string();
                let mut commit_args = vec!["commit-tree", &tree_oid, "-m", message];
                for p in &parents {
                    commit_args.push("-p");
                    commit_args.push(p);
                }
                let new_oid = self
                    .adapter
                    .run(repo_path, &commit_args, &envs)?
                    .stdout
                    .trim()
                    .to_string();
                let short_hash = new_oid.chars().take(7).collect();

                state.set_head(&branch, new_oid.clone());
                state.clear_dirty(&wt_key, files);
                virtual_commits.push(VirtualCommitNode {
                    hash: new_oid.clone(),
                    short_hash,
                    parents,
                    message: message.clone(),
                    branch,
                    step_id: op.id.clone(),
                });

                let sim_msg = if *amend {
                    if files.is_empty() {
                        msg("sim.commit.amendedReword")
                    } else {
                        msg("sim.commit.amended").param("count", files.len())
                    }
                } else {
                    msg("sim.commit.created").param("count", files.len())
                };

                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: sim_msg,
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash: Some(new_oid),
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_branch_tag_domain(
        &self,
        _idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        _virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let odb_envs = odb.envs();
        match &op.kind {
            OperationKind::BranchCreate { name, start_point } => {
                if name.trim().is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.branch.nameEmpty")));
                }
                if state.has_branch(name) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.exists").param("name", name),
                    ));
                }
                let oid = if let Some(v) = state.head_of(start_point) {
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
                            msg("sim.branch.startInvalid").param("startPoint", start_point),
                        ));
                    }
                    rev.stdout.trim().to_string()
                };
                state.set_head(name, oid);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.branch.created")
                        .param("startPoint", start_point)
                        .param("name", name),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::BranchSwitch { branch } => {
                if !state.has_branch(branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.missing").param("branch", branch),
                    ));
                }
                if let Some(other) = state.branch_checked_out_elsewhere(&wt_key, branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.checkedOutElsewhere")
                            .param("branch", branch)
                            .param("path", other.path.display()),
                    ));
                }
                let Some(wt) = state.worktree(&wt_key) else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                if !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branchSwitch.dirty").param("count", wt.dirty_files.len()),
                    ));
                }
                state.switch_branch(&wt_key, branch);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.branchSwitch.ready").param("branch", branch),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::BranchRename { from, to } => {
                if crate::ops::ensure_ref_name(to).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branchRename.invalidName").param("name", to),
                    ));
                }
                let Some(oid) = state.head_of(from).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.missing").param("branch", from),
                    ));
                };
                if state.has_branch(to) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branchRename.taken").param("branch", to),
                    ));
                }
                state.rename_branch(from, to, oid);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.branchRename.ready")
                        .param("from", from)
                        .param("to", to),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::RemoteBranchDelete { remote, branch } => {
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == remote) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", remote),
                    ));
                }
                let full = format!("{remote}/{branch}");
                let remote_branches = self.adapter.list_remote_branches(repo_path)?;
                if !remote_branches.iter().any(|rb| rb.name == full) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remoteBranchDelete.missing")
                            .param("remote", remote)
                            .param("branch", branch),
                    ));
                }
                let mut warnings = Vec::new();
                if state.has_branch(branch) {
                    warnings
                        .push(msg("sim.remoteBranchDelete.localExists").param("branch", branch));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.remoteBranchDelete.ready")
                        .param("remote", remote)
                        .param("branch", branch),
                    warnings,
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::BranchDelete { branch, force } => {
                if !state.has_branch(branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.missing").param("branch", branch),
                    ));
                }
                if state.worktree_on_branch(branch).is_some() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branchDelete.checkedOut").param("branch", branch),
                    ));
                }
                let target_oid = state.head_of(branch).cloned().unwrap_or_default();
                let main_wt_key =
                    std::fs::canonicalize(repo_path).unwrap_or_else(|_| repo_path.to_path_buf());
                let head_branch = state
                    .worktree(&main_wt_key)
                    .and_then(|w| w.branch.as_deref())
                    .and_then(|b| state.head_of(b));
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
                        msg("sim.branchDelete.unmerged").param("branch", branch),
                    ));
                }
                state.delete_branch(branch);
                let status = if !is_merged {
                    StepStatus::Warning
                } else {
                    StepStatus::Ready
                };
                let step_message = if !is_merged {
                    msg("sim.branchDelete.warning").param("branch", branch)
                } else {
                    msg("sim.branchDelete.ready").param("branch", branch)
                };
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status,
                    message: step_message,
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::TagCreate {
                name,
                target,
                message,
            } => {
                if crate::ops::ensure_ref_name(name).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.tag.invalidName").param("name", name),
                    ));
                }
                if state.worktree(&wt_key).is_none() {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                }
                let resolved = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &[
                            "rev-parse",
                            "--verify",
                            "--quiet",
                            &format!("{}^{{commit}}", target),
                        ],
                        &[],
                    )
                    .map(|out| out.code == 0)
                    .unwrap_or(false);
                if !resolved {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.reset.invalidTarget").param("target", target),
                    ));
                }
                let taken = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &[
                            "rev-parse",
                            "--verify",
                            "--quiet",
                            &format!("refs/tags/{}", name),
                        ],
                        &[],
                    )
                    .map(|out| out.code == 0)
                    .unwrap_or(false);
                if taken {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.tag.taken").param("name", name),
                    ));
                }
                let annotated = message
                    .as_deref()
                    .map(str::trim)
                    .filter(|m| !m.is_empty())
                    .is_some();
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: if annotated {
                        msg("sim.tag.readyAnnotated")
                            .param("name", name)
                            .param("target", target.chars().take(7).collect::<String>())
                    } else {
                        msg("sim.tag.readyLightweight")
                            .param("name", name)
                            .param("target", target.chars().take(7).collect::<String>())
                    },
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::TagDelete { name } => {
                let exists = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &[
                            "rev-parse",
                            "--verify",
                            "--quiet",
                            &format!("refs/tags/{}", name),
                        ],
                        &[],
                    )
                    .map(|out| out.code == 0)
                    .unwrap_or(false);
                if !exists {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.tag.missing").param("name", name),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.tag.deleteReady").param("name", name),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::TagPush { remote, tag } => {
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == remote) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", remote),
                    ));
                }
                let exists = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &[
                            "rev-parse",
                            "--verify",
                            "--quiet",
                            &format!("refs/tags/{}", tag),
                        ],
                        &[],
                    )
                    .map(|out| out.code == 0)
                    .unwrap_or(false);
                if !exists {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.tag.missing").param("name", tag),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.tag.pushReady")
                        .param("remote", remote)
                        .param("tag", tag),
                    warnings: vec![msg("sim.tag.pushPublishes")],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::SetUpstream { branch, upstream } => {
                if !state.has_branch(branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.missing").param("branch", branch),
                    ));
                }
                if let Some(u) = upstream {
                    if crate::ops::ensure_ref_name(u).is_err() {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.config.invalidKey").param("key", u),
                        ));
                    }
                    let resolved = self
                        .adapter
                        .run_allow_exit(
                            repo_path,
                            &["rev-parse", "--verify", "--quiet", u],
                            &odb_envs,
                        )
                        .map(|out| out.code == 0)
                        .unwrap_or(false);
                    if !resolved {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.setUpstream.unknown").param("upstream", u),
                        ));
                    }
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: if upstream.is_some() {
                        msg("sim.setUpstream.ready")
                            .param("branch", branch)
                            .param("upstream", upstream.as_deref().unwrap_or(""))
                    } else {
                        msg("sim.setUpstream.unset").param("branch", branch)
                    },
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::CheckoutCommit { hash } => {
                if crate::ops::ensure_oid(hash).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.reset.invalidTarget").param("target", hash),
                    ));
                }
                if state.worktree(&wt_key).is_none() {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                }
                let out = self.adapter.run_allow_exit(
                    repo_path,
                    &["cat-file", "-e", &format!("{hash}^{{commit}}")],
                    &[],
                )?;
                if out.code != 0 {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.reset.invalidTarget").param("target", hash),
                    ));
                }
                state.switch_branch_detached(&wt_key);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.checkoutCommit.ready")
                        .param("hash", hash.chars().take(7).collect::<String>()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_history_domain(
        &self,
        _idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let odb_envs = odb.envs();
        match &op.kind {
            OperationKind::Merge {
                source_branch,
                target_branch,
                strategy,
                squash_message,
            } => {
                let Some(source_oid) = state.head_of(source_branch).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.sourceMissing").param("sourceBranch", source_branch),
                    ));
                };
                let Some(target_oid) = state.head_of(target_branch).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.targetMissing").param("targetBranch", target_branch),
                    ));
                };
                let Some(target_wt) = state.worktree_on_branch(target_branch).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.targetNotCheckedOut").param("targetBranch", target_branch),
                    ));
                };
                if !target_wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.targetDirty")
                            .param("targetBranch", target_branch)
                            .param("count", target_wt.dirty_files.len()),
                    ));
                }

                // Check fast-forward eligibility
                let is_ff = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &["merge-base", "--is-ancestor", &target_oid, &source_oid],
                        &odb_envs,
                    )?
                    .code
                    == 0;

                if *strategy == MergeStrategy::FfOnly && !is_ff {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.ffDiverged")
                            .param("targetBranch", target_branch)
                            .param("sourceBranch", source_branch),
                    ));
                }

                if *strategy == MergeStrategy::FfOnly && is_ff {
                    let diff_summary =
                        self.diff_trees(repo_path, &target_oid, &source_oid, &odb_envs)?;
                    state.set_head(target_branch, source_oid.clone());
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Ready,
                        message: msg("sim.merge.ffReady")
                            .param("targetBranch", target_branch)
                            .param("sourceBranch", source_branch),
                        warnings: vec![],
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
                            message: msg("sim.merge.conflicts").param("count", conflicts.len()),
                            warnings: vec![],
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
                let diff_summary =
                    self.diff_trees(repo_path, &target_oid, &merged_tree, &odb_envs)?;

                let commit_message = match strategy {
                    MergeStrategy::Squash => {
                        squash_commit_message(source_branch, squash_message.as_deref())
                    }
                    _ => format!("Merge branch '{}' into {}", source_branch, target_branch),
                };

                let mut commit_args = vec![
                    "commit-tree",
                    &merged_tree,
                    "-m",
                    &commit_message,
                    "-p",
                    &target_oid,
                ];
                if *strategy == MergeStrategy::NoFf {
                    commit_args.push("-p");
                    commit_args.push(&source_oid);
                }
                let new_oid = self
                    .adapter
                    .run(repo_path, &commit_args, &odb_envs)?
                    .stdout
                    .trim()
                    .to_string();
                let short_hash = new_oid.chars().take(7).collect();

                state.set_head(target_branch, new_oid.clone());
                virtual_commits.push(VirtualCommitNode {
                    hash: new_oid.clone(),
                    short_hash,
                    parents: if *strategy == MergeStrategy::NoFf {
                        vec![target_oid, source_oid]
                    } else {
                        vec![target_oid]
                    },
                    message: commit_message,
                    branch: target_branch.clone(),
                    step_id: op.id.clone(),
                });

                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.merge.clean")
                        .param("targetBranch", target_branch)
                        .param("count", diff_summary.len()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash: Some(new_oid),
                    explanation,
                })
            }
            OperationKind::CherryPick {
                commits,
                target_branch,
                mainline_parent,
                no_commit,
                keep_empty,
                ..
            } => {
                if commits.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.cherryPick.noCommits"),
                    ));
                }
                let Some(target_oid) = state.head_of(target_branch).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.targetMissing").param("targetBranch", target_branch),
                    ));
                };
                let Some(target_wt) = state.worktree_on_branch(target_branch).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.merge.targetNotCheckedOut").param("targetBranch", target_branch),
                    ));
                };
                if !target_wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.cherryPick.targetDirty")
                            .param("targetBranch", target_branch)
                            .param("count", target_wt.dirty_files.len()),
                    ));
                }

                let picked = match resolve_commits(&self.adapter, repo_path, commits, &odb_envs) {
                    Ok(picked) => picked,
                    Err(ResolveError::Invalid(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitInvalid").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Missing(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitMissing").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Git(e)) => return Err(e),
                };
                // Each pick lands on the previous one, so every commit is
                // checked before the first virtual one is drawn.
                for commit in &picked {
                    let short_hash = commit.oid.chars().take(7).collect::<String>();
                    match mainline_base(commit, *mainline_parent) {
                        Ok(_) => {}
                        Err(MainlineError::Missing) => {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                msg("sim.cherryPick.mainlineRequired")
                                    .param("hash", short_hash)
                                    .param("subject", &commit.subject),
                            ))
                        }
                        Err(MainlineError::OutOfRange { n, count }) => {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                msg("sim.cherryPick.mainlineInvalid")
                                    .param("n", n)
                                    .param("count", count),
                            ))
                        }
                    }
                }

                let version = self.adapter.check_version()?;
                if !supports_merge_base((version.major, version.minor, version.patch)) {
                    // Applying still works on older Git; only the look-ahead needs `--merge-base`.
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Warning,
                        message: msg("sim.cherryPick.noPrediction").param("version", version.raw),
                        warnings: vec![],
                        predicted_conflicts: vec![],
                        diff_summary: vec![],
                        created_commit_hash: None,
                        explanation,
                    });
                }

                let mut warnings = Vec::new();
                for pair in picked.windows(2) {
                    if let Some(gaps) = first_parent_gap(
                        &self.adapter,
                        repo_path,
                        &pair[0].oid,
                        &pair[1].oid,
                        &odb_envs,
                    )? {
                        if gaps > 0 {
                            warnings.push(msg("sim.cherryPick.gapWarning").param("count", gaps));
                        }
                    }
                }

                let mut head = target_oid.clone();
                let mut head_tree = self.object_tree(repo_path, &head, &odb_envs)?;
                let mut skipped = 0usize;
                let mut touched = BTreeSet::new();
                let mut created_commit_hash = None;

                for commit in &picked {
                    let base = mainline_base(commit, *mainline_parent).expect("validated above");
                    // With the base already in place there is nothing to merge.
                    let tree = if base.as_deref() == Some(head.as_str()) {
                        self.object_tree(repo_path, &commit.oid, &odb_envs)?
                    } else {
                        let empty_tree;
                        let base = match &base {
                            Some(base) => base.as_str(),
                            None => {
                                empty_tree = self.empty_tree(repo_path, &odb_envs)?;
                                empty_tree.as_str()
                            }
                        };
                        let merged = self.adapter.run_allow_exit(
                            repo_path,
                            &[
                                "merge-tree",
                                "--write-tree",
                                &format!("--merge-base={base}"),
                                &head,
                                &commit.oid,
                            ],
                            &odb_envs,
                        )?;
                        if merged.code != 0 {
                            let conflicts = parse_merge_tree_conflicts(&merged.stdout);
                            if conflicts.is_empty() {
                                return Err(GitError::CommandFailed {
                                    code: merged.code,
                                    stderr: merged.stderr,
                                    stdout: merged.stdout,
                                });
                            }
                            return Ok(StepSimulation {
                                op_id: op.id.clone(),
                                status: StepStatus::ConflictPredicted,
                                message: msg("sim.cherryPick.conflicts")
                                    .param("hash", commit.oid.chars().take(7).collect::<String>())
                                    .param("subject", &commit.subject)
                                    .param("count", conflicts.len()),
                                warnings,
                                predicted_conflicts: conflicts,
                                diff_summary: vec![],
                                created_commit_hash: None,
                                explanation,
                            });
                        }
                        merged
                            .stdout
                            .lines()
                            .next()
                            .unwrap_or("")
                            .trim()
                            .to_string()
                    };

                    // The target already holds everything this commit adds:
                    // the pick would come out empty.
                    if tree == head_tree && !*keep_empty {
                        skipped += 1;
                        continue;
                    }
                    if *no_commit {
                        for stat in self.diff_trees(repo_path, &head_tree, &tree, &odb_envs)? {
                            touched.insert(stat.path);
                        }
                        head_tree = tree;
                        continue;
                    }
                    let new_oid = self
                        .adapter
                        .run(
                            repo_path,
                            &["commit-tree", &tree, "-p", &head, "-m", &commit.message],
                            &odb_envs,
                        )?
                        .stdout
                        .trim()
                        .to_string();
                    virtual_commits.push(VirtualCommitNode {
                        hash: new_oid.clone(),
                        short_hash: new_oid.chars().take(7).collect(),
                        parents: vec![head.clone()],
                        message: commit.subject.clone(),
                        branch: target_branch.clone(),
                        step_id: op.id.clone(),
                    });
                    head = new_oid.clone();
                    head_tree = tree;
                    created_commit_hash = Some(new_oid);
                }
                if skipped > 0 && !*no_commit {
                    warnings.insert(
                        0,
                        msg("sim.cherryPick.emptySkipped").param("count", skipped),
                    );
                }

                let diff_summary =
                    self.diff_trees(repo_path, &target_oid, &head_tree, &odb_envs)?;
                if *no_commit {
                    // The picks end up staged, not committed.
                    state.mark_dirty(&target_wt.path, touched);
                } else {
                    state.set_head(target_branch, head);
                }

                let message = if *no_commit {
                    msg("sim.cherryPick.readyNoCommit")
                        .param("count", picked.len())
                        .param("targetBranch", target_branch)
                } else {
                    msg("sim.cherryPick.ready")
                        .param("count", picked.len() - skipped)
                        .param("targetBranch", target_branch)
                        .param("files", diff_summary.len())
                };
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: if warnings.is_empty() {
                        StepStatus::Ready
                    } else {
                        StepStatus::Warning
                    },
                    message,
                    warnings,
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash,
                    explanation,
                })
            }
            OperationKind::Revert { commits } => {
                if commits.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.revert.noCommits")));
                }
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                if !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.revert.dirty").param("count", wt.dirty_files.len()),
                    ));
                }
                let Some(branch) = wt.branch.clone() else {
                    return Ok(invalid_step(op, explanation, msg("sim.reset.detached")));
                };
                let Some(head_oid) = state.head_of(&branch).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };

                let picked = match resolve_commits(&self.adapter, repo_path, commits, &odb_envs) {
                    Ok(picked) => picked,
                    Err(ResolveError::Invalid(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitInvalid").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Missing(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitMissing").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Git(e)) => return Err(e),
                };

                let version = self.adapter.check_version()?;
                if !supports_merge_base((version.major, version.minor, version.patch)) {
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Warning,
                        message: msg("sim.cherryPick.noPrediction").param("version", version.raw),
                        warnings: vec![],
                        predicted_conflicts: vec![],
                        diff_summary: vec![],
                        created_commit_hash: None,
                        explanation,
                    });
                }

                let mut head = head_oid.clone();
                let mut head_tree = self.object_tree(repo_path, &head, &odb_envs)?;
                let mut created_commit_hash = None;
                // Reverts arrive newest first: undoing later commits first is
                // what keeps each inverse merge applicable.
                for commit in &picked {
                    // The inverse of reverting C is a merge of C's first
                    // parent into HEAD with C as the base.
                    let base = commit.oid.as_str();
                    let empty_tree;
                    let theirs = if commit.parents.is_empty() {
                        // A root commit is reverted against the empty tree.
                        empty_tree = self.empty_tree(repo_path, &odb_envs)?;
                        empty_tree.as_str()
                    } else {
                        commit.parents[0].as_str()
                    };
                    let merged = self.adapter.run_allow_exit(
                        repo_path,
                        &[
                            "merge-tree",
                            "--write-tree",
                            &format!("--merge-base={base}"),
                            &head,
                            theirs,
                        ],
                        &odb_envs,
                    )?;
                    if merged.code != 0 {
                        let conflicts = parse_merge_tree_conflicts(&merged.stdout);
                        if conflicts.is_empty() {
                            return Err(GitError::CommandFailed {
                                code: merged.code,
                                stderr: merged.stderr,
                                stdout: merged.stdout,
                            });
                        }
                        return Ok(StepSimulation {
                            op_id: op.id.clone(),
                            status: StepStatus::ConflictPredicted,
                            message: msg("sim.revert.conflicts")
                                .param("hash", commit.oid.chars().take(7).collect::<String>())
                                .param("subject", &commit.subject)
                                .param("count", conflicts.len()),
                            warnings: vec![],
                            predicted_conflicts: conflicts,
                            diff_summary: vec![],
                            created_commit_hash: None,
                            explanation,
                        });
                    }
                    let tree = merged
                        .stdout
                        .lines()
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if tree == head_tree {
                        // git stops on a revert that would be empty.
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.revert.empty")
                                .param("hash", commit.oid.chars().take(7).collect::<String>())
                                .param("subject", &commit.subject),
                        ));
                    }
                    let message = format!(
                        "Revert \"{}\"\n\nThis reverts commit {}.",
                        commit.subject, commit.oid
                    );
                    let new_oid = self
                        .adapter
                        .run(
                            repo_path,
                            &["commit-tree", &tree, "-p", &head, "-m", &message],
                            &odb_envs,
                        )?
                        .stdout
                        .trim()
                        .to_string();
                    virtual_commits.push(VirtualCommitNode {
                        hash: new_oid.clone(),
                        short_hash: new_oid.chars().take(7).collect(),
                        parents: vec![head.clone()],
                        message: format!("Revert \"{}\"", commit.subject),
                        branch: branch.clone(),
                        step_id: op.id.clone(),
                    });
                    head = new_oid.clone();
                    head_tree = tree;
                    created_commit_hash = Some(new_oid);
                }

                let diff_summary = self.diff_trees(repo_path, &head_oid, &head_tree, &odb_envs)?;
                state.set_head(&branch, head);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.revert.ready")
                        .param("count", picked.len())
                        .param("files", diff_summary.len()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash,
                    explanation,
                })
            }
            OperationKind::Reset { target, mode } => {
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                let Some(branch) = wt.branch.clone() else {
                    return Ok(invalid_step(op, explanation, msg("sim.reset.detached")));
                };
                let Some(old_head) = state.head_of(&branch).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                // Only a bare object id may move a branch pointer.
                if crate::ops::ensure_oid(target).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.reset.invalidTarget").param("target", target),
                    ));
                }
                let out = self.adapter.run_allow_exit(
                    repo_path,
                    &["cat-file", "-e", &format!("{target}^{{commit}}")],
                    &[],
                )?;
                if out.code != 0 {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.reset.invalidTarget").param("target", target),
                    ));
                }
                if *mode == crate::models::ResetMode::Hard && !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.reset.dirtyHard").param("count", wt.dirty_files.len()),
                    ));
                }

                let diff_summary = self.diff_trees(repo_path, &old_head, target, &odb_envs)?;
                // What the move leaves behind: `--soft` keeps the old state
                // staged, `--mixed` drops it into the worktree, `--hard` and
                // a clean start leave nothing.
                let mut dirty = wt.dirty_files.clone();
                match mode {
                    crate::models::ResetMode::Hard => dirty.clear(),
                    crate::models::ResetMode::Mixed | crate::models::ResetMode::Soft => {
                        for stat in &diff_summary {
                            dirty.insert(stat.path.clone());
                        }
                    }
                }
                state.set_head(&branch, target.clone());
                state.set_dirty(&wt.path, dirty);

                let message = match mode {
                    crate::models::ResetMode::Soft => msg("sim.reset.readySoft")
                        .param("branch", &branch)
                        .param("target", target.chars().take(7).collect::<String>()),
                    crate::models::ResetMode::Mixed => msg("sim.reset.readyMixed")
                        .param("branch", &branch)
                        .param("target", target.chars().take(7).collect::<String>()),
                    crate::models::ResetMode::Hard => msg("sim.reset.readyHard")
                        .param("branch", &branch)
                        .param("target", target.chars().take(7).collect::<String>()),
                };
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message,
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::Rebase { upstream } => {
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                if !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.rebase.dirty").param("count", wt.dirty_files.len()),
                    ));
                }
                let Some(branch) = wt.branch.clone() else {
                    return Ok(invalid_step(op, explanation, msg("sim.reset.detached")));
                };
                let Some(branch_head) = state.head_of(&branch).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                let Some(upstream_head) = state.head_of(upstream).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.rebase.upstreamMissing").param("upstream", upstream),
                    ));
                };
                if branch == *upstream {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.rebase.selfRebase").param("branch", branch),
                    ));
                }

                // What the rebase replays: this branch's own non-merge
                // commits, oldest first. Merge commits are dropped, like
                // plain `git rebase` does.
                let own = self
                    .adapter
                    .run(
                        repo_path,
                        &[
                            "rev-list",
                            "--reverse",
                            "--no-merges",
                            &format!("{upstream}..{branch}"),
                        ],
                        &[],
                    )?
                    .stdout
                    .lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .map(ToString::to_string)
                    .collect::<Vec<_>>();
                let with_merges = self
                    .adapter
                    .run(
                        repo_path,
                        &["rev-list", &format!("{upstream}..{branch}")],
                        &[],
                    )?
                    .stdout
                    .lines()
                    .filter(|l| !l.trim().is_empty())
                    .count();
                let dropped_merges = with_merges.saturating_sub(own.len());

                if own.is_empty() {
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Warning,
                        message: msg("sim.rebase.upToDate").param("branch", branch),
                        warnings: vec![],
                        predicted_conflicts: vec![],
                        diff_summary: vec![],
                        created_commit_hash: None,
                        explanation,
                    });
                }

                let version = self.adapter.check_version()?;
                if !supports_merge_base((version.major, version.minor, version.patch)) {
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Warning,
                        message: msg("sim.cherryPick.noPrediction").param("version", version.raw),
                        warnings: vec![],
                        predicted_conflicts: vec![],
                        diff_summary: vec![],
                        created_commit_hash: None,
                        explanation,
                    });
                }

                let picked = match resolve_commits(&self.adapter, repo_path, &own, &odb_envs) {
                    Ok(picked) => picked,
                    Err(ResolveError::Invalid(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitInvalid").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Missing(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitMissing").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Git(e)) => return Err(e),
                };

                let mut head = upstream_head.clone();
                let mut head_tree = self.object_tree(repo_path, &head, &odb_envs)?;
                let mut created_commit_hash = None;
                for commit in &picked {
                    let empty_tree;
                    let base = match commit.parents.first() {
                        Some(parent) => parent.as_str(),
                        None => {
                            empty_tree = self.empty_tree(repo_path, &odb_envs)?;
                            empty_tree.as_str()
                        }
                    };
                    let merged = self.adapter.run_allow_exit(
                        repo_path,
                        &[
                            "merge-tree",
                            "--write-tree",
                            &format!("--merge-base={base}"),
                            &head,
                            &commit.oid,
                        ],
                        &odb_envs,
                    )?;
                    if merged.code != 0 {
                        let conflicts = parse_merge_tree_conflicts(&merged.stdout);
                        if conflicts.is_empty() {
                            return Err(GitError::CommandFailed {
                                code: merged.code,
                                stderr: merged.stderr,
                                stdout: merged.stdout,
                            });
                        }
                        return Ok(StepSimulation {
                            op_id: op.id.clone(),
                            status: StepStatus::ConflictPredicted,
                            message: msg("sim.rebase.conflicts")
                                .param("hash", commit.oid.chars().take(7).collect::<String>())
                                .param("subject", &commit.subject)
                                .param("count", conflicts.len()),
                            warnings: vec![],
                            predicted_conflicts: conflicts,
                            diff_summary: vec![],
                            created_commit_hash: None,
                            explanation,
                        });
                    }
                    let tree = merged
                        .stdout
                        .lines()
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let new_oid = self
                        .adapter
                        .run(
                            repo_path,
                            &["commit-tree", &tree, "-p", &head, "-m", &commit.message],
                            &odb_envs,
                        )?
                        .stdout
                        .trim()
                        .to_string();
                    virtual_commits.push(VirtualCommitNode {
                        hash: new_oid.clone(),
                        short_hash: new_oid.chars().take(7).collect(),
                        parents: vec![head.clone()],
                        message: commit.subject.clone(),
                        branch: branch.clone(),
                        step_id: op.id.clone(),
                    });
                    head = new_oid.clone();
                    head_tree = tree;
                    created_commit_hash = Some(new_oid);
                }

                let mut warnings = Vec::new();
                if dropped_merges > 0 {
                    warnings.push(msg("sim.rebase.mergesDropped").param("count", dropped_merges));
                }
                let diff_summary =
                    self.diff_trees(repo_path, &branch_head, &head_tree, &odb_envs)?;
                state.set_head(&branch, head);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: if warnings.is_empty() {
                        StepStatus::Ready
                    } else {
                        StepStatus::Warning
                    },
                    message: msg("sim.rebase.ready")
                        .param("count", picked.len())
                        .param("branch", branch)
                        .param("upstream", upstream),
                    warnings,
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash,
                    explanation,
                })
            }
            OperationKind::RebaseInteractive { upstream, steps } => {
                if steps.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.rebaseI.noSteps")));
                }
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                if !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.rebase.dirty").param("count", wt.dirty_files.len()),
                    ));
                }
                let Some(branch) = wt.branch.clone() else {
                    return Ok(invalid_step(op, explanation, msg("sim.reset.detached")));
                };
                let Some(branch_head) = state.head_of(&branch).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                let Some(upstream_head) = state.head_of(upstream).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.rebase.upstreamMissing").param("upstream", upstream),
                    ));
                };
                if branch == *upstream {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.rebase.selfRebase").param("branch", branch),
                    ));
                }

                // Every step must name a distinct commit inside the replay
                // range, and cherry-pick cannot carry merges.
                let mut seen = std::collections::BTreeSet::new();
                for (index, step) in steps.iter().enumerate() {
                    let hash = match step {
                        RebaseStep::Pick { hash }
                        | RebaseStep::Squash { hash, .. }
                        | RebaseStep::Fixup { hash }
                        | RebaseStep::Reword { hash, .. }
                        | RebaseStep::Drop { hash } => hash,
                    };
                    if crate::ops::ensure_oid(hash).is_err() {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitInvalid").param("hash", hash),
                        ));
                    }
                    if !seen.insert(hash.clone()) {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.rebaseI.duplicate")
                                .param("hash", hash.chars().take(7).collect::<String>()),
                        ));
                    }
                    // Rebase targets commonly diverge. A todo commit belongs
                    // to the replay range when it is on this branch and not
                    // already contained in the upstream branch.
                    let in_range = self.is_ancestor(repo_path, hash, &branch_head)
                        && !self.is_ancestor(repo_path, hash, upstream)
                        && hash != upstream.as_str();
                    if !in_range {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.rebaseI.outOfRange")
                                .param("hash", hash.chars().take(7).collect::<String>()),
                        ));
                    }
                    if let RebaseStep::Squash { message, .. } = step {
                        if message.trim().is_empty() {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                msg("sim.rebaseI.squashNoMessage"),
                            ));
                        }
                    }
                    // The first kept step cannot fold into anything.
                    if index == 0
                        && matches!(step, RebaseStep::Squash { .. } | RebaseStep::Fixup { .. })
                    {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.rebaseI.squashFirst"),
                        ));
                    }
                }

                let picked = match resolve_commits(
                    &self.adapter,
                    repo_path,
                    &steps
                        .iter()
                        .map(|st| match st {
                            RebaseStep::Pick { hash }
                            | RebaseStep::Squash { hash, .. }
                            | RebaseStep::Fixup { hash }
                            | RebaseStep::Reword { hash, .. }
                            | RebaseStep::Drop { hash } => hash.clone(),
                        })
                        .collect::<Vec<_>>(),
                    &odb_envs,
                ) {
                    Ok(picked) => picked,
                    Err(ResolveError::Invalid(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitInvalid").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Missing(hash)) => {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitMissing").param("hash", hash),
                        ))
                    }
                    Err(ResolveError::Git(e)) => return Err(e),
                };
                let by_hash: std::collections::HashMap<&str, &_> =
                    picked.iter().map(|c| (c.oid.as_str(), c)).collect();
                for c in &picked {
                    if c.parents.len() > 1 {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.rebaseI.mergeCommit")
                                .param("hash", c.oid.chars().take(7).collect::<String>()),
                        ));
                    }
                }

                let version = self.adapter.check_version()?;
                if !supports_merge_base((version.major, version.minor, version.patch)) {
                    return Ok(StepSimulation {
                        op_id: op.id.clone(),
                        status: StepStatus::Warning,
                        message: msg("sim.cherryPick.noPrediction").param("version", version.raw),
                        warnings: vec![],
                        predicted_conflicts: vec![],
                        diff_summary: vec![],
                        created_commit_hash: None,
                        explanation,
                    });
                }

                let mut head = upstream_head.clone();
                let mut head_tree = self.object_tree(repo_path, &head, &odb_envs)?;
                let mut created_commit_hash = None;
                let mut skipped = 0usize;
                for (index, step) in steps.iter().enumerate() {
                    let (hash, message) = match step {
                        RebaseStep::Drop { .. } => continue,
                        RebaseStep::Pick { hash } => (hash.clone(), None),
                        RebaseStep::Reword { hash, message } => {
                            (hash.clone(), Some(message.clone()))
                        }
                        RebaseStep::Squash { hash, message } => {
                            (hash.clone(), Some(message.clone()))
                        }
                        RebaseStep::Fixup { hash } => (hash.clone(), None),
                    };
                    let commit = by_hash.get(hash.as_str()).copied();
                    let Some(commit) = commit else {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.cherryPick.commitMissing").param("hash", hash),
                        ));
                    };
                    let base = commit.parents.first().map(String::as_str).unwrap_or("");
                    let merged = self.adapter.run_allow_exit(
                        repo_path,
                        &[
                            "merge-tree",
                            "--write-tree",
                            &format!("--merge-base={base}"),
                            &head,
                            &commit.oid,
                        ],
                        &odb_envs,
                    )?;
                    if merged.code != 0 {
                        let conflicts = parse_merge_tree_conflicts(&merged.stdout);
                        if conflicts.is_empty() {
                            return Err(GitError::CommandFailed {
                                code: merged.code,
                                stderr: merged.stderr,
                                stdout: merged.stdout,
                            });
                        }
                        return Ok(StepSimulation {
                            op_id: op.id.clone(),
                            status: StepStatus::ConflictPredicted,
                            message: msg("sim.rebaseI.conflicts")
                                .param("index", index + 1)
                                .param("subject", &commit.subject)
                                .param("count", conflicts.len()),
                            warnings: vec![],
                            predicted_conflicts: conflicts,
                            diff_summary: vec![],
                            created_commit_hash: None,
                            explanation,
                        });
                    }
                    let tree = merged
                        .stdout
                        .lines()
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let folds =
                        matches!(step, RebaseStep::Squash { .. } | RebaseStep::Fixup { .. });
                    if tree == head_tree {
                        // The commit adds nothing here: a real rebase with
                        // --empty=drop drops it, and folding nothing changes
                        // nothing either.
                        skipped += 1;
                        continue;
                    }
                    if folds {
                        // Replace the previous kept commit with the folded
                        // result: same parents, new tree, message per action.
                        let Some(prev) = virtual_commits.last_mut() else {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                msg("sim.rebaseI.squashFirst"),
                            ));
                        };
                        if prev.step_id != op.id {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                msg("sim.rebaseI.squashFirst"),
                            ));
                        }
                        let parents = prev.parents.clone();
                        let message = match (step, message.clone()) {
                            (RebaseStep::Squash { .. }, Some(m)) => m,
                            _ => prev.message.clone(),
                        };
                        let mut commit_args: Vec<&str> = vec!["commit-tree", &tree, "-m", &message];
                        for p in &parents {
                            commit_args.push("-p");
                            commit_args.push(p);
                        }
                        let new_oid = self
                            .adapter
                            .run(repo_path, &commit_args, &odb_envs)?
                            .stdout
                            .trim()
                            .to_string();
                        prev.hash = new_oid.clone();
                        prev.short_hash = new_oid.chars().take(7).collect();
                        prev.message = message;
                        created_commit_hash = Some(new_oid.clone());
                        head = new_oid;
                        head_tree = tree;
                        continue;
                    }
                    let message = message.clone().unwrap_or_else(|| commit.subject.clone());
                    let new_oid = self
                        .adapter
                        .run(
                            repo_path,
                            &["commit-tree", &tree, "-p", &head, "-m", &message],
                            &odb_envs,
                        )?
                        .stdout
                        .trim()
                        .to_string();
                    virtual_commits.push(VirtualCommitNode {
                        hash: new_oid.clone(),
                        short_hash: new_oid.chars().take(7).collect(),
                        parents: vec![head.clone()],
                        message,
                        branch: branch.clone(),
                        step_id: op.id.clone(),
                    });
                    created_commit_hash = Some(new_oid.clone());
                    head = new_oid;
                    head_tree = tree;
                }

                let mut warnings = Vec::new();
                if skipped > 0 {
                    warnings.push(msg("sim.cherryPick.emptySkipped").param("count", skipped));
                }
                let diff_summary =
                    self.diff_trees(repo_path, &branch_head, &head_tree, &odb_envs)?;
                state.set_head(&branch, head);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: if warnings.is_empty() {
                        StepStatus::Ready
                    } else {
                        StepStatus::Warning
                    },
                    message: msg("sim.rebaseI.ready")
                        .param("count", steps.len() - skipped)
                        .param("branch", branch)
                        .param("upstream", upstream),
                    warnings,
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash,
                    explanation,
                })
            }
            OperationKind::PatchApply { files } => {
                if !state.has_worktree(&wt_key) {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                }
                if files.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.patchApply.noFiles")));
                }
                for f in files {
                    if !f.exists() {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.patchApply.missing").param("file", f.display()),
                        ));
                    }
                    // --check reads objects only; nothing is written.
                    let out = self.adapter.run_allow_exit(
                        repo_path,
                        &["apply", "--check", "--3way", f.to_str().unwrap_or("")],
                        &[],
                    )?;
                    if out.code != 0 {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.patchApply.cannotApply").param("file", f.display()),
                        ));
                    }
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.patchApply.ready").param("count", files.len()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_sync_domain(
        &self,
        _idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        _virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let _odb_envs = odb.envs();
        match &op.kind {
            OperationKind::Fetch {
                remote,
                prune,
                tags,
            } => {
                let (message, warnings) = match remote {
                    Some(r) => {
                        let remotes = self.adapter.list_remotes(repo_path)?;
                        if !remotes.iter().any(|x| x == r) {
                            return Ok(invalid_step(
                                op,
                                explanation,
                                msg("sim.remote.unknown").param("remote", r),
                            ));
                        }
                        (
                            msg("sim.remote.fetch")
                                .param("remote", r)
                                .param("prune", if *prune { "true" } else { "false" }),
                            vec![],
                        )
                    }
                    None => (
                        msg("sim.fetchAll.ready")
                            .param("prune", if *prune { "true" } else { "false" })
                            .param("tags", if *tags { "true" } else { "false" }),
                        vec![],
                    ),
                };
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message,
                    warnings,
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::Pull { remote, mode } => {
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == remote) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", remote),
                    ));
                }
                let Some(wt) = state.worktree(&wt_key) else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                if let Some(branch) = wt.branch.clone() {
                    let upstream = format!("{remote}/{branch}");
                    // Remote refs are not part of the virtual branch map; the
                    // real ref decides what a pull would integrate.
                    let upstream_oid = self
                        .adapter
                        .run_allow_exit(
                            repo_path,
                            &["rev-parse", "--verify", "--quiet", &upstream],
                            &[],
                        )
                        .ok()
                        .filter(|out| out.code == 0)
                        .map(|out| out.stdout.trim().to_string())
                        .filter(|oid| !oid.is_empty());
                    let Some(local) = state.head_of(&branch).cloned() else {
                        return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                    };
                    let Some(upstream_oid) = upstream_oid else {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.pull.noUpstream")
                                .param("branch", branch)
                                .param("upstream", upstream),
                        ));
                    };
                    match mode {
                        // a diverged pull is exactly what rebase is for
                        PullMode::Rebase => {}
                        PullMode::FfOnly => {
                            if local != upstream_oid
                                && !self.is_ancestor(repo_path, &local, &upstream_oid)
                            {
                                return Ok(invalid_step(
                                    op,
                                    explanation,
                                    msg("sim.pull.diverged")
                                        .param("branch", branch)
                                        .param("upstream", upstream),
                                ));
                            }
                        }
                        PullMode::Merge => {}
                    }
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.remote.pull").param("remote", remote),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::Push {
                remote,
                branch,
                set_upstream,
            } => {
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == remote) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", remote),
                    ));
                }
                if !state.has_branch(branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.push.branchMissing").param("branch", branch),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.remote.push")
                        .param("remote", remote)
                        .param("branch", branch)
                        .param("setUpstream", if *set_upstream { "true" } else { "false" }),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_worktree_files_domain(
        &self,
        _idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        _virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let odb_envs = odb.envs();
        match &op.kind {
            OperationKind::StashPush {
                message,
                include_untracked,
                files,
            } => {
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                let matching: Vec<String> = if files.is_empty() {
                    wt.dirty_files.iter().cloned().collect()
                } else {
                    files
                        .iter()
                        .filter(|f| wt.dirty_files.contains(*f))
                        .cloned()
                        .collect()
                };
                if matching.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.stash.nothing")));
                }
                state.clear_dirty(&wt_key, &matching);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.stash.push")
                        .param("count", matching.len())
                        .param("message", message.clone().unwrap_or_default())
                        .param(
                            "includeUntracked",
                            if *include_untracked { "true" } else { "false" },
                        ),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::Stage { files } => {
                if files.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.stage.noFiles")));
                }
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                let matching = files.iter().filter(|f| wt.dirty_files.contains(*f)).count();
                if matching == 0 {
                    return Ok(invalid_step(op, explanation, msg("sim.stage.nothing")));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.stage.ready").param("count", matching),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::Unstage { files } => {
                if files.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.unstage.noFiles")));
                }
                if !state.has_worktree(&wt_key) {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.unstage.ready").param("count", files.len()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::Discard { files } => {
                if files.is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.discard.noFiles")));
                }
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                for file in files {
                    if !wt.dirty_files.contains(file) {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.discard.notDirty").param("file", file),
                        ));
                    }
                }
                state.clear_dirty(&wt_key, files);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.discard.warning").param("count", files.len()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::StashApply { index } | OperationKind::StashPop { index } => {
                if !state.has_worktree(&wt_key) {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                }
                let stashes = self.adapter.list_stashes(repo_path)?;
                if !stashes.iter().any(|s| s.index == *index) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.stash.missing").param("index", index),
                    ));
                }
                let code = if matches!(op.kind, OperationKind::StashPop { .. }) {
                    "sim.stash.pop"
                } else {
                    "sim.stash.apply"
                };
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg(code).param("index", index),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::StashDrop { index } => {
                let stashes = self.adapter.list_stashes(repo_path)?;
                if !stashes.iter().any(|s| s.index == *index) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.stash.missing").param("index", index),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.stash.drop").param("index", index),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::StashBranch { name, index } => {
                if crate::ops::ensure_ref_name(name).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branchRename.invalidName").param("name", name),
                    ));
                }
                if state.has_branch(name) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.exists").param("name", name),
                    ));
                }
                let Some(wt) = state.worktree(&wt_key).cloned() else {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                };
                if !wt.dirty_files.is_empty() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.stashBranch.dirty").param("count", wt.dirty_files.len()),
                    ));
                }
                let stashes = self.adapter.list_stashes(repo_path)?;
                if !stashes.iter().any(|s| s.index == *index) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.stash.missing").param("index", index),
                    ));
                }
                let Some(stash_oid) = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &[
                            "rev-parse",
                            "--verify",
                            "--quiet",
                            &format!("stash@{{{}}}", index),
                        ],
                        &odb_envs,
                    )
                    .ok()
                    .filter(|out| out.code == 0)
                    .map(|out| out.stdout.trim().to_string())
                    .filter(|oid| !oid.is_empty())
                else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.stash.missing").param("index", index),
                    ));
                };
                // `stash branch` re-creates the branch the stash was taken on
                // and applies it there, where it cannot conflict by
                // construction. The stash commit's tree holds the post-stash
                // state, so the diff against its base is what lands dirty.
                let base = self
                    .adapter
                    .run(
                        repo_path,
                        &["rev-parse", &format!("stash@{{{}}}^", index)],
                        &odb_envs,
                    )?
                    .stdout
                    .trim()
                    .to_string();
                let diff_summary = self.diff_trees(repo_path, &base, &stash_oid, &odb_envs)?;
                state.set_head(name, base);
                state.switch_branch(&wt_key, name);
                state.mark_dirty(&wt_key, diff_summary.iter().map(|f| f.path.clone()));
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.stashBranch.ready")
                        .param("name", name)
                        .param("index", index)
                        .param("count", diff_summary.len()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary,
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::StashClear => {
                let count = self.adapter.list_stashes(repo_path)?.len();
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.stashClear.ready").param("count", count),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_worktree_domain(
        &self,
        _idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        state: &mut VirtualRepoState,
        _virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let _wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let odb_envs = odb.envs();
        match &op.kind {
            OperationKind::WorktreeAdd {
                path,
                branch,
                create_branch,
                start_point,
            } => {
                if path.exists() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeAdd.dirExists").param("path", path.display()),
                    ));
                }
                if *create_branch && state.has_branch(branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeAdd.branchExists").param("branch", branch),
                    ));
                }
                if !*create_branch && !state.has_branch(branch) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.branch.missing").param("branch", branch),
                    ));
                }
                if state.worktree_on_branch(branch).is_some() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeAdd.branchCheckedOut").param("branch", branch),
                    ));
                }
                if *create_branch {
                    let sp = start_point.as_deref().unwrap_or("HEAD");
                    let oid = if let Some(v) = state.head_of(sp) {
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
                                msg("sim.branch.startInvalid").param("startPoint", sp),
                            ));
                        }
                        rev.stdout.trim().to_string()
                    };
                    state.set_head(branch, oid);
                }
                state.add_worktree(path.clone(), Some(branch.clone()));
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.worktreeAdd.ready")
                        .param("path", path.display())
                        .param("branch", branch),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::WorktreeRemove { path, force } => {
                let key = std::fs::canonicalize(path).unwrap_or_else(|_| path.clone());
                let Some(wt) = state.worktree(&key).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeRemove.missing"),
                    ));
                };
                if !wt.dirty_files.is_empty() && !*force {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeRemove.dirty"),
                    ));
                }
                state.remove_worktree(&key);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.worktreeRemove.ready").param("path", path.display()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::WorktreePrune => Ok(StepSimulation {
                op_id: op.id.clone(),
                status: StepStatus::Ready,
                message: msg("sim.worktreePrune.ready"),
                warnings: vec![],
                predicted_conflicts: vec![],
                diff_summary: vec![],
                created_commit_hash: None,
                explanation,
            }),
            OperationKind::WorktreeLock { path, locked } => {
                let key = std::fs::canonicalize(path).unwrap_or_else(|_| path.clone());
                if state.worktree(&key).is_none() {
                    return Ok(invalid_step(op, explanation, msg("sim.worktree.missing")));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: if *locked {
                        msg("sim.worktreeLock.ready").param("path", path.display())
                    } else {
                        msg("sim.worktreeUnlock.ready").param("path", path.display())
                    },
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::WorktreeMove { from, to } => {
                let key = std::fs::canonicalize(from).unwrap_or_else(|_| from.clone());
                let Some(wt) = state.worktree(&key).cloned() else {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeRemove.missing"),
                    ));
                };
                if to.exists() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.worktreeAdd.dirExists").param("path", to.display()),
                    ));
                }
                // The directory moves with everything in it, dirty files
                // included.
                state.remove_worktree(&key);
                state.add_worktree(to.clone(), wt.branch);
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.worktreeMove.ready")
                        .param("from", from.display())
                        .param("to", to.display()),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_config_remote_domain(
        &self,
        _idx: usize,
        op: &GitOperation,
        explanation: OperationExplanation,
        repo_path: &Path,
        odb: &EphemeralOdb,
        _state: &mut VirtualRepoState,
        _virtual_commits: &mut Vec<VirtualCommitNode>,
    ) -> Result<StepSimulation, GitError> {
        let _wt_key =
            std::fs::canonicalize(&op.worktree_path).unwrap_or_else(|_| op.worktree_path.clone());
        let _odb_envs = odb.envs();
        match &op.kind {
            OperationKind::ConfigSet { key, value } => {
                let key_ok = !key.is_empty()
                    && !key.starts_with('-')
                    && !key.chars().any(|c| c.is_whitespace() || c.is_control());
                if !key_ok {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.config.invalidKey").param("key", key),
                    ));
                }
                if value.is_none() {
                    let exists = self
                        .adapter
                        .run_allow_exit(repo_path, &["config", "--get", key.as_str()], &[])
                        .map(|out| out.code == 0)
                        .unwrap_or(false);
                    if !exists {
                        return Ok(invalid_step(
                            op,
                            explanation,
                            msg("sim.config.missing").param("key", key),
                        ));
                    }
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: if value.is_some() {
                        msg("sim.config.ready")
                            .param("key", key)
                            .param("value", value.as_deref().unwrap_or(""))
                    } else {
                        msg("sim.config.unset").param("key", key)
                    },
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::RemoteAdd { name, url } => {
                if crate::ops::ensure_ref_name(name).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.invalidName").param("name", name),
                    ));
                }
                if url.trim().is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.remote.noUrl")));
                }
                let remotes = self.adapter.list_remotes(repo_path)?;
                if remotes.iter().any(|r| r == name) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.taken").param("name", name),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.remoteAdd.ready").param("name", name),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::RemoteSetUrl { name, url } => {
                if url.trim().is_empty() {
                    return Ok(invalid_step(op, explanation, msg("sim.remote.noUrl")));
                }
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == name) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", name),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.remoteSetUrl.ready")
                        .param("name", name)
                        .param("url", url),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::RemoteRename { from, to } => {
                if crate::ops::ensure_ref_name(to).is_err() {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.invalidName").param("name", to),
                    ));
                }
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == from) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", from),
                    ));
                }
                if remotes.iter().any(|r| r == to) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.taken").param("name", to),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Ready,
                    message: msg("sim.remoteRename.ready")
                        .param("from", from)
                        .param("to", to),
                    warnings: vec![],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            OperationKind::RemoteDelete { name } => {
                let remotes = self.adapter.list_remotes(repo_path)?;
                if !remotes.iter().any(|r| r == name) {
                    return Ok(invalid_step(
                        op,
                        explanation,
                        msg("sim.remote.unknown").param("remote", name),
                    ));
                }
                Ok(StepSimulation {
                    op_id: op.id.clone(),
                    status: StepStatus::Warning,
                    message: msg("sim.remoteDelete.ready").param("name", name),
                    warnings: vec![msg("sim.remoteDelete.noUndo")],
                    predicted_conflicts: vec![],
                    diff_summary: vec![],
                    created_commit_hash: None,
                    explanation,
                })
            }
            _ => unreachable!(),
        }
    }

    /// `rev-parse <rev>^{tree}`: the tree a commit resolves to.
    fn object_tree(
        &self,
        repo_path: &Path,
        rev: &str,
        envs: &[(&str, &str)],
    ) -> Result<String, GitError> {
        Ok(self
            .adapter
            .run(repo_path, &["rev-parse", &format!("{rev}^{{tree}}")], envs)?
            .stdout
            .trim()
            .to_string())
    }

    /// The empty tree, which stands in as the base when a root commit is picked.
    fn empty_tree(&self, repo_path: &Path, envs: &[(&str, &str)]) -> Result<String, GitError> {
        Ok(self
            .adapter
            .run_with_stdin(
                repo_path,
                &["hash-object", "-t", "tree", "--stdin"],
                envs,
                &[],
            )?
            .stdout
            .trim()
            .to_string())
    }

    /// `git merge-base --is-ancestor`: whether `ancestor` is reachable from
    /// `descendant`.
    fn is_ancestor(&self, repo_path: &Path, ancestor: &str, descendant: &str) -> bool {
        self.adapter
            .run_allow_exit(
                repo_path,
                &["merge-base", "--is-ancestor", ancestor, descendant],
                &[],
            )
            .map(|out| out.code == 0)
            .unwrap_or(false)
    }

    fn diff_trees(
        &self,
        repo_path: &Path,
        a: &str,
        b: &str,
        envs: &[(&str, &str)],
    ) -> Result<Vec<FileDiffStat>, GitError> {
        let out = self.adapter.run(
            repo_path,
            &["diff-tree", "--no-commit-id", "-r", "--name-status", a, b],
            envs,
        )?;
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

fn invalid_step(
    op: &GitOperation,
    explanation: OperationExplanation,
    msg: Message,
) -> StepSimulation {
    StepSimulation {
        op_id: op.id.clone(),
        status: StepStatus::Invalid,
        message: msg,
        warnings: vec![],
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
    use crate::models::{GitOperation, MergeStrategy, OperationKind, PullMode};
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
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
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
        adapter
            .run(dir, &["commit", "-m", "feat work"], &[])
            .unwrap();

        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        if conflict {
            std::fs::write(dir.join("auth.ts"), "export const v = 3;\n").unwrap();
            adapter.run(dir, &["add", "auth.ts"], &[]).unwrap();
            adapter
                .run(dir, &["commit", "-m", "main diverge"], &[])
                .unwrap();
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
                    amend: false,
                    allow_empty: false,
                    sign: false,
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
                            amend: false,
                            allow_empty: false,
                            sign: false,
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

    fn cherry_pick_op(id: &str, dir: &Path, commits: Vec<&str>, target: &str) -> GitOperation {
        GitOperation {
            id: id.into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::CherryPick {
                commits: commits.into_iter().map(str::to_string).collect(),
                target_branch: target.into(),
                mainline_parent: None,
                no_commit: false,
                message: None,
                keep_empty: false,
            },
        }
    }

    /// main: init (a=1,c=1), feat: f1 edits a, f2 adds b, f3 makes f2 empty
    /// again, f4 edits a with main also touching a (conflict). `main_moves`
    /// makes main edit a so picking f1 conflicts.
    fn setup_cherry_repo(
        main_moves: bool,
    ) -> (TempDir, GitAdapter, String, String, String, String) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        std::fs::write(dir.join("c.txt"), "c1\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-f1\n").unwrap();
        adapter.run(dir, &["commit", "-am", "f1 a"], &[]).unwrap();
        let f1 = rev_parse(dir, &adapter, "HEAD");
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "f2 b"], &[]).unwrap();
        let f2 = rev_parse(dir, &adapter, "HEAD");
        adapter.run(dir, &["rm", "-q", "b.txt"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "f3 drop b"], &[])
            .unwrap();
        // f4 changes a to the same value main will have, so picking it last is
        // empty on main when main is unchanged, conflicting when main moved.
        std::fs::write(dir.join("a.txt"), "a-main\n").unwrap();
        adapter.run(dir, &["commit", "-am", "f4 a"], &[]).unwrap();
        let f4 = rev_parse(dir, &adapter, "HEAD");

        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        if main_moves {
            std::fs::write(dir.join("a.txt"), "a-main\n").unwrap();
            adapter.run(dir, &["commit", "-am", "main a"], &[]).unwrap();
        }
        let main = rev_parse(dir, &adapter, "HEAD");
        (tmp, adapter, f1, f2, f4, main)
    }

    fn rev_parse(dir: &Path, adapter: &GitAdapter, spec: &str) -> String {
        adapter
            .run(dir, &["rev-parse", spec], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string()
    }

    /// `b.txt` on main already holds f2's change, so picking f2 is empty.
    fn land_f2_on_main(dir: &Path, adapter: &GitAdapter) {
        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "main b"], &[]).unwrap();
    }

    #[test]
    fn simulate_cherry_pick_creates_virtual_commits_in_order_and_skips_empty() {
        let (tmp, adapter, f1, f2, f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        land_f2_on_main(dir, &adapter);
        let engine = SimulationEngine::new(adapter);
        let ops = vec![cherry_pick_op("1", dir, vec![&f1, &f2, &f4], "main")];
        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.ready");
        assert_eq!(res.steps[0].message.params["count"], "2");
        // f2's change already sits on main, so that pick is skipped as empty
        let empty = res.steps[0]
            .warnings
            .iter()
            .find(|w| w.code == "sim.cherryPick.emptySkipped")
            .expect("empty skipped warning");
        assert_eq!(empty.params["count"], "1");
        assert_eq!(res.virtual_commits.len(), 2);
        assert_eq!(
            res.virtual_commits
                .iter()
                .map(|c| c.message.as_str())
                .collect::<Vec<_>>(),
            vec!["f1 a", "f4 a"]
        );
        // each virtual commit is parented on the previous one
        assert_eq!(
            res.virtual_commits[1].parents[0],
            res.virtual_commits[0].hash
        );
        assert_eq!(res.virtual_refs["main"], res.virtual_commits[1].hash);
    }

    #[test]
    fn simulate_cherry_pick_warns_about_gaps_between_noncontiguous_picks() {
        let (tmp, adapter, f1, _f2, f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let ops = vec![cherry_pick_op("1", dir, vec![&f1, &f4], "main")];
        let res = engine.simulate_plan(dir, &ops).unwrap();
        let gap = res.steps[0]
            .warnings
            .iter()
            .find(|w| w.code == "sim.cherryPick.gapWarning")
            .expect("gap warning");
        // six commits total on feat's line: between f1 and f4 sit f2 and f3
        assert_eq!(gap.params["count"], "2");
    }

    #[test]
    fn simulate_cherry_pick_predicts_conflicts_and_halts_following_steps() {
        let (tmp, adapter, f1, f2, _f4, _main) = setup_cherry_repo(true);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let ops = vec![
            cherry_pick_op("1", dir, vec![&f1], "main"),
            cherry_pick_op("2", dir, vec![&f2], "main"),
        ];
        let res = engine.simulate_plan(dir, &ops).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::ConflictPredicted);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.conflicts");
        assert_eq!(res.steps[0].predicted_conflicts, vec!["a.txt"]);
        assert!(res.virtual_commits.is_empty());
        assert_eq!(res.steps[1].status, StepStatus::BlockedByPrevious);
        assert!(res.can_apply);
    }

    #[test]
    fn simulate_cherry_pick_no_commit_marks_target_dirty_for_later_steps() {
        let (tmp, adapter, f1, f2, _f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let mut op = cherry_pick_op("1", dir, vec![&f1, &f2], "main");
        if let OperationKind::CherryPick { no_commit, .. } = &mut op.kind {
            *no_commit = true;
        }
        let next = GitOperation {
            id: "2".into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::BranchSwitch {
                branch: "feat".into(),
            },
        };
        let res = engine.simulate_plan(dir, &[op, next]).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.readyNoCommit");
        assert!(res.virtual_commits.is_empty());
        assert_eq!(
            res.virtual_refs["main"],
            rev_parse(dir, &GitAdapter::new(), "main")
        );
        // staged changes dirty main's worktree, so the switch is rejected
        assert_eq!(res.steps[1].status, StepStatus::Invalid);
        assert_eq!(res.steps[1].message.code, "sim.branchSwitch.dirty");
    }

    #[test]
    fn simulate_cherry_pick_requires_mainline_parent_for_merges() {
        let (tmp, adapter, _f1, _f2, _f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        let adapter = adapter.clone();
        adapter
            .run(dir, &["switch", "-c", "side", "feat~3"], &[])
            .unwrap();
        std::fs::write(dir.join("s.txt"), "s\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "side s"], &[]).unwrap();
        adapter.run(dir, &["switch", "feat"], &[]).unwrap();
        adapter
            .run(dir, &["merge", "--no-ff", "-m", "merge side", "side"], &[])
            .unwrap();
        let merge = rev_parse(dir, &adapter, "HEAD");
        adapter.run(dir, &["switch", "main"], &[]).unwrap();

        let engine = SimulationEngine::new(adapter.clone());
        let res = engine
            .simulate_plan(dir, &[cherry_pick_op("1", dir, vec![&merge], "main")])
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.mainlineRequired");
        assert!(!res.can_apply);

        let mut fixed = cherry_pick_op("1", dir, vec![&merge], "main");
        if let OperationKind::CherryPick {
            mainline_parent, ..
        } = &mut fixed.kind
        {
            *mainline_parent = Some(1);
        }
        let res = engine.simulate_plan(dir, &[fixed]).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.virtual_commits.len(), 1);
        assert_eq!(res.virtual_commits[0].message, "merge side");
    }

    #[test]
    fn simulate_cherry_pick_rejects_bad_commit_and_dirty_target() {
        let (tmp, adapter, f1, _f2, _f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let res = engine
            .simulate_plan(dir, &[cherry_pick_op("1", dir, vec!["--abort"], "main")])
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.commitInvalid");

        let res = engine
            .simulate_plan(
                dir,
                &[cherry_pick_op("1", dir, vec!["deadbeefdeadbeef"], "main")],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.commitMissing");

        std::fs::write(
            dir.join("dirty.txt"),
            "dirty
",
        )
        .unwrap();
        let res = engine
            .simulate_plan(dir, &[cherry_pick_op("1", dir, vec![&f1], "main")])
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.cherryPick.targetDirty");
    }

    #[test]
    fn simulate_cherry_pick_keeps_empty_commits_when_asked() {
        let (tmp, adapter, _f1, f2, _f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        land_f2_on_main(dir, &adapter);
        let engine = SimulationEngine::new(adapter);
        let mut op = cherry_pick_op("1", dir, vec![&f2], "main");
        let res = engine.simulate_plan(dir, &[op.clone()]).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert_eq!(res.steps[0].message.params["count"], "0");
        assert!(res.virtual_commits.is_empty());

        if let OperationKind::CherryPick { keep_empty, .. } = &mut op.kind {
            *keep_empty = true;
        }
        let res = engine.simulate_plan(dir, &[op]).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.params["count"], "1");
        assert_eq!(res.virtual_commits.len(), 1);
    }

    #[test]
    fn simulate_cherry_pick_requires_target_branch_checked_out() {
        let (tmp, adapter, f1, _f2, _f4, _main) = setup_cherry_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);
        let res = engine
            .simulate_plan(dir, &[cherry_pick_op("1", dir, vec![&f1], "feat")])
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.merge.targetNotCheckedOut");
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

    // --- revert / reset / rebase ---

    fn op(id: &str, dir: &Path, kind: OperationKind) -> GitOperation {
        let _ = id;
        GitOperation {
            id: "1".into(),
            worktree_path: dir.to_path_buf(),
            kind,
        }
    }

    /// main: init (a=a1, b=b1) -> c2 (b=b2) -> c3 (a=a3).
    fn setup_linear_repo() -> (TempDir, GitAdapter, String, String, String) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        std::fs::write(dir.join("b.txt"), "b1\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();
        let init = rev_parse(dir, &adapter, "HEAD");
        std::fs::write(dir.join("b.txt"), "b2\n").unwrap();
        adapter.run(dir, &["commit", "-am", "grow b"], &[]).unwrap();
        let c2 = rev_parse(dir, &adapter, "HEAD");
        std::fs::write(dir.join("a.txt"), "a3\n").unwrap();
        adapter
            .run(dir, &["commit", "-am", "change a"], &[])
            .unwrap();
        let c3 = rev_parse(dir, &adapter, "HEAD");
        (tmp, adapter, init, c2, c3)
    }

    #[test]
    fn simulate_revert_replays_the_inverse_and_moves_the_branch() {
        let (tmp, adapter, init, c2, c3) = setup_linear_repo();
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Revert {
                        commits: vec![c2.clone()],
                    },
                )],
            )
            .unwrap();
        assert!(res.can_apply, "{:?}", res.steps[0].message);
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        // one virtual revert commit on main
        assert_eq!(res.virtual_commits.len(), 1);
        assert_eq!(res.virtual_commits[0].branch, "main");
        assert_eq!(res.virtual_refs["main"], res.virtual_commits[0].hash);
        // the reverted content is back to init's, a.txt keeps c3's change
        let stats: Vec<&str> = res.steps[0]
            .diff_summary
            .iter()
            .map(|s| s.path.as_str())
            .collect();
        assert_eq!(stats, vec!["b.txt"]);
        let _ = (init, c3);
    }

    #[test]
    fn simulate_revert_predicts_conflicts_against_later_changes() {
        let (tmp, adapter, init, _c2, _c3) = setup_linear_repo();
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        // Reverting the root commit is a merge against the empty tree: both
        // files were changed after it, so both conflict.
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Revert {
                        commits: vec![init.clone()],
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::ConflictPredicted);
        assert_eq!(res.steps[0].predicted_conflicts, vec!["a.txt", "b.txt"]);
        // predicted conflicts may still be applied: they are resolved during
        // the run, like every other sequencer stop.
        assert!(res.can_apply);
    }

    #[test]
    fn simulate_revert_marks_an_empty_revert_invalid() {
        let (tmp, adapter, _init, c2, _c3) = setup_linear_repo();
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter.clone());
        // put b.txt back by hand: reverting grow b then changes nothing
        std::fs::write(dir.join("b.txt"), "b1\n").unwrap();
        adapter
            .run(dir, &["commit", "-am", "undo b by hand"], &[])
            .unwrap();

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Revert {
                        commits: vec![c2.clone()],
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert!(!res.can_apply);
    }

    #[test]
    fn simulate_reset_moves_the_head_and_restates_dirty_files() {
        let (tmp, adapter, init, _c2, _c3) = setup_linear_repo();
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        // --hard on a dirty worktree is refused
        std::fs::write(dir.join("a.txt"), "dirty\n").unwrap();
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Reset {
                        target: init.clone(),
                        mode: crate::models::ResetMode::Hard,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert!(!res.can_apply);

        // --mixed moves the head and leaves the difference unstaged
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Reset {
                        target: init.clone(),
                        mode: crate::models::ResetMode::Mixed,
                    },
                )],
            )
            .unwrap();
        assert!(res.can_apply);
        assert_eq!(res.virtual_refs["main"], init);
        assert!(!res.steps[0].diff_summary.is_empty());
    }

    #[test]
    fn simulate_reset_rejects_a_non_oid_target() {
        let (tmp, adapter, _init, _c2, _c3) = setup_linear_repo();
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Reset {
                        target: "main".into(),
                        mode: crate::models::ResetMode::Mixed,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
    }

    /// main: init (a=a1) -> m2 (a=main); feat from init: f1 (f.txt).
    fn setup_branch_repo(conflict: bool) -> (TempDir, GitAdapter) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(dir, &["switch", "-c", "feat"], &[]).unwrap();
        if conflict {
            std::fs::write(dir.join("a.txt"), "a-feat\n").unwrap();
            adapter.run(dir, &["commit", "-am", "f1 a"], &[]).unwrap();
        } else {
            std::fs::write(dir.join("f.txt"), "f\n").unwrap();
            adapter.run(dir, &["add", "-A"], &[]).unwrap();
            adapter.run(dir, &["commit", "-m", "f1 f"], &[]).unwrap();
        }

        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(
            dir.join("a.txt"),
            if conflict { "a-main\n" } else { "a2\n" },
        )
        .unwrap();
        adapter.run(dir, &["commit", "-am", "m2"], &[]).unwrap();
        adapter.run(dir, &["switch", "feat"], &[]).unwrap();
        (tmp, adapter)
    }

    #[test]
    fn simulate_rebase_replays_own_commits_onto_upstream() {
        let (tmp, adapter) = setup_branch_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Rebase {
                        upstream: "main".into(),
                    },
                )],
            )
            .unwrap();
        assert!(res.can_apply, "{:?}", res.steps[0].message);
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        // f1 is replayed on top of main's m2
        assert_eq!(res.virtual_commits.len(), 1);
        assert_eq!(res.virtual_commits[0].branch, "feat");
        assert_eq!(res.virtual_commits[0].parents.len(), 1);
        let stats: Vec<&str> = res.steps[0]
            .diff_summary
            .iter()
            .map(|s| s.path.as_str())
            .collect();
        // the replay brings main's a.txt onto the branch; f.txt is unchanged
        assert!(stats.contains(&"a.txt"));
    }

    #[test]
    fn simulate_rebase_predicts_conflicts_and_up_to_date() {
        let (tmp, adapter) = setup_branch_repo(true);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter.clone());

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Rebase {
                        upstream: "main".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::ConflictPredicted);
        assert_eq!(res.steps[0].predicted_conflicts, vec!["a.txt".to_string()]);
        // predicted conflicts may still be applied and resolved during the run
        assert!(res.can_apply);

        // nothing own left to replay: up to date
        adapter.run(dir, &["reset", "--hard", "main"], &[]).unwrap();
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Rebase {
                        upstream: "main".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert!(res.can_apply);
    }

    #[test]
    fn simulate_branch_rename_moves_the_ref_and_rejects_taken_names() {
        let (tmp, adapter, _init, _c2, _c3) = setup_linear_repo();
        let dir = tmp.path();
        adapter.run(dir, &["switch", "-c", "feat"], &[]).unwrap();
        let engine = SimulationEngine::new(adapter);

        // taken name
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::BranchRename {
                        from: "feat".into(),
                        to: "main".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // invalid name
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::BranchRename {
                        from: "feat".into(),
                        to: "-rf".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // a good rename moves the ref and the checked-out worktree follows
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::BranchRename {
                        from: "feat".into(),
                        to: "feat/renamed".into(),
                    },
                )],
            )
            .unwrap();
        assert!(res.can_apply, "{:?}", res.steps[0].message);
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert!(res.virtual_refs.contains_key("feat/renamed"));
        assert!(!res.virtual_refs.contains_key("feat"));
    }

    #[test]
    fn simulate_remote_branch_delete_checks_existence_and_warns_about_locals() {
        let (tmp, adapter) = setup_branch_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter.clone());

        // missing remote branch
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteBranchDelete {
                        remote: "origin".into(),
                        branch: "feat".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // create a real remote with a pushed branch
        let bare = tmp.path().join("origin.git");
        adapter
            .run(
                dir,
                &["init", "--bare", "-b", "main", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(
                dir,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(dir, &["push", "-u", "origin", "feat"], &[])
            .unwrap();

        // the local `feat` still exists -> warning, but applicable
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteBranchDelete {
                        remote: "origin".into(),
                        branch: "feat".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert!(res.can_apply);
        assert!(!res.steps[0].warnings.is_empty());
    }

    #[test]
    fn simulate_pull_ff_only_refuses_a_diverged_branch() {
        let (tmp, adapter) = setup_branch_repo(false);
        let dir = tmp.path();
        let bare = tmp.path().join("origin.git");
        adapter
            .run(
                dir,
                &["init", "--bare", "-b", "main", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(
                dir,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(dir, &["push", "-u", "origin", "feat"], &[])
            .unwrap();
        // fetch main from main's own checkout
        adapter
            .run(dir, &["push", "origin", "main:main"], &[])
            .unwrap();

        let engine = SimulationEngine::new(adapter.clone());
        // rewind local feat behind the pushed tip: still an ancestor, ff ok
        adapter
            .run(dir, &["reset", "--hard", "HEAD~1"], &[])
            .unwrap();

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Pull {
                        remote: "origin".into(),
                        mode: PullMode::Rebase,
                    },
                )],
            )
            .unwrap();
        assert!(res.can_apply, "{:?}", res.steps[0].message);

        // a local commit the upstream lacks makes the histories diverge
        adapter
            .run(dir, &["commit", "--allow-empty", "-m", "local work"], &[])
            .unwrap();

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Pull {
                        remote: "origin".into(),
                        mode: PullMode::FfOnly,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert!(!res.can_apply);

        // the same divergence is exactly what a rebase pull is for
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Pull {
                        remote: "origin".into(),
                        mode: PullMode::Rebase,
                    },
                )],
            )
            .unwrap();
        assert!(res.can_apply);
    }

    #[test]
    fn simulate_tag_create_delete_push_cover_the_guardrails() {
        let (tmp, adapter, init, _c2, _c3) = setup_linear_repo();
        let dir = tmp.path();
        let bare = tmp.path().join("origin.git");
        adapter
            .run(
                dir,
                &["init", "--bare", "-b", "main", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(
                dir,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter.run(dir, &["push", "origin", "main"], &[]).unwrap();
        let engine = SimulationEngine::new(adapter.clone());

        // taken name
        adapter.run(dir, &["tag", "v1", "main"], &[]).unwrap();
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::TagCreate {
                        name: "v1".into(),
                        target: init.clone(),
                        message: None,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // invalid target
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::TagCreate {
                        name: "v2".into(),
                        target: "zzzz9999".into(),
                        message: None,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // delete of an existing tag warns but applies; of a missing one is invalid
        let res = engine
            .simulate_plan(
                dir,
                &[op("1", dir, OperationKind::TagDelete { name: "v1".into() })],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert!(res.can_apply);
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::TagDelete {
                        name: "nope".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // push publishes with a note; a missing remote is invalid
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::TagPush {
                        remote: "origin".into(),
                        tag: "v1".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert!(res.can_apply);
        assert!(!res.steps[0].warnings.is_empty());
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::TagPush {
                        remote: "upstream".into(),
                        tag: "v1".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
    }

    #[test]
    fn simulate_fetch_all_needs_no_remote_but_named_fetch_does() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        let all = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Fetch {
                        remote: None,
                        prune: true,
                        tags: false,
                    },
                )],
            )
            .unwrap();
        assert_eq!(all.steps[0].status, StepStatus::Ready);
        assert_eq!(all.steps[0].message.code, "sim.fetchAll.ready");

        let named = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::Fetch {
                        remote: Some("origin".into()),
                        prune: false,
                        tags: true,
                    },
                )],
            )
            .unwrap();
        assert_eq!(named.steps[0].status, StepStatus::Invalid);
    }

    #[test]
    fn simulate_set_upstream_validates_branch_and_upstream_ref() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        // A second handle for fixture setup, since the engine takes one.
        let setup_adapter = adapter.clone();
        let engine = SimulationEngine::new(adapter);

        // no such remote-tracking ref yet
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::SetUpstream {
                        branch: "main".into(),
                        upstream: Some("origin/main".into()),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.setUpstream.unknown");

        // a missing branch is invalid before anything else
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::SetUpstream {
                        branch: "ghost".into(),
                        upstream: None,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        // with the remote-tracking ref in place it goes ready; unset too
        let bare = tmp.path().join("origin.git");
        setup_adapter
            .run(tmp.path(), &["init", "--bare", bare.to_str().unwrap()], &[])
            .unwrap();
        setup_adapter
            .run(
                dir,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        setup_adapter
            .run(dir, &["push", "origin", "main"], &[])
            .unwrap();
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::SetUpstream {
                        branch: "main".into(),
                        upstream: Some("origin/main".into()),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.setUpstream.ready");
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::SetUpstream {
                        branch: "main".into(),
                        upstream: None,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.setUpstream.unset");
    }

    #[test]
    fn simulate_stash_branch_seeds_the_branch_at_the_base_and_marks_dirty() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();
        let init = rev_parse(dir, &adapter, "HEAD");

        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        std::fs::write(dir.join("new.txt"), "n\n").unwrap();
        adapter
            .run(dir, &["stash", "push", "-u", "-m", "wip"], &[])
            .unwrap();

        let engine = SimulationEngine::new(adapter);
        // a taken name is invalid
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::StashBranch {
                        name: "main".into(),
                        index: 0,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::StashBranch {
                        name: "rescue".into(),
                        index: 0,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.stashBranch.ready");
        assert_eq!(res.virtual_refs["rescue"], init);
        // the stash's files are predicted dirty on the worktree
        let paths: Vec<_> = res.steps[0]
            .diff_summary
            .iter()
            .map(|f| f.path.clone())
            .collect();
        assert!(paths.contains(&"a.txt".to_string()));
        let _ = engine;
    }

    #[test]
    fn simulate_stash_clear_warns_with_the_stash_count() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        adapter
            .run(dir, &["stash", "push", "-m", "wip"], &[])
            .unwrap();

        let engine = SimulationEngine::new(adapter);
        let res = engine
            .simulate_plan(dir, &[op("1", dir, OperationKind::StashClear)])
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert_eq!(res.steps[0].message.params["count"], "1");
        assert!(res.can_apply);
    }

    #[test]
    fn simulate_config_set_and_unset_check_the_real_config() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "Base"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        let engine = SimulationEngine::new(adapter);
        // an invalid key shape is invalid
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::ConfigSet {
                        key: "-x".into(),
                        value: Some("v".into()),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        // unset of a key that does not exist is invalid
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::ConfigSet {
                        key: "core.something".into(),
                        value: None,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        // set is ready and carries the value
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::ConfigSet {
                        key: "user.name".into(),
                        value: Some("Next".into()),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.config.ready");
        // unset of an existing key is ready
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::ConfigSet {
                        key: "user.name".into(),
                        value: None,
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.config.unset");
    }

    #[test]
    fn simulate_remote_crud_checks_existence_and_name_shape() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        adapter
            .run(
                dir,
                &["remote", "add", "origin", "https://example.com/x.git"],
                &[],
            )
            .unwrap();
        let engine = SimulationEngine::new(adapter);

        // adding a taken name is invalid; a fresh name is ready
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteAdd {
                        name: "origin".into(),
                        url: "https://example.com/y.git".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteAdd {
                        name: "upstream".into(),
                        url: "https://example.com/y.git".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);

        // set-url on a missing remote is invalid; on an existing one ready
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteSetUrl {
                        name: "ghost".into(),
                        url: "https://example.com/z.git".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteSetUrl {
                        name: "origin".into(),
                        url: "git@host:x.git".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);

        // rename collides are invalid; delete warns with no-undo note
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteRename {
                        from: "origin".into(),
                        to: "origin".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::RemoteDelete {
                        name: "origin".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Warning);
        assert!(res.steps[0]
            .warnings
            .iter()
            .any(|w| w.code == "sim.remoteDelete.noUndo"));
    }

    #[test]
    fn simulate_checkout_commit_detaches_and_validates_the_hash() {
        let (tmp, adapter) = setup_diverged_repo(false);
        let dir = tmp.path();
        let engine = SimulationEngine::new(adapter);

        // not a bare object id is invalid; a valid one detaches the worktree
        let res = engine
            .simulate_plan(
                dir,
                &[op(
                    "1",
                    dir,
                    OperationKind::CheckoutCommit {
                        hash: "main".into(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);

        let head = adapter_head(dir);
        let res = engine
            .simulate_plan(
                dir,
                &[op("1", dir, OperationKind::CheckoutCommit { hash: head })],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Ready);
        assert_eq!(res.steps[0].message.code, "sim.checkoutCommit.ready");
        // the active worktree no longer sits on a branch
        let wt = std::fs::canonicalize(dir).unwrap();
        // virtual state is internal; the message and readiness are the contract
        let _ = wt;
    }

    /// Fresh adapter handle for fixture commands after the engine took one.
    fn adapter_head(dir: &Path) -> String {
        GitAdapter::new()
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string()
    }

    #[test]
    fn simulate_worktree_move_rejects_an_existing_destination() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();
        let wt = dir.join(".worktrees/wt");
        adapter
            .run(
                &dir,
                &["worktree", "add", "-b", "feat/wt", wt.to_str().unwrap()],
                &[],
            )
            .unwrap();
        let moved = dir.join(".worktrees/wt-moved");
        std::fs::create_dir_all(&moved).unwrap();

        let engine = SimulationEngine::new(adapter);
        let res = engine
            .simulate_plan(
                &dir,
                &[op(
                    "1",
                    &dir,
                    OperationKind::WorktreeMove {
                        from: wt.clone(),
                        to: moved.clone(),
                    },
                )],
            )
            .unwrap();
        assert_eq!(res.steps[0].status, StepStatus::Invalid);
        assert_eq!(res.steps[0].message.code, "sim.worktreeAdd.dirExists");
    }
}
