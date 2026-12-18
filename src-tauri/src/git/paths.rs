//! 前端传入的相对路径的唯一校验规则。

use super::adapter::GitError;
use std::path::{Component, Path, PathBuf};
use std::io::Write;

/// Rejects absolute paths and any `..` / root / prefix component.
/// Every module that turns a frontend path into a filesystem path goes through here.
pub fn ensure_relative(file_path: &str) -> Result<(), GitError> {
    let rel = Path::new(file_path);
    if rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(GitError::ParseError(format!(
            "invalid file path: {}",
            file_path
        )));
    }
    Ok(())
}

/// Validates `rel` and joins it under `root`.
pub fn resolve_under(root: &Path, rel: &str) -> Result<PathBuf, GitError> {
    ensure_relative(rel)?;
    Ok(root.join(rel))
}

/// Resolve a repo-relative path while refusing to travel through a symlinked
/// directory below `root`. The root itself is trusted (it may be a temp path
/// such as `/var/...` on macOS), but no component inside it may redirect I/O.
fn resolve_without_symlinked_parents(root: &Path, rel: &str) -> Result<PathBuf, GitError> {
    ensure_relative(rel)?;
    let rel_path = Path::new(rel);
    let parts: Vec<_> = rel_path.components().collect();
    let mut current = root.to_path_buf();
    for (index, part) in parts.iter().enumerate() {
        current.push(part.as_os_str());
        if index + 1 == parts.len() {
            break;
        }
        match std::fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(GitError::ParseError(format!(
                    "refusing to follow symlinked path component: {}",
                    current.display()
                )));
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(root.join(rel_path))
}

/// Read a worktree entry without following a final symlink. Git stores a
/// symlink as a blob containing its target path, so that text is the working
/// representation exposed to the conflict resolver.
pub fn read_worktree_entry_no_follow(
    root: &Path,
    rel: &str,
) -> Result<Option<String>, GitError> {
    let path = resolve_without_symlinked_parents(root, rel)?;
    match std::fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_symlink() => {
            let target = std::fs::read_link(&path)?;
            Ok(Some(target.to_string_lossy().into_owned()))
        }
        Ok(meta) if meta.file_type().is_file() => {
            Ok(Some(std::fs::read_to_string(&path)?))
        }
        Ok(_) => Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// Replace a worktree entry with regular-file content without following a
/// final symlink. Writing a sibling temp file and persisting it atomically
/// replaces the symlink itself; the link target is never opened.
pub fn write_worktree_entry_no_follow(
    root: &Path,
    rel: &str,
    content: &str,
) -> Result<(), GitError> {
    let path = resolve_without_symlinked_parents(root, rel)?;
    let parent = path.parent().ok_or_else(|| {
        GitError::ParseError(format!("worktree path has no parent: {rel}"))
    })?;
    std::fs::create_dir_all(parent)?;
    // Check again after creating missing parents: a pre-existing symlink is
    // rejected above, and this catches a link introduced while directories
    // were being created.
    let path = resolve_without_symlinked_parents(root, rel)?;
    let existing_permissions = match std::fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_file() => Some(meta.permissions()),
        Ok(meta) if meta.file_type().is_symlink() => None,
        Ok(_) => {
            return Err(GitError::ParseError(format!(
                "refusing to replace non-file worktree entry: {rel}"
            )));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let mut temp = tempfile::Builder::new()
        .prefix(".justgit-resolve-")
        .tempfile_in(parent)?;
    temp.write_all(content.as_bytes())?;
    temp.as_file().sync_all()?;
    if let Some(permissions) = existing_permissions {
        temp.as_file().set_permissions(permissions)?;
    }
    temp.persist(&path).map_err(|error| error.error)?;
    Ok(())
}

/// Remove a worktree file (or a final symlink) without traversing a symlinked
/// parent directory. Missing entries are already in the desired state.
pub fn remove_worktree_entry_no_follow(root: &Path, rel: &str) -> Result<(), GitError> {
    let path = resolve_without_symlinked_parents(root, rel)?;
    match std::fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_file() || meta.file_type().is_symlink() => {
            std::fs::remove_file(path)?;
            Ok(())
        }
        Ok(_) => Err(GitError::ParseError(format!(
            "refusing to remove non-file worktree entry: {rel}"
        ))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn rejects_absolute_and_parent_paths() {
        assert!(ensure_relative("/etc/passwd").is_err());
        assert!(ensure_relative("../outside").is_err());
        assert!(ensure_relative("a/../../outside").is_err());
        assert!(ensure_relative("src/App.tsx").is_ok());
        assert!(resolve_under(Path::new("/repo"), "src/App.tsx").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn worktree_entry_helpers_reject_symlinked_parents() {
        use std::os::unix::fs::symlink;

        let tmp = TempDir::new().unwrap();
        let root = tmp.path().join("repo");
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let target = outside.join("secret.txt");
        std::fs::write(&target, "outside\n").unwrap();
        symlink(&outside, root.join("linked")).unwrap();

        assert!(read_worktree_entry_no_follow(&root, "linked/secret.txt").is_err());
        assert!(write_worktree_entry_no_follow(&root, "linked/secret.txt", "evil\n").is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "outside\n");
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn worktree_entry_helpers_read_link_text_and_replace_link_not_target() {
        use std::os::unix::fs::symlink;

        let tmp = TempDir::new().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let target = tmp.path().join("target.txt");
        std::fs::write(&target, "outside\n").unwrap();
        symlink(&target, root.join("leak")).unwrap();

        let target_text = target.to_string_lossy().to_string();
        assert_eq!(
            read_worktree_entry_no_follow(&root, "leak").unwrap(),
            Some(target_text)
        );
        write_worktree_entry_no_follow(&root, "leak", "resolved\n").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "outside\n");
        assert!(!std::fs::symlink_metadata(root.join("leak"))
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(
            std::fs::read_to_string(root.join("leak")).unwrap(),
            "resolved\n"
        );
    }
}
