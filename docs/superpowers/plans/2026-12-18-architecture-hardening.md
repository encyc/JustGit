# JustGit Architecture Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline) to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Remove the confirmed write-boundary, recovery, conflict and read-model defects, then close the structural/documentation debt that let them ship.

**Architecture:** Keep the existing `GitOperation → SimulationEngine → PlanExecutor → ops::invocations → GitAdapter` design. Harden its boundaries instead of replacing it: safe filesystem helpers, one repo write lock, backend preflight, durable journal progress, request generations in the React store. Refactors are behavior-preserving except where a listed regression requires a behavior change.

**Tech Stack:** Tauri 2, Rust, React 19, TypeScript, Zustand, Vitest, Cargo tests, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-18-architecture-hardening.md`

## Global Constraints

- Baseline HEAD is `37745cd`; work only on branch `arch-hardening`.
- Existing 304 frontend and 222 Rust tests must remain green.
- Git and gh always receive argv arrays, never a shell string.
- No force push, no push, no merges to `main`; no remote/network access needed.
- Cross-platform: filesystem hardening must compile on Unix and Windows, with
  Unix-only tests marked `#[cfg(unix)]`.
- Old journals must remain deserializable (`#[serde(default)]` on new fields).
- Preserve the user's unrelated untracked files in the source checkout.
- Prefer small TDD commits, one per task.

## Review Focus

1. A tracked symlink whose target is outside the worktree: reading it must not
   expose target contents and resolving it must not overwrite the target.
2. A stale simulation/refresh response arriving after a newer queue or repo:
   the older result must not be applied or shown.
3. A crash between a Git effect and journal persistence: rollback must not
   claim success unless the repo matches the pre-step checkpoint.
4. A conflict during `pull --rebase` or an interactive reword/squash: continue
   must finish the paused commit/todo rather than re-pick it or declare success.
5. A malformed IPC operation with `--exec=...`, `../`, or a missing object id:
   no command runs and no file outside the worktree changes.

---

### Task 1: Symlink-safe conflict reads and writes

**Files:**
- Modify: `src-tauri/src/git/paths.rs`
- Modify: `src-tauri/src/conflict/mod.rs`

**Interfaces:**
- Produces `git::paths::read_worktree_entry_no_follow(root: &Path, rel: &str) -> Result<Option<String>, GitError>`
- Produces `git::paths::write_worktree_entry_no_follow(root: &Path, rel: &str, content: &str) -> Result<(), GitError>`
- `ConflictManager::get_stages` calls the reader; `resolve_file` calls the writer.

- [x] Add Unix tests in `conflict/mod.rs`: a symlink `leak` points outside the repo; `get_stages` returns the link target text, not the outside file contents, and `resolve_file(KeepContent)` replaces the link, leaves the external file untouched, and stages the new blob.
- [x] Add path-helper tests for `../outside` and symlinked parent directories.
- [x] Run the new tests and confirm they fail against the old `read_to_string` / `std::fs::write` behavior.
- [x] Implement the two helpers: validate relative path, inspect every existing component with `symlink_metadata`, read a final symlink with `read_link` instead of following it, and atomically replace a final symlink/regular file without following it (preserve regular-file permissions when possible).
- [x] Re-run conflict tests and `cargo test --quiet`.
- [x] Commit: `fix(conflict): stop symlink traversal during resolution`.

### Task 2: Backend write lock, IPC validation and preflight gate

**Files:**
- Modify: `src-tauri/src/exec/executor.rs`
- Modify: `src-tauri/src/ops/mod.rs`
- Modify: `src-tauri/src/commands/mod.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/i18n/mod.rs`, `src/api/tauri.ts`

**Interfaces:**
- `ops::validate(operation: &GitOperation) -> Result<(), GitError>` rejects option-like refs, whitespace/control refs, bad OIDs, and relative-path escapes.
- `PlanExecutor::lock_direct_write(repo_path: &Path) -> Result<OwnedMutexGuard<()>, ExecError>` waits for the repo lock and rejects any pending journal state.
- `PlanExecutor::lock_conflict_write(repo_path: &Path) -> Result<OwnedMutexGuard<()>, ExecError>` waits for the lock and requires `ConflictPaused`.
- `apply_plan` runs the backend simulation after the fingerprint check and returns `ExecError::InvalidPlan` when `can_apply` is false.

