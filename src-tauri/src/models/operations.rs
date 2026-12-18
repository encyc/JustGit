use crate::i18n::Message;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitOperation {
    pub id: String,
    pub worktree_path: PathBuf,
    pub kind: OperationKind,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OperationKind {
    Commit {
        files: Vec<String>,
        message: String,
        #[serde(default)]
        amend: bool,
        /// Commit with no changes at all (`--allow-empty`).
        #[serde(default)]
        allow_empty: bool,
        /// Create a GPG/SSH-signed commit (`-S`).
        #[serde(default)]
        sign: bool,
    },
    BranchCreate {
        name: String,
        start_point: String,
    },
    BranchSwitch {
        branch: String,
    },
    /// Rename a local branch in place (`git branch -m`).
    BranchRename {
        from: String,
        to: String,
    },
    BranchDelete {
        branch: String,
        force: bool,
    },
    /// Delete a branch on a remote (`git push <remote> --delete <branch>`).
    /// There is no generic undo: the remote ref is gone until someone pushes
    /// it back.
    RemoteBranchDelete {
        remote: String,
        branch: String,
    },
    Merge {
        source_branch: String,
        target_branch: String,
        strategy: MergeStrategy,
        squash_message: Option<String>,
    },
    WorktreeAdd {
        path: PathBuf,
        branch: String,
        create_branch: bool,
        start_point: Option<String>,
    },
    WorktreeRemove {
        path: PathBuf,
        force: bool,
    },
    /// `remote: null` fetches every configured remote (`--all`). `tags` adds
    /// `--tags`, which also fetches tags the refspec would not bring in.
    Fetch {
        #[serde(default)]
        remote: Option<String>,
        prune: bool,
        #[serde(default)]
        tags: bool,
    },
    /// `mode` picks the integration strategy: merge, fast-forward-only
    /// (a diverged pull fails), or rebase. Old journals without the field
    /// pull with the default merge strategy.
    Pull {
        remote: String,
        #[serde(default)]
        mode: PullMode,
    },
    /// Create a tag on `target` (a bare object id): lightweight without a
    /// message, annotated with one.
    TagCreate {
        name: String,
        target: String,
        #[serde(default)]
        message: Option<String>,
    },
    /// Delete a local tag.
    TagDelete {
        name: String,
    },
    /// Publish one tag to a remote.
    TagPush {
        remote: String,
        tag: String,
    },
    Push {
        remote: String,
        branch: String,
        set_upstream: bool,
    },
    StashPush {
        message: Option<String>,
        include_untracked: bool,
        #[serde(default)]
        files: Vec<String>,
    },
    Stage {
        files: Vec<String>,
    },
    Unstage {
        files: Vec<String>,
    },
    Discard {
        files: Vec<String>,
    },
    StashApply {
        index: u32,
    },
    StashPop {
        index: u32,
    },
    StashDrop {
        index: u32,
    },
    /// Copy `commits` onto `target_branch` as new commits. They arrive in
    /// application order (oldest first). `mainline_parent` is `-m <n>` and is
    /// required when a picked commit is a merge; `message` amends the single
    /// picked commit; `keep_empty` keeps picks that come out empty instead of
    /// skipping them.
    CherryPick {
        #[serde(default)]
        commits: Vec<String>,
        target_branch: String,
        #[serde(default)]
        mainline_parent: Option<u32>,
        #[serde(default)]
        no_commit: bool,
        #[serde(default)]
        message: Option<String>,
        #[serde(default)]
        keep_empty: bool,
    },
    /// Apply the inverse of `commits` onto the current branch, each as its own
    /// revert commit. They arrive in application order, newest first: later
    /// commits must be undone before earlier ones.
    Revert {
        #[serde(default)]
        commits: Vec<String>,
    },
    /// Move the checked-out branch pointer to `target` (a bare object id).
    /// `hard` additionally requires a clean worktree, so the rollback can
    /// promise to restore exactly what was there.
    Reset {
        target: String,
        mode: ResetMode,
    },
    /// Replay the current branch's own commits onto `upstream`. Merge commits
    /// in between are dropped, as plain `git rebase` does.
    Rebase {
        upstream: String,
    },
    /// An interactive rebase of `steps` (in application order, oldest first)
    /// onto `upstream`. Execution replays each kept commit with cherry-pick
    /// and folds squash/fixup/reword in with `commit --amend`, so conflicts
    /// pause in the same resolver a cherry-pick uses. A `reword` or `squash`
    /// step carries its final message.
    RebaseInteractive {
        upstream: String,
        #[serde(default)]
        steps: Vec<RebaseStep>,
    },
    /// Point a local branch at an upstream ref (`git branch -u <upstream>
    /// <branch>`), or detach it from tracking with `upstream: null`
    /// (`git branch --unset-upstream <branch>`).
    SetUpstream {
        branch: String,
        upstream: Option<String>,
    },
    /// Drop stale worktree metadata (`git worktree prune`): entries whose
    /// directories are already gone. Nothing a user can reach is deleted.
    WorktreePrune,
    /// Create a branch at the stash's base commit and apply the stash there
    /// (`git stash branch <name> stash@{n}`), which drops the stash entry on
    /// success. The rollback re-stores the stash, so nothing is lost.
    StashBranch {
        name: String,
        index: u32,
    },
    /// Remove every stash (`git stash clear`). Destructive: there is no
    /// generic undo of the removed stash commits.
    StashClear,
    /// Set one local config key (`git config <key> <value>`), or remove it
    /// with `value: null` (`git config --unset <key>`).
    ConfigSet {
        key: String,
        value: Option<String>,
    },
    /// Register a new remote with its fetch URL. The rollback removes it.
    RemoteAdd {
        name: String,
        url: String,
    },
    /// Point an existing remote at a new URL. The rollback restores the old
    /// URL.
    RemoteSetUrl {
        name: String,
        url: String,
    },
    /// Rename a remote locally. The rollback renames it back.
    RemoteRename {
        from: String,
        to: String,
    },
    /// Delete a remote and its remote-tracking refs. There is no generic
    /// undo: re-adding the URL does not bring the fetched refs back until a
    /// fetch runs.
    RemoteDelete {
        name: String,
    },
    /// Check out one commit as detached HEAD
    /// (`git switch --detach <hash>`). The rollback returns to the branch —
    /// or to the previous detached HEAD when there was no branch.
    CheckoutCommit {
        hash: String,
    },
    /// Apply mail-formatted patch files with `git am -3`. Conflicts pause in
    /// the resolver; the rollback resets to the pre-step HEAD.
    PatchApply {
        files: Vec<PathBuf>,
    },
    /// Lock or unlock a worktree against pruning and moves.
    /// A successful step implies the worktree was in the opposite state, so
    /// the rollback runs the other command.
    WorktreeLock {
        path: PathBuf,
        locked: bool,
    },
    /// Move a worktree directory (`git worktree move`). The rollback moves it
    /// back.
    WorktreeMove {
        from: PathBuf,
        to: PathBuf,
    },
}

/// One line of an interactive rebase todo, in application order.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "action", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RebaseStep {
    /// Replay the commit as-is.
    Pick { hash: String },
    /// Replay and fold the result into the previous kept commit, appending
    /// `message` as the combined commit message.
    Squash { hash: String, message: String },
    /// Replay and fold into the previous kept commit, keeping its message.
    Fixup { hash: String },
    /// Replay with `message` replacing the commit message.
    Reword { hash: String, message: String },
    /// Leave the commit out of the replay.
    Drop { hash: String },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

impl OperationKind {
    /// The operation family used by the executor and simulator dispatchers.
    pub fn domain(&self) -> OperationDomain {
        use OperationDomain::*;
        match self {
            OperationKind::Commit { .. } => Commit,
            OperationKind::BranchCreate { .. }
            | OperationKind::BranchSwitch { .. }
            | OperationKind::BranchRename { .. }
            | OperationKind::BranchDelete { .. }
            | OperationKind::RemoteBranchDelete { .. }
            | OperationKind::TagCreate { .. }
            | OperationKind::TagDelete { .. }
            | OperationKind::TagPush { .. }
            | OperationKind::SetUpstream { .. }
            | OperationKind::CheckoutCommit { .. } => BranchAndTag,
            OperationKind::Merge { .. }
            | OperationKind::CherryPick { .. }
            | OperationKind::Revert { .. }
            | OperationKind::Reset { .. }
            | OperationKind::Rebase { .. }
            | OperationKind::RebaseInteractive { .. }
            | OperationKind::PatchApply { .. } => History,
            OperationKind::Fetch { .. } | OperationKind::Pull { .. } | OperationKind::Push { .. } => {
                Sync
            }
            OperationKind::StashPush { .. }
            | OperationKind::Stage { .. }
            | OperationKind::Unstage { .. }
            | OperationKind::Discard { .. }
            | OperationKind::StashApply { .. }
            | OperationKind::StashPop { .. }
            | OperationKind::StashDrop { .. }
            | OperationKind::StashBranch { .. }
            | OperationKind::StashClear => WorktreeFiles,
            OperationKind::WorktreeAdd { .. }
            | OperationKind::WorktreeRemove { .. }
            | OperationKind::WorktreePrune
            | OperationKind::WorktreeLock { .. }
            | OperationKind::WorktreeMove { .. } => Worktree,
            OperationKind::ConfigSet { .. }
            | OperationKind::RemoteAdd { .. }
            | OperationKind::RemoteSetUrl { .. }
            | OperationKind::RemoteRename { .. }
            | OperationKind::RemoteDelete { .. } => ConfigAndRemote,
        }
    }

    /// Test and UI helper: a plain pick step.
    pub fn rebase_pick(hash: String) -> RebaseStep {
        RebaseStep::Pick { hash }
    }

    /// Test and UI helper: a dropped step.
    pub fn rebase_drop(hash: String) -> RebaseStep {
        RebaseStep::Drop { hash }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OperationDomain {
    Commit,
    BranchAndTag,
    History,
    Sync,
    WorktreeFiles,
    Worktree,
    ConfigAndRemote,
}

impl ResetMode {
    /// The `git reset` flag for this mode.
    pub fn flag(&self) -> &'static str {
        match self {
            ResetMode::Soft => "--soft",
            ResetMode::Mixed => "--mixed",
            ResetMode::Hard => "--hard",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PullMode {
    Merge,
    FfOnly,
    Rebase,
}

impl Default for PullMode {
    fn default() -> Self {
        PullMode::Merge
    }
}

impl PullMode {
    /// Lowercase word for titles and logs.
    pub fn text(&self) -> &'static str {
        match self {
            PullMode::Merge => "merge",
            PullMode::FfOnly => "ff-only",
            PullMode::Rebase => "rebase",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MergeStrategy {
    FfOnly,
    NoFf,
    Squash,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Reversibility {
    Safe,
    RecoverableViaReflog,
    Destructive,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FlagExplanation {
    pub flag: String,
    pub meaning: Message,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliCommandSpec {
    pub program: String,
    pub args: Vec<String>,
    pub display: String,
    pub summary: Message,
    pub flags: Vec<FlagExplanation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OperationExplanation {
    pub title: Message,
    pub consequence: Message,
    pub reversibility: Reversibility,
    pub commands: Vec<CliCommandSpec>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operation_kind_deserializes_from_frontend_camel_case_json() {
        let branch_json = r#"{"id":"1","worktreePath":"/repo","kind":{"type":"branchCreate","name":"feat/x","startPoint":"main"}}"#;
        let op1: GitOperation = serde_json::from_str(branch_json).unwrap();
        assert!(matches!(op1.kind, OperationKind::BranchCreate { .. }));

        let merge_json = r#"{"id":"2","worktreePath":"/repo","kind":{"type":"merge","sourceBranch":"feat/a","targetBranch":"main","strategy":"squash","squashMessage":"msg"}}"#;
        let op2: GitOperation = serde_json::from_str(merge_json).unwrap();
        assert!(matches!(op2.kind, OperationKind::Merge { .. }));

        let wt_json = r#"{"id":"3","worktreePath":"/repo","kind":{"type":"worktreeAdd","path":"/repo-wt","branch":"feat/b","createBranch":true,"startPoint":"HEAD"}}"#;
        let op3: GitOperation = serde_json::from_str(wt_json).unwrap();
        assert!(matches!(op3.kind, OperationKind::WorktreeAdd { .. }));
    }
}
