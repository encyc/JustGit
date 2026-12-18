use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::i18n::ApiError;

use super::types::{ProviderCredentialStatus, ProviderKind};

fn default_path() -> PathBuf {
    crate::settings::default_settings_path()
        .parent()
        .map(|dir| dir.join("provider_credentials.json"))
        .unwrap_or_else(|| PathBuf::from("provider_credentials.json"))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct CredentialFile {
    #[serde(default)]
    gitee: BTreeMap<String, String>,
    #[serde(default)]
    gitlab: BTreeMap<String, String>,
}

impl CredentialFile {
    fn map(&self, provider: ProviderKind) -> &BTreeMap<String, String> {
        match provider {
            ProviderKind::Gitee => &self.gitee,
            ProviderKind::Gitlab => &self.gitlab,
            ProviderKind::Github => &self.gitee, // GitHub credentials live in `gh`
        }
    }

    fn map_mut(&mut self, provider: ProviderKind) -> Option<&mut BTreeMap<String, String>> {
        match provider {
            ProviderKind::Gitee => Some(&mut self.gitee),
            ProviderKind::Gitlab => Some(&mut self.gitlab),
            ProviderKind::Github => None,
        }
    }
}

/// Mask a token for display: keep at most the last 4 characters.
pub fn mask_token(token: &str) -> String {
    let chars: Vec<char> = token.chars().collect();
    if chars.len() <= 4 {
        "*".repeat(chars.len())
    } else {
        let visible: String = chars[chars.len() - 4..].iter().collect();
        format!("****{}", visible)
    }
}

fn normalize_host(host: &str) -> String {
    host.trim().trim_end_matches('/').to_ascii_lowercase()
}

#[derive(Debug, Clone)]
pub struct ProviderCredentialStore {
    path: PathBuf,
}

impl ProviderCredentialStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn default_store() -> Self {
        Self::new(default_path())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn load(&self) -> CredentialFile {
        std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    fn save(&self, data: &CredentialFile) -> Result<(), ApiError> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(data)
            .map_err(|e| ApiError::new("settings_serialize_failed").with_detail(e.to_string()))?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, json)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        if std::fs::rename(&tmp, &self.path).is_err() {
            let _ = std::fs::remove_file(&self.path);
            std::fs::rename(&tmp, &self.path)?;
        }
        Ok(())
    }

    pub fn get(&self, provider: ProviderKind, host: &str) -> Option<String> {
        if provider == ProviderKind::Github {
            return None;
        }
        let host = normalize_host(host);
        let data = self.load();
        data.map(provider)
            .get(&host)
            .filter(|token| !token.is_empty())
            .cloned()
    }

    pub fn set(&self, provider: ProviderKind, host: &str, token: &str) -> Result<(), ApiError> {
        let host = normalize_host(host);
        if host.is_empty() {
            return Err(ApiError::new("provider_host_required"));
        }
        let token = token.trim();
        if token.is_empty() {
            return Err(ApiError::new("provider_token_empty"));
        }
        let mut data = self.load();
        let map = data
            .map_mut(provider)
            .ok_or_else(|| ApiError::new("provider_capability_unsupported"))?;
        map.insert(host, token.to_string());
        self.save(&data)
    }

    pub fn remove(&self, provider: ProviderKind, host: &str) -> Result<(), ApiError> {
        let host = normalize_host(host);
        let mut data = self.load();
        if let Some(map) = data.map_mut(provider) {
            map.remove(&host);
        }
        self.save(&data)
    }

    /// Masked status of every stored Gitee/GitLab credential.
    pub fn list_status(&self) -> Vec<ProviderCredentialStatus> {
        let data = self.load();
        let mut out = Vec::new();
        for (provider, map) in [
            (ProviderKind::Gitee, &data.gitee),
            (ProviderKind::Gitlab, &data.gitlab),
        ] {
            for (host, token) in map {
                out.push(ProviderCredentialStatus {
                    provider,
                    host: host.clone(),
                    has_token: !token.is_empty(),
                    token_masked: if token.is_empty() {
                        None
                    } else {
                        Some(mask_token(token))
                    },
                });
            }
        }
        out
    }

    /// All `(provider, host)` pairs with stored credentials, used for provider routing.
    pub fn credential_hosts(&self) -> Vec<(ProviderKind, String)> {
        self.list_status()
            .into_iter()
            .filter(|status| status.has_token)
            .map(|status| (status.provider, status.host))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn set_get_remove_roundtrip_and_masking() {
        let dir = TempDir::new().unwrap();
        let store = ProviderCredentialStore::new(dir.path().join("provider_credentials.json"));
        store
            .set(ProviderKind::Gitee, "Gitee.com", "secret-token-1234")
            .unwrap();
        assert_eq!(
            store.get(ProviderKind::Gitee, "gitee.com").as_deref(),
            Some("secret-token-1234")
        );
        assert_eq!(
            store.get(ProviderKind::Gitee, "GITEE.COM").as_deref(),
            Some("secret-token-1234")
        );
        assert_eq!(store.get(ProviderKind::Gitlab, "gitee.com"), None);

        let status = store.list_status();
        assert_eq!(status.len(), 1);
        assert_eq!(status[0].token_masked.as_deref(), Some("****1234"));
        assert!(!format!("{:?}", status).contains("secret-token-1234"));

        store.remove(ProviderKind::Gitee, "gitee.com").unwrap();
        assert_eq!(store.get(ProviderKind::Gitee, "gitee.com"), None);
        assert!(store.credential_hosts().is_empty());
    }

    #[test]
    fn empty_token_and_host_are_rejected() {
        let dir = TempDir::new().unwrap();
        let store = ProviderCredentialStore::new(dir.path().join("provider_credentials.json"));
        assert_eq!(
            store
                .set(ProviderKind::Gitee, "gitee.com", "   ")
                .unwrap_err()
                .code,
            "provider_token_empty"
        );
        assert_eq!(
            store
                .set(ProviderKind::Gitee, "  ", "tok")
                .unwrap_err()
                .code,
            "provider_host_required"
        );
    }

    #[cfg(unix)]
    #[test]
    fn credentials_file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("provider_credentials.json");
        let store = ProviderCredentialStore::new(path.clone());
        store
            .set(ProviderKind::Gitlab, "gitlab.com", "glpat-abcdef")
            .unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
}
