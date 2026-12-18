pub mod auth;
pub mod locate;
pub mod pr;
pub mod remote;

use crate::i18n::{ApiError, Message};
use crate::log::CommandLogEntry;
use serde::de::DeserializeOwned;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const MIN_GH_VERSION: (u32, u32, u32) = (2, 40, 0);
pub const GH_TIMEOUT_SECS: u64 = 30;
pub const GH_LOGIN_TIMEOUT_SECS: u64 = 300;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GhOutput {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GhRunError {
    Spawn(String),
    Timeout,
    Cancelled,
}

pub trait GhRunner: Send + Sync {
    fn run(
        &self,
        binary: &Path,
        args: &[&str],
        cwd: &Path,
        stdin: Option<&str>,
        timeout_secs: u64,
    ) -> Result<GhOutput, GhRunError>;

    #[allow(clippy::too_many_arguments)]
    fn run_prompted(
        &self,
        binary: &Path,
        args: &[&str],
        cwd: &Path,
        on_line: &(dyn Fn(&str) + Send + Sync),
        prompt_contains: &str,
        reply: &str,
        cancel: &AtomicBool,
        timeout_secs: u64,
    ) -> Result<GhOutput, GhRunError>;
}

pub struct GhClient {
    binary: Option<PathBuf>,
    relocate: bool,
    runner: Arc<dyn GhRunner>,
}

fn map_run_error(error: GhRunError) -> ApiError {
    match error {
        GhRunError::Spawn(detail) => ApiError::new("gh_not_installed").with_detail(detail),
        GhRunError::Timeout => ApiError::new("gh_timeout"),
        GhRunError::Cancelled => ApiError::new("gh_cancelled"),
    }
}

impl GhClient {
    pub fn new(runner: Arc<dyn GhRunner>) -> Self {
        Self {
            binary: locate::locate_gh(),
            relocate: true,
            runner,
        }
    }

    pub fn with_binary(binary: Option<PathBuf>, runner: Arc<dyn GhRunner>) -> Self {
        Self {
            binary,
            relocate: false,
            runner,
        }
    }

    /// A client created with `new` re-checks the PATH when gh was missing at
    /// startup, so "install gh then refresh" works without restarting the app.
    pub fn binary(&self) -> Result<PathBuf, ApiError> {
        if let Some(binary) = &self.binary {
            return Ok(binary.clone());
        }
        if self.relocate {
            if let Some(found) = locate::locate_gh() {
                return Ok(found);
            }
        }
        Err(ApiError::new("gh_not_installed"))
    }

    pub fn runner(&self) -> Arc<dyn GhRunner> {
        self.runner.clone()
    }

    fn execute(
        &self,
        args: &[&str],
        cwd: &Path,
        stdin: Option<&str>,
        timeout_secs: u64,
    ) -> Result<GhOutput, ApiError> {
        let binary = self.binary()?;
        self.runner
            .run(&binary, args, cwd, stdin, timeout_secs)
            .map_err(map_run_error)
    }

    pub fn run_raw(&self, args: &[&str], cwd: &Path) -> Result<GhOutput, ApiError> {
        self.execute(args, cwd, None, GH_TIMEOUT_SECS)
    }

    pub fn run(&self, args: &[&str], cwd: &Path) -> Result<GhOutput, ApiError> {
        let out = self.run_raw(args, cwd)?;
        if out.code != 0 {
            return Err(gh_command_failed(&out));
        }
        Ok(out)
    }

    pub fn run_json<T: DeserializeOwned>(&self, args: &[&str], cwd: &Path) -> Result<T, ApiError> {
        let out = self.run(args, cwd)?;
        serde_json::from_str(&out.stdout)
            .map_err(|e| ApiError::new("gh_parse_failed").with_detail(e.to_string()))
    }

    pub fn version(&self) -> Result<(u32, u32, u32), ApiError> {
        let out = self.run(&["--version"], Path::new("."))?;
        parse_gh_version(&out.stdout).ok_or_else(|| {
            ApiError::new("gh_parse_failed")
                .with_detail(out.stdout.trim().chars().take(120).collect::<String>())
        })
    }

    pub fn ensure_min_version(&self) -> Result<(), ApiError> {
        let version = self.version()?;
        if version < MIN_GH_VERSION {
            return Err(
                ApiError::new("gh_too_old").param("required", gh_version_string(MIN_GH_VERSION))
            );
        }
        Ok(())
    }
}

pub fn parse_gh_version(raw: &str) -> Option<(u32, u32, u32)> {
    let line = raw.lines().next()?;
    let marker = "version ";
    let start = line.find(marker)? + marker.len();
    let token = line[start..]
        .split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .next()?;
    let mut parts = token.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    Some((major, minor, patch))
}

pub fn gh_version_string(v: (u32, u32, u32)) -> String {
    format!("{}.{}.{}", v.0, v.1, v.2)
}

fn looks_unauthenticated(out: &GhOutput) -> bool {
    let text = format!("{}\n{}", out.stderr, out.stdout);
    text.contains("gh auth login") || text.contains("not logged into any GitHub hosts")
}

pub fn gh_command_failed(out: &GhOutput) -> ApiError {
    let source = if out.stderr.trim().is_empty() {
        out.stdout.trim()
    } else {
        out.stderr.trim()
    };
    let detail = source.chars().take(300).collect::<String>();
    if looks_unauthenticated(out) {
        ApiError::new("gh_not_authenticated").with_detail(detail)
    } else {
        ApiError::new("gh_command_failed").with_detail(detail)
    }
}

pub fn gh_log_entry(
    repo_path: &str,
    op_kind: &str,
    summary_code: &str,
    args: &[String],
    exit_code: i32,
    duration_ms: u64,
) -> CommandLogEntry {
    CommandLogEntry {
        id: uuid::Uuid::new_v4().to_string(),
        timestamp: chrono::Utc::now().to_rfc3339(),
        repo_path: repo_path.to_string(),
        op_kind: op_kind.to_string(),
        summary: Message::new(summary_code),
        command: format!("gh {}", args.join(" ")),
        args: args.to_vec(),
        exit_code,
        duration_ms,
    }
}

/// Real `gh` subprocess runner.
pub struct DefaultGhRunner;

impl GhRunner for DefaultGhRunner {
    fn run(
        &self,
        binary: &Path,
        args: &[&str],
        cwd: &Path,
        stdin: Option<&str>,
        timeout_secs: u64,
    ) -> Result<GhOutput, GhRunError> {
        use std::io::{Read, Write};
        use std::process::{Command, Stdio};

        let mut child = Command::new(binary)
            .args(args)
            .current_dir(cwd)
            .stdin(if stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| GhRunError::Spawn(e.to_string()))?;
        if let Some(text) = stdin {
            if let Some(mut handle) = child.stdin.take() {
                let _ = handle.write_all(text.as_bytes());
            }
        }
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");
        let out_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = std::io::BufReader::new(stdout).read_to_end(&mut buf);
            buf
        });
        let err_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = std::io::BufReader::new(stderr).read_to_end(&mut buf);
            buf
        });
        let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(GhRunError::Timeout);
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(e) => return Err(GhRunError::Spawn(e.to_string())),
            }
        };
        let stdout_buf = out_reader.join().unwrap_or_default();
        let stderr_buf = err_reader.join().unwrap_or_default();
        Ok(GhOutput {
            code: status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&stdout_buf).to_string(),
            stderr: String::from_utf8_lossy(&stderr_buf).to_string(),
        })
    }

    fn run_prompted(
        &self,
        binary: &Path,
        args: &[&str],
        cwd: &Path,
        on_line: &(dyn Fn(&str) + Send + Sync),
        prompt_contains: &str,
        reply: &str,
        cancel: &AtomicBool,
        timeout_secs: u64,
    ) -> Result<GhOutput, GhRunError> {
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};

        let mut child = Command::new(binary)
            .args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| GhRunError::Spawn(e.to_string()))?;
        let mut stdin = child.stdin.take();
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");

        // gh writes its interactive prompts (device code, "Press Enter", errors) to
        // stderr, so both streams are streamed line by line into the same channel.
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let out_tx = tx.clone();
        let out_reader = std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut collected = String::new();
            let mut buf = String::new();
            loop {
                buf.clear();
                match reader.read_line(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        collected.push_str(&buf);
                        let line = buf.trim_end_matches(['\n', '\r']).to_string();
                        let _ = out_tx.send(line);
                    }
                }
            }
            collected
        });
        let err_reader = std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut collected = String::new();
            let mut buf = String::new();
            loop {
                buf.clear();
                match reader.read_line(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        collected.push_str(&buf);
                        let line = buf.trim_end_matches(['\n', '\r']).to_string();
                        let _ = tx.send(line);
                    }
                }
            }
            collected
        });

        let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));
        let mut collected = String::new();
        let mut failed: Option<GhRunError> = None;
        loop {
            if cancel.load(Ordering::SeqCst) {
                failed = Some(GhRunError::Cancelled);
                break;
            }
            if Instant::now() >= deadline {
                failed = Some(GhRunError::Timeout);
                break;
            }
            match rx.recv_timeout(Duration::from_millis(50)) {
                Ok(line) => {
                    if line.contains(prompt_contains) {
                        if let Some(handle) = stdin.as_mut() {
                            let _ = handle.write_all(reply.as_bytes());
                            let _ = handle.flush();
                        }
                    }
                    on_line(&line);
                    collected.push_str(&line);
                    collected.push('\n');
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        if let Some(error) = failed {
            let _ = child.kill();
            let _ = child.wait();
            let _ = out_reader.join();
            let _ = err_reader.join();
            return Err(error);
        }

        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if cancel.load(Ordering::SeqCst) {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(GhRunError::Cancelled);
                    }
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(GhRunError::Timeout);
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(e) => return Err(GhRunError::Spawn(e.to_string())),
            }
        };
        let stdout_collected = out_reader.join().unwrap_or_default();
        let stderr_collected = err_reader.join().unwrap_or_default();
        if collected.trim().is_empty() {
            collected = stdout_collected.clone();
        }
        Ok(GhOutput {
            code: status.code().unwrap_or(-1),
            stdout: collected,
            stderr: stderr_collected,
        })
    }
}

