//! 零拷贝模拟用的虚拟仓库状态与一次性 ODB。
//!
//! 状态迁移全部落在这个 module 的 method 上，engine 的每个 arm 只负责
//! 校验与文案；纯数据的迁移可以直接单测，不需要真实仓库或 TempDir。

use super::engine::StepStatus;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use tempfile::TempDir;

/// An ephemeral object directory that borrows the real repo's objects as an
/// alternate, so simulation writes never touch the real ODB.
pub struct EphemeralOdb {
    dir: TempDir,
    objects_dir: PathBuf,
    alternate_objects_dir: PathBuf,
}

impl EphemeralOdb {
    pub fn new(common_dir: &Path) -> Result<Self, crate::git::GitError> {
        let dir = TempDir::new()?;
        let objects_dir = dir.path().join("objects");
        std::fs::create_dir_all(&objects_dir)?;
        let alternate_objects_dir = common_dir.join("objects");
        Ok(Self {
            dir,
            objects_dir,
            alternate_objects_dir,
        })
    }

    pub fn envs(&self) -> [(&str, &str); 2] {
        [
            (
                "GIT_OBJECT_DIRECTORY",
                self.objects_dir.to_str().unwrap_or(""),
            ),
            (
                "GIT_ALTERNATE_OBJECT_DIRECTORIES",
                self.alternate_objects_dir.to_str().unwrap_or(""),
            ),
        ]
    }

    /// Path inside the scratch dir (e.g. a temporary index file).
    pub fn scratch_path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VirtualWorktree {
    pub path: PathBuf,
    pub branch: Option<String>,
    pub dirty_files: BTreeSet<String>,
}

/// The predicted repository state while walking a plan.
#[derive(Debug, Clone, Default)]
pub struct VirtualRepoState {
    refs: HashMap<String, String>,
    worktrees: HashMap<PathBuf, VirtualWorktree>,
    halted: bool,
    has_invalid: bool,
}

impl VirtualRepoState {
    pub fn new(
        refs: HashMap<String, String>,
        worktrees: HashMap<PathBuf, VirtualWorktree>,
    ) -> Self {
        Self {
            refs,
            worktrees,
            halted: false,
            has_invalid: false,
        }
    }

    pub fn head_of(&self, branch: &str) -> Option<&String> {
        self.refs.get(branch)
    }

    pub fn has_branch(&self, branch: &str) -> bool {
        self.refs.contains_key(branch)
    }

    pub fn set_head(&mut self, branch: &str, oid: String) {
        self.refs.insert(branch.to_string(), oid);
    }

    /// Rename a branch everywhere it lives: the ref key and every worktree
    /// that was on it, as `git branch -m` does.
    pub fn rename_branch(&mut self, from: &str, to: &str, oid: String) {
        if self.refs.remove(from).is_some() {
            self.refs.insert(to.to_string(), oid);
        }
        for wt in self.worktrees.values_mut() {
            if wt.branch.as_deref() == Some(from) {
                wt.branch = Some(to.to_string());
            }
        }
    }

    pub fn delete_branch(&mut self, branch: &str) {
        self.refs.remove(branch);
    }

    pub fn worktree(&self, key: &Path) -> Option<&VirtualWorktree> {
        self.worktrees.get(key)
    }

    pub fn has_worktree(&self, key: &Path) -> bool {
        self.worktrees.contains_key(key)
    }

    /// The worktree currently on `branch`, if any.
    pub fn worktree_on_branch(&self, branch: &str) -> Option<&VirtualWorktree> {
        self.worktrees
            .values()
            .find(|w| w.branch.as_deref() == Some(branch))
    }

    /// The worktree on `branch` when it is a *different* worktree than `key`.
    pub fn branch_checked_out_elsewhere(
        &self,
        key: &Path,
        branch: &str,
    ) -> Option<&VirtualWorktree> {
        self.worktrees
            .values()
            .find(|w| w.path != key && w.branch.as_deref() == Some(branch))
    }

    pub fn switch_branch(&mut self, key: &Path, branch: &str) {
        if let Some(wt) = self.worktrees.get_mut(key) {
            wt.branch = Some(branch.to_string());
        }
    }

    /// A detached checkout: the worktree no longer sits on any branch.
    pub fn switch_branch_detached(&mut self, key: &Path) {
        if let Some(wt) = self.worktrees.get_mut(key) {
            wt.branch = None;
        }
    }

