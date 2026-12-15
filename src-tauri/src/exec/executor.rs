use crate::conflict::ConflictManager;
use crate::exec::journal::{ExecutionJournal, ExecutionState, StepUndoRecord};
use crate::git::{GitAdapter, GitError, OperationInProgress, RepoLockRegistry};
use crate::i18n::{msg, ApiError, Message};
use crate::models::{GitOperation, MergeStrategy, OperationKind};
use crate::sim::{RepoFingerprint, SimulationEngine};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum ExecError {
    #[error("fingerprint mismatch")]
    FingerprintMismatch,
    #[error("pending recovery session")]
    PendingRecoverySession,
    #[error("no active session")]
    NoActiveSession,
    #[error("invalid session state")]
    InvalidState,
    #[error("{0} unresolved conflict(s)")]
    UnresolvedConflicts(usize),
    #[error("merge target branch `{0}` is not checked out in any worktree")]
    MergeTargetNotCheckedOut(String),
    #[error("git operation failed: {0}")]
    Git(#[from] GitError),
    #[error("failed to read/write persistent data: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone)]
pub struct ExecutedCommandEvent {
    pub repo_path: PathBuf,
    pub op_kind: String,
    pub summary: Message,
    pub args: Vec<String>,
    pub exit_code: i32,
    pub duration_ms: u64,
}

pub type CommandLogHook = Arc<dyn Fn(ExecutedCommandEvent) + Send + Sync>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionSnapshot {
    pub session_id: String,
    pub state: ExecutionState,
    pub current_index: usize,
    pub total_steps: usize,
    pub active_worktree: Option<PathBuf>,
    pub conflicted_files: Vec<String>,
    pub error_message: Option<Message>,
    pub error_detail: Option<String>,
    pub warnings: Vec<Message>,
}

pub struct PlanExecutor {
    adapter: GitAdapter,
    locks: RepoLockRegistry,
    journal_dir: PathBuf,
    log_hook: Option<CommandLogHook>,
}

impl PlanExecutor {
    pub fn new(adapter: GitAdapter, locks: RepoLockRegistry, journal_dir: PathBuf) -> Self {
        Self {
            adapter,
            locks,
            journal_dir,
            log_hook: None,
        }
    }

    pub fn with_log_hook(mut self, hook: CommandLogHook) -> Self {
        self.log_hook = Some(hook);
        self
    }

    fn run_logged(
        &self,
        cwd: &Path,
        op_kind: &str,
        summary: Message,
        args: &[&str],
        envs: &[(&str, &str)],
        allow_fail: bool,
    ) -> Result<crate::git::GitOutput, ExecError> {
        let start = Instant::now();
        let out = self.adapter.run_allow_exit(cwd, args, envs)?;
        let duration_ms = start.elapsed().as_millis() as u64;
        if let Some(ref hook) = self.log_hook {
            hook(ExecutedCommandEvent {
                repo_path: cwd.to_path_buf(),
                op_kind: op_kind.to_string(),
                summary,
                args: args.iter().map(|s| s.to_string()).collect(),
                exit_code: out.code,
                duration_ms,
            });
        }
        if !allow_fail && out.code != 0 {
            return Err(ExecError::Git(GitError::CommandFailed {
                code: out.code,
                stderr: out.stderr,
                stdout: out.stdout,
            }));
        }
        Ok(out)
    }

    pub async fn apply_plan(
        &self,
        repo_path: &Path,
        expected_fingerprint: &RepoFingerprint,
        ops: Vec<GitOperation>,
    ) -> Result<ExecutionSnapshot, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let lock = self.locks.acquire(&common_dir);
        let _guard = lock.lock().await;

        if let Some(existing) = ExecutionJournal::load(&self.journal_dir, &common_dir)? {
            if matches!(
                existing.state,
                ExecutionState::ConflictPaused
                    | ExecutionState::Executing
                    | ExecutionState::Failed
                    | ExecutionState::Recovery
            ) {
                return Err(ExecError::PendingRecoverySession);
            }
        }

        let sim = SimulationEngine::new(self.adapter.clone());
        let actual_fp = sim.compute_fingerprint(repo_path)?;
        if &actual_fp != expected_fingerprint {
            return Err(ExecError::FingerprintMismatch);
        }

        let mut journal = ExecutionJournal {
            session_id: Uuid::new_v4().to_string(),
            common_dir: common_dir.clone(),
            state: ExecutionState::Executing,
            operations: ops,
            current_index: 0,
            active_worktree: None,
            active_pre_head: None,
            active_target_branch: None,
            active_squash_message: None,
            active_merge_strategy: None,
            undo_records: Vec::new(),
            error_message: None,
            error_detail: None,
            warnings: Vec::new(),
        };
        journal.save(&self.journal_dir)?;

        self.drive_queue(repo_path, &mut journal).await
    }

    pub async fn continue_after_conflict(&self, repo_path: &Path) -> Result<ExecutionSnapshot, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let lock = self.locks.acquire(&common_dir);
        let _guard = lock.lock().await;

        let mut journal = ExecutionJournal::load(&self.journal_dir, &common_dir)?
            .ok_or(ExecError::NoActiveSession)?;
        if journal.state != ExecutionState::ConflictPaused {
            return Err(ExecError::InvalidState);
        }
        let active_wt = journal
            .active_worktree
            .clone()
            .unwrap_or_else(|| repo_path.to_path_buf());

        let cm = ConflictManager::new(self.adapter.clone());
        let remaining = cm.verify_all_resolved(&active_wt)?;
        if !remaining.is_empty() {
            return Err(ExecError::UnresolvedConflicts(remaining.len()));
        }

        let in_prog = self.adapter.detect_operation_in_progress(&active_wt)?;
        match in_prog {
            OperationInProgress::SquashMerge => {
                let commit_msg = journal
                    .active_squash_message
                    .clone()
                    .unwrap_or_else(|| "merge: squash".to_string());
                self.run_logged(
                    &active_wt,
                    "merge",
                    msg("exec.log.squashCommit"),
                    &["commit", "-m", commit_msg.as_str()],
                    &[],
                    false,
                )?;
            }
            OperationInProgress::Merge => {
                self.run_logged(
                    &active_wt,
                    "merge",
                    msg("exec.log.mergeContinue"),
                    &["merge", "--continue"],
                    &[("GIT_EDITOR", "true")],
                    false,
                )?;
            }
            _ => {
                let git_dir = self.adapter.get_git_dir(&active_wt)?;
                if git_dir.join("SQUASH_MSG").exists() {
                    let commit_msg = journal
                        .active_squash_message
                        .clone()
                        .unwrap_or_else(|| "merge: squash".to_string());
                    self.run_logged(
                        &active_wt,
                        "merge",
                        msg("exec.log.squashCommit"),
                        &["commit", "-m", commit_msg.as_str()],
                        &[],
                        false,
                    )?;
                }
            }
        }

        if let Some(op) = journal.operations.get(journal.current_index).cloned() {
            journal.undo_records.push(StepUndoRecord {
                op_id: op.id,
                worktree_path: active_wt,
                step_type: "merge".into(),
                pre_head: journal.active_pre_head.take(),
                target_branch: journal.active_target_branch.take(),
                previous_branch: None,
                created_branch: None,
                created_worktree: None,
            });
        }

        journal.current_index += 1;
        journal.state = ExecutionState::Executing;
        journal.active_worktree = None;
        journal.active_squash_message = None;
        journal.active_merge_strategy = None;
        journal.save(&self.journal_dir)?;

        self.drive_queue(repo_path, &mut journal).await
    }

    pub async fn abort_current_step(&self, repo_path: &Path) -> Result<ExecutionSnapshot, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let lock = self.locks.acquire(&common_dir);
        let _guard = lock.lock().await;

        let mut journal = ExecutionJournal::load(&self.journal_dir, &common_dir)?
            .ok_or(ExecError::NoActiveSession)?;
        if journal.state != ExecutionState::ConflictPaused {
            return Err(ExecError::InvalidState);
        }
        let active_wt = journal
            .active_worktree
            .clone()
            .unwrap_or_else(|| repo_path.to_path_buf());

        self.abort_active_git_op(&active_wt)?;
        journal.state = ExecutionState::Aborted;
        journal.save(&self.journal_dir)?;
        Ok(self.snapshot(&journal, vec![]))
    }

    pub async fn rollback_whole_plan(&self, repo_path: &Path) -> Result<ExecutionSnapshot, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let lock = self.locks.acquire(&common_dir);
        let _guard = lock.lock().await;

        let mut journal = ExecutionJournal::load(&self.journal_dir, &common_dir)?
            .ok_or(ExecError::NoActiveSession)?;

        if let Some(ref wt) = journal.active_worktree {
            if let Err(e) = self.abort_active_git_op(wt) {
                journal.state = ExecutionState::Recovery;
                let api_err = ApiError::from(e);
                journal.error_detail = api_err.detail.clone().or_else(|| Some(api_err.code.clone()));
                journal.error_message = Some(msg("exec.error.abortConflict"));
                journal.save(&self.journal_dir)?;
                return Ok(self.snapshot(&journal, vec![]));
            }
        }

        // Reverse compensating rollback
        for rec in journal.undo_records.iter().rev() {
            let res: Result<(), ExecError> = match rec.step_type.as_str() {
                "commit" => {
                    if let Some(ref head) = rec.pre_head {
                        self.run_logged(
                            &rec.worktree_path,
                            "rollback",
                            msg("exec.log.rollbackCommit"),
                            &["reset", "--mixed", head],
                            &[],
                            false,
                        )?;
                    }
                    Ok(())
                }
                "merge" => {
                    if let Some(ref head) = rec.pre_head {
                        self.run_logged(
                            &rec.worktree_path,
                            "rollback",
                            msg("exec.log.rollbackMerge"),
                            &["reset", "--hard", head],
                            &[],
                            false,
                        )?;
                    }
                    Ok(())
                }
                "branchCreate" => {
                    if let Some(ref b) = rec.created_branch {
                        self.run_logged(repo_path, "rollback", msg("exec.log.rollbackDeleteBranch"), &["branch", "-D", b], &[], false)?;
                    }
                    Ok(())
                }
                "branchSwitch" => {
                    if let Some(ref prev) = rec.previous_branch {
                        self.run_logged(&rec.worktree_path, "rollback", msg("exec.log.rollbackSwitch"), &["switch", prev], &[], false)?;
                    }
                    Ok(())
                }
                "worktreeAdd" => {
                    if let Some(ref wt_path) = rec.created_worktree {
                        if wt_path.exists() {
                            let st = self.adapter.status(wt_path)?;
                            if st.files.is_empty() {
                                self.run_logged(
                                    repo_path,
                                    "rollback",
                                    msg("exec.log.rollbackWorktree"),
                                    &["worktree", "remove", wt_path.to_str().unwrap_or("")],
                                    &[],
                                    false,
                                )?;
                            } else {
                                journal.warnings.push(
                                    msg("exec.warning.worktreeDirty")
                                        .param("path", wt_path.display()),
                                );
                            }
                        }
                    }
                    Ok(())
                }
                _ => Ok(()),
            };

            if let Err(e) = res {
                journal.state = ExecutionState::Recovery;
                let api_err = ApiError::from(e);
                journal.error_detail = api_err.detail.clone().or_else(|| Some(api_err.code.clone()));
                journal.error_message = Some(msg("exec.error.rollback"));
                journal.save(&self.journal_dir)?;
                return Ok(self.snapshot(&journal, vec![]));
            }
        }

        journal.state = ExecutionState::Aborted;
        journal.save(&self.journal_dir)?;
        Ok(self.snapshot(&journal, vec![]))
    }

    pub async fn detect_recovery_state(
        &self,
        repo_path: &Path,
    ) -> Result<Option<ExecutionSnapshot>, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let Some(journal) = ExecutionJournal::load(&self.journal_dir, &common_dir)? else {
            return Ok(None);
        };
        if matches!(
            journal.state,
            ExecutionState::ConflictPaused
                | ExecutionState::Executing
                | ExecutionState::Failed
                | ExecutionState::Recovery
        ) {
            let wt = journal
                .active_worktree
                .clone()
                .unwrap_or_else(|| repo_path.to_path_buf());
            let cm = ConflictManager::new(self.adapter.clone());
            let conflicts = cm
                .list_conflicts(&wt)
                .unwrap_or_default()
                .into_iter()
                .map(|c| c.path)
                .collect();
            return Ok(Some(self.snapshot(&journal, conflicts)));
        }
        Ok(None)
    }

    fn abort_active_git_op(&self, worktree_path: &Path) -> Result<(), ExecError> {
        let in_prog = self.adapter.detect_operation_in_progress(worktree_path)?;
        match in_prog {
            OperationInProgress::Merge => {
                self.run_logged(worktree_path, "abort", msg("exec.log.abortMerge"), &["merge", "--abort"], &[], false)?;
            }
            OperationInProgress::SquashMerge => {
                self.run_logged(worktree_path, "abort", msg("exec.log.resetSquash"), &["reset", "--merge"], &[], false)?;
                let git_dir = self.adapter.get_git_dir(worktree_path)?;
                let squash_msg = git_dir.join("SQUASH_MSG");
                if squash_msg.exists() {
                    let _ = std::fs::remove_file(squash_msg);
                }
            }
            OperationInProgress::CherryPick => {
                self.run_logged(
                    worktree_path,
                    "abort",
                    msg("exec.log.abortCherryPick"),
                    &["cherry-pick", "--abort"],
                    &[],
                    false,
                )?;
            }
            _ => {}
        }
        Ok(())
    }

    async fn drive_queue(
        &self,
        repo_path: &Path,
        journal: &mut ExecutionJournal,
    ) -> Result<ExecutionSnapshot, ExecError> {
        while journal.current_index < journal.operations.len() {
            let op = journal.operations[journal.current_index].clone();
            match self.execute_single_op(repo_path, &op, journal) {
                Ok(StepOutcome::Done) => {
                    journal.current_index += 1;
                    journal.save(&self.journal_dir)?;
                }
                Ok(StepOutcome::Conflict(wt, files)) => {
                    journal.state = ExecutionState::ConflictPaused;
                    journal.active_worktree = Some(wt);
                    journal.save(&self.journal_dir)?;
                    return Ok(self.snapshot(journal, files));
                }
                Err(e) => {
                    journal.state = ExecutionState::Failed;
                    let (message, detail) = ApiError::from(e).into_message();
                    journal.error_message = Some(message);
                    journal.error_detail = detail;
                    journal.save(&self.journal_dir)?;
                    return Ok(self.snapshot(journal, vec![]));
                }
            }
        }
        journal.state = ExecutionState::Completed;
        journal.active_worktree = None;
        journal.save(&self.journal_dir)?;
        Ok(self.snapshot(journal, vec![]))
    }

    fn execute_single_op(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::Commit { files, message } => {
                let pre_head = self.current_head(&op.worktree_path);
                let mut add_args = vec!["add", "--"];
                for f in files {
                    add_args.push(f.as_str());
                }
                self.run_logged(&op.worktree_path, "commit", msg("exec.log.stageFiles"), &add_args, &[], false)?;
                let mut commit_args = vec!["commit", "--only", "-m", message, "--"];
                for f in files {
                    commit_args.push(f.as_str());
                }
                self.run_logged(
                    &op.worktree_path,
                    "commit",
                    msg("exec.log.commit"),
                    &commit_args,
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    step_type: "commit".into(),
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::BranchCreate { name, start_point } => {
                self.run_logged(
                    repo_path,
                    "branchCreate",
                    msg("exec.log.createBranch"),
                    &["branch", name, start_point],
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    step_type: "branchCreate".into(),
                    pre_head: None,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: Some(name.clone()),
                    created_worktree: None,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::BranchSwitch { branch } => {
                let prev = self.adapter.status(&op.worktree_path)?.branch;
                self.run_logged(&op.worktree_path, "branchSwitch", msg("exec.log.switchBranch"), &["switch", branch], &[], false)?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    step_type: "branchSwitch".into(),
                    pre_head: None,
                    target_branch: None,
                    previous_branch: prev,
                    created_branch: None,
                    created_worktree: None,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::BranchDelete { branch, force } => {
                let flag = if *force { "-D" } else { "-d" };
                self.run_logged(repo_path, "branchDelete", msg("exec.log.deleteBranch"), &["branch", flag, branch], &[], false)?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Merge {
                source_branch,
                target_branch,
                strategy,
                squash_message,
            } => {
                let worktrees = self.adapter.list_worktrees(repo_path)?;
                let target_wt = worktrees
                    .into_iter()
                    .find(|w| w.branch.as_deref() == Some(target_branch.as_str()))
                    .map(|w| w.path)
                    .ok_or_else(|| ExecError::MergeTargetNotCheckedOut(target_branch.clone()))?;

                let pre_head = self.current_head(&target_wt);
                journal.active_worktree = Some(target_wt.clone());
                journal.active_pre_head = pre_head.clone();
                journal.active_target_branch = Some(target_branch.clone());
                journal.active_merge_strategy = Some(*strategy);
                journal.active_squash_message = squash_message.clone();

                let args = match strategy {
                    MergeStrategy::FfOnly => vec!["merge", "--ff-only", source_branch.as_str()],
                    MergeStrategy::NoFf => vec!["merge", "--no-ff", "--no-edit", source_branch.as_str()],
                    MergeStrategy::Squash => vec!["merge", "--squash", source_branch.as_str()],
                };
                let out = self.run_logged(&target_wt, "merge", msg("exec.log.merge"), &args, &[], true)?;
                if out.code != 0 {
                    let cm = ConflictManager::new(self.adapter.clone());
                    let conflicts: Vec<String> = cm
                        .list_conflicts(&target_wt)?
                        .into_iter()
                        .map(|c| c.path)
                        .collect();
                    if !conflicts.is_empty() {
                        return Ok(StepOutcome::Conflict(target_wt, conflicts));
                    }
                    return Err(ExecError::Git(GitError::CommandFailed {
                        code: out.code,
                        stderr: out.stderr,
                        stdout: out.stdout,
                    }));
                }

                if *strategy == MergeStrategy::Squash {
                    let commit_msg = squash_message
                        .clone()
                        .filter(|m| !m.trim().is_empty())
                        .unwrap_or_else(|| format!("merge: squash {}", source_branch));
                    self.run_logged(&target_wt, "merge", msg("exec.log.squashCommitChanges"), &["commit", "-m", commit_msg.as_str()], &[], false)?;
                }

                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: target_wt,
                    step_type: "merge".into(),
                    pre_head,
                    target_branch: Some(target_branch.clone()),
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::WorktreeAdd {
                path,
                branch,
                create_branch,
                start_point,
            } => {
                let path_str = path.to_string_lossy().to_string();
                let mut args = vec!["worktree", "add"];
                if *create_branch {
                    args.push("-b");
                    args.push(branch);
                    args.push(&path_str);
                    if let Some(sp) = start_point {
                        args.push(sp);
                    }
                } else {
                    args.push(&path_str);
                    args.push(branch);
                }
                self.ensure_worktree_exclude(repo_path, path)?;
                self.run_logged(repo_path, "worktreeAdd", msg("exec.log.addWorktree"), &args, &[], false)?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    step_type: "worktreeAdd".into(),
                    pre_head: None,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: if *create_branch { Some(branch.clone()) } else { None },
                    created_worktree: Some(path.clone()),
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::WorktreeRemove { path, force } => {
                let path_str = path.to_string_lossy().to_string();
                let mut args = vec!["worktree", "remove"];
                if *force {
                    args.push("--force");
                }
                args.push(&path_str);
                self.run_logged(repo_path, "worktreeRemove", msg("exec.log.removeWorktree"), &args, &[], false)?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Fetch { remote, prune } => {
                let mut args = vec!["fetch"];
                if *prune {
                    args.push("--prune");
                }
                args.push(remote.as_str());
                self.run_logged(
                    &op.worktree_path,
                    "fetch",
                    msg("exec.log.fetch").param("remote", remote),
                    &args,
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Pull { remote } => {
                let pre_head = self.current_head(&op.worktree_path);
                journal.active_worktree = Some(op.worktree_path.clone());
                journal.active_pre_head = pre_head.clone();
                journal.active_target_branch = None;
                let out = self.run_logged(
                    &op.worktree_path,
                    "pull",
                    msg("exec.log.pull").param("remote", remote),
                    &["pull", "--no-rebase", remote.as_str()],
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    let cm = ConflictManager::new(self.adapter.clone());
                    let conflicts: Vec<String> = cm
                        .list_conflicts(&op.worktree_path)?
                        .into_iter()
                        .map(|c| c.path)
                        .collect();
                    if !conflicts.is_empty() {
                        return Ok(StepOutcome::Conflict(
                            op.worktree_path.clone(),
                            conflicts,
                        ));
                    }
                    return Err(ExecError::Git(GitError::CommandFailed {
                        code: out.code,
                        stderr: out.stderr,
                        stdout: out.stdout,
                    }));
                }
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    step_type: "merge".into(),
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::Push {
                remote,
                branch,
                set_upstream,
            } => {
                let mut args = vec!["push"];
                if *set_upstream {
                    args.push("--set-upstream");
                }
                args.push(remote.as_str());
                args.push(branch.as_str());
                self.run_logged(
                    &op.worktree_path,
                    "push",
                    msg("exec.log.push")
                        .param("remote", remote)
                        .param("branch", branch),
                    &args,
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::StashPush {
                message,
                include_untracked,
                files,
            } => {
                let mut args = vec!["stash", "push"];
                if *include_untracked {
                    args.push("--include-untracked");
                }
                let trimmed = message
                    .as_deref()
                    .map(str::trim)
                    .filter(|m| !m.is_empty());
                if let Some(m) = trimmed {
                    args.push("-m");
                    args.push(m);
                }
                if !files.is_empty() {
                    for f in files {
                        Self::validate_relative_path(f)?;
                    }
                    args.push("--");
                    for f in files {
                        args.push(f.as_str());
                    }
                }
                self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashPush"),
                    &args,
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Stage { files } => {
                let mut args = vec!["add", "--"];
                for f in files {
                    Self::validate_relative_path(f)?;
                    args.push(f.as_str());
                }
                self.run_logged(
                    &op.worktree_path,
                    "stage",
                    msg("exec.log.stage"),
                    &args,
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Unstage { files } => {
                let mut args = vec!["reset", "--"];
                for f in files {
                    Self::validate_relative_path(f)?;
                    args.push(f.as_str());
                }
                self.run_logged(
                    &op.worktree_path,
                    "unstage",
                    msg("exec.log.unstage"),
                    &args,
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Discard { files } => {
                for f in files {
                    Self::validate_relative_path(f)?;
                    let in_head = self
                        .adapter
                        .run_allow_exit(
                            &op.worktree_path,
                            &["cat-file", "-e", &format!("HEAD:{}", f)],
                            &[],
                        )?
                        .code
                        == 0;
                    let out = if in_head {
                        self.run_logged(
                            &op.worktree_path,
                            "discard",
                            msg("exec.log.discard"),
                            &[
                                "restore",
                                "--source=HEAD",
                                "--staged",
                                "--worktree",
                                "--",
                                f.as_str(),
                            ],
                            &[],
                            true,
                        )?
                    } else {
                        let in_index = self
                            .adapter
                            .run_allow_exit(
                                &op.worktree_path,
                                &["ls-files", "--error-unmatch", "--", f.as_str()],
                                &[],
                            )?
                            .code
                            == 0;
                        if in_index {
                            self.run_logged(
                                &op.worktree_path,
                                "discard",
                                msg("exec.log.discard"),
                                &["rm", "-f", "--ignore-unmatch", "--", f.as_str()],
                                &[],
                                true,
                            )?
                        } else {
                            self.run_logged(
                                &op.worktree_path,
                                "discard",
                                msg("exec.log.discard"),
                                &["clean", "-f", "--", f.as_str()],
                                &[],
                                true,
                            )?
                        }
                    };
                    if out.code != 0 {
                        return Err(ExecError::Git(GitError::CommandFailed {
                            code: out.code,
                            stderr: out.stderr,
                            stdout: out.stdout,
                        }));
                    }
                }
                Ok(StepOutcome::Done)
            }
            OperationKind::StashApply { index } => {
                let refname = format!("stash@{{{}}}", index);
                let out = self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashApply").param("index", index),
                    &["stash", "apply", refname.as_str()],
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    return Err(ExecError::Git(GitError::CommandFailed {
                        code: out.code,
                        stderr: out.stderr,
                        stdout: out.stdout,
                    }));
                }
                Ok(StepOutcome::Done)
            }
            OperationKind::StashPop { index } => {
                let refname = format!("stash@{{{}}}", index);
                let out = self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashPop").param("index", index),
                    &["stash", "pop", refname.as_str()],
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    return Err(ExecError::Git(GitError::CommandFailed {
                        code: out.code,
                        stderr: out.stderr,
                        stdout: out.stdout,
                    }));
                }
                Ok(StepOutcome::Done)
            }
            OperationKind::StashDrop { index } => {
                let refname = format!("stash@{{{}}}", index);
                self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashDrop").param("index", index),
                    &["stash", "drop", refname.as_str()],
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
        }
    }

    fn ensure_worktree_exclude(&self, repo_path: &Path, new_path: &Path) -> Result<(), ExecError> {
        let worktrees = self.adapter.list_worktrees(repo_path)?;
        let main_root = worktrees
            .into_iter()
            .find(|w| w.is_main)
            .map(|w| w.path)
            .unwrap_or_else(|| repo_path.to_path_buf());
        let main_canon = canonicalize_best(&main_root);
        let new_abs = if new_path.is_absolute() {
            new_path.to_path_buf()
        } else {
            main_root.join(new_path)
        };
        let new_canon = canonicalize_best(&new_abs);
        let Ok(rel) = new_canon.strip_prefix(&main_canon) else {
            return Ok(());
        };
        let Some(parent) = rel.parent() else {
            return Ok(());
        };
        if parent.as_os_str().is_empty() {
            return Ok(());
        }
        let pattern = format!("/{}/", parent.to_string_lossy().replace('\\', "/"));
        let exclude_path = self.adapter.get_common_dir(repo_path)?.join("info").join("exclude");
        if let Some(parent_dir) = exclude_path.parent() {
            std::fs::create_dir_all(parent_dir)?;
        }
        let existing = std::fs::read_to_string(&exclude_path).unwrap_or_default();
        if existing.lines().any(|line| line.trim() == pattern) {
            return Ok(());
        }
        let mut content = existing;
        if !content.is_empty() && !content.ends_with('\n') {
            content.push('\n');
        }
        content.push_str(&pattern);
        content.push('\n');
        std::fs::write(&exclude_path, content)?;
        Ok(())
    }

    fn validate_relative_path(file_path: &str) -> Result<(), ExecError> {
        let rel = Path::new(file_path);
        if rel.is_absolute()
            || rel.components().any(|c| {
                matches!(
                    c,
                    std::path::Component::ParentDir
                        | std::path::Component::RootDir
                        | std::path::Component::Prefix(_)
                )
            })
        {
            return Err(ExecError::Git(GitError::ParseError(format!(
                "invalid file path: {}",
                file_path
            ))));
        }
        Ok(())
    }

    fn current_head(&self, wt: &Path) -> Option<String> {
        self.adapter
            .run_allow_exit(wt, &["rev-parse", "HEAD"], &[])
            .ok()
            .filter(|o| o.code == 0)
            .map(|o| o.stdout.trim().to_string())
    }

    fn snapshot(&self, j: &ExecutionJournal, conflicted_files: Vec<String>) -> ExecutionSnapshot {
        ExecutionSnapshot {
            session_id: j.session_id.clone(),
            state: j.state,
            current_index: j.current_index,
            total_steps: j.operations.len(),
            active_worktree: j.active_worktree.clone(),
            conflicted_files,
            error_message: j.error_message.clone(),
            error_detail: j.error_detail.clone(),
            warnings: j.warnings.clone(),
        }
    }
}

fn canonicalize_best(path: &Path) -> PathBuf {
    let mut suffix = Vec::new();
    let mut cur = path.to_path_buf();
    while !cur.exists() {
        if let Some(name) = cur.file_name() {
            suffix.push(name.to_os_string());
        }
        match cur.parent() {
            Some(parent) if parent != cur => cur = parent.to_path_buf(),
            _ => break,
        }
    }
    let mut base = std::fs::canonicalize(&cur).unwrap_or(cur);
    for part in suffix.into_iter().rev() {
        base.push(part);
    }
    base
}

enum StepOutcome {
    Done,
    Conflict(PathBuf, Vec<String>),
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conflict::ConflictResolution;
    use crate::git::{GitAdapter, RepoLockRegistry};
    use crate::models::{GitOperation, MergeStrategy, OperationKind};
    use crate::sim::{SimulationEngine, StepStatus};
    use tempfile::TempDir;

    #[tokio::test]
    async fn apply_plan_rejects_when_external_commit_changes_fingerprint() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let journal_dir = tmp.path().join("journals");
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(dir).unwrap();

        std::fs::write(dir.join("ext.txt"), "ext\n").unwrap();
        adapter.run(dir, &["add", "ext.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "external"], &[]).unwrap();

        let executor = PlanExecutor::new(adapter, RepoLockRegistry::new(), journal_dir);
        let ops = vec![GitOperation {
            id: "1".into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::BranchCreate {
                name: "feat/x".into(),
                start_point: "main".into(),
            },
        }];

        let err = executor.apply_plan(dir, &fp, ops).await.unwrap_err();
        assert!(matches!(err, ExecError::FingerprintMismatch));
    }

    #[tokio::test]
    async fn squash_merge_conflict_continue_commits_via_squash_msg_and_finishes_queue() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("auth.ts"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "auth.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat/a"], &[]).unwrap();
        std::fs::write(dir.join("auth.ts"), "v2-feat\n").unwrap();
        adapter.run(&dir, &["add", "auth.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "feat change"], &[]).unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("auth.ts"), "v2-main\n").unwrap();
        adapter.run(&dir, &["add", "auth.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "main change"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);

        let ops = vec![
            GitOperation {
                id: "1".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::Merge {
                    source_branch: "feat/a".into(),
                    target_branch: "main".into(),
                    strategy: MergeStrategy::Squash,
                    squash_message: Some("feat: combined".into()),
                },
            },
            GitOperation {
                id: "2".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::BranchDelete {
                    branch: "feat/a".into(),
                    force: true,
                },
            },
        ];

        let snap = executor.apply_plan(&dir, &fp, ops).await.unwrap();
        assert_eq!(snap.state, ExecutionState::ConflictPaused);

        let cm = ConflictManager::new(adapter.clone());
        cm.resolve_file(&dir, "auth.ts", ConflictResolution::KeepContent("merged\n".into()))
            .unwrap();

        let done_snap = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done_snap.state, ExecutionState::Completed);

        let head_msg = adapter.run(&dir, &["log", "-1", "--format=%s"], &[]).unwrap();
        assert_eq!(head_msg.stdout.trim(), "feat: combined");
        let branches = adapter.list_branches(&dir).unwrap();
        assert!(!branches.iter().any(|b| b.name == "feat/a"));
    }

    #[tokio::test]
    async fn rollback_whole_plan_preserves_uncommitted_edits_from_step1_commit_via_reset_mixed() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat/conflict"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "feat\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "feat"], &[]).unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "main\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "main"], &[]).unwrap();

        let orig_head = adapter.run(&dir, &["rev-parse", "HEAD"], &[]).unwrap().stdout.trim().to_string();
        std::fs::write(dir.join("notes.txt"), "important user code").unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);

        let ops = vec![
            GitOperation {
                id: "1".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::Commit {
                    files: vec!["notes.txt".into()],
                    message: "wip".into(),
                },
            },
            GitOperation {
                id: "2".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::Merge {
                    source_branch: "feat/conflict".into(),
                    target_branch: "main".into(),
                    strategy: MergeStrategy::NoFf,
                    squash_message: None,
                },
            },
        ];

        let paused = executor.apply_plan(&dir, &fp, ops).await.unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);

        let aborted = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(aborted.state, ExecutionState::Aborted);

        let cur_head = adapter.run(&dir, &["rev-parse", "HEAD"], &[]).unwrap().stdout.trim().to_string();
        assert_eq!(cur_head, orig_head);
        assert_eq!(std::fs::read_to_string(dir.join("notes.txt")).unwrap(), "important user code");
    }

    #[tokio::test]
    async fn detect_recovery_state_restores_interrupted_journal_after_restart() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat/c"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "feat\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "feat"], &[]).unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "main\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "main"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor1 = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir.clone());
        let ops = vec![GitOperation {
            id: "1".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Merge {
                source_branch: "feat/c".into(),
                target_branch: "main".into(),
                strategy: MergeStrategy::NoFf,
                squash_message: None,
            },
        }];
        let paused = executor1.apply_plan(&dir, &fp, ops).await.unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);

        let executor2 = PlanExecutor::new(adapter, RepoLockRegistry::new(), journal_dir);
        let recovered = executor2.detect_recovery_state(&dir).await.unwrap();
        assert!(recovered.is_some());
        assert_eq!(recovered.unwrap().state, ExecutionState::ConflictPaused);
    }

    #[tokio::test]
    async fn continue_after_conflict_records_undo_so_subsequent_rollback_undoes_first_merge() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("a.ts"), "v1\n").unwrap();
        std::fs::write(dir.join("b.ts"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat/1"], &[]).unwrap();
        std::fs::write(dir.join("a.ts"), "feat1\n").unwrap();
        adapter.run(&dir, &["add", "a.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f1"], &[]).unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        adapter.run(&dir, &["switch", "-c", "feat/2"], &[]).unwrap();
        std::fs::write(dir.join("b.ts"), "feat2\n").unwrap();
        adapter.run(&dir, &["add", "b.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f2"], &[]).unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.ts"), "main1\n").unwrap();
        std::fs::write(dir.join("b.ts"), "main2\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "main diverge"], &[]).unwrap();
        let orig_head = adapter.run(&dir, &["rev-parse", "HEAD"], &[]).unwrap().stdout.trim().to_string();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let ops = vec![
            GitOperation {
                id: "1".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::Merge {
                    source_branch: "feat/1".into(),
                    target_branch: "main".into(),
                    strategy: MergeStrategy::NoFf,
                    squash_message: None,
                },
            },
            GitOperation {
                id: "2".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::Merge {
                    source_branch: "feat/2".into(),
                    target_branch: "main".into(),
                    strategy: MergeStrategy::NoFf,
                    squash_message: None,
                },
            },
        ];

        let p1 = executor.apply_plan(&dir, &fp, ops).await.unwrap();
        assert_eq!(p1.state, ExecutionState::ConflictPaused);
        let cm = crate::conflict::ConflictManager::new(adapter.clone());
        cm.resolve_file(&dir, "a.ts", ConflictResolution::KeepContent("ok1\n".into())).unwrap();

        let p2 = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(p2.state, ExecutionState::ConflictPaused);

        let aborted = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(aborted.state, ExecutionState::Aborted);
        let cur_head = adapter.run(&dir, &["rev-parse", "HEAD"], &[]).unwrap().stdout.trim().to_string();
        assert_eq!(cur_head, orig_head);
    }

    #[tokio::test]
    async fn commit_only_commits_selected_files_ignoring_externally_staged_files() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let journal_dir = tmp.path().join("journals");
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("init.txt"), "0\n").unwrap();
        adapter.run(dir, &["add", "init.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        // External tool stages ext.txt
        std::fs::write(dir.join("ext.txt"), "ext\n").unwrap();
        adapter.run(dir, &["add", "ext.txt"], &[]).unwrap();
        // User creates sel.txt and only selects sel.txt
        std::fs::write(dir.join("sel.txt"), "sel\n").unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);

        let snap = executor
            .apply_plan(
                dir,
                &fp,
                vec![GitOperation {
                    id: "1".into(),
                    worktree_path: dir.to_path_buf(),
                    kind: OperationKind::Commit {
                        files: vec!["sel.txt".into()],
                        message: "only sel".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);

        let committed_files = adapter
            .run(dir, &["show", "--name-only", "--format=", "HEAD"], &[])
            .unwrap()
            .stdout;
        assert!(committed_files.contains("sel.txt"));
        assert!(!committed_files.contains("ext.txt"));
    }

    #[tokio::test]
    async fn worktree_add_inside_repo_adds_parent_dir_to_git_exclude() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(&dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let wt_path = dir.join(".worktrees").join("feat-x");
        let ops = vec![GitOperation {
            id: "1".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::WorktreeAdd {
                path: wt_path.clone(),
                branch: "feat/x".into(),
                create_branch: true,
                start_point: Some("HEAD".into()),
            },
        }];

        let snap = executor.apply_plan(&dir, &fp, ops).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(wt_path.exists());
        let exclude = std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap();
        assert!(exclude.lines().any(|line| line.trim() == "/.worktrees/"));
    }

    #[tokio::test]
    async fn file_stage_unstage_discard_and_per_file_stash_work() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        std::fs::write(dir.join("b.txt"), "b1\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);

        // Stage -> Unstage keeps the working tree change.
        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "st1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Stage {
                        files: vec!["a.txt".into()],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let st = adapter.status(&dir).unwrap();
        assert_eq!(st.files[0].index_status, 'M');

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "st2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Unstage {
                        files: vec!["a.txt".into()],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let st = adapter.status(&dir).unwrap();
        assert_eq!(st.files[0].index_status, '.');
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "a2\n");

        // Discard tracked modification, untracked file, and staged new file.
        std::fs::write(dir.join("b.txt"), "b2\n").unwrap();
        std::fs::write(dir.join("u.txt"), "untracked\n").unwrap();
        std::fs::write(dir.join("new.txt"), "new\n").unwrap();
        adapter.run(&dir, &["add", "new.txt"], &[]).unwrap();
        let discard_ops = vec![GitOperation {
            id: "d1".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Discard {
                files: vec!["a.txt".into(), "u.txt".into(), "new.txt".into()],
            },
        }];
        let sim_res = sim.simulate_plan(&dir, &discard_ops).unwrap();
        assert!(sim_res.can_apply);
        assert_eq!(sim_res.steps[0].status, StepStatus::Warning);
        let fp = sim_res.fingerprint;
        let snap = executor.apply_plan(&dir, &fp, discard_ops).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "a1\n");
        assert!(!dir.join("u.txt").exists());
        assert!(!dir.join("new.txt").exists());
        let st = adapter.status(&dir).unwrap();
        assert_eq!(st.files.len(), 1);
        assert_eq!(st.files[0].path, "b.txt");

        // Per-file stash only stashes b.txt; other modified files stay.
        std::fs::write(dir.join("a.txt"), "a3\n").unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "sp1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::StashPush {
                        message: Some("only b".into()),
                        include_untracked: false,
                        files: vec!["b.txt".into()],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let st = adapter.status(&dir).unwrap();
        assert_eq!(st.files.len(), 1);
        assert_eq!(st.files[0].path, "a.txt");
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b1\n");
        assert_eq!(adapter.list_stashes(&dir).unwrap().len(), 1);

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "sp2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::StashPop { index: 0 },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b2\n");
        assert!(adapter.list_stashes(&dir).unwrap().is_empty());
    }

    #[tokio::test]
    async fn stash_and_remote_sync_operations_work_end_to_end() {
        let tmp = TempDir::new().unwrap();
        let remote = tmp.path().join("remote.git");
        let dir = tmp.path().join("repo");
        let peer = tmp.path().join("peer");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&remote).unwrap();
        std::fs::create_dir_all(&dir).unwrap();

        let adapter = GitAdapter::new();
        adapter.run(&remote, &["init", "--bare", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&dir, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        adapter
            .run(&dir, &["remote", "add", "origin", remote.to_str().unwrap()], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir.clone());

        // Stash push -> clean worktree, stash listed; then pop restores it.
        std::fs::write(dir.join("a.txt"), "v2\n").unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "s1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::StashPush {
                        message: Some("wip change".into()),
                        include_untracked: true,
                        files: vec![],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(adapter.status(&dir).unwrap().files.is_empty());
        let stashes = adapter.list_stashes(&dir).unwrap();
        assert_eq!(stashes.len(), 1);
        assert!(stashes[0].message.contains("wip change"));

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "s2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::StashPop { index: 0 },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "v2\n");
        assert!(adapter.list_stashes(&dir).unwrap().is_empty());

        // Push main to origin, then add a commit from a peer clone and fetch/pull it.
        adapter.run(&dir, &["commit", "-am", "v2"], &[]).unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Push {
                        remote: "origin".into(),
                        branch: "main".into(),
                        set_upstream: true,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(adapter
            .list_remote_branches(&dir)
            .unwrap()
            .iter()
            .any(|b| b.name == "origin/main"));

        adapter
            .run(&tmp.path().to_path_buf(), &["clone", remote.to_str().unwrap(), peer.to_str().unwrap()], &[])
            .unwrap();
        adapter.run(&peer, &["config", "user.email", "test@justgit.dev"], &[]).unwrap();
        adapter.run(&peer, &["config", "user.name", "JustGit Test"], &[]).unwrap();
        std::fs::write(peer.join("b.txt"), "remote\n").unwrap();
        adapter.run(&peer, &["add", "b.txt"], &[]).unwrap();
        adapter.run(&peer, &["commit", "-m", "peer"], &[]).unwrap();
        adapter.run(&peer, &["push", "origin", "main"], &[]).unwrap();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Fetch {
                        remote: "origin".into(),
                        prune: true,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r3".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Pull {
                        remote: "origin".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(dir.join("b.txt").exists());
    }
}
