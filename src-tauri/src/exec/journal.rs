use crate::i18n::{deserialize_message_option, deserialize_message_vec, Message};
use crate::models::{GitOperation, MergeStrategy};
use crate::sim::RepoFingerprint;
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ExecutionState {
    Idle,
    Executing,
    ConflictPaused,
    Completed,
    Aborted,
    Failed,
    Recovery,
}

/// What kind of compensation a recorded step needs. The rollback switch is
/// exhaustive over this enum, so a new operation can't silently skip undo.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UndoKind {
    Commit,
    BranchCreate,
    BranchSwitch,
    /// Renamed back with `branch -m to from`: both names ride on the record's
    /// `created_branch` (new) and `previous_branch` (old).
    BranchRename,
    Merge,
    WorktreeAdd,
    /// Rewound like a merge: the worktree was clean, so `reset --hard` loses
    /// nothing the user had before the step.
    CherryPick,
    /// Rewound like a merge: reverting also starts from a clean worktree and
    /// only adds commits.
    Revert,
    /// Restored by mirroring the mode: `--soft`/`--mixed` keep the worktree's
    /// uncommitted edits, and `--hard` only runs on a clean worktree.
    Reset,
    /// Rewound like a merge: rebasing requires a clean worktree, so
    /// `reset --hard` on the pre-rebase head restores exactly it.
    Rebase,
    /// No undo: a deleted local branch cannot be brought back generically,
    /// and a deleted remote ref stays gone until someone pushes it back.
    BranchDelete,
    RemoteBranchDelete,
    /// Undone exactly: the tag ref is deleted again.
    TagCreate,
    /// No undo: the deleted tag's sha only survives in the command log.
    TagDelete,
    /// No undo: a published tag stays on the remote until deleted there.
    TagPush,
    /// Restored exactly: the previous upstream rides on `previous_branch`
    /// (None means there was none, so the undo unsets it again), and the
    /// branch it belongs to on `created_branch`.
    SetUpstream,
    /// No undo: pruned worktree metadata only describes directories that are
    /// already gone.
    WorktreePrune,
    /// Compound undo: rewind the applied stash with `reset --hard`, switch
    /// back, delete the created branch, and re-store the dropped stash
    /// commit (`stash_oid`) so nothing the user stashed is lost.
    StashBranch,
    /// No undo: the removed stash commits are gone; only `git fsck` could
    /// list the dangling ones.
    StashClear,
    /// Restored by mirroring: the previous value rides on `previous_branch`
    /// (None means the key was not set, so the undo unsets it), and the key
    /// on `created_branch`.
    ConfigSet,
    /// Removed exactly: the remote is deleted again (its name rides on
    /// `created_branch`).
    RemoteAdd,
    /// Restored by mirroring: the previous URL rides on `previous_branch`,
    /// and the remote's name on `created_branch`.
    RemoteSetUrl,
    /// Renamed back: `previous_branch` holds the old name, `created_branch`
    /// the new one.
    RemoteRename,
    /// No undo: re-adding the URL does not bring the fetched refs back.
    RemoteDelete,
    /// The rollback returns to the branch recorded in `previous_branch`, or
    /// re-detaches at `pre_head` when the step started from a detached HEAD.
    CheckoutCommit,
    /// Mirrored: a successful lock means the worktree was unlocked, and the
    /// other way around; the direction the step ran rides on
    /// `previous_branch` ("lock" or "unlock").
    WorktreeLock,
    /// Moved back: `previous_branch` holds the origin path (as a string),
    /// `created_worktree` the destination the step moved it to.
    WorktreeMove,
    /// Rewound like a merge: `git am -3` starts from a clean worktree and
    /// only adds commits, so `reset --hard` restores exactly what was there.
    PatchApply,
}

/// Where an interactive rebase sequence stopped: `cursor` is the index of
/// the todo step in progress (or the next one to run).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveRun {
    pub cursor: usize,
    /// The current todo step's pick already happened (including a conflict
    /// that was continued) and only its amend phase remains.
    #[serde(default)]
    pub pick_completed: bool,
}

/// Where a running cherry-pick stopped. `cursor` is the pick in progress (or
/// the next one to run), `skipped` the picks dropped as empty so far.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickRun {
    pub cursor: usize,
    pub skipped: Vec<usize>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CherryPickCommitStatus {
    Pending,
    Applied,
    Conflicted,
    /// Came out empty and was dropped.
    Skipped,
    /// Applied with `--no-commit`: staged, no commit made.
    Staged,
}

/// A completed cherry-pick step kept for the result view: the only trace of
/// its per-commit mapping once later steps have run.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompletedCherryPick {
    pub target_branch: String,
    pub commits: Vec<CherryPickCommitState>,
}

