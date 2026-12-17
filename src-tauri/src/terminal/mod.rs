use crate::i18n::ApiError;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDataPayload {
    pub session_id: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExitPayload {
    pub session_id: String,
}

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default, Clone)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn spawn(
        &self,
        app: AppHandle,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<String, ApiError> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(4),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;

        #[cfg(target_os = "windows")]
        let mut cmd = {
            let shell = std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".to_string());
            CommandBuilder::new(shell)
        };

        #[cfg(not(target_os = "windows"))]
        let mut cmd = {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
            let mut c = CommandBuilder::new(shell);
            // Interactive login shell so user PATH, prompt, and aliases work naturally.
            c.arg("-l");
            c
        };

        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        if let Some(dir) = cwd {
            let path = PathBuf::from(&dir);
            if path.is_dir() {
                cmd.cwd(path);
            }
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;

        // Drop slave in parent so EOF propagates cleanly when child exits.
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;

        let session_id = Uuid::new_v4().to_string();
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;
            guard.insert(
                session_id.clone(),
                PtySession {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        let sessions_ref = self.sessions.clone();
        let sid = session_id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            // Keep incomplete UTF-8 trailing bytes across read boundaries.
            let mut pending: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let valid_len = match std::str::from_utf8(&pending) {
                            Ok(_) => pending.len(),
                            Err(err) => {
                                if err.error_len().is_some() {
                                    // Invalid byte sequence: flush lossy so we never stall.
                                    pending.len()
                                } else {
                                    err.valid_up_to()
                                }
                            }
                        };
                        if valid_len > 0 {
                            let chunk: Vec<u8> = pending.drain(..valid_len).collect();
                            let text = String::from_utf8_lossy(&chunk).to_string();
                            let _ = app.emit(
                                "terminal-data",
                                TerminalDataPayload {
                                    session_id: sid.clone(),
                                    data: text,
                                },
                            );
                        }
                    }
                    Err(_) => break,
                }
            }
            if !pending.is_empty() {
                let text = String::from_utf8_lossy(&pending).to_string();
                let _ = app.emit(
                    "terminal-data",
                    TerminalDataPayload {
                        session_id: sid.clone(),
                        data: text,
                    },
                );
            }
            if let Ok(mut guard) = sessions_ref.lock() {
                guard.remove(&sid);
            }
            let _ = app.emit("terminal-exit", TerminalExitPayload { session_id: sid });
        });

        Ok(session_id)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), ApiError> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;
        let Some(session) = guard.get_mut(session_id) else {
            return Ok(());
        };
        session
            .writer
            .write_all(data.as_bytes())
            .and_then(|_| session.writer.flush())
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), ApiError> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;
        let Some(session) = guard.get_mut(session_id) else {
            return Ok(());
        };
        session
            .master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))
    }

    pub fn kill(&self, session_id: &str) -> Result<(), ApiError> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|e| ApiError::new("io_error").with_detail(e.to_string()))?;
        if let Some(mut session) = guard.remove(session_id) {
            let _ = session.child.kill();
        }
        Ok(())
    }
}
