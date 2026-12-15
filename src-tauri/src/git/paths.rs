//! 前端传入的相对路径的唯一校验规则。

use super::adapter::GitError;
use std::path::{Component, Path, PathBuf};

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_absolute_and_parent_paths() {
        assert!(ensure_relative("/etc/passwd").is_err());
        assert!(ensure_relative("../outside").is_err());
        assert!(ensure_relative("a/../../outside").is_err());
        assert!(ensure_relative("src/App.tsx").is_ok());
        assert!(resolve_under(Path::new("/repo"), "src/App.tsx").is_ok());
    }
}
