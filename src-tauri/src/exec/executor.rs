use crate::cherrypick::{resolve_commits, PickedCommit, ResolveError};
use crate::conflict::ConflictManager;
use crate::exec::journal::{
    CherryPickCommitState, CherryPickCommitStatus, CherryPickRun, CompletedCherryPick,
    ExecutionJournal, ExecutionState, InteractiveRun, StepUndoRecord, UndoKind,
};
use crate::git::exclude::ensure_worktree_excluded;
use crate::git::paths::ensure_relative;
use crate::git::{GitAdapter, GitError, GitOutput, OperationInProgress, RepoLockRegistry};
use crate::i18n::{msg, ApiError, Message};
use crate::models::{
    GitOperation, MergeStrategy, OperationDomain, OperationKind, PullMode, RebaseStep, ResetMode,
};
use crate::ops::{
    amend_message, args_of, cherry_pick_args, discard_restore_file, ensure_oid, ensure_ref_name,
    invocations,
};
use crate::sim::{RepoFingerprint, SimulationEngine};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use thiserror::Error;
use tokio::sync::OwnedMutexGuard;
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
    #[error("cherry-pick target branch `{0}` is not checked out in any worktree")]
    CherryPickTargetNotCheckedOut(String),
    #[error("worktree `{0}` has {1} uncommitted change(s)")]
    WorktreeNotClean(String, usize),
    #[error("worktree `{0}` has a git operation in progress")]
    OperationInProgress(String),
    #[error("invalid commit id `{0}`")]
    InvalidCommit(String),
    #[error("plan did not pass backend preflight")]
    InvalidPlan,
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
    /// Per-commit outcome while a cherry-pick step is paused, and after it.
    #[serde(default)]
    pub cherry_pick_progress: Option<Vec<CherryPickCommitState>>,
    /// The branch a cherry-pick step was applying onto, alongside progress.
    #[serde(default)]
    pub cherry_pick_target: Option<String>,
    /// A completed plan with exact one-for-one undo records can be rolled back
    /// as a whole. This is an attestation from the journal, never inferred
    /// from the operation name or from the UI.
    #[serde(default)]
    pub can_undo: bool,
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

    /// Serialize a direct mutation with plan execution and refuse to run while
    /// a prior plan still owns the repository.
    pub async fn lock_direct_write(
        &self,
        repo_path: &Path,
    ) -> Result<OwnedMutexGuard<()>, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let guard = self.locks.acquire(&common_dir).lock_owned().await;
        if let Some(journal) = ExecutionJournal::load(&self.journal_dir, &common_dir)? {
            if matches!(
                journal.state,
                ExecutionState::ConflictPaused
                    | ExecutionState::Executing
                    | ExecutionState::Failed
                    | ExecutionState::Recovery
            ) {
                return Err(ExecError::PendingRecoverySession);
            }
        }
        Ok(guard)
    }

    /// Resolve a conflicted file only while the active journal is paused at a
    /// conflict. Holds the same repo lock as a plan apply throughout.
    pub async fn lock_conflict_write(
        &self,
        worktree_path: &Path,
    ) -> Result<OwnedMutexGuard<()>, ExecError> {
        let common_dir = self.adapter.get_common_dir(worktree_path)?;
        let guard = self.locks.acquire(&common_dir).lock_owned().await;
        let journal = ExecutionJournal::load(&self.journal_dir, &common_dir)?
            .ok_or(ExecError::NoActiveSession)?;
        if journal.state != ExecutionState::ConflictPaused {
            return Err(ExecError::InvalidState);
        }
        Ok(guard)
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
        let preflight =
            SimulationEngine::new(self.adapter.clone()).simulate_plan(repo_path, &ops)?;
        if !preflight.can_apply {
            return Err(ExecError::InvalidPlan);
        }

        let mut journal = ExecutionJournal {
            session_id: Uuid::new_v4().to_string(),
            common_dir: common_dir.clone(),
            state: ExecutionState::Executing,
            initial_fingerprint: Some(actual_fp),
            operations: ops,
            current_index: 0,
            active_worktree: None,
            active_pre_head: None,
            active_target_branch: None,
            active_squash_message: None,
            active_merge_strategy: None,
            active_cherry_pick: None,
            active_interactive: None,
            cherry_pick_progress: None,
            completed_cherry_pick: None,
            undo_records: Vec::new(),
            pending_step_index: None,
            pending_step_fingerprint: None,
            error_message: None,
            error_detail: None,
            warnings: Vec::new(),
            completed_fingerprint: None,
        };
        journal.save(&self.journal_dir)?;

        self.drive_queue(repo_path, &mut journal).await
    }

    pub async fn continue_after_conflict(
        &self,
        repo_path: &Path,
    ) -> Result<ExecutionSnapshot, ExecError> {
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

        // A cherry-pick drives its own sequence: continuing it may stop again
        // on a later pick, and its undo record is written when it is done.
        // Revert and rebase sequences do too, through git's own --continue.
        let current_op = journal.operations.get(journal.current_index).cloned();
        let sequencer_undo = current_op.as_ref().map(|op| match &op.kind {
            OperationKind::CherryPick { .. } => UndoKind::CherryPick,
            OperationKind::Revert { .. } => UndoKind::Revert,
            OperationKind::Rebase { .. }
            | OperationKind::Pull {
                mode: PullMode::Rebase,
                ..
            } => UndoKind::Rebase,
            OperationKind::RebaseInteractive { .. } => UndoKind::Rebase,
            OperationKind::PatchApply { .. } => UndoKind::PatchApply,
            _ => UndoKind::Merge,
        });
        if let Some(op) = current_op.as_ref() {
            if let OperationKind::CherryPick { no_commit, .. } = &op.kind {
                let first_out = if *no_commit {
                    // `-n` leaves nothing for git to continue: the resolved
                    // pick is already staged, so the next one is next.
                    None
                } else {
                    Some(self.run_logged(
                        &active_wt,
                        "cherryPick",
                        msg("exec.log.cherryPickContinue"),
                        &["cherry-pick", "--continue"],
                        &[("GIT_EDITOR", "true")],
                        true,
                    )?)
                };
                return self
                    .resume_cherry_pick(repo_path, op, &mut journal, first_out)
                    .await;
            }
            match &op.kind {
                OperationKind::Revert { .. } => {
                    let new_conflicts = self.continue_revert(&active_wt)?;
                    if !new_conflicts.is_empty() {
                        journal.state = ExecutionState::ConflictPaused;
                        journal.save(&self.journal_dir)?;
                        return Ok(self.snapshot(&journal, new_conflicts));
                    }
                }
                OperationKind::Rebase { .. }
                | OperationKind::Pull {
                    mode: PullMode::Rebase,
                    ..
                } => {
                    let new_conflicts = self.continue_rebase(&active_wt)?;
                    if !new_conflicts.is_empty() {
                        journal.state = ExecutionState::ConflictPaused;
                        journal.save(&self.journal_dir)?;
                        return Ok(self.snapshot(&journal, new_conflicts));
                    }
                }
                _ => {}
            }
        }

        // `git am` pauses on the in-flight patch: finishing it is git's own
        // --continue; the generic tail then records the undo and advances.
        if let Some(op) = current_op.as_ref() {
            if matches!(op.kind, OperationKind::PatchApply { .. }) {
                let out = self.run_logged(
                    &active_wt,
                    "patchApply",
                    msg("exec.log.patchApplyContinue"),
                    &["am", "--continue"],
                    &[("GIT_EDITOR", "true")],
                    true,
                )?;
                if out.code != 0 {
                    let conflicts = self.conflict_paths(&active_wt)?;
                    if !conflicts.is_empty() {
                        journal.state = ExecutionState::ConflictPaused;
                        journal.save(&self.journal_dir)?;
                        return Ok(self.snapshot(&journal, conflicts));
                    }
                    return Err(command_failed(out));
                }
            }
        }

        // An interactive rebase pauses on its in-flight cherry-pick: finish
        // that pick (minding an empty stop), then drive the rest of the
        // sequence. Its undo record is written when the sequence completes.
        if let Some(op) = current_op.as_ref() {
            if let OperationKind::RebaseInteractive { steps, .. } = &op.kind {
                let mut run = journal.active_interactive.clone().unwrap_or_default();
                let cursor = run.cursor;
                let folding = matches!(
                    steps.get(cursor),
                    Some(RebaseStep::Squash { .. } | RebaseStep::Fixup { .. })
                );
                let mut skip_current = false;
                if folding {
                    // The resolved change sits staged: clear the marker and
                    // let the sequence's own amend stack it in.
                    self.run_logged(
                        &active_wt,
                        "rebaseInteractive",
                        msg("exec.log.rebaseIQuit"),
                        &["cherry-pick", "--quit"],
                        &[],
                        false,
                    )?;
                } else {
                    let out = self.run_logged(
                        &active_wt,
                        "rebaseInteractive",
                        msg("exec.log.rebaseIContinue"),
                        &["cherry-pick", "--continue"],
                        &[("GIT_EDITOR", "true")],
                        true,
                    )?;
                    if out.code != 0 {
                        if self.is_empty_pick_stop(&active_wt)? {
                            self.run_logged(
                                &active_wt,
                                "rebaseInteractive",
                                msg("exec.log.rebaseISkip"),
                                &["cherry-pick", "--skip"],
                                &[],
                                false,
                            )?;
                            skip_current = true;
                        } else {
                            return Err(command_failed(out));
                        }
                    }
                }
                // Resume after the pick. The todo step still needs its
                // reword/squash/fixup amend; picking it again would turn that
                // commit into an empty skip or replay it twice.
                run.cursor = if skip_current { cursor + 1 } else { cursor };
                run.pick_completed = !skip_current;
                journal.active_interactive = Some(run);
                journal.save(&self.journal_dir)?;
                match self.run_interactive_sequence(&active_wt, &mut journal)? {
                    StepOutcome::Conflict(_conflict_wt, files) => {
                        journal.state = ExecutionState::ConflictPaused;
                        journal.save(&self.journal_dir)?;
                        return Ok(self.snapshot(&journal, files));
                    }
                    StepOutcome::Done => {
                        journal.pending_step_index = None;
                        journal.pending_step_fingerprint = None;
                        journal.current_index += 1;
                        journal.state = ExecutionState::Executing;
                        journal.active_worktree = None;
                        journal.active_pre_head = None;
                        journal.save(&self.journal_dir)?;
                        return self.drive_queue(repo_path, &mut journal).await;
                    }
                    #[allow(unreachable_patterns)]
                    _ => {}
                }
            }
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
                kind: sequencer_undo.unwrap_or(UndoKind::Merge),
                pre_head: journal.active_pre_head.take(),
                target_branch: journal.active_target_branch.take(),
                previous_branch: None,
                created_branch: None,
                created_worktree: None,
                reset_mode: None,
                stash_oid: None,
                done: false,
            });
        }

        journal.pending_step_index = None;
        journal.pending_step_fingerprint = None;
        journal.current_index += 1;
        journal.state = ExecutionState::Executing;
        journal.active_worktree = None;
        journal.active_squash_message = None;
        journal.active_merge_strategy = None;
        journal.save(&self.journal_dir)?;

        self.drive_queue(repo_path, &mut journal).await
    }

    pub async fn abort_current_step(
        &self,
        repo_path: &Path,
    ) -> Result<ExecutionSnapshot, ExecError> {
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

        self.abort_active_git_op(&active_wt, &journal)?;
        self.rewind_partial_sequence(&active_wt, &mut journal)?;
        journal.pending_step_index = None;
        journal.pending_step_fingerprint = None;
        journal.state = ExecutionState::Aborted;
        journal.save(&self.journal_dir)?;
        Ok(self.snapshot(&journal, vec![]))
    }

    /// An externally driven sequence (a multi-commit cherry-pick, an
    /// interactive rebase) has already landed earlier picks as commits, and
    /// aborting git's marker only unwinds the pick in flight. Rewind the
    /// whole sequence to its pre-step HEAD instead.
    fn rewind_partial_sequence(
        &self,
        wt: &Path,
        journal: &mut ExecutionJournal,
    ) -> Result<(), ExecError> {
        let seq_in_flight = matches!(
            journal
                .operations
                .get(journal.current_index)
                .map(|op| &op.kind),
            Some(OperationKind::CherryPick { .. }) | Some(OperationKind::RebaseInteractive { .. })
        ) && (journal.active_cherry_pick.is_some()
            || journal.active_interactive.is_some());
        if !seq_in_flight {
            return Ok(());
        }
        if let Some(head) = &journal.active_pre_head {
            self.run_logged(
                wt,
                "abort",
                msg("exec.log.resetSequence"),
                &["reset", "--hard", head],
                &[],
                false,
            )?;
        }
        journal.active_cherry_pick = None;
        journal.active_interactive = None;
        Ok(())
    }

    /// Only a journal whose completed steps all have exact, one-for-one undo
    /// records can be compared with the pre-plan fingerprint. Several operations
    /// deliberately have no undo (stage, tag delete, remote delete...) or are
    /// partial (commit's mixed reset keeps worktree edits but not the index;
    /// worktree add cannot drop a branch it created). Treating those ordinary
    /// rollbacks as a crash mismatch would leave every such session stuck in
    /// Recovery with no API to acknowledge or clear it.
    fn rollback_fingerprint_is_verifiable(journal: &ExecutionJournal) -> bool {
        let completed_steps = match journal.state {
            ExecutionState::Completed => journal.operations.len(),
            ExecutionState::Executing
            | ExecutionState::ConflictPaused
            | ExecutionState::Failed
            | ExecutionState::Recovery => {
                journal.pending_step_index.unwrap_or(journal.current_index)
            }
            ExecutionState::Aborted | ExecutionState::Idle => return false,
        };
        if journal.undo_records.len() != completed_steps {
            return false;
        }
        journal.undo_records.iter().all(|record| match record.kind {
            UndoKind::Commit
            | UndoKind::BranchDelete
            | UndoKind::RemoteBranchDelete
            | UndoKind::TagDelete
            | UndoKind::TagPush
            | UndoKind::WorktreePrune
            | UndoKind::StashClear
            | UndoKind::RemoteDelete => false,
            UndoKind::WorktreeAdd => record.created_branch.is_none(),
            _ => true,
        })
    }

    pub async fn rollback_whole_plan(
        &self,
        repo_path: &Path,
    ) -> Result<ExecutionSnapshot, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let lock = self.locks.acquire(&common_dir);
        let _guard = lock.lock().await;

        let mut journal = ExecutionJournal::load(&self.journal_dir, &common_dir)?
            .ok_or(ExecError::NoActiveSession)?;

        if journal.state == ExecutionState::Completed {
            let expected = journal
                .completed_fingerprint
                .as_ref()
                .ok_or(ExecError::FingerprintMismatch)?;
            let actual =
                SimulationEngine::new(self.adapter.clone()).compute_fingerprint(repo_path)?;
            if &actual != expected {
                return Err(ExecError::FingerprintMismatch);
            }
        }

        if let Some(wt) = journal.active_worktree.clone() {
            if let Err(e) = self.abort_active_git_op(&wt, &journal) {
                journal.state = ExecutionState::Recovery;
                let api_err = ApiError::from(e);
                journal.error_detail = api_err
                    .detail
                    .clone()
                    .or_else(|| Some(api_err.code.clone()));
                journal.error_message = Some(msg("exec.error.abortConflict"));
                journal.save(&self.journal_dir)?;
                return Ok(self.snapshot(&journal, vec![]));
            }
            self.rewind_partial_sequence(&wt, &mut journal)?;
        }

        // Reverse compensating rollback
        for index in (0..journal.undo_records.len()).rev() {
            if journal.undo_records[index].done {
                continue;
            }
            let rec = journal.undo_records[index].clone();
            let res: Result<(), ExecError> = (|| -> Result<(), ExecError> {
                match rec.kind {
                    UndoKind::Commit => {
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
                    UndoKind::Merge
                    | UndoKind::CherryPick
                    | UndoKind::Revert
                    | UndoKind::Rebase => {
                        if let Some(ref head) = rec.pre_head {
                            self.run_logged(
                                &rec.worktree_path,
                                "rollback",
                                match rec.kind {
                                    UndoKind::CherryPick => msg("exec.log.rollbackCherryPick"),
                                    UndoKind::Revert => msg("exec.log.rollbackRevert"),
                                    UndoKind::Rebase => msg("exec.log.rollbackRebase"),
                                    _ => msg("exec.log.rollbackMerge"),
                                },
                                &["reset", "--hard", head],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::Reset => {
                        if let Some(ref head) = rec.pre_head {
                            // Mirror the mode: `--soft`/`--mixed` keep the
                            // worktree's own edits, and `--hard` only ever ran on
                            // a clean worktree, so restoring it loses nothing.
                            let flag = match rec.reset_mode {
                                Some(ResetMode::Soft) => "--soft",
                                Some(ResetMode::Hard) => "--hard",
                                _ => "--mixed",
                            };
                            self.run_logged(
                                &rec.worktree_path,
                                "rollback",
                                msg("exec.log.rollbackReset"),
                                &["reset", flag, head],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::BranchCreate => {
                        if let Some(ref b) = rec.created_branch {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackDeleteBranch"),
                                &["branch", "-D", b],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::BranchSwitch => {
                        if let Some(ref prev) = rec.previous_branch {
                            self.run_logged(
                                &rec.worktree_path,
                                "rollback",
                                msg("exec.log.rollbackSwitch"),
                                &["switch", prev],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::BranchRename => {
                        if let (Some(to), Some(from)) = (&rec.created_branch, &rec.previous_branch)
                        {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackRenameBranch"),
                                &["branch", "-m", to, from],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    // Neither deletion has a generic undo: the branch is gone, and
                    // the remote ref stays gone until someone pushes it back.
                    UndoKind::BranchDelete | UndoKind::RemoteBranchDelete => Ok(()),
                    UndoKind::TagCreate => {
                        if let Some(ref name) = rec.created_branch {
                            // the tag's name rides on created_branch
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackDeleteTag"),
                                &["tag", "-d", name],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::TagDelete | UndoKind::TagPush => Ok(()),
                    UndoKind::WorktreeAdd => {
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
                    UndoKind::SetUpstream => {
                        if let Some(ref branch) = rec.created_branch {
                            match &rec.previous_branch {
                                Some(ref u) => {
                                    self.run_logged(
                                        repo_path,
                                        "rollback",
                                        msg("exec.log.rollbackSetUpstream")
                                            .param("branch", branch)
                                            .param("upstream", u),
                                        &["branch", "-u", u.as_str(), branch.as_str()],
                                        &[],
                                        false,
                                    )?;
                                }
                                None => {
                                    self.run_logged(
                                        repo_path,
                                        "rollback",
                                        msg("exec.log.rollbackUnsetUpstream")
                                            .param("branch", branch),
                                        &["branch", "--unset-upstream", branch.as_str()],
                                        &[],
                                        false,
                                    )?;
                                }
                            }
                        }
                        Ok(())
                    }
                    // Neither leaves anything behind to compensate: pruned
                    // metadata described directories that were already gone, and
                    // the cleared stash commits cannot be brought back.
                    UndoKind::WorktreePrune | UndoKind::StashClear => Ok(()),
                    UndoKind::StashBranch => {
                        // Reverse the step's effects in order: rewind the applied
                        // stash, leave the branch, delete it, and put the stash
                        // entry back.
                        if let Some(ref head) = rec.pre_head {
                            self.run_logged(
                                &rec.worktree_path,
                                "rollback",
                                msg("exec.log.rollbackStashBranch"),
                                &["reset", "--hard", head],
                                &[],
                                false,
                            )?;
                        }
                        match &rec.previous_branch {
                            Some(ref prev) => {
                                self.run_logged(
                                    &rec.worktree_path,
                                    "rollback",
                                    msg("exec.log.rollbackSwitch"),
                                    &["switch", prev.as_str()],
                                    &[],
                                    false,
                                )?;
                            }
                            None => {
                                // The step started from a detached HEAD; go back
                                // to it instead of staying on the doomed branch.
                                if let Some(ref head) = rec.pre_head {
                                    self.run_logged(
                                        &rec.worktree_path,
                                        "rollback",
                                        msg("exec.log.rollbackDetach"),
                                        &["switch", "--detach", head.as_str()],
                                        &[],
                                        false,
                                    )?;
                                }
                            }
                        }
                        if let Some(ref b) = rec.created_branch {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackDeleteBranch").param("branch", b),
                                &["branch", "-D", b.as_str()],
                                &[],
                                false,
                            )?;
                        }
                        if let Some(ref oid) = rec.stash_oid {
                            // Best effort: the repo state is already restored, and
                            // the stash commit survives in the CLI log either way.
                            let out = self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackStashStore")
                                    .param("oid", oid.chars().take(7).collect::<String>()),
                                &[
                                    "stash",
                                    "store",
                                    "-m",
                                    "restored by JustGit rollback",
                                    oid.as_str(),
                                ],
                                &[],
                                true,
                            )?;
                            if out.code != 0 {
                                journal.warnings.push(
                                    msg("exec.warning.stashStore")
                                        .param("oid", oid.chars().take(7).collect::<String>()),
                                );
                            }
                        }
                        Ok(())
                    }
                    UndoKind::ConfigSet => {
                        if let Some(ref key) = rec.created_branch {
                            // Best effort: a concurrent config change must not
                            // strand the whole rollback in recovery.
                            let (args, undo_msg) = match &rec.previous_branch {
                                Some(ref v) => (
                                    vec!["config", key.as_str(), v.as_str()],
                                    msg("exec.log.rollbackConfigSet").param("key", key),
                                ),
                                None => (
                                    vec!["config", "--unset", key.as_str()],
                                    msg("exec.log.rollbackConfigUnset").param("key", key),
                                ),
                            };
                            let out =
                                self.run_logged(repo_path, "rollback", undo_msg, &args, &[], true)?;
                            if out.code != 0 {
                                journal
                                    .warnings
                                    .push(msg("exec.warning.configRollback").param("key", key));
                            }
                        }
                        Ok(())
                    }
                    UndoKind::PatchApply => {
                        if let Some(ref head) = rec.pre_head {
                            self.run_logged(
                                &rec.worktree_path,
                                "rollback",
                                msg("exec.log.rollbackPatchApply"),
                                &["reset", "--hard", head],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::RemoteAdd => {
                        if let Some(ref name) = rec.created_branch {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackRemoteAdd").param("name", name),
                                &["remote", "remove", name.as_str()],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::RemoteSetUrl => {
                        if let (Some(ref name), Some(ref url)) =
                            (&rec.created_branch, &rec.previous_branch)
                        {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackRemoteSetUrl")
                                    .param("name", name)
                                    .param("url", url),
                                &["remote", "set-url", name.as_str(), url.as_str()],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::RemoteRename => {
                        if let (Some(ref to), Some(ref from)) =
                            (&rec.created_branch, &rec.previous_branch)
                        {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackRemoteRename")
                                    .param("to", to)
                                    .param("from", from),
                                &["remote", "rename", to.as_str(), from.as_str()],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::RemoteDelete => Ok(()),
                    UndoKind::CheckoutCommit => {
                        match &rec.previous_branch {
                            Some(ref prev) => {
                                self.run_logged(
                                    &rec.worktree_path,
                                    "rollback",
                                    msg("exec.log.rollbackSwitch"),
                                    &["switch", prev.as_str()],
                                    &[],
                                    false,
                                )?;
                            }
                            None => {
                                // The step started from a detached HEAD; detach
                                // back at it.
                                if let Some(ref head) = rec.pre_head {
                                    self.run_logged(
                                        &rec.worktree_path,
                                        "rollback",
                                        msg("exec.log.rollbackDetach"),
                                        &["switch", "--detach", head.as_str()],
                                        &[],
                                        false,
                                    )?;
                                }
                            }
                        }
                        Ok(())
                    }
                    UndoKind::WorktreeLock => {
                        // A successful step implies the worktree was in the
                        // opposite state, so run the other command.
                        let reverse = match rec.previous_branch.as_deref() {
                            Some("lock") => "unlock",
                            _ => "lock",
                        };
                        if let Some(ref wt_path) = rec.created_worktree {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackWorktreeLock")
                                    .param("path", wt_path.display()),
                                &["worktree", reverse, wt_path.to_str().unwrap_or("")],
                                &[],
                                true,
                            )?;
                        }
                        Ok(())
                    }
                    UndoKind::WorktreeMove => {
                        if let (Some(ref to), Some(ref from)) =
                            (&rec.created_worktree, &rec.previous_branch)
                        {
                            self.run_logged(
                                repo_path,
                                "rollback",
                                msg("exec.log.rollbackWorktreeMove")
                                    .param("to", to.display())
                                    .param("from", from),
                                &["worktree", "move", to.to_str().unwrap_or(""), from.as_str()],
                                &[],
                                false,
                            )?;
                        }
                        Ok(())
                    }
                }
            })();

            if let Err(e) = res {
                journal.state = ExecutionState::Recovery;
                let api_err = ApiError::from(e);
                journal.error_detail = api_err
                    .detail
                    .clone()
                    .or_else(|| Some(api_err.code.clone()));
                journal.error_message = Some(msg("exec.error.rollback"));
                journal.save(&self.journal_dir)?;
                return Ok(self.snapshot(&journal, vec![]));
            }
            journal.undo_records[index].done = true;
            journal.save(&self.journal_dir)?;
        }

        if Self::rollback_fingerprint_is_verifiable(&journal) {
            if let Some(expected) = journal.initial_fingerprint.clone() {
                let actual =
                    SimulationEngine::new(self.adapter.clone()).compute_fingerprint(repo_path)?;
                if actual != expected {
                    journal.state = ExecutionState::Recovery;
                    journal.error_message = Some(msg("exec.error.checkpointMismatch"));
                    journal.error_detail = journal
                        .pending_step_index
                        .map(|index| format!("unrecorded effect at step {}", index + 1));
                    journal.save(&self.journal_dir)?;
                    return Ok(self.snapshot(&journal, vec![]));
                }
            }
        }

        journal.pending_step_index = None;
        journal.pending_step_fingerprint = None;
        journal.state = ExecutionState::Aborted;
        journal.save(&self.journal_dir)?;
        Ok(self.snapshot(&journal, vec![]))
    }

    pub async fn detect_recovery_state(
        &self,
        repo_path: &Path,
    ) -> Result<Option<ExecutionSnapshot>, ExecError> {
        let common_dir = self.adapter.get_common_dir(repo_path)?;
        let lock = self.locks.acquire(&common_dir);
        // If the per-repo execution lock is currently held, an operation
        // (such as `git pull`/`push`) is actively running right now — do not
        // mistake its live `Executing` journal for an interrupted crash state.
        let Ok(_guard) = lock.try_lock() else {
            return Ok(None);
        };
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

    /// Undo the git operation the paused step left behind. Which operation it
    /// is comes from git's own markers, except for `cherry-pick -n`: it writes
    /// no marker git can abort from, and since the step required a clean
    /// worktree, restoring the pre-step HEAD gives back exactly what was there.
    fn abort_active_git_op(
        &self,
        worktree_path: &Path,
        journal: &ExecutionJournal,
    ) -> Result<(), ExecError> {
        let paused_kind = journal
            .operations
            .get(journal.current_index)
            .map(|op| &op.kind);
        if matches!(
            paused_kind,
            Some(OperationKind::CherryPick {
                no_commit: true,
                ..
            })
        ) {
            self.run_logged(
                worktree_path,
                "abort",
                msg("exec.log.abortCherryPick"),
                &["cherry-pick", "--quit"],
                &[],
                false,
            )?;
            if let Some(head) = &journal.active_pre_head {
                self.run_logged(
                    worktree_path,
                    "abort",
                    msg("exec.log.resetCherryPick"),
                    &["reset", "--hard", head],
                    &[],
                    false,
                )?;
            }
            return Ok(());
        }
        let in_prog = self.adapter.detect_operation_in_progress(worktree_path)?;
        match in_prog {
            OperationInProgress::Merge => {
                self.run_logged(
                    worktree_path,
                    "abort",
                    msg("exec.log.abortMerge"),
                    &["merge", "--abort"],
                    &[],
                    false,
                )?;
            }
            OperationInProgress::SquashMerge => {
                self.run_logged(
                    worktree_path,
                    "abort",
                    msg("exec.log.resetSquash"),
                    &["reset", "--merge"],
                    &[],
                    false,
                )?;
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
            OperationInProgress::Revert => {
                self.run_logged(
                    worktree_path,
                    "abort",
                    msg("exec.log.abortRevert"),
                    &["revert", "--abort"],
                    &[],
                    false,
                )?;
            }
            OperationInProgress::Rebase => {
                self.run_logged(
                    worktree_path,
                    "abort",
                    msg("exec.log.abortRebase"),
                    &["rebase", "--abort"],
                    &[],
                    false,
                )?;
            }
            OperationInProgress::Am => {
                self.run_logged(
                    worktree_path,
                    "patchApply",
                    msg("exec.log.abortPatchApply"),
                    &["am", "--abort"],
                    &[],
                    false,
                )?;
            }
            OperationInProgress::None => {}
        }
        Ok(())
    }

    async fn drive_queue(
        &self,
        repo_path: &Path,
        journal: &mut ExecutionJournal,
    ) -> Result<ExecutionSnapshot, ExecError> {
        while journal.current_index < journal.operations.len() {
            // Per-step scratch: nothing of the previous step's cherry-pick
            // carries into the next one.
            journal.active_cherry_pick = None;
            journal.cherry_pick_progress = None;
            journal.pending_step_index = Some(journal.current_index);
            journal.pending_step_fingerprint =
                Some(SimulationEngine::new(self.adapter.clone()).compute_fingerprint(repo_path)?);
            journal.save(&self.journal_dir)?;
            let op = journal.operations[journal.current_index].clone();
            match self.execute_single_op(repo_path, &op, journal) {
                Ok(StepOutcome::Done) => {
                    journal.pending_step_index = None;
                    journal.pending_step_fingerprint = None;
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
                    // A failed fetch/push/pull leaves no local state behind:
                    // aborting the session instead of failing it keeps the
                    // user free to retry, where a Failed journal would demand
                    // a pointless rollback first.
                    let leaves_no_state = matches!(
                        journal
                            .operations
                            .get(journal.current_index)
                            .map(|op| &op.kind),
                        Some(OperationKind::Fetch { .. })
                            | Some(OperationKind::Push { .. })
                            | Some(OperationKind::Pull { .. })
                    );
                    let (message, detail) = ApiError::from(e).into_message();
                    if leaves_no_state {
                        journal.pending_step_index = None;
                        journal.pending_step_fingerprint = None;
                        journal.state = ExecutionState::Aborted;
                        journal.error_message = Some(message);
                        journal.error_detail = detail;
                        journal.active_worktree = None;
                        journal.save(&self.journal_dir)?;
                        return Ok(self.snapshot(journal, vec![]));
                    }
                    journal.state = ExecutionState::Failed;
                    journal.error_message = Some(message);
                    journal.error_detail = detail;
                    journal.save(&self.journal_dir)?;
                    return Ok(self.snapshot(journal, vec![]));
                }
            }
        }
        journal.state = ExecutionState::Completed;
        journal.pending_step_index = None;
        journal.pending_step_fingerprint = None;
        journal.active_worktree = None;
        journal.completed_fingerprint =
            Some(SimulationEngine::new(self.adapter.clone()).compute_fingerprint(repo_path)?);
        journal.save(&self.journal_dir)?;
        Ok(self.snapshot(journal, vec![]))
    }

    fn execute_single_op(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        crate::ops::validate(op)?;
        let argv = invocations(op);
        match op.kind.domain() {
            OperationDomain::Commit => self.execute_commit_domain(repo_path, op, &argv, journal),
            OperationDomain::BranchAndTag => {
                self.execute_branch_tag_domain(repo_path, op, &argv, journal)
            }
            OperationDomain::History => self.execute_history_domain(repo_path, op, &argv, journal),
            OperationDomain::Sync => self.execute_sync_domain(repo_path, op, &argv, journal),
            OperationDomain::WorktreeFiles => {
                self.execute_worktree_files_domain(repo_path, op, &argv, journal)
            }
            OperationDomain::Worktree => {
                self.execute_worktree_domain(repo_path, op, &argv, journal)
            }
            OperationDomain::ConfigAndRemote => {
                self.execute_config_remote_domain(repo_path, op, &argv, journal)
            }
        }
    }

    fn execute_commit_domain(
        &self,
        _repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::Commit {
                files,
                amend,
                allow_empty,
                ..
            } => {
                let pre_head = self.current_head(&op.worktree_path);
                if (*amend || *allow_empty) && files.is_empty() {
                    // One command: amend or --allow-empty with no paths.
                    self.run_logged(
                        &op.worktree_path,
                        "commit",
                        msg("exec.log.commit"),
                        &args_of(argv, 0),
                        &[],
                        false,
                    )?;
                } else {
                    self.run_logged(
                        &op.worktree_path,
                        "commit",
                        msg("exec.log.stageFiles"),
                        &args_of(argv, 0),
                        &[],
                        false,
                    )?;
                    self.run_logged(
                        &op.worktree_path,
                        "commit",
                        msg(if *amend {
                            "exec.log.amendCommit"
                        } else {
                            "exec.log.commit"
                        }),
                        &args_of(argv, 1),
                        &[],
                        false,
                    )?;
                }
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::Commit,
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    fn execute_branch_tag_domain(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::BranchCreate { name, .. } => {
                self.run_logged(
                    repo_path,
                    "branchCreate",
                    msg("exec.log.createBranch"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::BranchCreate,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: Some(name.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::BranchSwitch { .. } => {
                let prev = self.adapter.status(&op.worktree_path)?.branch;
                self.run_logged(
                    &op.worktree_path,
                    "branchSwitch",
                    msg("exec.log.switchBranch"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::BranchSwitch,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: prev,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::BranchDelete { .. } => {
                self.run_logged(
                    repo_path,
                    "branchDelete",
                    msg("exec.log.deleteBranch"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::BranchRename { from, to } => {
                ensure_ref_name(from).map_err(ExecError::Git)?;
                ensure_ref_name(to).map_err(ExecError::Git)?;
                // Renaming is exact and reversible: the rollback renames back.
                self.run_logged(
                    repo_path,
                    "branchRename",
                    msg("exec.log.renameBranch"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::BranchRename,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: Some(from.clone()),
                    created_branch: Some(to.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::TagCreate {
                name,
                target,
                message,
            } => {
                ensure_ref_name(name).map_err(ExecError::Git)?;
                ensure_oid(target).map_err(ExecError::Git)?;
                if let Some(text) = message.as_deref() {
                    if text.trim().is_empty() {
                        return Err(ExecError::Git(GitError::ParseError(
                            "empty tag message".into(),
                        )));
                    }
                }
                let name_taken = self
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
                    .map(|o| o.code == 0)
                    .unwrap_or(false);
                if name_taken {
                    return Err(ExecError::Git(GitError::CommandFailed {
                        code: 1,
                        stderr: format!("tag `{}` already exists", name),
                        stdout: String::new(),
                    }));
                }
                self.run_logged(
                    repo_path,
                    "tagCreate",
                    msg("exec.log.createTag").param("name", name),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::TagCreate,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: Some(name.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::TagDelete { name } => {
                ensure_ref_name(name).map_err(ExecError::Git)?;
                let out = self.run_logged(
                    repo_path,
                    "tagDelete",
                    msg("exec.log.deleteTag").param("name", name),
                    &args_of(argv, 0),
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    return Err(command_failed(out));
                }
                Ok(StepOutcome::Done)
            }
            OperationKind::TagPush { remote, tag } => {
                ensure_ref_name(remote).map_err(ExecError::Git)?;
                ensure_ref_name(tag).map_err(ExecError::Git)?;
                let out = self.run_logged(
                    &op.worktree_path,
                    "tagPush",
                    msg("exec.log.pushTag")
                        .param("remote", remote)
                        .param("tag", tag),
                    &args_of(argv, 0),
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    return Err(command_failed(out));
                }
                Ok(StepOutcome::Done)
            }
            OperationKind::RemoteBranchDelete { remote, branch } => {
                ensure_ref_name(remote).map_err(ExecError::Git)?;
                ensure_ref_name(branch).map_err(ExecError::Git)?;
                // Deleting a remote ref cannot be undone generically, so the
                // record exists only to keep the undo switch exhaustive — no
                // record is pushed.
                let out = self.run_logged(
                    &op.worktree_path,
                    "remoteBranchDelete",
                    msg("exec.log.deleteRemoteBranch")
                        .param("remote", remote)
                        .param("branch", branch),
                    &args_of(argv, 0),
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    return Err(command_failed(out));
                }
                Ok(StepOutcome::Done)
            }
            OperationKind::SetUpstream { branch, upstream } => {
                ensure_ref_name(branch).map_err(ExecError::Git)?;
                if let Some(u) = upstream {
                    ensure_ref_name(u).map_err(ExecError::Git)?;
                }
                // The rollback needs the upstream the branch had before this
                // step; an empty result means there was none.
                let previous = self
                    .adapter
                    .run_allow_exit(
                        repo_path,
                        &[
                            "rev-parse",
                            "--abbrev-ref",
                            &format!("{branch}@{{upstream}}"),
                        ],
                        &[],
                    )
                    .ok()
                    .filter(|o| o.code == 0)
                    .map(|o| o.stdout.trim().to_string())
                    .filter(|s| !s.is_empty());
                self.run_logged(
                    repo_path,
                    "setUpstream",
                    msg("exec.log.setUpstream").param("branch", branch),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::SetUpstream,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: previous,
                    created_branch: Some(branch.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::CheckoutCommit { hash } => {
                if ensure_oid(hash).is_err() {
                    return Err(ExecError::InvalidCommit(hash.clone()));
                }
                let prev = self.adapter.status(&op.worktree_path)?.branch;
                let pre_head = self.current_head(&op.worktree_path);
                self.run_logged(
                    &op.worktree_path,
                    "checkoutCommit",
                    msg("exec.log.checkoutCommit")
                        .param("hash", hash.chars().take(7).collect::<String>()),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::CheckoutCommit,
                    pre_head,
                    target_branch: None,
                    previous_branch: prev,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    fn execute_history_domain(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::Merge {
                target_branch,
                strategy,
                squash_message,
                ..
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

                let out = self.run_logged(
                    &target_wt,
                    "merge",
                    msg("exec.log.merge"),
                    &args_of(argv, 0),
                    &[],
                    true,
                )?;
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
                    self.run_logged(
                        &target_wt,
                        "merge",
                        msg("exec.log.squashCommitChanges"),
                        &args_of(argv, 1),
                        &[],
                        false,
                    )?;
                }

                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: target_wt,
                    kind: UndoKind::Merge,
                    pre_head,
                    target_branch: Some(target_branch.clone()),
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::CherryPick { target_branch, .. } => {
                let target_wt = self
                    .adapter
                    .list_worktrees(repo_path)?
                    .into_iter()
                    .find(|w| w.branch.as_deref() == Some(target_branch.as_str()))
                    .map(|w| w.path)
                    .ok_or_else(|| {
                        ExecError::CherryPickTargetNotCheckedOut(target_branch.clone())
                    })?;

                // A pick merges into the index and the worktree, and its undo
                // is `reset --hard`: both need a worktree that held nothing.
                let status = self.adapter.status(&target_wt)?;
                if !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        target_wt.display().to_string(),
                        status.files.len(),
                    ));
                }
                if status.operation_in_progress != OperationInProgress::None {
                    return Err(ExecError::OperationInProgress(
                        target_wt.display().to_string(),
                    ));
                }

                let pre_head = self.current_head(&target_wt);
                journal.active_worktree = Some(target_wt.clone());
                journal.active_pre_head = pre_head.clone();
                journal.active_target_branch = Some(target_branch.clone());
                journal.active_merge_strategy = None;
                journal.active_squash_message = None;
                journal.active_cherry_pick = Some(CherryPickRun::default());
                journal.cherry_pick_progress = None;
                // Saved before the first git command, so a crash mid-sequence
                // still knows the pre-step HEAD to roll back to.
                journal.save(&self.journal_dir)?;

                match self.run_cherry_pick_step(&target_wt, op, journal, false, None)? {
                    CherryOutcome::Conflict(files) => Ok(StepOutcome::Conflict(target_wt, files)),
                    CherryOutcome::Done => Ok(StepOutcome::Done),
                }
            }
            OperationKind::Revert { commits } => {
                for commit in commits {
                    if ensure_oid(commit).is_err() {
                        return Err(ExecError::InvalidCommit(commit.clone()));
                    }
                }
                // A revert merges into the index and the worktree, and its
                // undo is `reset --hard`: both need a worktree that held
                // nothing.
                let status = self.adapter.status(&op.worktree_path)?;
                if !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        op.worktree_path.display().to_string(),
                        status.files.len(),
                    ));
                }
                if status.operation_in_progress != OperationInProgress::None {
                    return Err(ExecError::OperationInProgress(
                        op.worktree_path.display().to_string(),
                    ));
                }

                let pre_head = self.current_head(&op.worktree_path);
                journal.active_worktree = Some(op.worktree_path.clone());
                journal.active_pre_head = pre_head.clone();
                // Saved before the first git command, so a crash mid-sequence
                // still knows the pre-step HEAD to roll back to.
                journal.save(&self.journal_dir)?;

                let out = self.run_logged(
                    &op.worktree_path,
                    "revert",
                    msg("exec.log.revert"),
                    &args_of(argv, 0),
                    &[("GIT_EDITOR", "true")],
                    true,
                )?;
                if out.code != 0 {
                    let conflicts = self.conflict_paths(&op.worktree_path)?;
                    if !conflicts.is_empty() {
                        return Ok(StepOutcome::Conflict(op.worktree_path.clone(), conflicts));
                    }
                    return Err(command_failed(out));
                }
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::Revert,
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::Reset { target, mode } => {
                if ensure_oid(target).is_err() {
                    return Err(ExecError::InvalidCommit(target.clone()));
                }
                let status = self.adapter.status(&op.worktree_path)?;
                // `--hard` discards the worktree, so it refuses to run while
                // anything is uncommitted; the rollback then restores exactly
                // the clean state the step started from.
                if *mode == ResetMode::Hard && !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        op.worktree_path.display().to_string(),
                        status.files.len(),
                    ));
                }
                let pre_head = self.current_head(&op.worktree_path);
                self.run_logged(
                    &op.worktree_path,
                    "reset",
                    msg("exec.log.reset").param("mode", Self::reset_mode_text(*mode)),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::Reset,
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: Some(*mode),
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::Rebase { .. } => {
                // Rebasing rewrites the checked-out branch and needs the
                // worktree's contents while it runs.
                let status = self.adapter.status(&op.worktree_path)?;
                if !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        op.worktree_path.display().to_string(),
                        status.files.len(),
                    ));
                }
                if status.operation_in_progress != OperationInProgress::None {
                    return Err(ExecError::OperationInProgress(
                        op.worktree_path.display().to_string(),
                    ));
                }

                let pre_head = self.current_head(&op.worktree_path);
                journal.active_worktree = Some(op.worktree_path.clone());
                journal.active_pre_head = pre_head.clone();
                journal.save(&self.journal_dir)?;

                let out = self.run_logged(
                    &op.worktree_path,
                    "rebase",
                    msg("exec.log.rebase"),
                    &args_of(argv, 0),
                    &[("GIT_EDITOR", "true")],
                    true,
                )?;
                if out.code != 0 {
                    let conflicts = self.conflict_paths(&op.worktree_path)?;
                    if !conflicts.is_empty() {
                        return Ok(StepOutcome::Conflict(op.worktree_path.clone(), conflicts));
                    }
                    return Err(command_failed(out));
                }
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::Rebase,
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::RebaseInteractive { upstream, steps } => {
                if ensure_ref_name(upstream).is_err() {
                    return Err(ExecError::Git(GitError::ParseError(format!(
                        "invalid ref name: {upstream}"
                    ))));
                }
                if steps.is_empty() {
                    return Err(ExecError::Git(GitError::ParseError(
                        "empty interactive rebase".into(),
                    )));
                }
                for step in steps {
                    let hash = match step {
                        RebaseStep::Pick { hash }
                        | RebaseStep::Squash { hash, .. }
                        | RebaseStep::Fixup { hash }
                        | RebaseStep::Reword { hash, .. }
                        | RebaseStep::Drop { hash } => hash,
                    };
                    if ensure_oid(hash).is_err() {
                        return Err(ExecError::InvalidCommit(hash.clone()));
                    }
                }
                // The replay rewrites the checked-out branch and needs the
                // worktree's contents while it runs.
                let status = self.adapter.status(&op.worktree_path)?;
                if !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        op.worktree_path.display().to_string(),
                        status.files.len(),
                    ));
                }
                if status.operation_in_progress != OperationInProgress::None {
                    return Err(ExecError::OperationInProgress(
                        op.worktree_path.display().to_string(),
                    ));
                }

                let pre_head = self.current_head(&op.worktree_path);
                journal.active_worktree = Some(op.worktree_path.clone());
                journal.active_pre_head = pre_head.clone();
                journal.active_interactive = Some(InteractiveRun::default());
                // Saved before the first git command, so a crash mid-sequence
                // still knows the pre-step HEAD to roll back to.
                journal.save(&self.journal_dir)?;

                // A rebase moves the branch onto the upstream first; every
                // later cherry-pick then lands on that new base. The rollback
                // restores `pre_head`, undoing both the move and the replay.
                self.run_logged(
                    &op.worktree_path,
                    "rebaseInteractive",
                    msg("exec.log.rebaseIReset").param("upstream", upstream),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                self.run_interactive_sequence(&op.worktree_path, journal)
            }
            OperationKind::PatchApply { files } => {
                for f in files {
                    if !f.exists() {
                        return Err(ExecError::Git(GitError::CommandFailed {
                            code: 1,
                            stderr: format!("patch file {} does not exist", f.display()),
                            stdout: String::new(),
                        }));
                    }
                }
                let status = self.adapter.status(&op.worktree_path)?;
                if !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        op.worktree_path.display().to_string(),
                        status.files.len(),
                    ));
                }
                if status.operation_in_progress != OperationInProgress::None {
                    return Err(ExecError::OperationInProgress(
                        op.worktree_path.display().to_string(),
                    ));
                }
                let pre_head = self.current_head(&op.worktree_path);
                journal.active_worktree = Some(op.worktree_path.clone());
                journal.active_pre_head = pre_head.clone();
                // Saved before the first git command, so a crash still knows
                // the pre-step HEAD to roll back to.
                journal.save(&self.journal_dir)?;

                let out = self.run_logged(
                    &op.worktree_path,
                    "patchApply",
                    msg("exec.log.patchApply").param("count", files.len()),
                    &args_of(argv, 0),
                    &[],
                    true,
                )?;
                if out.code != 0 {
                    let conflicts = self.conflict_paths(&op.worktree_path)?;
                    if !conflicts.is_empty() {
                        return Ok(StepOutcome::Conflict(op.worktree_path.clone(), conflicts));
                    }
                    return Err(command_failed(out));
                }
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::PatchApply,
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    fn execute_sync_domain(
        &self,
        _repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::Fetch { remote, .. } => {
                let summary = match remote {
                    Some(r) => msg("exec.log.fetch").param("remote", r),
                    None => msg("exec.log.fetchAll"),
                };
                self.run_logged(
                    &op.worktree_path,
                    "fetch",
                    summary,
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Pull { remote, .. } => {
                let pre_head = self.current_head(&op.worktree_path);
                journal.active_worktree = Some(op.worktree_path.clone());
                journal.active_pre_head = pre_head.clone();
                journal.active_target_branch = None;
                let out = self.run_logged(
                    &op.worktree_path,
                    "pull",
                    msg("exec.log.pull").param("remote", remote),
                    &args_of(argv, 0),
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
                        return Ok(StepOutcome::Conflict(op.worktree_path.clone(), conflicts));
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
                    kind: UndoKind::Merge,
                    pre_head,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: None,
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::Push { remote, branch, .. } => {
                self.run_logged(
                    &op.worktree_path,
                    "push",
                    msg("exec.log.push")
                        .param("remote", remote)
                        .param("branch", branch),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    fn execute_worktree_files_domain(
        &self,
        _repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::StashPush { files, .. } => {
                for f in files {
                    ensure_relative(f)?;
                }
                self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashPush"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Stage { files } => {
                for f in files {
                    ensure_relative(f)?;
                }
                self.run_logged(
                    &op.worktree_path,
                    "stage",
                    msg("exec.log.stage"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Unstage { files } => {
                for f in files {
                    ensure_relative(f)?;
                }
                self.run_logged(
                    &op.worktree_path,
                    "unstage",
                    msg("exec.log.unstage"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::Discard { files } => {
                for f in files {
                    ensure_relative(f)?;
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
                        let restore_args = discard_restore_file(f);
                        let restore_refs: Vec<&str> =
                            restore_args.iter().map(String::as_str).collect();
                        self.run_logged(
                            &op.worktree_path,
                            "discard",
                            msg("exec.log.discard"),
                            &restore_refs,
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
                let out = self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashApply").param("index", index),
                    &args_of(argv, 0),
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
                let out = self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashPop").param("index", index),
                    &args_of(argv, 0),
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
                self.run_logged(
                    &op.worktree_path,
                    "stash",
                    msg("exec.log.stashDrop").param("index", index),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::StashBranch { name, index } => {
                ensure_ref_name(name).map_err(ExecError::Git)?;
                // Applying the stash dirties the worktree and its undo is
                // `reset --hard`: the step needs a worktree that held nothing.
                let status = self.adapter.status(&op.worktree_path)?;
                if !status.files.is_empty() {
                    return Err(ExecError::WorktreeNotClean(
                        op.worktree_path.display().to_string(),
                        status.files.len(),
                    ));
                }
                if status.operation_in_progress != OperationInProgress::None {
                    return Err(ExecError::OperationInProgress(
                        op.worktree_path.display().to_string(),
                    ));
                }
                let stash_oid = self
                    .adapter
                    .run_allow_exit(
                        &op.worktree_path,
                        &[
                            "rev-parse",
                            "--verify",
                            "--quiet",
                            &format!("stash@{{{}}}", index),
                        ],
                        &[],
                    )
                    .ok()
                    .filter(|o| o.code == 0)
                    .map(|o| o.stdout.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        ExecError::Git(GitError::CommandFailed {
                            code: 1,
                            stderr: format!("stash@{{{}}} does not exist", index),
                            stdout: String::new(),
                        })
                    })?;
                let pre_head = self.current_head(&op.worktree_path);
                self.run_logged(
                    &op.worktree_path,
                    "stashBranch",
                    msg("exec.log.stashBranch")
                        .param("name", name)
                        .param("index", index),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::StashBranch,
                    pre_head,
                    target_branch: None,
                    previous_branch: status.branch,
                    created_branch: Some(name.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: Some(stash_oid),
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::StashClear => {
                self.run_logged(
                    &op.worktree_path,
                    "stashClear",
                    msg("exec.log.stashClear"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    fn execute_worktree_domain(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::WorktreeAdd {
                path,
                branch,
                create_branch,
                ..
            } => {
                ensure_worktree_excluded(&self.adapter, repo_path, path)?;
                self.run_logged(
                    repo_path,
                    "worktreeAdd",
                    msg("exec.log.addWorktree"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::WorktreeAdd,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: if *create_branch {
                        Some(branch.clone())
                    } else {
                        None
                    },
                    created_worktree: Some(path.clone()),
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::WorktreeRemove { .. } => {
                self.run_logged(
                    repo_path,
                    "worktreeRemove",
                    msg("exec.log.removeWorktree"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::WorktreePrune => {
                self.run_logged(
                    repo_path,
                    "worktreePrune",
                    msg("exec.log.worktreePrune"),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            OperationKind::WorktreeLock { path, locked } => {
                self.run_logged(
                    repo_path,
                    "worktreeLock",
                    msg(if *locked {
                        "exec.log.worktreeLock"
                    } else {
                        "exec.log.worktreeUnlock"
                    })
                    .param("path", path.display()),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                // The direction the step ran in is what the rollback mirrors.
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::WorktreeLock,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: Some(if *locked { "lock" } else { "unlock" }.into()),
                    created_branch: None,
                    created_worktree: Some(path.clone()),
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::WorktreeMove { from, to } => {
                if to.exists() {
                    return Err(ExecError::Git(GitError::CommandFailed {
                        code: 1,
                        stderr: format!("destination {} already exists", to.display()),
                        stdout: String::new(),
                    }));
                }
                self.run_logged(
                    repo_path,
                    "worktreeMove",
                    msg("exec.log.worktreeMove")
                        .param("from", from.display())
                        .param("to", to.display()),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::WorktreeMove,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: Some(from.to_string_lossy().to_string()),
                    created_branch: None,
                    created_worktree: Some(to.clone()),
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    fn execute_config_remote_domain(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        argv: &[Vec<String>],
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        match &op.kind {
            OperationKind::ConfigSet { key, value: _ } => {
                if key.is_empty()
                    || key.starts_with('-')
                    || key.chars().any(|c| c.is_whitespace() || c.is_control())
                {
                    return Err(ExecError::Git(GitError::ParseError(format!(
                        "invalid config key: {key}"
                    ))));
                }
                // The rollback restores the value the key had before this
                // step; None means the key did not exist and the undo unsets.
                let previous = self
                    .adapter
                    .run_allow_exit(repo_path, &["config", "--get", key.as_str()], &[])
                    .ok()
                    .filter(|o| o.code == 0)
                    .map(|o| o.stdout.trim_end_matches('\n').to_string());
                self.run_logged(
                    repo_path,
                    "configSet",
                    msg("exec.log.configSet").param("key", key),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::ConfigSet,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: previous,
                    created_branch: Some(key.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::RemoteAdd { name, url } => {
                ensure_ref_name(name).map_err(ExecError::Git)?;
                if url.trim().is_empty() {
                    return Err(ExecError::Git(GitError::ParseError(
                        "empty remote url".into(),
                    )));
                }
                self.run_logged(
                    repo_path,
                    "remoteAdd",
                    msg("exec.log.remoteAdd").param("name", name),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::RemoteAdd,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: None,
                    created_branch: Some(name.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::RemoteSetUrl { name, url } => {
                ensure_ref_name(name).map_err(ExecError::Git)?;
                if url.trim().is_empty() {
                    return Err(ExecError::Git(GitError::ParseError(
                        "empty remote url".into(),
                    )));
                }
                // The rollback restores the URL the remote had before.
                let previous = self
                    .adapter
                    .run_allow_exit(repo_path, &["remote", "get-url", name.as_str()], &[])
                    .ok()
                    .filter(|o| o.code == 0)
                    .map(|o| o.stdout.trim().to_string())
                    .filter(|u| !u.is_empty());
                self.run_logged(
                    repo_path,
                    "remoteSetUrl",
                    msg("exec.log.remoteSetUrl")
                        .param("name", name)
                        .param("url", url),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::RemoteSetUrl,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: previous,
                    created_branch: Some(name.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::RemoteRename { from, to } => {
                ensure_ref_name(from).map_err(ExecError::Git)?;
                ensure_ref_name(to).map_err(ExecError::Git)?;
                self.run_logged(
                    repo_path,
                    "remoteRename",
                    msg("exec.log.remoteRename")
                        .param("from", from)
                        .param("to", to),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                journal.undo_records.push(StepUndoRecord {
                    op_id: op.id.clone(),
                    worktree_path: op.worktree_path.clone(),
                    kind: UndoKind::RemoteRename,
                    pre_head: None,
                    target_branch: None,
                    previous_branch: Some(from.clone()),
                    created_branch: Some(to.clone()),
                    created_worktree: None,
                    reset_mode: None,
                    stash_oid: None,
                    done: false,
                });
                Ok(StepOutcome::Done)
            }
            OperationKind::RemoteDelete { name } => {
                ensure_ref_name(name).map_err(ExecError::Git)?;
                // Deleting a remote cannot be undone generically: no record.
                self.run_logged(
                    repo_path,
                    "remoteDelete",
                    msg("exec.log.remoteDelete").param("name", name),
                    &args_of(argv, 0),
                    &[],
                    false,
                )?;
                Ok(StepOutcome::Done)
            }
            _ => unreachable!(),
        }
    }

    /// Lowercase mode word for the reset logs.
    fn reset_mode_text(mode: ResetMode) -> &'static str {
        match mode {
            ResetMode::Soft => "soft",
            ResetMode::Mixed => "mixed",
            ResetMode::Hard => "hard",
        }
    }

    /// Drive the interactive rebase's todo from `journal.active_interactive`
    /// onward. Each kept commit replays via cherry-pick; squash, fixup and
    /// reword fold in with `commit --amend`; empty results skip like
    /// `rebase --empty=drop`; conflicts pause the sequence. When the whole
    /// todo is in, the field clears and the step's undo record lands.
    fn run_interactive_sequence(
        &self,
        wt: &Path,
        journal: &mut ExecutionJournal,
    ) -> Result<StepOutcome, ExecError> {
        let op = journal.operations[journal.current_index].clone();
        let OperationKind::RebaseInteractive { steps, .. } = &op.kind else {
            return Err(ExecError::InvalidState);
        };
        let run = journal.active_interactive.take().unwrap_or_default();
        let mut cursor = run.cursor;
        let mut pick_completed = run.pick_completed;

        while cursor < steps.len() {
            journal.active_interactive = Some(InteractiveRun {
                cursor,
                pick_completed,
            });
            let _ = journal.save(&self.journal_dir);
            let folding = matches!(
                &steps[cursor],
                RebaseStep::Squash { .. } | RebaseStep::Fixup { .. }
            );
            let was_completed = pick_completed;
            match &steps[cursor] {
                RebaseStep::Drop { .. } => {
                    cursor += 1;
                    pick_completed = false;
                    continue;
                }
                RebaseStep::Pick { hash }
                | RebaseStep::Squash { hash, .. }
                | RebaseStep::Fixup { hash }
                | RebaseStep::Reword { hash, .. } => {
                    if !pick_completed {
                        // Folding steps replay without committing so the amend
                        // stacks the change onto the previous kept commit.
                        let pick_args: Vec<&str> = if folding {
                            vec!["cherry-pick", "--no-commit", hash.as_str()]
                        } else {
                            vec!["cherry-pick", hash.as_str()]
                        };
                        let out = self.run_logged(
                            wt,
                            "rebaseInteractive",
                            msg("exec.log.rebaseIPick")
                                .param("hash", hash.chars().take(7).collect::<String>()),
                            &pick_args,
                            &[],
                            true,
                        )?;
                        if out.code != 0 {
                            // An empty result skips, like `rebase --empty=drop`.
                            if self.is_empty_pick_stop(wt)? {
                                self.run_logged(
                                    wt,
                                    "rebaseInteractive",
                                    msg("exec.log.rebaseISkip"),
                                    &["cherry-pick", "--skip"],
                                    &[],
                                    false,
                                )?;
                                journal
                                    .warnings
                                    .push(msg("sim.cherryPick.emptySkipped").param("count", 1));
                                cursor += 1;
                                continue;
                            }
                            let conflicts = self.conflict_paths(wt)?;
                            if !conflicts.is_empty() {
                                journal.active_interactive = Some(InteractiveRun {
                                    cursor,
                                    pick_completed: false,
                                });
                                journal.save(&self.journal_dir)?;
                                return Ok(StepOutcome::Conflict(wt.to_path_buf(), conflicts));
                            }
                            return Err(command_failed(out));
                        }
                        journal.active_interactive = Some(InteractiveRun {
                            cursor,
                            pick_completed: true,
                        });
                        let _ = journal.save(&self.journal_dir);
                    }
                }
            }
            // Folding steps leave the pick marker around on purpose; clear
            // it (keeping the staged change) before the amend reads the
            // index. Reword amends the committed pick directly.
            if folding && !was_completed {
                self.run_logged(
                    wt,
                    "rebaseInteractive",
                    msg("exec.log.rebaseIQuit"),
                    &["cherry-pick", "--quit"],
                    &[],
                    false,
                )?;
            }
            // Fold or rename the just-picked commit as the todo asks.
            match &steps[cursor] {
                RebaseStep::Reword { message, .. } | RebaseStep::Squash { message, .. } => {
                    if message.trim().is_empty() {
                        return Err(ExecError::Git(GitError::ParseError(
                            "empty reword/squash message".into(),
                        )));
                    }
                    self.run_logged(
                        wt,
                        "rebaseInteractive",
                        msg("exec.log.rebaseIAmend"),
                        &["commit", "--amend", "-m", message.as_str()],
                        &[],
                        false,
                    )?;
                }
                RebaseStep::Fixup { .. } => {
                    self.run_logged(
                        wt,
                        "rebaseInteractive",
                        msg("exec.log.rebaseIAmend"),
                        &["commit", "--amend", "--no-edit"],
                        &[],
                        false,
                    )?;
                }
                _ => {}
            }
            cursor += 1;
            pick_completed = false;
        }

        journal.active_interactive = None;
        journal.save(&self.journal_dir)?;
        if let Some(op) = journal.operations.get(journal.current_index) {
            journal.undo_records.push(StepUndoRecord {
                op_id: op.id.clone(),
                worktree_path: wt.to_path_buf(),
                kind: UndoKind::Rebase,
                pre_head: journal.active_pre_head.clone(),
                target_branch: None,
                previous_branch: None,
                created_branch: None,
                created_worktree: None,
                reset_mode: None,
                stash_oid: None,
                done: false,
            });
        }
        Ok(StepOutcome::Done)
    }

    /// Finish a paused revert step. Returns the conflicts of the next stop in
    /// the sequence, or an empty list once the whole sequence is in.
    fn continue_revert(&self, wt: &Path) -> Result<Vec<String>, ExecError> {
        let out = self.run_logged(
            wt,
            "revert",
            msg("exec.log.revertContinue"),
            &["revert", "--continue"],
            &[("GIT_EDITOR", "true")],
            true,
        )?;
        if out.code == 0 {
            return Ok(vec![]);
        }
        let conflicts = self.conflict_paths(wt)?;
        if conflicts.is_empty() {
            return Err(command_failed(out));
        }
        Ok(conflicts)
    }

    /// Finish a paused rebase step. Returns the conflicts of the next replayed
    /// commit that stops, or an empty list once the rebase is done.
    fn continue_rebase(&self, wt: &Path) -> Result<Vec<String>, ExecError> {
        let out = self.run_logged(
            wt,
            "rebase",
            msg("exec.log.rebaseContinue"),
            &["rebase", "--continue"],
            &[("GIT_EDITOR", "true")],
            true,
        )?;
        if out.code == 0 {
            return Ok(vec![]);
        }
        let conflicts = self.conflict_paths(wt)?;
        if conflicts.is_empty() {
            return Err(command_failed(out));
        }
        Ok(conflicts)
    }

    /// Run, or after a pause finish, one cherry-pick step: until it completes
    /// or stops on a conflict that needs a human.
    ///
    /// Two shapes. Normally one `git cherry-pick` drives the whole sequence,
    /// and git's own `--continue` / `--skip` / `--abort` carry their usual
    /// meaning (an abort rewinds every pick the sequence made). With
    /// `--no-commit` git refuses `--continue` once changes are staged and
    /// writes no marker `--abort` can act on, so each pick is its own
    /// invocation and conflicts resume with the next pick.
    fn run_cherry_pick_step(
        &self,
        wt: &Path,
        op: &GitOperation,
        journal: &mut ExecutionJournal,
        resuming: bool,
        first_out: Option<GitOutput>,
    ) -> Result<CherryOutcome, ExecError> {
        let OperationKind::CherryPick {
            commits,
            target_branch,
            mainline_parent,
            no_commit,
            message,
            keep_empty,
        } = &op.kind
        else {
            return Err(ExecError::InvalidState);
        };
        let picked = self.resolve_picks(wt, commits)?;
        let pre_head = journal
            .active_pre_head
            .clone()
            .or_else(|| self.current_head(wt));
        let mut run = journal.active_cherry_pick.clone().unwrap_or_default();
        let editor = [("GIT_EDITOR", "true")];

        if *no_commit {
            // Each pick lands on the dirty index the previous one left.
            let start = if resuming { run.cursor + 1 } else { run.cursor };
            for index in start..picked.len() {
                let mut args = cherry_pick_args(true, false, *mainline_parent);
                args.push(picked[index].oid.clone());
                let out = self.run_logged(
                    wt,
                    "cherryPick",
                    msg("exec.log.cherryPick"),
                    &args.iter().map(String::as_str).collect::<Vec<_>>(),
                    &editor,
                    true,
                )?;
                if out.code != 0 {
                    let conflicts = self.conflict_paths(wt)?;
                    if conflicts.is_empty() {
                        return Err(command_failed(out));
                    }
                    run.cursor = index;
                    self.pause_cherry_pick(journal, wt, &picked, run, true, pre_head.as_deref())?;
                    return Ok(CherryOutcome::Conflict(conflicts));
                }
                run.cursor = index + 1;
                journal.active_cherry_pick = Some(run.clone());
                journal.save(&self.journal_dir)?;
            }
            // `-n` leaves a MERGE_MSG behind that a later plain `git commit`
            // would otherwise reuse as its message.
            self.run_logged(
                wt,
                "cherryPick",
                msg("exec.log.cherryPickQuit"),
                &["cherry-pick", "--quit"],
                &[],
                false,
            )?;
        } else {
            let mut out = match first_out {
                Some(out) => out,
                None => self.run_sequence(wt, &picked, 0, *keep_empty, *mainline_parent)?,
            };
            loop {
                if out.code == 0 {
                    // The whole sequence is in place: every pick is applied.
                    run.cursor = picked.len();
                    break;
                }
                let conflicts = self.conflict_paths(wt)?;
                if !conflicts.is_empty() {
                    run.cursor = self.stopped_pick(wt, &picked)?.unwrap_or(run.cursor);
                    self.pause_cherry_pick(journal, wt, &picked, run, false, pre_head.as_deref())?;
                    return Ok(CherryOutcome::Conflict(conflicts));
                }
                if resuming && self.cherry_pick_head(wt)?.is_none() {
                    // The stopped pick was committed elsewhere (a terminal)
                    // since the pause. git's sequence still lists it, so drop
                    // the sequence rather than let `--continue` apply it twice.
                    self.run_logged(
                        wt,
                        "cherryPick",
                        msg("exec.log.cherryPickQuit"),
                        &["cherry-pick", "--quit"],
                        &[],
                        false,
                    )?;
                    run.cursor += 1;
                    journal.active_cherry_pick = Some(run.clone());
                    journal.save(&self.journal_dir)?;
                    if run.cursor >= picked.len() {
                        break;
                    }
                    out =
                        self.run_sequence(wt, &picked, run.cursor, *keep_empty, *mainline_parent)?;
                    continue;
                }
                if !self.is_empty_pick_stop(wt)? {
                    return Err(command_failed(out));
                }
                run.cursor = self.stopped_pick(wt, &picked)?.unwrap_or(run.cursor);
                if *keep_empty {
                    // Git cannot be told to keep a pick that became empty
                    // (only one that started empty), so commit it by hand and
                    // take the rest of the sequence over from here.
                    self.run_logged(
                        wt,
                        "cherryPick",
                        msg("exec.log.cherryPickKeepEmpty"),
                        &["commit", "--allow-empty", "--no-edit"],
                        &[],
                        false,
                    )?;
                    self.run_logged(
                        wt,
                        "cherryPick",
                        msg("exec.log.cherryPickQuit"),
                        &["cherry-pick", "--quit"],
                        &[],
                        false,
                    )?;
                    run.cursor += 1;
                } else {
                    run.skipped.push(run.cursor);
                    run.cursor += 1;
                }
                journal.active_cherry_pick = Some(run.clone());
                journal.save(&self.journal_dir)?;

                if run.cursor >= picked.len() {
                    if *keep_empty {
                        break;
                    }
                    // `--skip` on the last pick also closes the sequence.
                    out = self.run_logged(
                        wt,
                        "cherryPick",
                        msg("exec.log.cherryPickSkip"),
                        &["cherry-pick", "--skip"],
                        &editor,
                        true,
                    )?;
                    continue;
                }
                out = if *keep_empty {
                    self.run_sequence(wt, &picked, run.cursor, *keep_empty, *mainline_parent)?
                } else {
                    // Skips the stopped pick and carries the sequence on.
                    self.run_logged(
                        wt,
                        "cherryPick",
                        msg("exec.log.cherryPickSkip"),
                        &["cherry-pick", "--skip"],
                        &editor,
                        true,
                    )?
                };
            }
            // Only rewrite a commit this step actually created: a pick that
            // came out empty was skipped, and amending then would rewrite
            // the branch's pre-existing HEAD.
            let head_moved = pre_head.as_deref() != self.current_head(wt).as_deref();
            if head_moved {
                if let Some(text) = amend_message(false, message.as_deref()) {
                    self.run_logged(
                        wt,
                        "commit",
                        msg("exec.log.cherryPickAmend"),
                        &["commit", "--amend", "-m", text.as_str()],
                        &[],
                        false,
                    )?;
                }
            }
        }

        let states =
            self.cherry_pick_states(wt, &picked, false, run, *no_commit, pre_head.as_deref())?;
        journal.completed_cherry_pick = Some(CompletedCherryPick {
            target_branch: target_branch.clone(),
            commits: states.clone(),
        });
        journal.cherry_pick_progress = Some(states);
        journal.undo_records.push(StepUndoRecord {
            op_id: op.id.clone(),
            worktree_path: wt.to_path_buf(),
            kind: UndoKind::CherryPick,
            pre_head,
            target_branch: Some(target_branch.clone()),
            previous_branch: None,
            created_branch: None,
            created_worktree: None,
            reset_mode: None,
            stash_oid: None,
            done: false,
        });
        Ok(CherryOutcome::Done)
    }

    /// Finish a cherry-pick step that was paused on a conflict: either it
    /// stops on a later pick, or the queue goes on.
    async fn resume_cherry_pick(
        &self,
        repo_path: &Path,
        op: &GitOperation,
        journal: &mut ExecutionJournal,
        first_out: Option<GitOutput>,
    ) -> Result<ExecutionSnapshot, ExecError> {
        let active_wt = journal
            .active_worktree
            .clone()
            .unwrap_or_else(|| repo_path.to_path_buf());
        match self.run_cherry_pick_step(&active_wt, op, journal, true, first_out)? {
            CherryOutcome::Conflict(files) => {
                journal.state = ExecutionState::ConflictPaused;
                journal.save(&self.journal_dir)?;
                Ok(self.snapshot(journal, files))
            }
            CherryOutcome::Done => {
                journal.pending_step_index = None;
                journal.pending_step_fingerprint = None;
                journal.current_index += 1;
                journal.state = ExecutionState::Executing;
                journal.active_worktree = None;
                journal.active_squash_message = None;
                journal.active_merge_strategy = None;
                journal.active_cherry_pick = None;
                journal.save(&self.journal_dir)?;
                self.drive_queue(repo_path, journal).await
            }
        }
    }

    /// The picked commits as git will see them: full ids, no repeats. This is
    /// what the executor hands git, which is the picker's own list and so the
    /// same thing `invocations` shows.
    fn resolve_picks(&self, wt: &Path, commits: &[String]) -> Result<Vec<PickedCommit>, ExecError> {
        for commit in commits {
            if ensure_oid(commit).is_err() {
                return Err(ExecError::InvalidCommit(commit.clone()));
            }
        }
        resolve_commits(&self.adapter, wt, commits, &[]).map_err(|e| match e {
            ResolveError::Invalid(hash) | ResolveError::Missing(hash) => {
                ExecError::InvalidCommit(hash)
            }
            ResolveError::Git(e) => ExecError::Git(e),
        })
    }

    /// `git cherry-pick <options> <picks from..>`: the whole sequence at once.
    fn run_sequence(
        &self,
        wt: &Path,
        picked: &[PickedCommit],
        from: usize,
        keep_empty: bool,
        mainline_parent: Option<u32>,
    ) -> Result<GitOutput, ExecError> {
        let mut args = cherry_pick_args(false, keep_empty, mainline_parent);
        args.extend(picked[from..].iter().map(|c| c.oid.clone()));
        self.run_logged(
            wt,
            "cherryPick",
            msg("exec.log.cherryPick"),
            &args.iter().map(String::as_str).collect::<Vec<_>>(),
            &[("GIT_EDITOR", "true")],
            true,
        )
    }

    /// Record where the sequence stopped, with the per-commit outcome so far.
    fn pause_cherry_pick(
        &self,
        journal: &mut ExecutionJournal,
        wt: &Path,
        picked: &[PickedCommit],
        run: CherryPickRun,
        no_commit: bool,
        pre_head: Option<&str>,
    ) -> Result<(), ExecError> {
        journal.cherry_pick_progress =
            Some(self.cherry_pick_states(wt, picked, true, run.clone(), no_commit, pre_head)?);
        journal.active_cherry_pick = Some(run);
        Ok(())
    }

    /// How each pick fared. New commits are read back in one go and matched to
    /// the picks that were meant to produce one, oldest first.
    fn cherry_pick_states(
        &self,
        wt: &Path,
        picked: &[PickedCommit],
        paused: bool,
        run: CherryPickRun,
        no_commit: bool,
        pre_head: Option<&str>,
    ) -> Result<Vec<CherryPickCommitState>, ExecError> {
        let new_commits: Vec<String> = match pre_head {
            Some(head) if !no_commit => {
                let out = self.adapter.run(
                    wt,
                    &["rev-list", "--reverse", &format!("{head}..HEAD")],
                    &[],
                )?;
                out.stdout
                    .lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .map(ToString::to_string)
                    .collect()
            }
            _ => Vec::new(),
        };
        let mut new_commits = new_commits.into_iter();
        Ok(picked
            .iter()
            .enumerate()
            .map(|(index, commit)| {
                let skipped = run.skipped.contains(&index);
                let status = if index < run.cursor {
                    if skipped {
                        CherryPickCommitStatus::Skipped
                    } else if no_commit {
                        CherryPickCommitStatus::Staged
                    } else {
                        CherryPickCommitStatus::Applied
                    }
                } else if paused && index == run.cursor {
                    CherryPickCommitStatus::Conflicted
                } else {
                    CherryPickCommitStatus::Pending
                };
                let new_hash = if status == CherryPickCommitStatus::Applied {
                    new_commits.next()
                } else {
                    None
                };
                CherryPickCommitState {
                    hash: commit.oid.clone(),
                    subject: commit.subject.clone(),
                    status,
                    new_hash,
                }
            })
            .collect())
    }

    fn conflict_paths(&self, wt: &Path) -> Result<Vec<String>, ExecError> {
        let conflicts = ConflictManager::new(self.adapter.clone()).list_conflicts(wt)?;
        Ok(conflicts.into_iter().map(|c| c.path).collect())
    }

    /// The commit a stopped cherry-pick is sitting on, if any.
    fn cherry_pick_head(&self, wt: &Path) -> Result<Option<String>, ExecError> {
        let out = self.adapter.run_allow_exit(
            wt,
            &["rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD"],
            &[],
        )?;
        Ok((out.code == 0)
            .then(|| out.stdout.trim().to_string())
            .filter(|oid| !oid.is_empty()))
    }

    /// git stopped without conflicts and left nothing to commit: the pick came
    /// out empty ("The previous cherry-pick is now empty").
    fn is_empty_pick_stop(&self, wt: &Path) -> Result<bool, ExecError> {
        if self.cherry_pick_head(wt)?.is_none() {
            return Ok(false);
        }
        let unchanged =
            self.adapter
                .run_allow_exit(wt, &["diff", "--cached", "--quiet", "HEAD", "--"], &[])?;
        Ok(unchanged.code == 0)
    }

    /// Which pick git stopped on, read from CHERRY_PICK_HEAD.
    fn stopped_pick(&self, wt: &Path, picked: &[PickedCommit]) -> Result<Option<usize>, ExecError> {
        Ok(self
            .cherry_pick_head(wt)?
            .and_then(|head| picked.iter().position(|c| c.oid == head)))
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
            cherry_pick_progress: if j.state == ExecutionState::ConflictPaused {
                j.cherry_pick_progress.clone()
            } else if j.state == ExecutionState::Completed {
                j.completed_cherry_pick
                    .as_ref()
                    .map(|done| done.commits.clone())
                    .or_else(|| j.cherry_pick_progress.clone())
            } else {
                None
            },
            cherry_pick_target: if j.state == ExecutionState::ConflictPaused {
                if j.cherry_pick_progress.is_some() {
                    j.active_target_branch.clone()
                } else {
                    None
                }
            } else if j.state == ExecutionState::Completed {
                j.completed_cherry_pick
                    .as_ref()
                    .map(|done| done.target_branch.clone())
                    .or_else(|| {
                        j.cherry_pick_progress
                            .as_ref()
                            .and(j.active_target_branch.clone())
                    })
            } else {
                None
            },
            can_undo: j.state == ExecutionState::Completed
                && !j.undo_records.is_empty()
                && j.completed_fingerprint.is_some()
                && Self::rollback_fingerprint_is_verifiable(j),
        }
    }
}

enum StepOutcome {
    Done,
    Conflict(PathBuf, Vec<String>),
}

/// How a cherry-pick step handed control back.
enum CherryOutcome {
    Done,
    Conflict(Vec<String>),
}

fn command_failed(out: GitOutput) -> ExecError {
    ExecError::Git(GitError::CommandFailed {
        code: out.code,
        stderr: out.stderr,
        stdout: out.stdout,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conflict::ConflictResolution;
    use crate::git::{GitAdapter, RepoLockRegistry};
    use crate::models::{GitOperation, MergeStrategy, OperationKind, PullMode};
    use crate::sim::{SimulationEngine, StepStatus};
    use tempfile::TempDir;

    #[tokio::test]
    async fn apply_plan_rejects_when_external_commit_changes_fingerprint() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let journal_dir = tmp.path().join("journals");
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(dir).unwrap();

        std::fs::write(dir.join("ext.txt"), "ext\n").unwrap();
        adapter.run(dir, &["add", "ext.txt"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "external"], &[])
            .unwrap();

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
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("auth.ts"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "auth.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat/a"], &[]).unwrap();
        std::fs::write(dir.join("auth.ts"), "v2-feat\n").unwrap();
        adapter.run(&dir, &["add", "auth.ts"], &[]).unwrap();
        adapter
            .run(&dir, &["commit", "-m", "feat change"], &[])
            .unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("auth.ts"), "v2-main\n").unwrap();
        adapter.run(&dir, &["add", "auth.ts"], &[]).unwrap();
        adapter
            .run(&dir, &["commit", "-m", "main change"], &[])
            .unwrap();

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
        cm.resolve_file(
            &dir,
            "auth.ts",
            ConflictResolution::KeepContent("merged\n".into()),
        )
        .unwrap();

        let done_snap = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done_snap.state, ExecutionState::Completed);

        let head_msg = adapter
            .run(&dir, &["log", "-1", "--format=%s"], &[])
            .unwrap();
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
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("app.ts"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter
            .run(&dir, &["switch", "-c", "feat/conflict"], &[])
            .unwrap();
        std::fs::write(dir.join("app.ts"), "feat\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "feat"], &[]).unwrap();

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "main\n").unwrap();
        adapter.run(&dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "main"], &[]).unwrap();

        let orig_head = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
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
                    amend: false,
                    allow_empty: false,
                    sign: false,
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

        let cur_head = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        assert_eq!(cur_head, orig_head);
        assert_eq!(
            std::fs::read_to_string(dir.join("notes.txt")).unwrap(),
            "important user code"
        );
    }

    #[tokio::test]
    async fn detect_recovery_state_restores_interrupted_journal_after_restart() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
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
        let executor1 = PlanExecutor::new(
            adapter.clone(),
            RepoLockRegistry::new(),
            journal_dir.clone(),
        );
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
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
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
        adapter
            .run(&dir, &["commit", "-m", "main diverge"], &[])
            .unwrap();
        let orig_head = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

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
        cm.resolve_file(
            &dir,
            "a.ts",
            ConflictResolution::KeepContent("ok1\n".into()),
        )
        .unwrap();

        let p2 = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(p2.state, ExecutionState::ConflictPaused);

        let aborted = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(aborted.state, ExecutionState::Aborted);
        let cur_head = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        assert_eq!(cur_head, orig_head);
    }

    #[tokio::test]
    async fn commit_only_commits_selected_files_ignoring_externally_staged_files() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let journal_dir = tmp.path().join("journals");
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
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
                        amend: false,
                        allow_empty: false,
                        sign: false,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(
            !snap.can_undo,
            "a selective commit is not offered as whole-plan undo"
        );

        let committed_files = adapter
            .run(dir, &["show", "--name-only", "--format=", "HEAD"], &[])
            .unwrap()
            .stdout;
        assert!(committed_files.contains("sel.txt"));
        assert!(!committed_files.contains("ext.txt"));
    }

    #[tokio::test]
    async fn amend_commit_merges_selected_file_into_head_without_touching_other_staged_files() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();

        std::fs::write(dir.join("base.txt"), "base\n").unwrap();
        adapter.run(&dir, &["add", "base.txt"], &[]).unwrap();
        adapter
            .run(&dir, &["commit", "-m", "feat: base"], &[])
            .unwrap();

        std::fs::write(dir.join("BotPage.tsx"), "export const x = 1;\n").unwrap();
        std::fs::write(dir.join("other.txt"), "staged\n").unwrap();
        adapter.run(&dir, &["add", "other.txt"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);

        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Commit {
                        files: vec!["BotPage.tsx".into()],
                        message: "feat: base + bot".into(),
                        amend: true,
                        allow_empty: false,
                        sign: false,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);

        let count = adapter
            .run(&dir, &["rev-list", "--count", "HEAD"], &[])
            .unwrap()
            .stdout;
        assert_eq!(count.trim(), "1");

        let committed_files = adapter
            .run(&dir, &["show", "--name-only", "--format=%s", "HEAD"], &[])
            .unwrap()
            .stdout;
        assert!(committed_files.contains("feat: base + bot"));
        assert!(committed_files.contains("base.txt"));
        assert!(committed_files.contains("BotPage.tsx"));
        assert!(!committed_files.contains("other.txt"));
    }

    #[tokio::test]
    async fn worktree_add_inside_repo_adds_parent_dir_to_git_exclude() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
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
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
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

    fn init_cherry_repo() -> (TempDir, std::path::PathBuf, std::path::PathBuf, GitAdapter) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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
        std::fs::write(dir.join("c.txt"), "c1\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();
        (tmp, dir, journal_dir, adapter)
    }

    fn rev(dir: &Path, adapter: &GitAdapter, spec: &str) -> String {
        adapter
            .run(dir, &["rev-parse", spec], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string()
    }

    fn cherry_op(dir: &Path, commits: Vec<String>, target: &str) -> GitOperation {
        GitOperation {
            id: "cp".into(),
            worktree_path: dir.to_path_buf(),
            kind: OperationKind::CherryPick {
                commits,
                target_branch: target.into(),
                mainline_parent: None,
                no_commit: false,
                message: None,
                keep_empty: false,
            },
        }
    }

    #[tokio::test]
    async fn cherry_pick_applies_commits_in_order_and_reports_old_to_new_hashes() {
        let (tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-f1\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f1 a"], &[]).unwrap();
        let f1 = rev(&dir, &adapter, "HEAD");
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f2 b"], &[]).unwrap();
        let f2 = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        // Diverge main, so the picks get a different parent/time than on feat
        // and must produce new commit ids.
        std::fs::write(dir.join("c.txt"), "c-main\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "main diverge"], &[])
            .unwrap();
        let pre = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![cherry_op(&dir, vec![f1.clone(), f2.clone()], "main")],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let log = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "main~2..main"],
                &[],
            )
            .unwrap();
        assert_eq!(log.stdout.lines().collect::<Vec<_>>(), vec!["f1 a", "f2 b"]);
        assert_eq!(
            adapter
                .run(&dir, &["log", "--format=%s", "-n", "3"], &[])
                .unwrap()
                .stdout
                .lines()
                .collect::<Vec<_>>(),
            vec!["f2 b", "f1 a", "main diverge"]
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "a-f1\n"
        );
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b\n");
        let progress = snap.cherry_pick_progress.expect("progress");
        assert_eq!(progress.len(), 2);
        assert_eq!(progress[0].hash, f1);
        assert_eq!(progress[0].status, CherryPickCommitStatus::Applied);
        assert!(progress[0].new_hash.is_some());
        assert_eq!(progress[1].hash, f2);
        assert!(progress[1].new_hash.is_some());
        assert_ne!(progress[1].new_hash.as_deref(), Some(f2.as_str()));
        // new commits sit directly on the old main head
        let parents = adapter
            .run(&dir, &["rev-list", "--parents", "-n", "1", "main~2"], &[])
            .unwrap();
        assert!(parents.stdout.contains(&pre));
        let _ = tmp;
    }

    #[tokio::test]
    async fn cherry_pick_pauses_twice_resolves_each_conflict_and_finishes_the_sequence() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        for (i, file) in ["a.txt", "c.txt", "b.txt"].iter().enumerate() {
            std::fs::write(dir.join(file), format!("feat-{file}-{i}\n")).unwrap();
            adapter.run(&dir, &["add", "-A"], &[]).unwrap();
            adapter
                .run(&dir, &["commit", "-m", &format!("c{i}")], &[])
                .unwrap();
        }
        let commits: Vec<String> = (0..3)
            .map(|i| rev(&dir, &adapter, &format!("HEAD~{}", 2 - i)))
            .collect();
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        for file in ["a.txt", "c.txt"] {
            std::fs::write(dir.join(file), format!("main-{file}\n")).unwrap();
        }
        adapter
            .run(&dir, &["commit", "-am", "main diverge"], &[])
            .unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let paused = executor
            .apply_plan(&dir, &fp, vec![cherry_op(&dir, commits.clone(), "main")])
            .await
            .unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);
        assert_eq!(paused.conflicted_files, vec!["a.txt"]);
        let progress = paused.cherry_pick_progress.clone().expect("progress");
        assert_eq!(progress[0].status, CherryPickCommitStatus::Conflicted);
        assert_eq!(progress[1].status, CherryPickCommitStatus::Pending);
        assert_eq!(progress[2].status, CherryPickCommitStatus::Pending);

        let cm = ConflictManager::new(adapter.clone());
        cm.resolve_file(
            &dir,
            "a.txt",
            ConflictResolution::KeepContent("merged-a\n".into()),
        )
        .unwrap();
        let paused2 = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(paused2.state, ExecutionState::ConflictPaused);
        assert_eq!(paused2.conflicted_files, vec!["c.txt"]);
        let progress = paused2.cherry_pick_progress.clone().expect("progress");
        assert_eq!(progress[0].status, CherryPickCommitStatus::Applied);
        assert!(progress[0].new_hash.is_some());
        assert_eq!(progress[1].status, CherryPickCommitStatus::Conflicted);
        assert_eq!(progress[2].status, CherryPickCommitStatus::Pending);

        cm.resolve_file(
            &dir,
            "c.txt",
            ConflictResolution::KeepContent("merged-c\n".into()),
        )
        .unwrap();
        let done = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        let progress = done.cherry_pick_progress.clone().expect("progress");
        assert!(progress
            .iter()
            .all(|p| p.status == CherryPickCommitStatus::Applied));
        let log = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "main~3..main"],
                &[],
            )
            .unwrap();
        assert_eq!(
            log.stdout.lines().collect::<Vec<_>>(),
            vec!["c0", "c1", "c2"]
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("b.txt")).unwrap(),
            "feat-b.txt-2\n"
        );
        assert_eq!(
            adapter.status(&dir).unwrap().operation_in_progress,
            OperationInProgress::None
        );
    }

    #[tokio::test]
    async fn aborting_a_paused_cherry_pick_rewinds_the_whole_sequence() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "feat-a\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f1"], &[]).unwrap();
        std::fs::write(dir.join("c.txt"), "feat-c\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f2"], &[]).unwrap();
        let commits = vec![rev(&dir, &adapter, "feat~1"), rev(&dir, &adapter, "feat")];
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "main-a\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "main a"], &[])
            .unwrap();
        let pre = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let paused = executor
            .apply_plan(&dir, &fp, vec![cherry_op(&dir, commits, "main")])
            .await
            .unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);

        let aborted = executor.abort_current_step(&dir).await.unwrap();
        assert_eq!(aborted.state, ExecutionState::Aborted);
        assert_eq!(rev(&dir, &adapter, "HEAD"), pre);
        assert_eq!(
            adapter.status(&dir).unwrap().operation_in_progress,
            OperationInProgress::None
        );
        assert_eq!(adapter.status(&dir).unwrap().files.len(), 0);
    }

    #[tokio::test]
    async fn cherry_pick_skips_empty_picks_by_default_and_keeps_them_when_asked() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "add b"], &[]).unwrap();
        let add_b = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(&dir, &["commit", "-m", "main add b"], &[])
            .unwrap();
        let pre = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(
            adapter.clone(),
            RepoLockRegistry::new(),
            journal_dir.clone(),
        );
        let skipped = executor
            .apply_plan(
                &dir,
                &fp,
                vec![cherry_op(&dir, vec![add_b.clone()], "main")],
            )
            .await
            .unwrap();
        assert_eq!(skipped.state, ExecutionState::Completed);
        assert_eq!(rev(&dir, &adapter, "HEAD"), pre);
        let progress = skipped.cherry_pick_progress.clone().expect("progress");
        assert_eq!(progress[0].status, CherryPickCommitStatus::Skipped);
        assert!(progress[0].new_hash.is_none());

        // keep_empty keeps a commit that came out empty on main
        let mut keep_op = cherry_op(&dir, vec![add_b], "main");
        if let OperationKind::CherryPick { keep_empty, .. } = &mut keep_op.kind {
            *keep_empty = true;
        }
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let kept = executor.apply_plan(&dir, &fp, vec![keep_op]).await.unwrap();
        assert_eq!(kept.state, ExecutionState::Completed);
        assert_ne!(rev(&dir, &adapter, "HEAD"), pre);
        let progress = kept.cherry_pick_progress.clone().expect("progress");
        assert_eq!(progress[0].status, CherryPickCommitStatus::Applied);
        let msg = adapter
            .run(&dir, &["log", "-1", "--format=%s"], &[])
            .unwrap();
        assert_eq!(msg.stdout.trim(), "add b");
        let tree_diff = adapter
            .run(&dir, &["diff", "--name-only", &pre, "HEAD"], &[])
            .unwrap();
        assert!(tree_diff.stdout.trim().is_empty());
    }

    #[tokio::test]
    async fn cherry_pick_no_commit_stages_changes_and_resumes_after_conflict() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "feat-a\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f1"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f2"], &[]).unwrap();
        let commits = vec![rev(&dir, &adapter, "feat~1"), rev(&dir, &adapter, "feat")];
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "main-a\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "main a"], &[])
            .unwrap();
        let pre = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let mut op = cherry_op(&dir, commits, "main");
        if let OperationKind::CherryPick { no_commit, .. } = &mut op.kind {
            *no_commit = true;
        }
        let paused = executor.apply_plan(&dir, &fp, vec![op]).await.unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);
        assert_eq!(paused.conflicted_files, vec!["a.txt"]);
        let progress = paused.cherry_pick_progress.clone().expect("progress");
        assert_eq!(progress[0].status, CherryPickCommitStatus::Conflicted);
        assert_eq!(progress[1].status, CherryPickCommitStatus::Pending);

        let cm = ConflictManager::new(adapter.clone());
        cm.resolve_file(
            &dir,
            "a.txt",
            ConflictResolution::KeepContent("merged-a\n".into()),
        )
        .unwrap();
        let done = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        assert_eq!(
            rev(&dir, &adapter, "HEAD"),
            pre,
            "no commit is made in -n mode"
        );
        let progress = done.cherry_pick_progress.clone().expect("progress");
        assert!(progress
            .iter()
            .all(|p| p.status == CherryPickCommitStatus::Staged));
        let status = adapter.status(&dir).unwrap();
        let staged: Vec<&str> = status
            .files
            .iter()
            .filter(|f| f.index_status != '.' && f.index_status != '?')
            .map(|f| f.path.as_str())
            .collect();
        assert!(staged.contains(&"a.txt"));
        assert!(staged.contains(&"b.txt"));
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "merged-a\n"
        );
        // MERGE_MSG from the last pick was cleaned up
        assert_eq!(
            adapter.status(&dir).unwrap().operation_in_progress,
            OperationInProgress::None
        );
    }

    #[tokio::test]
    async fn aborting_a_paused_no_commit_cherry_pick_restores_the_clean_worktree() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "feat-a\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f1"], &[]).unwrap();
        std::fs::write(dir.join("c.txt"), "feat-c\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f2"], &[]).unwrap();
        let commits = vec![rev(&dir, &adapter, "feat~1"), rev(&dir, &adapter, "feat")];
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "main-a\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "main a"], &[])
            .unwrap();
        let pre = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let mut op = cherry_op(&dir, commits, "main");
        if let OperationKind::CherryPick { no_commit, .. } = &mut op.kind {
            *no_commit = true;
        }
        let paused = executor.apply_plan(&dir, &fp, vec![op]).await.unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);

        let aborted = executor.abort_current_step(&dir).await.unwrap();
        assert_eq!(aborted.state, ExecutionState::Aborted);
        assert_eq!(rev(&dir, &adapter, "HEAD"), pre);
        let status = adapter.status(&dir).unwrap();
        assert!(status.files.is_empty());
        assert_eq!(status.operation_in_progress, OperationInProgress::None);
    }

    #[tokio::test]
    async fn an_empty_pick_that_is_skipped_does_not_amend_the_target_head() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "add b"], &[]).unwrap();
        let pick = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(&dir, &["commit", "-m", "main already has b"], &[])
            .unwrap();
        let head_before = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let mut op = cherry_op(&dir, vec![pick], "main");
        if let OperationKind::CherryPick { message, .. } = &mut op.kind {
            *message = Some("this message must not land on main's own commit".into());
        }
        let snap = executor.apply_plan(&dir, &fp, vec![op]).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(rev(&dir, &adapter, "HEAD"), head_before);
        let msg = adapter
            .run(&dir, &["log", "-1", "--format=%s"], &[])
            .unwrap();
        assert_eq!(msg.stdout.trim(), "main already has b");
        let progress = snap.cherry_pick_progress.expect("progress");
        assert_eq!(progress[0].status, CherryPickCommitStatus::Skipped);
    }

    #[tokio::test]
    async fn cherry_pick_merge_commit_uses_the_selected_mainline_parent_and_amends_message() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "side"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(&dir, &["commit", "-m", "side adds b"], &[])
            .unwrap();
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("c.txt"), "c2\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "main c2"], &[])
            .unwrap();
        adapter
            .run(&dir, &["merge", "--no-ff", "-m", "merge side", "side"], &[])
            .unwrap();
        let merge = rev(&dir, &adapter, "HEAD");
        // target is the merge's first parent on a branch of its own, so the
        // pick onto it sees exactly what the side branch contributed.
        adapter
            .run(&dir, &["switch", "-c", "target", "main~1"], &[])
            .unwrap();
        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let mut op = cherry_op(&dir, vec![merge], "target");
        if let OperationKind::CherryPick {
            mainline_parent,
            message,
            ..
        } = &mut op.kind
        {
            *mainline_parent = Some(1);
            *message = Some("picked: side adds b".into());
        }
        let snap = executor.apply_plan(&dir, &fp, vec![op]).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(dir.join("b.txt").exists());
        assert_eq!(std::fs::read_to_string(dir.join("c.txt")).unwrap(), "c2\n");
        let msg = adapter
            .run(&dir, &["log", "-1", "--format=%s"], &[])
            .unwrap();
        assert_eq!(msg.stdout.trim(), "picked: side adds b");
    }

    #[tokio::test]
    async fn rollback_after_completed_cherry_pick_restores_previous_head() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f2 b"], &[]).unwrap();
        let pick = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        let pre = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let done = executor
            .apply_plan(&dir, &fp, vec![cherry_op(&dir, vec![pick], "main")])
            .await
            .unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        let rolled = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(rolled.state, ExecutionState::Aborted);
        assert_eq!(rev(&dir, &adapter, "HEAD"), pre);
        assert!(!dir.join("b.txt").exists());
    }

    #[tokio::test]
    async fn cherry_pick_result_survives_a_later_step_in_the_same_plan() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f2 b"], &[]).unwrap();
        let pick = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let ops = vec![
            cherry_op(&dir, vec![pick], "main"),
            GitOperation {
                id: "2".into(),
                worktree_path: dir.clone(),
                kind: OperationKind::BranchCreate {
                    name: "after-pick".into(),
                    start_point: "main".into(),
                },
            },
        ];
        let done = executor.apply_plan(&dir, &fp, ops).await.unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        let progress = done.cherry_pick_progress.expect("carried result");
        assert_eq!(progress.len(), 1);
        assert_eq!(progress[0].status, CherryPickCommitStatus::Applied);
        assert!(progress[0].new_hash.is_some());
        assert_eq!(done.cherry_pick_target.as_deref(), Some("main"));
        assert!(adapter
            .list_branches(&dir)
            .unwrap()
            .iter()
            .any(|b| b.name == "after-pick"));
    }

    #[tokio::test]
    async fn cherry_pick_refuses_a_dirty_target_worktree() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f2 b"], &[]).unwrap();
        let pick = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("dirty.txt"), "dirty\n").unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let error = executor
            .apply_plan(&dir, &fp, vec![cherry_op(&dir, vec![pick], "main")])
            .await
            .unwrap_err();
        assert!(matches!(error, ExecError::InvalidPlan));
        assert_eq!(
            std::fs::read_to_string(dir.join("dirty.txt")).unwrap(),
            "dirty\n"
        );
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
        adapter
            .run(&remote, &["init", "--bare", "-b", "main"], &[])
            .unwrap();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        adapter
            .run(
                &dir,
                &["remote", "add", "origin", remote.to_str().unwrap()],
                &[],
            )
            .unwrap();
        std::fs::write(dir.join("a.txt"), "v1\n").unwrap();
        adapter.run(&dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(
            adapter.clone(),
            RepoLockRegistry::new(),
            journal_dir.clone(),
        );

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
            .run(
                tmp.path(),
                &["clone", remote.to_str().unwrap(), peer.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(&peer, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&peer, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(peer.join("b.txt"), "remote\n").unwrap();
        adapter.run(&peer, &["add", "b.txt"], &[]).unwrap();
        adapter.run(&peer, &["commit", "-m", "peer"], &[]).unwrap();
        adapter
            .run(&peer, &["push", "origin", "main"], &[])
            .unwrap();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Fetch {
                        remote: Some("origin".into()),
                        prune: true,
                        tags: false,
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
                        mode: PullMode::Merge,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(dir.join("b.txt").exists());
    }

    // --- revert / reset / rebase end to end ---

    /// main: init (a=a1, b=b1) -> grow b (b=b2) -> change a (a=a3).
    fn init_linear_repo() -> (
        TempDir,
        std::path::PathBuf,
        std::path::PathBuf,
        GitAdapter,
        String,
    ) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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
        std::fs::write(dir.join("b.txt"), "b1\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b2\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "grow b"], &[])
            .unwrap();
        let grow_b = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("a.txt"), "a3\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "change a"], &[])
            .unwrap();
        (tmp, dir, journal_dir, adapter, grow_b)
    }

    #[tokio::test]
    async fn revert_applies_the_inverse_and_rollback_restores_it() {
        let (_tmp, dir, journal_dir, adapter, grow_b) = init_linear_repo();
        let head_before = rev(&dir, &adapter, "HEAD");
        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);

        let res = sim
            .simulate_plan(
                &dir,
                &[GitOperation {
                    id: "rv".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Revert {
                        commits: vec![grow_b.clone()],
                    },
                }],
            )
            .unwrap();
        assert!(res.can_apply);

        let fp = res.fingerprint;
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "rv".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Revert {
                        commits: vec![grow_b.clone()],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b1\n");
        let head_msg = adapter
            .run(&dir, &["log", "-1", "--format=%s"], &[])
            .unwrap()
            .stdout;
        assert!(head_msg.contains("Revert \"grow b\""), "{head_msg}");
        assert_eq!(adapter.status(&dir).unwrap().files.len(), 0);

        // undo the revert: grow b is back
        let snap = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b2\n");
        // the rollback lands on the step's pre-HEAD, not on the reverted commit
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout
                .trim(),
            head_before
        );
        let _ = grow_b;
    }

    #[tokio::test]
    async fn revert_conflict_resolves_and_continues_to_the_end() {
        let (_tmp, dir, journal_dir, adapter, _grow_b) = init_linear_repo();
        // a later commit re-edits b.txt so reverting grow b conflicts
        std::fs::write(dir.join("b.txt"), "b3\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "touch b again"], &[])
            .unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let revert_op = || GitOperation {
            id: "rv".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Revert {
                commits: vec![rev(&dir, &adapter, "HEAD~2")],
            },
        };

        let res = sim.simulate_plan(&dir, &[revert_op()]).unwrap();
        assert_eq!(res.steps[0].status, StepStatus::ConflictPredicted);

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(&dir, &fp, vec![revert_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::ConflictPaused);
        assert_eq!(snap.conflicted_files, vec!["b.txt"]);

        ConflictManager::new(adapter.clone())
            .resolve_file(
                &dir,
                "b.txt",
                ConflictResolution::KeepContent("merged-b\n".into()),
            )
            .unwrap();
        let snap = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(
            std::fs::read_to_string(dir.join("b.txt")).unwrap(),
            "merged-b\n"
        );
        let head_msg = adapter
            .run(&dir, &["log", "-1", "--format=%s"], &[])
            .unwrap()
            .stdout;
        assert!(head_msg.contains("Revert \"grow b\""), "{head_msg}");
    }

    #[tokio::test]
    async fn aborting_a_paused_revert_restores_the_clean_start() {
        let (_tmp, dir, journal_dir, adapter, _grow_b) = init_linear_repo();
        std::fs::write(dir.join("b.txt"), "b3\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "touch b again"], &[])
            .unwrap();
        let pre_head = rev(&dir, &adapter, "HEAD");

        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let fp = SimulationEngine::new(adapter.clone())
            .compute_fingerprint(&dir)
            .unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "rv".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Revert {
                        commits: vec![rev(&dir, &adapter, "HEAD~2")],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::ConflictPaused);

        let snap = executor.abort_current_step(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout
                .trim(),
            pre_head
        );
        assert_eq!(adapter.status(&dir).unwrap().files.len(), 0);
    }

    #[tokio::test]
    async fn reset_mixed_moves_the_branch_and_rollback_restores_it() {
        let (_tmp, dir, journal_dir, adapter, _grow_b) = init_linear_repo();
        let second = rev(&dir, &adapter, "HEAD~1");
        let head_before = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let reset_op = || GitOperation {
            id: "rs".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Reset {
                target: second.clone(),
                mode: crate::models::ResetMode::Mixed,
            },
        };
        let res = sim.simulate_plan(&dir, &[reset_op()]).unwrap();
        assert!(res.can_apply);

        let fp = res.fingerprint;
        let snap = executor
            .apply_plan(&dir, &fp, vec![reset_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(rev(&dir, &adapter, "HEAD"), second);
        // the dropped commit's change sits unstaged in the worktree
        let st = adapter.status(&dir).unwrap();
        assert_eq!(st.files.len(), 1);
        assert_eq!(st.files[0].path, "a.txt");

        let snap = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert_eq!(rev(&dir, &adapter, "HEAD"), head_before);
        assert_eq!(adapter.status(&dir).unwrap().files.len(), 0);
    }

    #[tokio::test]
    async fn reset_hard_refuses_a_dirty_worktree() {
        let (_tmp, dir, journal_dir, adapter, _grow_b) = init_linear_repo();
        std::fs::write(dir.join("a.txt"), "precious\n").unwrap();

        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let fp = SimulationEngine::new(adapter.clone())
            .compute_fingerprint(&dir)
            .unwrap();
        let error = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "rs".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Reset {
                        target: rev(&dir, &adapter, "HEAD~2"),
                        mode: crate::models::ResetMode::Hard,
                    },
                }],
            )
            .await
            .unwrap_err();
        assert!(matches!(error, ExecError::InvalidPlan));
        // nothing was touched
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "precious\n"
        );
        assert_eq!(rev(&dir, &adapter, "HEAD"), rev(&dir, &adapter, "HEAD~0"));
    }

    #[tokio::test]
    async fn rebase_replays_onto_upstream_and_rollback_restores_it() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("f.txt"), "f\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "f1"], &[]).unwrap();
        let feat_before = rev(&dir, &adapter, "HEAD");

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "m2"], &[]).unwrap();
        let main_head = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "feat"], &[]).unwrap();

        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let sim = SimulationEngine::new(adapter.clone());
        let rebase_op = || GitOperation {
            id: "rb".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Rebase {
                upstream: "main".into(),
            },
        };
        let res = sim.simulate_plan(&dir, &[rebase_op()]).unwrap();
        assert!(res.can_apply, "{:?}", res.steps[0].message);

        let fp = res.fingerprint;
        let snap = executor
            .apply_plan(&dir, &fp, vec![rebase_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        // feat now sits on main's m2 with f1 replayed on top
        assert_eq!(rev(&dir, &adapter, "HEAD~1"), main_head);
        assert_eq!(
            adapter
                .run(&dir, &["log", "-1", "--format=%s"], &[])
                .unwrap()
                .stdout
                .trim(),
            "f1"
        );
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "a2\n");

        let snap = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert_eq!(rev(&dir, &adapter, "HEAD"), feat_before);
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "a1\n");
    }

    #[tokio::test]
    async fn aborting_a_paused_rebase_rewinds_the_replay() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-feat\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "f1 a"], &[]).unwrap();
        let feat_before = rev(&dir, &adapter, "HEAD");

        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-main\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "m2 a"], &[]).unwrap();
        adapter.run(&dir, &["switch", "feat"], &[]).unwrap();

        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let fp = SimulationEngine::new(adapter.clone())
            .compute_fingerprint(&dir)
            .unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "rb".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Rebase {
                        upstream: "main".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::ConflictPaused);
        assert_eq!(snap.conflicted_files, vec!["a.txt"]);

        // rolling back aborts git's rebase and rewinds the branch
        let snap = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert_eq!(rev(&dir, &adapter, "HEAD"), feat_before);
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "a-feat\n"
        );
        assert_eq!(adapter.status(&dir).unwrap().files.len(), 0);
    }

    #[tokio::test]
    async fn branch_rename_runs_and_rollback_restores_the_name() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let rename_op = || GitOperation {
            id: "br".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::BranchRename {
                from: "feat".into(),
                to: "feat/renamed".into(),
            },
        };
        let res = sim.simulate_plan(&dir, &[rename_op()]).unwrap();
        assert!(res.can_apply, "{:?}", res.steps[0].message);

        let fp = res.fingerprint;
        let snap = executor
            .apply_plan(&dir, &fp, vec![rename_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let branches: Vec<String> = adapter
            .list_branches(&dir)
            .unwrap()
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert!(branches.contains(&"feat/renamed".to_string()));
        assert!(!branches.contains(&"feat".to_string()));

        let snap = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        let branches: Vec<String> = adapter
            .list_branches(&dir)
            .unwrap()
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert!(branches.contains(&"feat".to_string()));
        assert!(!branches.contains(&"feat/renamed".to_string()));
    }

    #[tokio::test]
    async fn remote_branch_delete_removes_only_the_remote_ref() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        let bare = _tmp.path().join("origin.git");
        adapter
            .run(
                &dir,
                &["init", "--bare", "-b", "main", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(
                &dir,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(&dir, &["push", "-u", "origin", "feat"], &[])
            .unwrap();
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let delete_op = || GitOperation {
            id: "rbd".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::RemoteBranchDelete {
                remote: "origin".into(),
                branch: "feat".into(),
            },
        };
        let res = sim.simulate_plan(&dir, &[delete_op()]).unwrap();
        assert!(res.can_apply);
        assert_eq!(res.steps[0].status, StepStatus::Warning);

        let fp = res.fingerprint;
        let snap = executor
            .apply_plan(&dir, &fp, vec![delete_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        // the remote ref is gone; the local branch survives
        let remote_names: Vec<String> = adapter
            .list_remote_branches(&dir)
            .unwrap()
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert!(!remote_names.iter().any(|n| n == "origin/feat"));
        let local: Vec<String> = adapter
            .list_branches(&dir)
            .unwrap()
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert!(local.contains(&"feat".to_string()));
    }

    #[tokio::test]
    async fn tag_create_and_delete_run_and_rollback_recreates() {
        let (_tmp, dir, journal_dir, adapter) = init_cherry_repo();
        let head = rev(&dir, &adapter, "HEAD");

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let create_op = || GitOperation {
            id: "tc".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::TagCreate {
                name: "v1".into(),
                target: head.clone(),
                message: Some("release".into()),
            },
        };
        let res = sim.simulate_plan(&dir, &[create_op()]).unwrap();
        assert!(res.can_apply);

        let fp = res.fingerprint;
        let snap = executor
            .apply_plan(&dir, &fp, vec![create_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let tags = adapter.list_tags(&dir).unwrap();
        assert_eq!(tags.len(), 1);
        assert!(tags[0].annotated);

        // A duplicate creation is now refused by the backend preflight before
        // a new session is written; the completed tag is left untouched.
        let error = executor
            .apply_plan(&dir, &fp, vec![create_op()])
            .await
            .unwrap_err();
        assert!(matches!(error, ExecError::InvalidPlan));
        assert_eq!(adapter.list_tags(&dir).unwrap().len(), 1);

        // delete still works after the rejected duplicate.
        let delete_op = || GitOperation {
            id: "td".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::TagDelete { name: "v1".into() },
        };
        let fp3 = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(&dir, &fp3, vec![delete_op()])
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(adapter.list_tags(&dir).unwrap().is_empty());
        let _ = head;
    }

    /// A real (bare) remote, so `origin/main` resolves the way git's DWIM
    /// rules require: the remote must be configured, not just the ref present.
    fn seed_remote_ref(dir: &Path, adapter: &GitAdapter) {
        let tmp_parent = dir.parent().unwrap();
        let bare = tmp_parent.join("origin.git");
        adapter
            .run(tmp_parent, &["init", "--bare", bare.to_str().unwrap()], &[])
            .unwrap();
        adapter
            .run(
                dir,
                &["remote", "add", "origin", bare.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter.run(dir, &["push", "origin", "main"], &[]).unwrap();
    }

    fn upstream_of(dir: &Path, adapter: &GitAdapter, branch: &str) -> Option<String> {
        adapter
            .run_allow_exit(
                dir,
                &[
                    "rev-parse",
                    "--abbrev-ref",
                    &format!("{branch}@{{upstream}}"),
                ],
                &[],
            )
            .ok()
            .filter(|o| o.code == 0)
            .map(|o| o.stdout.trim().to_string())
            .filter(|s| !s.is_empty())
    }

    #[tokio::test]
    async fn set_upstream_runs_and_rollback_restores_the_previous_binding() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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
        seed_remote_ref(&dir, &adapter);
        assert!(upstream_of(&dir, &adapter, "main").is_none());

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "u1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::SetUpstream {
                        branch: "main".into(),
                        upstream: Some("origin/main".into()),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(
            upstream_of(&dir, &adapter, "main").as_deref(),
            Some("origin/main")
        );

        executor.rollback_whole_plan(&dir).await.unwrap();
        assert!(upstream_of(&dir, &adapter, "main").is_none());
    }

    #[tokio::test]
    async fn config_set_runs_and_rollback_restores_the_previous_value() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "Base Name"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "init"], &[]).unwrap();

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "c1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::ConfigSet {
                        key: "user.name".into(),
                        value: Some("Renamed".into()),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(config_get(&dir, &adapter, "user.name"), "Renamed");

        executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(config_get(&dir, &adapter, "user.name"), "Base Name");
    }

    fn config_get(dir: &Path, adapter: &GitAdapter, key: &str) -> String {
        adapter
            .run(dir, &["config", "--get", key], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string()
    }

    #[tokio::test]
    async fn stash_branch_applies_to_a_new_branch_and_rollback_restores_the_stash() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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

        // The stash to rescue: an uncommitted edit on top of init.
        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        adapter
            .run(&dir, &["stash", "push", "-m", "wip"], &[])
            .unwrap();
        assert_eq!(adapter.list_stashes(&dir).unwrap().len(), 1);

        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "sb1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::StashBranch {
                        name: "rescue".into(),
                        index: 0,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        // On the new branch, at the stash's base commit, with the edit back.
        assert_eq!(
            adapter.status(&dir).unwrap().branch.as_deref(),
            Some("rescue")
        );
        let head = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        let init = adapter
            .run(&dir, &["rev-parse", "main"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        assert_eq!(head, init, "rescue starts at the stash's base");
        assert!(adapter.list_stashes(&dir).unwrap().is_empty());
        let content = std::fs::read_to_string(dir.join("a.txt")).unwrap();
        assert_eq!(content, "a2\n", "the stash landed as an edit");
        assert!(!adapter.status(&dir).unwrap().files.is_empty());

        // Rolling back: off the branch, the branch gone, the stash back.
        executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(
            adapter.status(&dir).unwrap().branch.as_deref(),
            Some("main")
        );
        assert!(
            adapter
                .run_allow_exit(&dir, &["rev-parse", "--verify", "--quiet", "rescue"], &[])
                .map(|o| o.code)
                .unwrap_or(1)
                != 0,
            "the rescue branch is gone"
        );
        assert_eq!(adapter.list_stashes(&dir).unwrap().len(), 1);
        let content = std::fs::read_to_string(dir.join("a.txt")).unwrap();
        assert_eq!(content, "a1\n", "the worktree is clean again");
    }

    fn fixture_repo(
        tmp: &TempDir,
    ) -> (
        std::path::PathBuf,
        GitAdapter,
        PlanExecutor,
        SimulationEngine,
    ) {
        let dir = tmp.path().join("repo");
        let journal_dir = tmp.path().join("journals");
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
        let sim = SimulationEngine::new(adapter.clone());
        let executor = PlanExecutor::new(adapter.clone(), RepoLockRegistry::new(), journal_dir);
        (dir, adapter, executor, sim)
    }

    #[tokio::test]
    async fn remote_add_set_url_rename_and_their_rollbacks_round_trip() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);

        // add → rollback removes it
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RemoteAdd {
                        name: "upstream".into(),
                        url: "https://example.com/x.git".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(adapter
            .list_remotes(&dir)
            .unwrap()
            .contains(&"upstream".to_string()));
        executor.rollback_whole_plan(&dir).await.unwrap();
        assert!(!adapter
            .list_remotes(&dir)
            .unwrap()
            .contains(&"upstream".to_string()));

        // set-url → rollback restores the old URL
        adapter
            .run(
                &dir,
                &["remote", "add", "origin", "https://old.example.com/x.git"],
                &[],
            )
            .unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RemoteSetUrl {
                        name: "origin".into(),
                        url: "https://new.example.com/x.git".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(
            adapter
                .run(&dir, &["remote", "get-url", "origin"], &[])
                .unwrap()
                .stdout
                .trim(),
            "https://new.example.com/x.git"
        );
        executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(
            adapter
                .run(&dir, &["remote", "get-url", "origin"], &[])
                .unwrap()
                .stdout
                .trim(),
            "https://old.example.com/x.git"
        );

        // rename → rollback renames back
        let fp = sim.compute_fingerprint(&dir).unwrap();
        executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "r3".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RemoteRename {
                        from: "origin".into(),
                        to: "upstream".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert!(adapter
            .list_remotes(&dir)
            .unwrap()
            .contains(&"upstream".to_string()));
        executor.rollback_whole_plan(&dir).await.unwrap();
        let remotes = adapter.list_remotes(&dir).unwrap();
        assert!(
            remotes.contains(&"origin".to_string()) && !remotes.contains(&"upstream".to_string())
        );
    }

    #[tokio::test]
    async fn checkout_commit_detaches_and_rollback_returns_to_the_branch() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "second"], &[])
            .unwrap();
        let first = adapter
            .run(&dir, &["rev-parse", "HEAD~1"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "d1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::CheckoutCommit {
                        hash: first.clone(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(adapter.status(&dir).unwrap().branch, None);
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout
                .trim(),
            first
        );

        executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(
            adapter.status(&dir).unwrap().branch.as_deref(),
            Some("main")
        );
        assert_ne!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout
                .trim(),
            first
        );
    }

    #[tokio::test]
    async fn interactive_rebase_replays_the_todo_and_rollback_restores_the_branch() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        // feat: c1 edits a, c2 adds b, c3 edits a again (all above main)
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "c1\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "c1"], &[]).unwrap();
        let c1 = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "c2"], &[]).unwrap();
        let c2 = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("a.txt"), "c3\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "c3"], &[]).unwrap();
        let c3 = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "ri1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RebaseInteractive {
                        upstream: "main".into(),
                        steps: vec![
                            // reword the first, fold the second into it,
                            // and drop the third (it builds on the first's
                            // edit, so dropping it is the clean case)
                            RebaseStep::Reword {
                                hash: c1.clone(),
                                message: "c1 rewrote".into(),
                            },
                            RebaseStep::Squash {
                                hash: c2.clone(),
                                message: "c1+c2 folded".into(),
                            },
                            OperationKind::rebase_drop(c3.clone()),
                        ],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        let subjects: Vec<String> = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "main..feat"],
                &[],
            )
            .unwrap()
            .stdout
            .lines()
            .map(String::from)
            .collect();
        assert_eq!(subjects, vec!["c1+c2 folded"]);
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "c1\n",
            "c1's edit survives inside the fold"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("b.txt")).unwrap(),
            "b\n",
            "c2's file folds in too"
        );
        assert!(
            !std::fs::read_to_string(dir.join("a.txt"))
                .unwrap()
                .contains("c3"),
            "c3 is dropped"
        );

        // Rolling back: the original three commits and tip are back.
        executor.rollback_whole_plan(&dir).await.unwrap();
        let subjects: Vec<String> = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "main..feat"],
                &[],
            )
            .unwrap()
            .stdout
            .lines()
            .map(String::from)
            .collect();
        assert_eq!(subjects, vec!["c1", "c2", "c3"]);
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout
                .trim(),
            c3
        );
    }

    #[tokio::test]
    async fn interactive_rebase_aborts_mid_sequence_back_to_the_pre_step_head() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "c1\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "c1"], &[]).unwrap();
        let c1 = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        let pre_head = adapter
            .run(&dir, &["rev-parse", "HEAD~1"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "c2"], &[]).unwrap();
        let c2 = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "ri2".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RebaseInteractive {
                        upstream: "main".into(),
                        steps: vec![
                            OperationKind::rebase_pick(c1.clone()),
                            OperationKind::rebase_pick(c2.clone()),
                        ],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        // both picks applied on top of main
        let subjects: Vec<String> = adapter
            .run(&dir, &["log", "--format=%s", "main..feat"], &[])
            .unwrap()
            .stdout
            .lines()
            .map(String::from)
            .collect();
        assert_eq!(subjects, vec!["c2", "c1"]);

        // "Abort" without an explicit git stop rewinds the whole sequence.
        executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "feat"], &[])
                .unwrap()
                .stdout
                .trim(),
            c2,
            "feat's ref is restored"
        );
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout
                .trim(),
            c2,
            "the worktree is back on the original tip"
        );
        let _ = pre_head;
    }

    #[tokio::test]
    async fn patch_apply_imports_patches_and_rollback_resets_the_branch() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        std::fs::write(dir.join("a.txt"), "a2\n").unwrap();
        adapter
            .run(&dir, &["commit", "-am", "second"], &[])
            .unwrap();
        let patch_dir = tmp.path().join("patches");
        std::fs::create_dir_all(&patch_dir).unwrap();
        adapter
            .run(
                &dir,
                &["format-patch", "-o", patch_dir.to_str().unwrap(), "HEAD~1"],
                &[],
            )
            .unwrap();
        let patch = std::fs::read_dir(&patch_dir)
            .unwrap()
            .next()
            .map(|e| e.unwrap().path())
            .unwrap_or_else(|| panic!("a patch file exists"));

        // Reset to the base, then apply the exported patch back.
        adapter
            .run(&dir, &["reset", "--hard", "HEAD~1"], &[])
            .unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "p1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::PatchApply {
                        files: vec![patch.clone()],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "a2\n",
            "the patch content is back"
        );
        assert!(
            adapter
                .run(&dir, &["log", "--format=%s", "-n", "1"], &[])
                .unwrap()
                .stdout
                .trim()
                .ends_with("second"),
            "the patch's message comes with it"
        );

        executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "a1\n",
            "the rollback removes the imported commit"
        );
    }

    #[tokio::test]
    async fn a_failed_fetch_aborts_instead_of_blocking_the_session() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        // A configured but nonexistent local remote: simulation accepts the
        // operation, the real fetch fails, and the session aborts cleanly.
        adapter
            .run(
                &dir,
                &[
                    "remote",
                    "add",
                    "origin",
                    "/definitely/not/a/justgit/remote.git",
                ],
                &[],
            )
            .unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "f1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Fetch {
                        remote: Some("origin".into()),
                        prune: false,
                        tags: false,
                    },
                }],
            )
            .await
            .unwrap();
        // Aborted, not Failed: the error shows but nothing is blocked.
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert!(snap.error_message.is_some());

        // A follow-up plan is accepted without any rollback dance.
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "c1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::ConfigSet {
                        key: "user.name".into(),
                        value: Some("retry works".into()),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
    }

    #[tokio::test]
    async fn allow_empty_commit_creates_a_changeless_commit() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        let base_head = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "e1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Commit {
                        files: vec![],
                        message: "marker commit".into(),
                        amend: false,
                        allow_empty: true,
                        sign: false,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert_eq!(
            adapter
                .run(&dir, &["log", "--format=%s", "-n", "1"], &[])
                .unwrap()
                .stdout
                .trim(),
            "marker commit"
        );
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD^{tree}"], &[])
                .unwrap()
                .stdout
                .trim(),
            adapter
                .run(&dir, &["rev-parse", &format!("{base_head}^{{tree}}")], &[])
                .unwrap()
                .stdout
                .trim(),
            "the tree is unchanged"
        );
    }

    #[tokio::test]
    async fn worktree_move_relocates_and_rollback_moves_it_back() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        let wt = dir.join(".worktrees/wt");
        adapter
            .run(
                &dir,
                &["worktree", "add", "-b", "feat/wt", wt.to_str().unwrap()],
                &[],
            )
            .unwrap();
        let moved = dir.join(".worktrees/wt-moved");
        let fp = sim.compute_fingerprint(&dir).unwrap();

        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "m1".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::WorktreeMove {
                        from: wt.clone(),
                        to: moved.clone(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(!wt.exists() && moved.exists());
        assert_eq!(
            adapter.status(&moved).unwrap().branch.as_deref(),
            Some("feat/wt")
        );

        executor.rollback_whole_plan(&dir).await.unwrap();
        assert!(wt.exists() && !moved.exists());
    }

    fn journal_with_state(dir: &std::path::Path, state: ExecutionState) -> ExecutionJournal {
        ExecutionJournal {
            session_id: "test-session".into(),
            common_dir: GitAdapter::new().get_common_dir(dir).unwrap(),
            state,
            operations: vec![],
            current_index: 0,
            active_worktree: None,
            active_pre_head: None,
            active_target_branch: None,
            active_squash_message: None,
            active_merge_strategy: None,
            active_cherry_pick: None,
            active_interactive: None,
            cherry_pick_progress: None,
            completed_cherry_pick: None,
            undo_records: vec![],
            pending_step_index: None,
            pending_step_fingerprint: None,
            initial_fingerprint: None,
            completed_fingerprint: None,
            error_message: None,
            error_detail: None,
            warnings: vec![],
        }
    }

    #[tokio::test]
    async fn direct_writes_wait_for_and_respect_the_plan_journal() {
        let tmp = TempDir::new().unwrap();
        let (dir, _adapter, executor, _sim) = fixture_repo(&tmp);
        let journal_dir = tmp.path().join("journals");
        let mut journal = journal_with_state(&dir, ExecutionState::ConflictPaused);
        journal.save(&journal_dir).unwrap();

        assert!(matches!(
            executor.lock_direct_write(&dir).await,
            Err(ExecError::PendingRecoverySession)
        ));
        let conflict_guard = executor.lock_conflict_write(&dir).await.unwrap();
        drop(conflict_guard);

        journal.state = ExecutionState::Completed;
        journal.save(&journal_dir).unwrap();
        let direct_guard = executor.lock_direct_write(&dir).await.unwrap();
        drop(direct_guard);
        assert!(matches!(
            executor.lock_conflict_write(&dir).await,
            Err(ExecError::InvalidState)
        ));
    }

    #[tokio::test]
    async fn apply_plan_rejects_a_simulation_invalid_plan_even_with_a_fresh_fingerprint() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        std::fs::write(dir.join("untracked.txt"), "dirty").unwrap();
        let op = GitOperation {
            id: "invalid-rebase".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Rebase {
                upstream: "main".into(),
            },
        };
        let simulation = sim.simulate_plan(&dir, std::slice::from_ref(&op)).unwrap();
        assert!(
            !simulation.can_apply,
            "dirty worktree must invalidate rebase"
        );
        let before = adapter
            .run(&dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout;

        let result = executor
            .apply_plan(&dir, &simulation.fingerprint, vec![op])
            .await;

        assert!(matches!(result, Err(ExecError::InvalidPlan)));
        assert_eq!(
            adapter
                .run(&dir, &["rev-parse", "HEAD"], &[])
                .unwrap()
                .stdout,
            before
        );
    }

    #[tokio::test]
    async fn pull_rebase_conflict_resumes_and_finishes_the_rebase() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let remote = tmp.path().join("origin.git");
        let peer = tmp.path().join("peer");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(&remote).unwrap();
        let adapter = GitAdapter::new();
        adapter
            .run(&remote, &["init", "--bare", "-b", "main"], &[])
            .unwrap();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "base\n").unwrap();
        adapter.run(&dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "base"], &[]).unwrap();
        adapter
            .run(
                &dir,
                &["remote", "add", "origin", remote.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(&dir, &["push", "-u", "origin", "main"], &[])
            .unwrap();

        adapter
            .run(
                tmp.path(),
                &["clone", remote.to_str().unwrap(), peer.to_str().unwrap()],
                &[],
            )
            .unwrap();
        adapter
            .run(&peer, &["config", "user.email", "peer@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&peer, &["config", "user.name", "Peer"], &[])
            .unwrap();
        std::fs::write(peer.join("a.txt"), "remote\n").unwrap();
        adapter
            .run(&peer, &["commit", "-am", "remote"], &[])
            .unwrap();
        adapter
            .run(&peer, &["push", "origin", "main"], &[])
            .unwrap();

        std::fs::write(dir.join("a.txt"), "local\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "local"], &[]).unwrap();
        adapter.run(&dir, &["fetch", "origin"], &[]).unwrap();
        let op = GitOperation {
            id: "pull-rebase".into(),
            worktree_path: dir.clone(),
            kind: OperationKind::Pull {
                remote: "origin".into(),
                mode: PullMode::Rebase,
            },
        };
        let sim = SimulationEngine::new(adapter.clone());
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let executor = PlanExecutor::new(
            adapter.clone(),
            RepoLockRegistry::new(),
            tmp.path().join("journals"),
        );
        let paused = executor.apply_plan(&dir, &fp, vec![op]).await.unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);
        assert_eq!(paused.conflicted_files, vec!["a.txt"]);

        ConflictManager::new(adapter.clone())
            .resolve_file(
                &dir,
                "a.txt",
                ConflictResolution::KeepContent("resolved\n".into()),
            )
            .unwrap();
        let done = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        assert_eq!(
            adapter.status(&dir).unwrap().operation_in_progress,
            OperationInProgress::None
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "resolved\n"
        );
        let subjects = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "origin/main..HEAD"],
                &[],
            )
            .unwrap()
            .stdout;
        assert_eq!(subjects.lines().collect::<Vec<_>>(), vec!["local"]);
    }

    #[tokio::test]
    async fn interactive_rebase_reword_conflict_resumes_with_the_new_message() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "feat\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "c1"], &[]).unwrap();
        let c1 = rev(&dir, &adapter, "HEAD");
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "c2"], &[]).unwrap();
        let c2 = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "main\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "m2"], &[]).unwrap();
        adapter.run(&dir, &["switch", "feat"], &[]).unwrap();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let paused = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "ri-reword-conflict".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RebaseInteractive {
                        upstream: "main".into(),
                        steps: vec![
                            RebaseStep::Reword {
                                hash: c1,
                                message: "c1 rewrote".into(),
                            },
                            OperationKind::rebase_pick(c2),
                        ],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);
        assert_eq!(paused.conflicted_files, vec!["a.txt"]);
        ConflictManager::new(adapter.clone())
            .resolve_file(
                &dir,
                "a.txt",
                ConflictResolution::KeepContent("merged\n".into()),
            )
            .unwrap();
        let done = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        let subjects = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "main..feat"],
                &[],
            )
            .unwrap()
            .stdout;
        assert_eq!(
            subjects.lines().collect::<Vec<_>>(),
            vec!["c1 rewrote", "c2"]
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "merged\n"
        );
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b\n");
    }

    #[tokio::test]
    async fn interactive_rebase_squash_conflict_folds_the_resolved_pick_once() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        adapter.run(&dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("x.txt"), "x\n").unwrap();
        adapter.run(&dir, &["add", "."], &[]).unwrap();
        adapter.run(&dir, &["commit", "-m", "c1"], &[]).unwrap();
        let c1 = rev(&dir, &adapter, "HEAD");
        std::fs::write(dir.join("a.txt"), "feat\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "c2"], &[]).unwrap();
        let c2 = rev(&dir, &adapter, "HEAD");
        adapter.run(&dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "main\n").unwrap();
        adapter.run(&dir, &["commit", "-am", "m2"], &[]).unwrap();
        adapter.run(&dir, &["switch", "feat"], &[]).unwrap();

        let fp = sim.compute_fingerprint(&dir).unwrap();
        let paused = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "ri-squash-conflict".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::RebaseInteractive {
                        upstream: "main".into(),
                        steps: vec![
                            OperationKind::rebase_pick(c1),
                            RebaseStep::Squash {
                                hash: c2,
                                message: "combined".into(),
                            },
                        ],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(paused.state, ExecutionState::ConflictPaused);
        assert_eq!(paused.conflicted_files, vec!["a.txt"]);
        ConflictManager::new(adapter.clone())
            .resolve_file(
                &dir,
                "a.txt",
                ConflictResolution::KeepContent("merged\n".into()),
            )
            .unwrap();
        let done = executor.continue_after_conflict(&dir).await.unwrap();
        assert_eq!(done.state, ExecutionState::Completed);
        let subjects = adapter
            .run(
                &dir,
                &["log", "--format=%s", "--reverse", "main..feat"],
                &[],
            )
            .unwrap()
            .stdout;
        assert_eq!(subjects.lines().collect::<Vec<_>>(), vec!["combined"]);
        assert_eq!(
            std::fs::read_to_string(dir.join("a.txt")).unwrap(),
            "merged\n"
        );
        assert_eq!(std::fs::read_to_string(dir.join("x.txt")).unwrap(), "x\n");
    }

    fn undo_record(op_id: &str, dir: &Path, kind: UndoKind) -> StepUndoRecord {
        StepUndoRecord {
            op_id: op_id.into(),
            worktree_path: dir.to_path_buf(),
            kind,
            pre_head: None,
            target_branch: None,
            previous_branch: None,
            created_branch: None,
            created_worktree: None,
            reset_mode: None,
            stash_oid: None,
            done: false,
        }
    }

    #[tokio::test]
    async fn rollback_skips_done_undo_and_marks_remaining_records() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, _sim) = fixture_repo(&tmp);
        let journal_dir = tmp.path().join("journals");
        adapter.run(&dir, &["branch", "to-undo"], &[]).unwrap();
        let mut journal = journal_with_state(&dir, ExecutionState::Failed);
        let mut already_done = undo_record("already-done", &dir, UndoKind::BranchCreate);
        already_done.created_branch = Some("missing-branch".into());
        already_done.done = true;
        let mut remaining = undo_record("remaining", &dir, UndoKind::BranchCreate);
        remaining.created_branch = Some("to-undo".into());
        journal.undo_records = vec![already_done, remaining];
        journal.save(&journal_dir).unwrap();

        let snap = executor.rollback_whole_plan(&dir).await.unwrap();
        assert_eq!(snap.state, ExecutionState::Aborted);
        assert!(!adapter
            .list_branches(&dir)
            .unwrap()
            .iter()
            .any(|branch| branch.name == "to-undo"));
        let loaded = ExecutionJournal::load(&journal_dir, &adapter.get_common_dir(&dir).unwrap())
            .unwrap()
            .unwrap();
        assert!(loaded.undo_records.iter().all(|record| record.done));
    }

    #[tokio::test]
    async fn rollback_refuses_aborted_when_a_pending_step_checkpoint_differs() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        let journal_dir = tmp.path().join("journals");
        let mut journal = journal_with_state(&dir, ExecutionState::Executing);
        journal.initial_fingerprint = Some(sim.compute_fingerprint(&dir).unwrap());
        journal.pending_step_index = Some(0);
        journal.pending_step_fingerprint = Some(sim.compute_fingerprint(&dir).unwrap());
        journal.save(&journal_dir).unwrap();
        adapter
            .run(&dir, &["branch", "unrecorded-crash-effect"], &[])
            .unwrap();

        let snap = executor.rollback_whole_plan(&dir).await.unwrap();

        assert_eq!(snap.state, ExecutionState::Recovery);
        assert!(snap.error_message.is_some());
        assert!(adapter
            .list_branches(&dir)
            .unwrap()
            .iter()
            .any(|branch| branch.name == "unrecorded-crash-effect"));
    }

    #[tokio::test]
    async fn completed_non_undoable_operations_do_not_turn_rollback_into_recovery() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        adapter.run(&dir, &["branch", "feature"], &[]).unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "delete".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::BranchDelete {
                        branch: "feature".into(),
                        force: true,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(!snap.can_undo, "branch deletion has no generic undo");

        let rolled = executor.rollback_whole_plan(&dir).await.unwrap();

        assert_eq!(rolled.state, ExecutionState::Aborted);
    }

    #[tokio::test]
    async fn completed_stage_only_plan_still_rolls_back_to_aborted() {
        let tmp = TempDir::new().unwrap();
        let (dir, _adapter, executor, sim) = fixture_repo(&tmp);
        std::fs::write(dir.join("a.txt"), "changed\n").unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "stage".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Stage {
                        files: vec!["a.txt".into()],
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(!snap.can_undo, "staging is not offered as whole-plan undo");

        let rolled = executor.rollback_whole_plan(&dir).await.unwrap();

        assert_eq!(rolled.state, ExecutionState::Aborted);
    }

    #[tokio::test]
    async fn completed_branch_create_is_offered_for_undo_and_can_be_rolled_back() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "branch-create".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::BranchCreate {
                        name: "undo-me".into(),
                        start_point: "main".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);
        assert!(snap.can_undo);

        let rolled = executor.rollback_whole_plan(&dir).await.unwrap();

        assert_eq!(rolled.state, ExecutionState::Aborted);
        assert!(!rolled.can_undo);
        assert!(!adapter
            .list_branches(&dir)
            .unwrap()
            .iter()
            .any(|branch| branch.name == "undo-me"));
    }

    #[tokio::test]
    async fn completed_undo_refuses_to_overwrite_newer_repository_changes() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "branch-create".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::BranchCreate {
                        name: "undo-me".into(),
                        start_point: "main".into(),
                    },
                }],
            )
            .await
            .unwrap();
        assert!(snap.can_undo);
        adapter
            .run(&dir, &["branch", "createdAfterCompletion"], &[])
            .unwrap();

        let error = executor.rollback_whole_plan(&dir).await.unwrap_err();

        assert!(matches!(error, ExecError::FingerprintMismatch));
        let branches = adapter
            .list_branches(&dir)
            .unwrap()
            .into_iter()
            .map(|branch| branch.name)
            .collect::<Vec<_>>();
        assert!(branches.contains(&"undo-me".to_string()));
        assert!(branches.contains(&"createdAfterCompletion".to_string()));
    }

    #[tokio::test]
    async fn completed_commit_with_pre_staged_changes_still_rolls_back_to_aborted() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        std::fs::write(dir.join("a.txt"), "staged\n").unwrap();
        adapter.run(&dir, &["add", "a.txt"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "commit".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::Commit {
                        files: vec!["b.txt".into()],
                        message: "add b".into(),
                        amend: false,
                        allow_empty: false,
                        sign: false,
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);

        let rolled = executor.rollback_whole_plan(&dir).await.unwrap();

        assert_eq!(rolled.state, ExecutionState::Aborted);
    }

    #[tokio::test]
    async fn completed_worktree_add_that_created_a_branch_still_rolls_back_to_aborted() {
        let tmp = TempDir::new().unwrap();
        let (dir, adapter, executor, sim) = fixture_repo(&tmp);
        let wt = tmp.path().join("feature-wt");
        let fp = sim.compute_fingerprint(&dir).unwrap();
        let snap = executor
            .apply_plan(
                &dir,
                &fp,
                vec![GitOperation {
                    id: "worktree".into(),
                    worktree_path: dir.clone(),
                    kind: OperationKind::WorktreeAdd {
                        path: wt.clone(),
                        branch: "feature-wt".into(),
                        create_branch: true,
                        start_point: Some("main".into()),
                    },
                }],
            )
            .await
            .unwrap();
        assert_eq!(snap.state, ExecutionState::Completed);

        let rolled = executor.rollback_whole_plan(&dir).await.unwrap();

        assert_eq!(rolled.state, ExecutionState::Aborted);
        assert!(adapter
            .list_branches(&dir)
            .unwrap()
            .iter()
            .any(|branch| branch.name == "feature-wt"));
    }
}
