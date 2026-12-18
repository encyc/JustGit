use std::path::Path;

use super::types::PrPrefill;

pub fn prefill_title(branch: &str, headlines: &[String]) -> String {
    if headlines.len() == 1 {
        headlines[0].clone()
    } else {
        branch.to_string()
    }
}

pub fn compose_body(template: Option<&str>, headlines: &[String]) -> String {
    let block = headlines
        .iter()
        .map(|headline| format!("- {headline}"))
        .collect::<Vec<_>>()
        .join("\n");
    match template {
        Some(text) if !block.is_empty() => format!("{}\n\n{}", text.trim_end(), block),
        Some(text) => text.trim_end().to_string(),
        None => block,
    }
}

pub fn find_pr_template(worktree: &Path) -> Option<String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    for dir in [worktree.join(".github"), worktree.to_path_buf()] {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                if entry
                    .file_name()
                    .to_string_lossy()
                    .eq_ignore_ascii_case("pull_request_template.md")
                {
                    candidates.push(entry.path());
                }
            }
        }
    }
    candidates.push(worktree.join("docs/pull_request_template.md"));
    candidates
        .into_iter()
        .find_map(|path| std::fs::read_to_string(path).ok())
}

/// Normalize remote branch names into unique options plus whether `branch` is pushed.
pub fn prefill_repo_state(remote_branches: &[String], branch: &str) -> (bool, Vec<String>) {
    let mut options: Vec<String> = remote_branches
        .iter()
        .filter(|name| !name.is_empty() && *name != "HEAD")
        .cloned()
        .collect();
    options.sort();
    options.dedup();
    let head_pushed = remote_branches
        .iter()
        .any(|name| name == branch || name.rsplit('/').next() == Some(branch));
    (head_pushed, options)
}

pub fn pick_default_base(options: &[String]) -> String {
    let short = |name: &str| -> String { name.rsplit('/').next().unwrap_or(name).to_string() };
    if options.iter().any(|name| short(name) == "main") {
        return "main".to_string();
    }
    if options.iter().any(|name| short(name) == "master") {
        return "master".to_string();
    }
    options
        .first()
        .map(|name| short(name))
        .unwrap_or_else(|| "main".to_string())
}

pub fn build_prefill(
    branch: &str,
    remote_branches: &[String],
    headlines: &[String],
    template: Option<&str>,
) -> PrPrefill {
    let (head_pushed, base_options) = prefill_repo_state(remote_branches, branch);
    let base = pick_default_base(&base_options);
    PrPrefill {
        title: prefill_title(branch, headlines),
        body: compose_body(template, headlines),
        base,
        base_options,
        head_pushed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefill_reports_head_not_pushed() {
        let (pushed, options) =
            prefill_repo_state(&["main".to_string(), "develop".to_string()], "feat/x");
        assert!(!pushed);
        assert_eq!(options, vec!["develop".to_string(), "main".to_string()]);
        let (pushed, _) = prefill_repo_state(&["main".to_string(), "feat/x".to_string()], "feat/x");
        assert!(pushed);
    }

    #[test]
    fn pick_default_base_prefers_main_then_master() {
        assert_eq!(
            pick_default_base(&["main".to_string(), "dev".to_string()]),
            "main"
        );
        assert_eq!(
            pick_default_base(&["origin/main".to_string(), "origin/dev".to_string()]),
            "main"
        );
        assert_eq!(
            pick_default_base(&["master".to_string(), "dev".to_string()]),
            "master"
        );
        assert_eq!(pick_default_base(&["dev".to_string()]), "dev");
        assert_eq!(pick_default_base(&[]), "main");
    }

    #[test]
    fn composes_title_and_body_from_headlines_and_template() {
        assert_eq!(
            prefill_title("feat/x", &["Add login".to_string()]),
            "Add login"
        );
        assert_eq!(prefill_title("feat/x", &["a".into(), "b".into()]), "feat/x");
        assert_eq!(
            compose_body(Some("Template"), &["a".into(), "b".into()]),
            "Template\n\n- a\n- b"
        );
        assert_eq!(compose_body(None, &[]), "");
    }
}