/// How one picked commit fared, for the progress line and the result view.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickCommitState {
    pub hash: String,
    pub subject: String,
    pub status: CherryPickCommitStatus,
    #[serde(default)]
    pub new_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepUndoRecord {
    pub op_id: String,
    pub worktree_path: PathBuf,
    #[serde(alias = "stepType")]
    pub kind: UndoKind,
    pub pre_head: Option<String>,
    pub target_branch: Option<String>,
    pub previous_branch: Option<String>,
    pub created_branch: Option<String>,
    pub created_worktree: Option<PathBuf>,
    /// For `UndoKind::Reset`: the mode the reset ran with, so the rollback
    /// mirrors it and leaves the worktree's own edits untouched.
    #[serde(default)]
    pub reset_mode: Option<crate::models::ResetMode>,
    /// For `UndoKind::StashBranch`: the stash commit `stash branch` dropped,
    /// which the rollback puts back with `stash store`.
    #[serde(default)]
    pub stash_oid: Option<String>,
    /// This compensation has been applied and journaled; a retry must skip it.
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionJournal {
    pub session_id: String,
    pub common_dir: PathBuf,
    pub state: ExecutionState,
    pub operations: Vec<GitOperation>,
    pub current_index: usize,
    pub active_worktree: Option<PathBuf>,
    pub active_pre_head: Option<String>,
    pub active_target_branch: Option<String>,
    pub active_squash_message: Option<String>,
    pub active_merge_strategy: Option<MergeStrategy>,
    #[serde(default)]
    pub active_cherry_pick: Option<CherryPickRun>,
    /// The interactive-rebase sequence in flight, for conflict pauses and
    /// crash recovery.
    #[serde(default)]
    pub active_interactive: Option<InteractiveRun>,
    /// The per-commit outcome of the cherry-pick step that paused or finished.
    #[serde(default)]
    pub cherry_pick_progress: Option<Vec<CherryPickCommitState>>,
    /// The most recent completed cherry-pick step, kept until the plan ends.
    #[serde(default)]
    pub completed_cherry_pick: Option<CompletedCherryPick>,
    pub undo_records: Vec<StepUndoRecord>,
    #[serde(default, deserialize_with = "deserialize_message_option")]
    pub error_message: Option<Message>,
    #[serde(default)]
    pub error_detail: Option<String>,
    #[serde(default, deserialize_with = "deserialize_message_vec")]
    pub warnings: Vec<Message>,
    /// Index and pre-step fingerprint recorded before a step executes. They
    /// stay set on conflict/failure so rollback can detect an effect that was
    /// never captured in `undo_records` before a crash.
    #[serde(default)]
    pub pending_step_index: Option<usize>,
    #[serde(default)]
    pub pending_step_fingerprint: Option<RepoFingerprint>,
    /// Repository fingerprint immediately before this plan started. A full
    /// rollback is only successful when the repository is back here.
    #[serde(default)]
    pub initial_fingerprint: Option<RepoFingerprint>,
    /// Repository state immediately after the plan completed. Undoing a
    /// completed plan first checks this, so a newer commit or edit is never
    /// overwritten by a stale Undo button.
    #[serde(default)]
    pub completed_fingerprint: Option<RepoFingerprint>,
}

impl ExecutionJournal {
    pub fn file_path(journal_dir: &Path, common_dir: &Path) -> PathBuf {
        let mut hasher = DefaultHasher::new();
        common_dir.to_string_lossy().hash(&mut hasher);
        journal_dir.join(format!("journal-{:016x}.json", hasher.finish()))
    }

    pub fn save(&self, journal_dir: &Path) -> Result<(), std::io::Error> {
        std::fs::create_dir_all(journal_dir)?;
        let path = Self::file_path(journal_dir, &self.common_dir);
        let json = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        let mut temp = tempfile::Builder::new()
            .prefix(".journal-")
            .tempfile_in(journal_dir)?;
        temp.write_all(json.as_bytes())?;
        temp.as_file().sync_all()?;
        temp.persist(&path).map_err(|error| error.error)?;
        Ok(())
    }

    pub fn load(journal_dir: &Path, common_dir: &Path) -> Result<Option<Self>, std::io::Error> {
        let path = Self::file_path(journal_dir, common_dir);
        if !path.exists() {
            return Ok(None);
        }
        let raw = std::fs::read_to_string(path)?;
        let journal = serde_json::from_str(&raw).map_err(std::io::Error::other)?;
        Ok(Some(journal))
    }

    pub fn clear(journal_dir: &Path, common_dir: &Path) -> Result<(), std::io::Error> {
        let path = Self::file_path(journal_dir, common_dir);
        if path.exists() {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::TempDir;

    fn legacy_journal() -> ExecutionJournal {
        serde_json::from_value(json!({
            "sessionId": "legacy",
            "commonDir": "/repo",
            "state": "completed",
            "operations": [],
            "currentIndex": 0,
            "activeWorktree": null,
            "activePreHead": null,
            "activeTargetBranch": null,
            "activeSquashMessage": null,
            "activeMergeStrategy": null,
            "undoRecords": []
        }))
        .unwrap()
    }

    #[test]
    fn journal_save_is_atomic_round_trip_and_leaves_no_temp_files() {
        let tmp = TempDir::new().unwrap();
        let journal_dir = tmp.path().join("journals");
        let mut journal = legacy_journal();
        journal.save(&journal_dir).unwrap();
        journal.current_index = 1;
        journal.save(&journal_dir).unwrap();

        let loaded = ExecutionJournal::load(&journal_dir, Path::new("/repo"))
            .unwrap()
            .unwrap();
        assert_eq!(loaded.current_index, 1);
        assert_eq!(std::fs::read_dir(&journal_dir).unwrap().count(), 1);
    }

    #[test]
    fn old_journal_json_defaults_new_progress_fields() {
        let value = json!({
            "sessionId": "legacy",
            "commonDir": "/repo",
            "state": "completed",
            "operations": [],
            "currentIndex": 0,
            "activeWorktree": null,
            "activePreHead": null,
            "activeTargetBranch": null,
            "activeSquashMessage": null,
            "activeMergeStrategy": null,
            "undoRecords": [{
                "opId": "one",
                "worktreePath": "/repo",
                "kind": "branchCreate",
                "preHead": null,
                "targetBranch": null,
                "previousBranch": null,
                "createdBranch": "old-branch",
                "createdWorktree": null,
                "resetMode": null,
                "stashOid": null
            }]
        });
        let journal: ExecutionJournal = serde_json::from_value(value).unwrap();
        assert!(!journal.undo_records[0].done);
        assert_eq!(journal.pending_step_index, None);
        assert_eq!(journal.pending_step_fingerprint, None);
    }
}
