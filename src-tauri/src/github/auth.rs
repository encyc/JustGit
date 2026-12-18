use super::{GhClient, GhRunError};
use crate::i18n::ApiError;
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::AtomicBool;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GhAccount {
    pub login: String,
    pub active: bool,
    pub source: String,
    pub token_masked: Option<String>,
    pub scopes: Vec<String>,
    pub missing_repo_scope: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthHost {
    pub host: String,
    pub accounts: Vec<GhAccount>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub hosts: Vec<AuthHost>,
}

fn map_source(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower == "keyring" {
        "keyring".to_string()
    } else if lower == "environment" {
        "environment".to_string()
    } else if lower.contains("hosts.yml") || lower.contains("plain") {
        "plainText".to_string()
    } else {
        "unknown".to_string()
    }
}

fn parse_scopes(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|part| part.trim().trim_matches('\'').trim().to_string())
        .filter(|part| !part.is_empty())
        .collect()
}

fn looks_like_host(line: &str) -> bool {
    !line.is_empty() && !line.contains(' ') && line.contains('.')
}

const NOT_LOGGED_IN_MARKER: &str = "not logged into any GitHub hosts";

fn ensure_host<'a>(hosts: &'a mut Vec<AuthHost>, host: &str) -> &'a mut AuthHost {
    if let Some(index) = hosts.iter().position(|h| h.host == host) {
        return &mut hosts[index];
    }
    hosts.push(AuthHost {
        host: host.to_string(),
        accounts: Vec::new(),
    });
    hosts.last_mut().expect("just pushed")
}