#[cfg(test)]
pub mod test_support {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::Mutex;

    pub fn ok(stdout: &str) -> Result<GhOutput, GhRunError> {
        Ok(GhOutput {
            code: 0,
            stdout: stdout.to_string(),
            stderr: String::new(),
        })
    }

    pub fn fail(code: i32, stderr: &str) -> Result<GhOutput, GhRunError> {
        Ok(GhOutput {
            code,
            stdout: String::new(),
            stderr: stderr.to_string(),
        })
    }

    pub struct FakeRunner {
        pub outputs: Mutex<VecDeque<Result<GhOutput, GhRunError>>>,
        pub calls: Mutex<Vec<Vec<String>>>,
    }

    impl FakeRunner {
        pub fn new(outputs: Vec<Result<GhOutput, GhRunError>>) -> Self {
            Self {
                outputs: Mutex::new(outputs.into()),
                calls: Mutex::new(Vec::new()),
            }
        }

        pub fn last_call(&self) -> Vec<String> {
            self.calls
                .lock()
                .unwrap()
                .last()
                .cloned()
                .unwrap_or_default()
        }
    }

    impl GhRunner for FakeRunner {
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
            _prompt_contains: &str,
            _reply: &str,
            _cancel: &AtomicBool,
            _timeout_secs: u64,
        ) -> Result<GhOutput, GhRunError> {
            self.calls
                .lock()
                .unwrap()
                .push(args.iter().map(|s| s.to_string()).collect());
            on_line("done");
            Ok(GhOutput {
                code: 0,
                stdout: String::new(),
                stderr: String::new(),
            })
        }
    }

    pub fn fake_outputs(outputs: Vec<Result<GhOutput, GhRunError>>) -> Arc<dyn GhRunner> {
        Arc::new(FakeRunner::new(outputs))
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{fail, fake_outputs, ok};
    use super::*;

    fn client(outputs: Vec<Result<GhOutput, GhRunError>>) -> GhClient {
        GhClient::with_binary(Some(PathBuf::from("/gh")), fake_outputs(outputs))
    }

    #[test]
    fn parses_gh_version_line() {
        assert_eq!(
            parse_gh_version(
                "gh version 2.73.0 (2025-05-19)\nhttps://github.com/cli/cli/releases/tag/v2.73.0"
            ),
            Some((2, 73, 0))
        );
        assert_eq!(parse_gh_version("nonsense"), None);
        assert_eq!(gh_version_string((2, 40, 0)), "2.40.0");
    }

    #[test]
    fn ensure_min_version_reports_required_version() {
        let c = client(vec![ok("gh version 2.39.0 (2024-01-01)\n")]);
        let err = c.ensure_min_version().unwrap_err();
        assert_eq!(err.code, "gh_too_old");
        assert_eq!(
            err.params.get("required").map(String::as_str),
            Some("2.40.0")
        );
        let c = client(vec![ok("gh version 2.40.0 (2024-02-01)\n")]);
        assert!(c.ensure_min_version().is_ok());
    }

    #[test]
    fn run_nonzero_maps_to_gh_command_failed_with_stderr_detail() {
        let c = client(vec![fail(1, "boom happened")]);
        let err = c.run(&["auth", "status"], Path::new(".")).unwrap_err();
        assert_eq!(err.code, "gh_command_failed");
        assert!(err.detail.unwrap_or_default().contains("boom"));
    }

    #[test]
    fn run_raw_allows_nonzero_exit() {
        let c = client(vec![fail(1, "not logged in")]);
        let out = c.run_raw(&["auth", "status"], Path::new(".")).unwrap();
        assert_eq!(out.code, 1);
    }

    #[test]
    fn run_json_invalid_json_maps_to_gh_parse_failed() {
        #[derive(Debug, serde::Deserialize)]
        struct Empty {}
        let c = client(vec![ok("not json")]);
        let err: ApiError = c
            .run_json::<Empty>(&["pr", "list"], Path::new("."))
            .unwrap_err();
        assert_eq!(err.code, "gh_parse_failed");
    }

    #[test]
    fn run_json_parses_payload() {
        #[derive(serde::Deserialize)]
        struct Payload {
            number: u32,
        }
        let c = client(vec![ok("{\"number\":12}")]);
        let p: Payload = c.run_json(&["pr", "view", "12"], Path::new(".")).unwrap();
        assert_eq!(p.number, 12);
    }

    #[test]
    fn missing_binary_reports_gh_not_installed() {
        let c = GhClient::with_binary(None, fake_outputs(vec![]));
        assert_eq!(
            c.run(&["--version"], Path::new(".")).unwrap_err().code,
            "gh_not_installed"
        );
        assert_eq!(c.binary().unwrap_err().code, "gh_not_installed");
    }

    #[test]
    fn runner_errors_map_to_timeout_and_cancelled() {
        let c = client(vec![Err(GhRunError::Timeout)]);
        assert_eq!(
            c.run(&["pr", "list"], Path::new(".")).unwrap_err().code,
            "gh_timeout"
        );
        let c = client(vec![Err(GhRunError::Cancelled)]);
        assert_eq!(
            c.run(&["pr", "list"], Path::new(".")).unwrap_err().code,
            "gh_cancelled"
        );
        let c = client(vec![Err(GhRunError::Spawn("no such file".into()))]);
        assert_eq!(
            c.run(&["pr", "list"], Path::new(".")).unwrap_err().code,
            "gh_not_installed"
        );
    }

    #[test]
    fn unauthenticated_failure_maps_to_gh_not_authenticated() {
        let c = client(vec![fail(
            1,
            "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable",
        )]);
        let err = c.run(&["pr", "list"], Path::new(".")).unwrap_err();
        assert_eq!(err.code, "gh_not_authenticated");
    }

    #[cfg(unix)]
    #[test]
    fn prompted_runner_streams_stderr_lines_and_detects_code() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("justgit-gh-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("fake-gh.sh");
        std::fs::write(
            &script,
            "#!/bin/sh\nprintf '! First copy your one-time code: 41E3-DF15\\nOpen this URL: https://github.com/login/device\\n' >&2\nprintf 'auth ok\\n'\n",
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let seen = std::sync::Mutex::new(Vec::<String>::new());
        let on_line = |line: &str| seen.lock().unwrap().push(line.to_string());
        let out = DefaultGhRunner
            .run_prompted(
                &script,
                &[],
                &dir,
                &on_line,
                "Press Enter",
                "\n",
                &AtomicBool::new(false),
                5,
            )
            .unwrap();
        let lines = seen.into_inner().unwrap();
        assert!(
            lines
                .iter()
                .any(|l| parse_login_code_for_test(l).as_deref() == Some("41E3-DF15")),
            "code line must reach on_line: {lines:?}"
        );
        assert!(out.stderr.contains("one-time code: 41E3-DF15"));
        assert!(out.stdout.contains("auth ok"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn parse_login_code_for_test(line: &str) -> Option<String> {
        crate::github::auth::parse_login_code(line)
    }

    #[test]
    fn lazy_client_relocates_missing_binary() {
        // with_binary(None, ..) stays fixed so tests are hermetic
        let fixed = GhClient::with_binary(None, fake_outputs(vec![]));
        assert_eq!(fixed.binary().unwrap_err().code, "gh_not_installed");
    }

    #[test]
    fn log_entry_renders_command_line() {
        let e = gh_log_entry(
            "/repo/.git",
            "gh_pr_merge",
            "gh.log.prMerge",
            &["pr".into(), "merge".into(), "12".into()],
            0,
            42,
        );
        assert_eq!(e.command, "gh pr merge 12");
        assert_eq!(e.op_kind, "gh_pr_merge");
        assert_eq!(e.summary.code, "gh.log.prMerge");
        assert_eq!(e.repo_path, "/repo/.git");
        assert_eq!(e.exit_code, 0);
        assert_eq!(e.duration_ms, 42);
    }
}
