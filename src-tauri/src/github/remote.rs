use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhRepoInfo {
    pub host: String,
    pub owner: String,
    pub name: String,
}

fn split_owner_name(path: &str) -> Option<(String, String)> {
    let cleaned = path.trim_matches('/');
    let cleaned = cleaned.strip_suffix(".git").unwrap_or(cleaned);
    let mut parts = cleaned.split('/').filter(|part| !part.is_empty());
    let owner = parts.next()?.to_string();
    let name = parts.next()?.to_string();
    Some((owner, name))
}

/// Parse `https://`, `ssh://` and scp-style (`git@host:owner/name`) remote URLs.
pub fn parse_remote_url(url: &str) -> Option<GhRepoInfo> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('/') || url.starts_with('.') {
        return None;
    }
    let (host, path) = if let Some(rest) = url.split("://").nth(1) {
        let without_scheme = url.split("://").nth(1)?;
        let _ = rest;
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
    Some(GhRepoInfo { host, owner, name })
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

/// Pick the repo remote: `origin` when it points at a usable host, otherwise the
/// first remote whose host is github.com or one of the authenticated gh hosts.
pub fn choose_repo_remote(remotes: &[(String, String)], auth_hosts: &[String]) -> Option<GhRepoInfo> {
    let usable = |info: &GhRepoInfo| -> bool {
        info.host == "github.com" || auth_hosts.iter().any(|host| host == &info.host)
    };
    if let Some((_, url)) = remotes.iter().find(|(name, _)| name == "origin") {
        if let Some(info) = parse_remote_url(url) {
            if usable(&info) {
                return Some(info);
            }
        }
    }
    remotes
        .iter()
        .filter_map(|(_, url)| parse_remote_url(url))
        .find(|info| usable(info))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(host: &str, owner: &str, name: &str) -> GhRepoInfo {
        GhRepoInfo { host: host.into(), owner: owner.into(), name: name.into() }
    }

    #[test]
    fn parses_https_ssh_and_scp_remotes() {
        for url in [
            "https://github.com/encyc/JustGit.git",
            "git@github.com:encyc/JustGit.git",
            "ssh://git@github.com/encyc/JustGit.git",
            "https://github.com/encyc/JustGit",
            "https://github.com/encyc/JustGit/",
        ] {
            assert_eq!(parse_remote_url(url), Some(info("github.com", "encyc", "JustGit")), "{url}");
        }
        assert_eq!(parse_remote_url("https://gitlab.com/a/b.git"), Some(info("gitlab.com", "a", "b")));
        assert_eq!(parse_remote_url("/local/path/repo"), None);
        assert_eq!(parse_remote_url("https://github.com/only-owner"), None);
    }

    #[test]
    fn parse_remote_v_reads_name_and_url_once_per_remote() {
        let out = "origin\thttps://github.com/o/r.git (fetch)\norigin\thttps://github.com/o/r.git (push)\nupstream\tgit@github.com:u/r.git (fetch)\n";
        assert_eq!(
            parse_remote_v(out),
            vec![
                ("origin".to_string(), "https://github.com/o/r.git".to_string()),
                ("upstream".to_string(), "git@github.com:u/r.git".to_string()),
            ]
        );
    }

    #[test]
    fn choose_prefers_origin_then_any_github_host_remote() {
        let remotes = vec![
            ("upstream".to_string(), "https://github.com/u/r.git".to_string()),
            ("origin".to_string(), "https://github.com/o/r.git".to_string()),
        ];
        assert_eq!(choose_repo_remote(&remotes, &[]).unwrap().owner, "o");
        let remotes = vec![
            ("origin".to_string(), "https://gitlab.com/o/r.git".to_string()),
            ("fork".to_string(), "https://github.com/f/r.git".to_string()),
        ];
        assert_eq!(choose_repo_remote(&remotes, &[]).unwrap().owner, "f");
        assert_eq!(choose_repo_remote(&remotes[..1], &[]), None);
        let ent = vec![("origin".to_string(), "https://github.acme.com/o/r.git".to_string())];
        assert_eq!(choose_repo_remote(&ent, &["github.acme.com".to_string()]).unwrap().host, "github.acme.com");
        assert_eq!(choose_repo_remote(&ent, &[]), None);
    }
}