pub fn parse_auth_status(
    stdout: &str,
    stderr: &str,
    _exit_code: i32,
) -> Result<AuthStatus, ApiError> {
    if stdout.contains(NOT_LOGGED_IN_MARKER) || stderr.contains(NOT_LOGGED_IN_MARKER) {
        return Ok(AuthStatus::default());
    }
    if stdout.trim().is_empty() {
        return Ok(AuthStatus::default());
    }
    let mut hosts: Vec<AuthHost> = Vec::new();
    let mut recognized = false;
    for raw_line in stdout.lines() {
        let line = raw_line.trim_end();
        if line.trim().is_empty() {
            continue;
        }
        let indented = line.starts_with(' ') || line.starts_with('\t');
        let trimmed = line.trim();
        if !indented && looks_like_host(trimmed) {
            hosts.push(AuthHost {
                host: trimmed.to_string(),
                accounts: Vec::new(),
            });
            recognized = true;
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("✓ Logged in to ") {
            if let Some((_, login_part)) = rest.split_once(" account ") {
                let (login, source_raw) = match login_part.rfind(" (") {
                    Some(idx) if login_part.ends_with(')') => (
                        login_part[..idx].trim().to_string(),
                        login_part[idx + 2..login_part.len() - 1].to_string(),
                    ),
                    _ => (login_part.trim().to_string(), String::new()),
                };
                let host = hosts
                    .last_mut()
                    .ok_or_else(|| ApiError::new("gh_parse_failed"))?;
                host.accounts.push(GhAccount {
                    login,
                    active: false,
                    source: map_source(&source_raw),
                    token_masked: None,
                    scopes: Vec::new(),
                    missing_repo_scope: false,
                    problem: None,
                });
                recognized = true;
                continue;
            }
        }
        if let Some(prop) = trimmed.strip_prefix("- ") {
            if let Some(account) = hosts.last_mut().and_then(|h| h.accounts.last_mut()) {
                if let Some(value) = prop.strip_prefix("Active account: ") {
                    account.active = value.trim() == "true";
                } else if let Some(value) = prop.strip_prefix("Token: ") {
                    account.token_masked = Some(value.trim().to_string());
                } else if let Some(value) = prop.strip_prefix("Token scopes: ") {
                    account.scopes = parse_scopes(value);
                    account.missing_repo_scope = !account.scopes.iter().any(|s| s == "repo");
                } else if let Some(problem) = &mut account.problem {
                    if !prop.starts_with("Active account:") {
                        problem.push_str(&format!(" ({})", prop.trim()));
                    }
                }
            }
            continue;
        }
        if let Some(rest) = trimmed
            .strip_prefix("X Failed to log in to ")
            .or_else(|| trimmed.strip_prefix("✗ Failed to log in to "))
            .or_else(|| trimmed.strip_prefix("! Failed to log in to "))
        {
            if let Some((host_name, login_part)) = rest.split_once(" account ") {
                let login = match login_part.rfind(" (") {
                    Some(idx) if login_part.ends_with(')') => login_part[..idx].trim(),
                    _ => login_part.trim(),
                };
                let host = ensure_host(&mut hosts, host_name.trim());
                host.accounts.push(GhAccount {
                    login: login.to_string(),
                    active: false,
                    source: "unknown".to_string(),
                    token_masked: None,
                    scopes: Vec::new(),
                    missing_repo_scope: false,
                    problem: Some(trimmed.trim_start_matches(['!', 'X', '✗', ' ']).to_string()),
                });
                recognized = true;
                continue;
            }
        }
        if trimmed.starts_with('!') || trimmed.starts_with('X') || trimmed.starts_with('✗') {
            let text = trimmed.trim_start_matches(['!', 'X', '✗', ' ']).to_string();
            if let Some(account) = hosts.last_mut().and_then(|h| h.accounts.last_mut()) {
                account.problem = Some(text);
            }
        }
    }
    if !recognized {
        return Err(ApiError::new("gh_parse_failed"));
    }
    Ok(AuthStatus { hosts })
}

pub fn login_args(host: &str) -> Vec<String> {
    [
        "auth",
        "login",
        "--web",
        "--hostname",
        host,
        "--git-protocol",
        "https",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

pub fn logout_args(host: &str, login: &str) -> Vec<String> {
    ["auth", "logout", "--hostname", host, "--user", login]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

pub fn switch_args(host: &str, login: &str) -> Vec<String> {
    ["auth", "switch", "--hostname", host, "--user", login]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

pub fn parse_login_code(line: &str) -> Option<String> {
    let marker = "one-time code:";
    let idx = line.find(marker)?;
    let code = line[idx + marker.len()..].trim();
    let bytes = code.as_bytes();
    if bytes.len() != 9 || bytes[4] != b'-' {
        return None;
    }
    let valid = code
        .chars()
        .enumerate()
        .all(|(i, c)| i == 4 || (c.is_ascii_uppercase() || c.is_ascii_digit()));
    if valid {
        Some(code.to_string())
    } else {
        None
    }
}

pub fn status(client: &GhClient) -> Result<AuthStatus, ApiError> {
    let out = client.run_raw(&["auth", "status"], Path::new("."))?;
    parse_auth_status(&out.stdout, &out.stderr, out.code)
}

fn map_run_error(error: GhRunError) -> ApiError {
    match error {
        GhRunError::Spawn(detail) => ApiError::new("gh_not_installed").with_detail(detail),
        GhRunError::Timeout => ApiError::new("gh_timeout"),
        GhRunError::Cancelled => ApiError::new("gh_cancelled"),
    }
}

pub fn login_flow(
    client: &GhClient,
    host: &str,
    on_code: &(dyn Fn(&str) + Send + Sync),
    cancel: &AtomicBool,
) -> Result<AuthStatus, ApiError> {
    let binary = client.binary()?;
    let args = login_args(host);
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let emitted = AtomicBool::new(false);
    let on_line = |line: &str| {
        if let Some(code) = parse_login_code(line) {
            if !emitted.swap(true, std::sync::atomic::Ordering::SeqCst) {
                on_code(&code);
            }
        }
    };
    let out = client
        .runner()
        .run_prompted(
            &binary,
            &arg_refs,
            Path::new("."),
            &on_line,
            "Press Enter",
            "\n",
            cancel,
            super::GH_LOGIN_TIMEOUT_SECS,
        )
        .map_err(map_run_error)?;
    if out.code != 0 {
        return Err(super::gh_command_failed(&out));
    }
    status(client)
}

pub fn logout(client: &GhClient, host: &str, login: &str) -> Result<AuthStatus, ApiError> {
    let args = logout_args(host, login);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    client.run(&refs, Path::new("."))?;
    status(client)
}

pub fn switch(client: &GhClient, host: &str, login: &str) -> Result<AuthStatus, ApiError> {
    let args = switch_args(host, login);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    client.run(&refs, Path::new("."))?;
    status(client)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::{GhOutput, GhRunner};
    use std::collections::VecDeque;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    const SINGLE: &str = "github.com\n  ✓ Logged in to github.com account encyc (keyring)\n  - Active account: true\n  - Git operations protocol: https\n  - Token: gho_************************************\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'\n";

    const TWO: &str = "github.com\n  ✓ Logged in to github.com account encyc (keyring)\n  - Active account: true\n  - Token: gho_****\n  - Token scopes: 'repo'\n  ✓ Logged in to github.com account alice (/home/me/.config/gh/hosts.yml)\n  - Active account: false\n  - Token: gho_****\n  - Token scopes: 'read:org'\n";

    #[test]
    fn parses_single_account_and_scopes() {
        let status = parse_auth_status(SINGLE, "", 0).unwrap();
        assert_eq!(status.hosts.len(), 1);
        let host = &status.hosts[0];
        assert_eq!(host.host, "github.com");
        let account = &host.accounts[0];
        assert_eq!(account.login, "encyc");
        assert!(account.active);
        assert_eq!(account.source, "keyring");
        assert_eq!(account.scopes, vec!["gist", "read:org", "repo", "workflow"]);
        assert!(!account.missing_repo_scope);
        assert_eq!(account.problem, None);
        let masked = account.token_masked.clone().unwrap();
        assert!(masked.starts_with("gho_"));
        assert!(masked.contains('*'));
    }

    #[test]
    fn parses_two_accounts_with_active_flag_and_plain_source() {
        let status = parse_auth_status(TWO, "", 0).unwrap();
        let accounts = &status.hosts[0].accounts;
        assert_eq!(accounts.len(), 2);
        assert!(accounts[0].active);
        assert!(!accounts[1].active);
        assert_eq!(accounts[1].login, "alice");
        assert_eq!(accounts[1].source, "plainText");
        assert!(accounts[1].missing_repo_scope);
    }

    #[test]
    fn not_logged_in_is_empty_status() {
        let status = parse_auth_status(
            "",
            "You are not logged into any GitHub hosts. Run gh auth login to authenticate.\n",
            1,
        )
        .unwrap();
        assert!(status.hosts.is_empty());
    }

    #[test]
    fn unrecognized_stdout_is_parse_failed() {
        assert_eq!(
            parse_auth_status("weird output\n", "", 0).unwrap_err().code,
            "gh_parse_failed"
        );
    }

    #[test]
    fn problem_lines_attach_to_account() {
        let text = "github.com\n  ✓ Logged in to github.com account encyc (keyring)\n  - Active account: true\n  - Token scopes: 'repo'\n  ! The token in keyring is invalid\n";
        let status = parse_auth_status(text, "", 1).unwrap();
        assert_eq!(
            status.hosts[0].accounts[0].problem.as_deref(),
            Some("The token in keyring is invalid")
        );
    }

    #[test]
    fn not_logged_in_sentence_on_stdout_is_empty_status() {
        let status = parse_auth_status(
            "You are not logged into any GitHub hosts. Run gh auth login to authenticate.\n",
            "",
            1,
        )
        .unwrap();
        assert!(status.hosts.is_empty());
    }

    #[test]
    fn failed_login_block_creates_account_with_problem() {
        let text = "github.com\n  X Failed to log in to github.com account encyc (keyring)\n  - The token in keyring is invalid.\n  - To re-authenticate, run: gh auth login -h github.com\n";
        let status = parse_auth_status(text, "", 1).unwrap();
        assert_eq!(status.hosts.len(), 1);
        assert_eq!(status.hosts[0].host, "github.com");
        let account = &status.hosts[0].accounts[0];
        assert_eq!(account.login, "encyc");
        let problem = account.problem.as_deref().unwrap();
        assert!(problem.contains("Failed to log in to github.com account encyc"));
        assert!(problem.contains("token in keyring is invalid"));
    }

    #[test]
    fn login_flow_nonzero_exit_is_an_error() {
        struct FailPrompted;
        impl GhRunner for FailPrompted {
            fn run(
                &self,
                _b: &Path,
                _a: &[&str],
                _c: &Path,
                _i: Option<&str>,
                _t: u64,
            ) -> Result<GhOutput, GhRunError> {
                unreachable!()
            }
            fn run_prompted(
                &self,
                _b: &Path,
                _a: &[&str],
                _c: &Path,
                on_line: &(dyn Fn(&str) + Send + Sync),
                _p: &str,
                _r: &str,
                _can: &AtomicBool,
                _t: u64,
            ) -> Result<GhOutput, GhRunError> {
                on_line("one-time code: ABCD-1234");
                Ok(GhOutput {
                    code: 1,
                    stdout: String::new(),
                    stderr: "error: auth cancelled".into(),
                })
            }
        }
        let client = GhClient::with_binary(
            Some(std::path::PathBuf::from("/gh")),
            Arc::new(FailPrompted),
        );
        let err = login_flow(&client, "github.com", &|_| {}, &AtomicBool::new(false)).unwrap_err();
        assert_eq!(err.code, "gh_command_failed");
        assert!(err.detail.unwrap_or_default().contains("auth cancelled"));
    }

    #[test]
    fn auth_argv_shapes() {
        assert_eq!(
            login_args("github.com"),
            vec![
                "auth",
                "login",
                "--web",
                "--hostname",
                "github.com",
                "--git-protocol",
                "https"
            ]
        );
        assert_eq!(
            logout_args("github.com", "encyc"),
            vec![
                "auth",
                "logout",
                "--hostname",
                "github.com",
                "--user",
                "encyc"
            ]
        );
        assert_eq!(
            switch_args("github.com", "alice"),
            vec![
                "auth",
                "switch",
                "--hostname",
                "github.com",
                "--user",
                "alice"
            ]
        );
    }

    #[test]
    fn parse_login_code_extracts_code() {
        assert_eq!(
            parse_login_code("! First copy your one-time code: ABCD-1234"),
            Some("ABCD-1234".into())
        );
        assert_eq!(
            parse_login_code("Press Enter to open github.com in your browser..."),
            None
        );
    }

    struct LoginFake {
        calls: Mutex<Vec<Vec<String>>>,
        prompted: Mutex<Vec<(String, String)>>,
        outputs: Mutex<VecDeque<Result<GhOutput, GhRunError>>>,
    }

    impl GhRunner for LoginFake {
        fn run(
            &self,
            _binary: &Path,
            args: &[&str],
            _cwd: &Path,
            _stdin: Option<&str>,
            _timeout_secs: u64,
        ) -> Result<GhOutput, GhRunError> {
            self.calls
                .lock()
                .unwrap()
                .push(args.iter().map(|s| s.to_string()).collect());
            self.outputs.lock().unwrap().pop_front().unwrap_or_else(|| {
                Ok(GhOutput {
                    code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            })
        }

        fn run_prompted(
            &self,
            _binary: &Path,
            args: &[&str],
            _cwd: &Path,
            on_line: &(dyn Fn(&str) + Send + Sync),
            prompt_contains: &str,
            reply: &str,
            _cancel: &AtomicBool,
            _timeout_secs: u64,
        ) -> Result<GhOutput, GhRunError> {
            self.calls
                .lock()
                .unwrap()
                .push(args.iter().map(|s| s.to_string()).collect());
            self.prompted
                .lock()
                .unwrap()
                .push((prompt_contains.to_string(), reply.to_string()));
            on_line("! First copy your one-time code: WXYZ-5678");
            on_line("Press Enter to open github.com in your browser...");
            Ok(GhOutput {
                code: 0,
                stdout: String::new(),
                stderr: String::new(),
            })
        }
    }

    #[test]
    fn login_flow_reports_code_then_reads_status() {
        let fake = Arc::new(LoginFake {
            calls: Mutex::new(Vec::new()),
            prompted: Mutex::new(Vec::new()),
            outputs: Mutex::new(VecDeque::from(vec![Ok(GhOutput {
                code: 0,
                stdout: SINGLE.to_string(),
                stderr: String::new(),
            })])),
        });
        let client = GhClient::with_binary(Some(PathBuf::from("/gh")), fake.clone());
        let codes: Mutex<Vec<String>> = Mutex::new(Vec::new());
        let cancel = AtomicBool::new(false);
        let status = login_flow(
            &client,
            "github.com",
            &|code| codes.lock().unwrap().push(code.to_string()),
            &cancel,
        )
        .unwrap();
        assert_eq!(*codes.lock().unwrap(), vec!["WXYZ-5678".to_string()]);
        assert_eq!(status.hosts[0].accounts[0].login, "encyc");
        assert_eq!(
            fake.prompted.lock().unwrap().clone(),
            vec![("Press Enter".to_string(), "\n".to_string())]
        );
        assert_eq!(fake.calls.lock().unwrap()[0], login_args("github.com"));
        assert_eq!(
            fake.calls.lock().unwrap().last().unwrap().clone(),
            vec!["auth".to_string(), "status".to_string()]
        );
        assert!(!cancel.load(Ordering::SeqCst));
    }

    #[test]
    fn logout_and_switch_run_args_then_reload_status() {
        let fake = Arc::new(LoginFake {
            calls: Mutex::new(Vec::new()),
            prompted: Mutex::new(Vec::new()),
            outputs: Mutex::new(VecDeque::from(vec![
                Ok(GhOutput {
                    code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                }),
                Ok(GhOutput {
                    code: 0,
                    stdout: SINGLE.to_string(),
                    stderr: String::new(),
                }),
                Ok(GhOutput {
                    code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                }),
                Ok(GhOutput {
                    code: 0,
                    stdout: TWO.to_string(),
                    stderr: String::new(),
                }),
            ])),
        });
        let client = GhClient::with_binary(Some(PathBuf::from("/gh")), fake.clone());
        let s = logout(&client, "github.com", "encyc").unwrap();
        assert_eq!(s.hosts[0].accounts.len(), 1);
        let s = switch(&client, "github.com", "alice").unwrap();
        assert_eq!(s.hosts[0].accounts.len(), 2);
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls[0], logout_args("github.com", "encyc"));
        assert_eq!(calls[2], switch_args("github.com", "alice"));
    }
}
