# JustGit Architecture Hardening Spec

**Status:** accepted for implementation  
**Baseline:** `37745cd` (v0.1.15)  
**Scope:** retire the trust and maintainability debt found in the 2026-12-18
architecture assessment.

## Goal

Make the safety promises that built JustGit true at the Rust boundary, make
failure recovery truthful and retryable, close the confirmed conflict/export
regressions, and make the documentation and CI describe the software that
actually ships.

## Requirements

### R1 — Safe conflict-file access

`ConflictManager` must never follow a symlink below the worktree when reading
or writing a conflicted path. Reading a symlink-format worktree entry returns
the link target text (the Git blob meaning), not the target file's contents.
Accepting a resolution replaces the link itself with a regular file and must
not change the link target.

### R2 — One protected write boundary

Every direct Git mutation exposed as a Tauri command must acquire the same
per-common-dir write lock as `PlanExecutor`. Direct writes are rejected while
a recovery/conflict session owns the repository; conflict resolution is allowed
only for a paused conflict. `apply_plan` must reject an operation list that
does not pass the backend simulation gate and must validate option-like refs,
invalid object ids and relative-path escapes before any mutation. The unused
`run_terminal_command` shell escape hatch is removed.

### R3 — Confirmed operation bugs

- restoring a file from a commit, and reverting a commit's change to one file,
  work when the path exists in the source and remove it safely when it does not;
- patch export emits exactly the selected commits with non-colliding names,
  including multi-selection.

### R4 — Conflict continuation

- `pull --rebase` conflicts resume through git's rebase continuation, and
  advance the journal only after the continuation succeeds;
- an interactive rebase that stops on a pick conflict resumes at the amend
  phase of the current todo step instead of picking the same commit again.
  Reword, squash and fixup must be applied after the conflict is resolved.

### R5 — Durable recovery

- journal writes are atomic (temp file + sync + rename) and never leave a
  half-written current journal;
- a successfully compensated undo record is persisted as completed and is
  skipped on retry;
- rollback verifies the working state against the pre-step checkpoint instead
  of claiming `Aborted` when a crash may have left an unrecorded effect.

### R6 — Fresh read model

- snapshot refreshes and worktree switches are latest-request-wins; stale
  responses cannot overwrite a newer repository context;
- watcher events use trailing debounce and do not silently drop the last change;
- open Diff and file-preview requests refetch when repository data changes;
- a failed settings load cannot be followed by a whole-file write of defaults.

### R7 — Maintainability and delivery gates

- remove the dead plan-queue store path and document the real single-operation
  preflight flow;
- split the two dispatcher giants into named operation-group functions and
  deepen shared helpers without changing behavior;
- add a TS↔Rust IPC name contract test, lint/format checks, a Windows test leg,
  and release-side verification;
- update the feature matrix, README files, design-spec pointers and roadmap
  checkboxes; record the intentional plan-queue removal.

## Non-goals

- no force push, bisect, submodule or LFS feature work;
- no visual redesign;
- no new persisted user settings or telemetry.

## Acceptance

All existing tests remain green. Each requirement has a RED→GREEN regression
test named in the implementation plan. `pnpm test`, `pnpm exec tsc --noEmit`,
`pnpm build`, `cargo test` pass on the final branch; formatting, lint and IPC
contract checks pass where the toolchain is available.
