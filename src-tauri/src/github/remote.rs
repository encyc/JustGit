//! GitHub remote resolution now lives in `crate::provider::remote`; keep thin aliases
//! for existing call sites.

pub use crate::provider::remote::{parse_remote_url, parse_remote_v};
use crate::provider::types::{ProviderKind, RepoRef};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhRepoInfo {
    pub host: String,
    pub owner: String,
    pub name: String,
}

impl From<GhRepoInfo> for RepoRef {
    fn from(info: GhRepoInfo) -> Self {
        RepoRef {
            provider: ProviderKind::Github,
            host: info.host,
            owner: info.owner,
            name: info.name,
        }
    }
}

impl GhRepoInfo {
    pub fn into_repo_ref(self) -> RepoRef {
        self.into()
    }
}

/// Pick the repo remote for GitHub: `origin` when it points at a usable host,
/// otherwise the first remote whose host is github.com or one of the gh hosts.
pub fn choose_repo_remote(
    remotes: &[(String, String)],
    auth_hosts: &[String],
) -> Option<GhRepoInfo> {
    let usable = |info: &GhRepoInfo| -> bool {
        info.host == "github.com" || auth_hosts.iter().any(|host| host == &info.host)
    };
    let parsed = |url: &str| -> Option<GhRepoInfo> {
        parse_remote_url(url).map(|r| GhRepoInfo {
            host: r.host,
            owner: r.owner,
            name: r.name,
        })
    };
    if let Some((_, url)) = remotes.iter().find(|(name, _)| name == "origin") {
        if let Some(info) = parsed(url) {
            if usable(&info) {
                return Some(info);
            }
        }
    }
    remotes
        .iter()
        .filter_map(|(_, url)| parsed(url))
        .find(|info| usable(info))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(host: &str, owner: &str, name: &str) -> GhRepoInfo {
        GhRepoInfo {
            host: host.into(),
            owner: owner.into(),
            name: name.into(),
        }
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
            let parsed = parse_remote_url(url).unwrap();
            assert_eq!(
                GhRepoInfo {
                    host: parsed.host,
                    owner: parsed.owner,
                    name: parsed.name
                },
                info("github.com", "encyc", "JustGit"),
                "{url}"
            );
        }
        let parsed = parse_remote_url("https://gitlab.com/a/b.git").unwrap();
        assert_eq!(
            GhRepoInfo {
                host: parsed.host,
                owner: parsed.owner,
                name: parsed.name
            },
            info("gitlab.com", "a", "b")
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
    fn choose_prefers_origin_then_any_github_host_remote() {
        let remotes = vec![
            (
                "upstream".to_string(),
                "https://github.com/u/r.git".to_string(),
            ),
            (
                "origin".to_string(),
                "https://github.com/o/r.git".to_string(),
            ),
        ];
        assert_eq!(choose_repo_remote(&remotes, &[]).unwrap().owner, "o");
        let remotes = vec![
            (
                "origin".to_string(),
                "https://gitlab.com/o/r.git".to_string(),
            ),
            ("fork".to_string(), "https://github.com/f/r.git".to_string()),
        ];
        assert_eq!(choose_repo_remote(&remotes, &[]).unwrap().owner, "f");
        assert_eq!(choose_repo_remote(&remotes[..1], &[]), None);
        let ent = vec![(
            "origin".to_string(),
            "https://github.acme.com/o/r.git".to_string(),
        )];
        assert_eq!(
            choose_repo_remote(&ent, &["github.acme.com".to_string()])
                .unwrap()
                .host,
            "github.acme.com"
        );
        assert_eq!(choose_repo_remote(&ent, &[]), None);
    }
}