- [x] Write Rust tests for rejected `Rebase { upstream: "--exec=..." }`, rejected `../` staging paths, accepted normal branch ops, and `apply_plan` refusing a fresh-fingerprint invalid plan.
- [x] Run the targeted tests (RED).
- [x] Implement `ops::validate` and call it at the start of `simulate_plan`'s loop and `execute_single_op`; validate all ref/hash/path fields used by commands.
- [x] Add `ExecError::InvalidPlan`, its API mapping, and the backend preflight simulation in `apply_plan`.
- [x] Convert `apply_hunk_patch`, `add_ignore_entry`, `resolve_conflict_file`, `restore_file_from_commit`, and `revert_file_in_commit` to async commands using the appropriate guard. Remove the unused `run_terminal_command` command and TS wrapper.
- [x] Add executor tests for direct-write lock rejection in a pending session and conflict-only guard behavior.
- [x] Run `cargo test --quiet`, `pnpm exec tsc --noEmit`, `pnpm test --run`.
- [x] Commit: `fix: enforce one guarded backend write boundary`.

### Task 3: File restore/revert and patch export correctness

**Files:**
- Modify: `src-tauri/src/commands/mod.rs`

**Interfaces:**
- Private testable helpers `restore_worktree_file_from_commit(&GitAdapter, &Path, &str, &str) -> Result<(), GitError>` and `revert_worktree_file_in_commit(...) -> Result<(), GitError>`.
- Private testable `export_patch_files(&GitAdapter, &Path, &[String], &Path) -> Result<Vec<String>, GitError>`.

- [x] Add command-module tests: restoring a deleted file; removing a file absent in the chosen commit; reverting a newly added file removes it; reverting a deletion restores it; invalid commit leaves files untouched; export of commit B from A→B→C returns one file whose subject is B; multi-export returns two non-colliding files.
- [x] Confirm those tests fail.
- [x] Use `run_allow_exit` for `cat-file -e`, validate with `ensure_oid` + `ensure_relative`, distinguish invalid commit from missing path, and remove missing worktree files via the no-follow helper.
- [x] Loop `git format-patch -1 --start-number <n> -o <dir> <hash>` per selected hash and aggregate its stdout paths.
- [x] Run command tests and full Rust suite.
- [x] Commit: `fix: repair file history actions and patch export`.

### Task 4: Resume pull-rebase and interactive-rebase conflicts correctly

**Files:**
- Modify: `src-tauri/src/exec/executor.rs`
- Modify: `src-tauri/src/exec/journal.rs` (only if the interactive phase marker is persisted there)

**Interfaces:**
- Pull of `PullMode::Rebase` follows the same pause/resume branch as `Rebase`, maps to `UndoKind::Rebase`, and never marks the step done until continue succeeds.
- Interactive rebase records whether the current pick already completed; resumed execution skips the pick and runs the reword/squash/fixup amend exactly once.

- [x] Add real-temp-repo tests:
  - local commit + upstream commit conflict on a file; `pull --rebase` returns `ConflictPaused`; resolving + `continue_after_conflict` completes; the journal is `Completed`.
  - interactive rebase with a RebaseStep::Reword conflict; after resolve + continue, the commit subject is the reword message and the other step is applied once.
  - interactive rebase with a Squash conflict; after resolve + continue, the final subject/content matches one folded commit.
- [x] Run those tests (RED).
- [x] Handle `Pull { mode: Rebase }` in `continue_after_conflict`/undo-kind selection.
- [x] Add a `pick_completed` phase to `InteractiveRun` (serde default), set it on resume, skip the pick when true, and execute the amend before advancing.
- [x] Re-run all executor tests and full suite.
- [x] Commit: `fix: resume pull and interactive rebase conflicts`.

### Task 5: Atomic journal, persisted undo progress and truthful checkpoint recovery

**Files:**
- Modify: `src-tauri/src/exec/journal.rs`
- Modify: `src-tauri/src/exec/executor.rs`

**Interfaces:**
- `ExecutionJournal::save` writes atomically (temp file, sync, rename) and preserves parseability of old journal JSON.
- `StepUndoRecord.done: bool` (`#[serde(default)]`) marks compensated records.
- Journal gets `pending_step_index: Option<usize>` and `pending_step_fingerprint: Option<RepoFingerprint>` (`#[serde(default)]`). `drive_queue` records both before running the step and clears them only after a completed step. Rollback checks the fingerprint after all undo records; a mismatch leaves `Recovery` with a clear error, never `Aborted`.

- [x] Write tests:
  - `ExecutionJournal` round-trips twice without losing the last write or leaving temp files; old JSON without new fields deserializes.
  - a rollback record already marked done is skipped; an undo that previously failed resumes at the remaining record and persists `done=true`.
  - a manually seeded executing journal whose pending checkpoint does not match the worktree cannot become `Aborted`.
- [x] Confirm failures on the old code.
- [x] Implement atomic save, `done` handling, per-undo journal saves, pending-step checkpoint capture/clear, and mismatch guard.
- [x] Keep existing rollback success tests green; run the whole Rust suite.
- [x] Commit: `fix(exec): make journal and rollback crash-aware`.

### Task 6: Latest-request-wins read model, trailing watcher, refetch and settings guard