    pub fn add_worktree(&mut self, path: PathBuf, branch: Option<String>) {
        self.worktrees.insert(
            path.clone(),
            VirtualWorktree {
                path,
                branch,
                dirty_files: BTreeSet::new(),
            },
        );
    }

    pub fn remove_worktree(&mut self, key: &Path) -> Option<VirtualWorktree> {
        self.worktrees.remove(key)
    }

    pub fn clear_dirty(&mut self, key: &Path, files: &[String]) {
        if let Some(wt) = self.worktrees.get_mut(key) {
            for f in files {
                wt.dirty_files.remove(f);
            }
        }
    }

    /// A `--no-commit` pick leaves its changes staged: from here on the
    /// worktree is dirty for every later step.
    pub fn mark_dirty(&mut self, key: &Path, files: impl IntoIterator<Item = String>) {
        if let Some(wt) = self.worktrees.get_mut(key) {
            wt.dirty_files.extend(files);
        }
    }

    /// Replace the dirty set wholesale, as a `reset` redefines what is
    /// uncommitted relative to the new head.
    pub fn set_dirty(&mut self, key: &Path, files: impl IntoIterator<Item = String>) {
        if let Some(wt) = self.worktrees.get_mut(key) {
            wt.dirty_files = files.into_iter().collect();
        }
    }

    /// A predicted conflict or an invalid step halts the rest of the plan.
    pub fn record_step_status(&mut self, status: StepStatus) {
        match status {
            StepStatus::ConflictPredicted => self.halted = true,
            StepStatus::Invalid => {
                self.halted = true;
                self.has_invalid = true;
            }
            _ => {}
        }
    }

    pub fn is_halted(&self) -> bool {
        self.halted
    }

    pub fn can_apply(&self) -> bool {
        !self.has_invalid
    }

    pub fn into_refs(self) -> HashMap<String, String> {
        self.refs
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn worktree(path: &str, branch: Option<&str>, dirty: &[&str]) -> VirtualWorktree {
        VirtualWorktree {
            path: PathBuf::from(path),
            branch: branch.map(str::to_string),
            dirty_files: dirty.iter().map(|s| s.to_string()).collect(),
        }
    }

    fn state() -> VirtualRepoState {
        let mut refs = HashMap::new();
        refs.insert("main".to_string(), "aaa".to_string());
        refs.insert("feat".to_string(), "bbb".to_string());
        let mut worktrees = HashMap::new();
        worktrees.insert(
            PathBuf::from("/repo"),
            worktree("/repo", Some("main"), &["src/a.ts", "src/b.ts"]),
        );
        worktrees.insert(
            PathBuf::from("/repo-wt"),
            worktree("/repo-wt", Some("feat"), &[]),
        );
        VirtualRepoState::new(refs, worktrees)
    }

    #[test]
    fn commit_moves_branch_head_and_clears_only_committed_files() {
        let mut s = state();
        s.set_head("main", "ccc".into());
        s.clear_dirty(Path::new("/repo"), &["src/a.ts".to_string()]);
        assert_eq!(s.head_of("main").map(String::as_str), Some("ccc"));
        assert_eq!(s.worktree(Path::new("/repo")).unwrap().dirty_files.len(), 1);
    }

    #[test]
    fn branch_switch_is_rejected_when_another_worktree_holds_the_branch() {
        let s = state();
        assert!(s
            .branch_checked_out_elsewhere(Path::new("/repo"), "feat")
            .is_some());
        assert!(s
            .branch_checked_out_elsewhere(Path::new("/repo-wt"), "feat")
            .is_none());
        assert!(s.worktree_on_branch("feat").is_some());
    }

    #[test]
    fn conflict_halts_plan_but_keeps_it_applicable() {
        let mut s = state();
        s.record_step_status(StepStatus::ConflictPredicted);
        assert!(s.is_halted());
        assert!(s.can_apply());
    }

    #[test]
    fn invalid_step_halts_plan_and_blocks_apply() {
        let mut s = state();
        s.record_step_status(StepStatus::Invalid);
        assert!(s.is_halted());
        assert!(!s.can_apply());
    }

    #[test]
    fn ready_step_does_not_halt_or_block() {
        let mut s = state();
        s.record_step_status(StepStatus::Ready);
        assert!(!s.is_halted());
        assert!(s.can_apply());
    }
}
