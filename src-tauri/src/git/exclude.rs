//! 仓库配置：把新建 worktree 的父目录写进 `.git/info/exclude`。

use super::adapter::{GitAdapter, GitError};
use std::path::{Path, PathBuf};

pub fn ensure_worktree_excluded(
    adapter: &GitAdapter,
    repo_path: &Path,
    new_path: &Path,
) -> Result<(), GitError> {
    let worktrees = adapter.list_worktrees(repo_path)?;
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
    let exclude_path = adapter
        .get_common_dir(repo_path)?
        .join("info")
        .join("exclude");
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

/// Append one ignore pattern to `.gitignore` in the worktree, or to
/// `.git/info/exclude` for a local-only entry. Deduplicates: an existing
/// identical line is left alone and the call is a no-op.
pub fn append_ignore_entry(
    adapter: &GitAdapter,
    repo_path: &Path,
    pattern: &str,
    local_only: bool,
) -> Result<PathBuf, GitError> {
    let target = if local_only {
        adapter
            .get_common_dir(repo_path)?
            .join("info")
            .join("exclude")
    } else {
        let worktrees = adapter.list_worktrees(repo_path)?;
        worktrees
            .into_iter()
            .find(|w| w.is_main)
            .map(|w| w.path)
            .unwrap_or_else(|| repo_path.to_path_buf())
            .join(".gitignore")
    };
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let existing = std::fs::read_to_string(&target).unwrap_or_default();
    if existing.lines().any(|line| line.trim() == pattern) {
        return Ok(target);
    }
    let mut content = existing;
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    content.push_str(pattern);
    content.push('\n');
    std::fs::write(&target, content)?;
    Ok(target)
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