**Files:**
- Modify: `src/store/useJustGitStore.ts`
- Modify: `src/components/DiffViewer.tsx`, `src/components/FilePreviewPane.tsx`
- Modify: `src-tauri/src/watcher/mod.rs`
- Modify: Rust tests or add tests in watcher module / `src/__tests__/useJustGitStore.test.ts`

**Interfaces:**
- Store tracks a repo read generation; `openRepo`, `refreshRepo`, `setActiveWorktree` ignore stale responses. `refreshRepo` never applies an older snapshot after a newer context/request.
- Store exposes `repoRevision` incremented on every snapshot replacement; DiffViewer and FilePreviewPane include it in their data-effect dependencies.
- Watcher has a trailing debounce state machine (unit-testable) that accumulates paths and emits the last event instead of dropping it.
- Store has `settingsLoadFailed: boolean`; failed loads set it; update/reset settings refuse to save and surface `settingsError`.

- [x] Add store tests with deferred promises: older refresh does not overwrite newer refresh; old repo response does not switch the active repo; `repoRevision` changes on snapshot updates; settings load failure blocks writes.
- [x] Add watcher state tests showing an event inside the debounce window is emitted after the quiet period and paths coalesce.
- [x] Run the targeted tests (RED).
- [x] Implement generation checks, repoRevision plumbing, trailing watcher debounce (worker/condvar), settings failure guard, and include repoRevision in Diff/Preview effect dependencies.
- [x] Run `pnpm test --run`, `pnpm exec tsc --noEmit`, `cargo test --quiet`.
- [x] Commit: `fix(ui): prevent stale repo reads and dropped changes`.

### Task 7: Remove dead plan queue, split dispatcher giants and add contract/lint/CI gates

**Files:**
- Modify: `src/store/useJustGitStore.ts`, `src/App.tsx`, affected tests; remove obsolete `planQueue` actions/state/i18n references
- Modify: `src-tauri/src/exec/executor.rs`, `src-tauri/src/sim/engine.rs` (extract operation-group methods)
- Create: `src/__tests__/ipcContract.test.ts`
- Create: lint/format config as needed; modify `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `package.json`

**Interfaces:**
- The only active write orchestration is `executeNow → simulatePlan → applyPlan`; dead queue state is removed and tests updated to assert the real path.
- `execute_single_op` dispatches to named helpers by operation domain; `simulate_step` dispatches to named helpers by operation domain; behavior unchanged.
- IPC contract test compares every frontend `invoke("name")` against `generate_handler![...]`.
- CI: frontend typecheck/test/build, Rust tests on Linux/macOS/Windows, format/lint; release runs the gates and version check for manual dispatch too.

- [x] Add the IPC contract test and watch it pass only after every invoke/handler name is covered; record intentional allowed differences.
- [x] Refactor `execute_single_op` and `simulate_step` into smaller domain methods in pure moves; run whole suites after refactor.
- [x] Remove plan-queue state/actions and dead i18n strings; update tests.
- [x] Add `typecheck`/`lint` scripts and accompanying config; install/run format+lint where possible.
- [x] Add CI/release gates and Windows `cargo test`.
- [x] Commit each coherent slice: `refactor: remove dead plan queue UI path`, `refactor: split operation dispatchers`, `ci: add contract and quality gates`.

### Task 8: Documentation truth pass

**Files:**
- Modify: `README.md`, `README.zh-CN.md`, `docs/git-ui-feature-matrix.md`
- Modify: `docs/superpowers/specs/2026-12-15-justgit-design.md` (mark superseded parts), implementation plan checklists as needed

**Interfaces:**
- README describes the actual single-operation preflight (no queue, no Before/After).
- Feature matrix statuses reflect the post-fix tree: 66 complete / 3 partial / 4 missing (73 rows, including the new commit-file context-menu row); rows 72/98/143 graduate to complete after the implementation fixes, while rows 39/122/123 remain partial.
- The architectural decision to remove the persistent plan queue is recorded in the spec/struck text.

- [x] Update matrix rows 39, 72, 98, 122, 123, 143 and headline count; fix roadmap contradictions and add the 4a9e741 feature.
- [x] Update both README feature sections and architecture language.
- [x] Add a short "this section is superseded" note to the old plan-queue design section.
- [x] Run grep for stale `PlanSidebar`, `Before/After`, "计划队列" claims and review remaining matches are intentionally historical.
- [x] Commit: `docs: align feature claims with shipped architecture`.

## Final Verification

- Run: `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm build`, `cargo test --manifest-path src-tauri/Cargo.toml`
- Run: `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings` if components are available
- Run: IPC contract test and new regression tests explicitly
- Get an independent reviewer to review the whole branch diff against the spec, then fix any Critical/Important finding with a failing test first
- Finish worktree branch per repository convention; do not push or merge to main.
