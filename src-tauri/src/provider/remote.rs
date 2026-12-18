use serde::Serialize;

use super::types::{ProviderKind, RepoRef};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUrl {
    pub host: String,
    pub owner: String,
    pub name: String,
}

/// Split `owner/name` (or `group/subgroup/name`) into owner path and repo name.
/// The final segment is always the repository name; everything before it is the owner.
fn split_owner_name(path: &str) -> Option<(String, String)> {
    let cleaned = path.trim_matches('/');
    let cleaned = cleaned.strip_suffix(".git").unwrap_or(cleaned);
    let parts: Vec<&str> = cleaned.split('/').filter(|part| !part.is_empty()).collect();
    let (name, owner_parts) = parts.split_last()?;
    if owner_parts.is_empty() || name.is_empty() {
        return None;
    }
    Some((owner_parts.join("/"), (*name).to_string()))
}

/// Parse `https://`, `ssh://` and scp-style (`git@host:owner/name`) remote URLs.
pub fn parse_remote_url(url: &str) -> Option<RemoteUrl> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('/') || url.starts_with('.') {
        return None;
    }
    let (host, path) = if let Some(without_scheme) = url.split("://").nth(1) {
        let (authority, path) = without_scheme.split_once('/')?;
        let host = authority.rsplit('@').next()?.split(':').next()?.to_string();
        (host, path.to_string())
    } else {
        // scp-like: git@host:owner/name(.git)
        let (left, path) = url.split_once(':')?;
        let host = left.rsplit('@').next()?.to_string();
        (host, path.to_string())
    };
    if host.is_empty() || !host.contains('.') {
        return None;
    }
    let (owner, name) = split_owner_name(&path)?;
    Some(RemoteUrl { host, owner, name })
}

/// Parse `git remote -v` output into `(remote, url)` pairs, one per remote.
pub fn parse_remote_v(stdout: &str) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = Vec::new();
    for line in stdout.lines() {
        let mut fields = line.split_whitespace();
        let (Some(name), Some(url)) = (fields.next(), fields.next()) else {
            continue;
        };
        if pairs.iter().any(|(existing, _)| existing == name) {
            continue;
        }
        pairs.push((name.to_string(), url.to_string()));
    }
    pairs
}

/// Decide which provider serves `host`.
///
/// - `github.com` or hosts with a `gh` login always map to GitHub.
/// - `gitee.com` maps to Gitee.
/// - `gitlab.com` and GitLab-looking hosts (`gitlab.*`, `*.gitlab.*`) map to GitLab.
/// - Hosts with a stored token for Gitee/GitLab map to that provider (self-hosted).
pub fn detect_provider(
    host: &str,
    gh_hosts: &[String],
    credential_hosts: &[(ProviderKind, String)],
) -> Option<ProviderKind> {
    let host_lower = host.to_ascii_lowercase();
    if host_lower == "github.com" || gh_hosts.iter().any(|h| h.eq_ignore_ascii_case(host)) {
        return Some(ProviderKind::Github);
    }
    if host_lower == "gitee.com" {
        return Some(ProviderKind::Gitee);
    }
    if host_lower == "gitlab.com"
        || host_lower.starts_with("gitlab.")
        || host_lower.contains(".gitlab.")
    {
        return Some(ProviderKind::Gitlab);
    }
    credential_hosts
        .iter()
        .find(|(kind, h)| *kind != ProviderKind::Github && h.eq_ignore_ascii_case(host))
        .map(|(kind, _)| *kind)
}

fn to_repo_ref(provider: ProviderKind, parsed: RemoteUrl) -> RepoRef {
    RepoRef {
        provider,
        host: parsed.host,
        owner: parsed.owner,
        name: parsed.name,
    }
}

