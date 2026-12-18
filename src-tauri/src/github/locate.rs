use std::path::{Path, PathBuf};

fn is_executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(p)
            .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        p.is_file()
    }
}

pub fn parse_which_output(stdout: &str) -> Option<PathBuf> {
    stdout
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(PathBuf::from)
}

pub fn first_executable(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| is_executable(p)).cloned()
}

/// Resolve `gh` from the PATH directories, then the login-shell `command -v gh`
/// output, then well-known install candidates (Homebrew / usr local / ~/.local).
pub fn pick_gh(
    path_dirs: &[PathBuf],
    which_output: Option<&str>,
    candidates: &[PathBuf],
) -> Option<PathBuf> {
    let on_path: Vec<PathBuf> = path_dirs.iter().map(|dir| dir.join("gh")).collect();
    if let Some(found) = first_executable(&on_path) {
        return Some(found);
    }
    if let Some(line) = which_output {
        if let Some(found) = parse_which_output(line) {
            return Some(found);
        }
    }
    first_executable(candidates)
}

pub fn default_candidates() -> Vec<PathBuf> {
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin/gh"),
        PathBuf::from("/usr/local/bin/gh"),
    ];
    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(home).join(".local/bin/gh"));
    }
    candidates
}

pub fn locate_gh() -> Option<PathBuf> {
    let path_dirs: Vec<PathBuf> = std::env::var("PATH")
        .unwrap_or_default()
        .split(':')
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .collect();
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
    let which_output = std::process::Command::new(shell)
        .args(["-lc", "command -v gh"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).to_string());
    pick_gh(&path_dirs, which_output.as_deref(), &default_candidates())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_which_output_takes_first_line() {
        assert_eq!(
            parse_which_output("/opt/homebrew/bin/gh\n"),
            Some(PathBuf::from("/opt/homebrew/bin/gh"))
        );
        assert_eq!(parse_which_output("\n"), None);
    }

    #[test]
    fn first_executable_returns_first_existing_candidate() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("nope").join("gh");
        let exe = dir.path().join("gh");
        std::fs::write(&exe, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(first_executable(&[missing.clone(), exe.clone()]), Some(exe));
        assert_eq!(first_executable(&[missing]), None);
    }

    #[test]
    fn pick_gh_falls_back_to_candidates_when_path_and_shell_miss() {
        let dir = tempfile::tempdir().unwrap();
        let bin_dir = dir.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let exe = bin_dir.join("gh");
        std::fs::write(&exe, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        // PATH 里没有 gh、登录 shell 也没输出 → 走候选路径（模拟打包应用从 Finder 启动）
        assert_eq!(
            pick_gh(
                &[dir.path().join("empty")],
                None,
                &[dir.path().join("nope"), exe.clone()]
            ),
            Some(exe)
        );
        // 登录 shell 输出优先于候选路径
        assert_eq!(
            pick_gh(
                &[],
                Some("/somewhere/else/gh\n"),
                &[dir.path().join("nope")]
            ),
            Some(PathBuf::from("/somewhere/else/gh"))
        );
        // 都没有 → None
        assert_eq!(pick_gh(&[], None, &[dir.path().join("nope")]), None);
    }

    #[test]
    fn default_candidates_include_homebrew_and_usr_local() {
        let candidates = default_candidates();
        assert!(candidates.contains(&PathBuf::from("/opt/homebrew/bin/gh")));
        assert!(candidates.contains(&PathBuf::from("/usr/local/bin/gh")));
    }
}