/// Pick the repo remote: `origin` when its provider can be detected, otherwise the
/// first remote whose host maps to a known provider.
pub fn choose_repo_remote(
    remotes: &[(String, String)],
    gh_hosts: &[String],
    credential_hosts: &[(ProviderKind, String)],
) -> Option<RepoRef> {
    let resolvable = |url: &str| -> Option<RepoRef> {
        let parsed = parse_remote_url(url)?;
        let provider = detect_provider(&parsed.host, gh_hosts, credential_hosts)?;
        Some(to_repo_ref(provider, parsed))
    };
    if let Some((_, url)) = remotes.iter().find(|(name, _)| name == "origin") {
        if let Some(repo) = resolvable(url) {
            return Some(repo);
        }
    }
    remotes.iter().filter_map(|(_, url)| resolvable(url)).next()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remote(host: &str, owner: &str, name: &str) -> RemoteUrl {
        RemoteUrl {
            host: host.into(),
            owner: owner.into(),
            name: name.into(),
        }
    }

    fn repo(provider: ProviderKind, host: &str, owner: &str, name: &str) -> RepoRef {
        RepoRef {
            provider,
            host: host.into(),
            owner: owner.into(),
            name: name.into(),
        }
    }

    #[test]
    fn parses_https_ssh_scp_and_nested_groups() {
        for url in [
            "https://github.com/encyc/JustGit.git",
            "git@github.com:encyc/JustGit.git",
            "ssh://git@github.com/encyc/JustGit.git",
            "https://github.com/encyc/JustGit",
            "https://github.com/encyc/JustGit/",
        ] {
            assert_eq!(
                parse_remote_url(url),
                Some(remote("github.com", "encyc", "JustGit")),
                "{url}"
            );
        }
        assert_eq!(
            parse_remote_url("https://gitlab.com/group/sub/repo.git"),
            Some(remote("gitlab.com", "group/sub", "repo"))
        );
        assert_eq!(
            parse_remote_url("git@gitee.com:someone/proj.git"),
            Some(remote("gitee.com", "someone", "proj"))
        );
        assert_eq!(parse_remote_url("/local/path/repo"), None);
        assert_eq!(parse_remote_url("https://github.com/only-owner"), None);
    }

    #[test]
    fn parse_remote_v_reads_name_and_url_once_per_remote() {
        let out = "origin\thttps://github.com/o/r.git (fetch)\norigin\thttps://github.com/o/r.git (push)\nupstream\tgit@github.com:u/r.git (fetch)\n";
        assert_eq!(
            parse_remote_v(out),
            vec![
                (
                    "origin".to_string(),
                    "https://github.com/o/r.git".to_string()
                ),
                ("upstream".to_string(), "git@github.com:u/r.git".to_string()),
            ]
        );
    }

    #[test]
    fn detect_provider_maps_well_known_hosts() {
        assert_eq!(
            detect_provider("github.com", &[], &[]),
            Some(ProviderKind::Github)
        );
        assert_eq!(
            detect_provider("github.acme.com", &["github.acme.com".into()], &[]),
            Some(ProviderKind::Github)
        );
        assert_eq!(
            detect_provider("gitee.com", &[], &[]),
            Some(ProviderKind::Gitee)
        );
        assert_eq!(
            detect_provider("gitlab.com", &[], &[]),
            Some(ProviderKind::Gitlab)
        );
        assert_eq!(
            detect_provider("gitlab.example.com", &[], &[]),
            Some(ProviderKind::Gitlab)
        );
        assert_eq!(detect_provider("code.example.com", &[], &[]), None);
        assert_eq!(
            detect_provider(
                "code.example.com",
                &[],
                &[(ProviderKind::Gitlab, "code.example.com".into())]
            ),
            Some(ProviderKind::Gitlab)
        );
        assert_eq!(
            detect_provider(
                "gitee.example.com",
                &[],
                &[(ProviderKind::Gitee, "gitee.example.com".into())]
            ),
            Some(ProviderKind::Gitee)
        );
    }

    #[test]
    fn choose_prefers_origin_then_any_supported_remote() {
        let remotes = vec![
            (
                "upstream".to_string(),
                "https://gitlab.com/u/r.git".to_string(),
            ),
            (
                "origin".to_string(),
                "https://gitee.com/o/r.git".to_string(),
            ),
        ];
        assert_eq!(
            choose_repo_remote(&remotes, &[], &[]).unwrap(),
            repo(ProviderKind::Gitee, "gitee.com", "o", "r")
        );
        let remotes = vec![
            (
                "origin".to_string(),
                "https://code.example.com/o/r.git".to_string(),
            ),
            ("fork".to_string(), "https://github.com/f/r.git".to_string()),
        ];
        assert_eq!(
            choose_repo_remote(&remotes, &[], &[]).unwrap(),
            repo(ProviderKind::Github, "github.com", "f", "r")
        );
        assert_eq!(choose_repo_remote(&remotes[..1], &[], &[]), None);
    }
}
