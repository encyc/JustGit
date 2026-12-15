# JustGit GUI v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the v2 GUI iteration from `docs/superpowers/specs/2026-12-15-justgit-gui-v2-design.md`: `~/.justgit` settings, project worktree-root setting, collapsible sidebar with read-only branch focus + safe direct branch switch, inline commit/WIP file lists with a permanent Inline/Side-by-Side diff viewer, and Dark/Light + zh/en i18n including structured bilingual backend responses.

**Architecture:** Rust gains `i18n` (`Message`, `ApiError { code, message, detail }`) and `settings` (`~/.justgit/settings.json`) modules; domain structs switch Chinese-only fields to `Message` with tolerant deserialization for old persisted logs/journals. React switches to a three-column workspace (graph + inline details | diff viewer | plan sidebar) with CSS-variable theming (`[data-theme]`) and a `useI18n` dictionary; backend text is rendered with `pickMessage(Message)` from frontend dictionaries.

**Tech Stack:** Tauri v2, Rust, React 19, TypeScript, Zustand, Tailwind CSS v4, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-justgit-gui-v2-design.md`

## Global Constraints

- Git >= 2.38.0; never bypass `simulate_plan` preflight before writes.
- Settings file lives at `~/.justgit/settings.json`, atomic write, defaults `theme="system"`, `locale="zh-CN"`, project `worktreeRoot=".worktrees"`.
- Worktree safe branch name replaces `/` with `-`; in-repo worktree parent directory auto-added to `<commonDir>/info/exclude`.
- `ApiError` JSON: `{ code: string, message: { zh, en }, detail?: string }`; frontend stale-fingerprint branch checks `code === "fingerprint_mismatch"`.
- All user-facing frontend strings come from `src/i18n/index.ts`; all backend user-facing domain strings are `Message`.
- Tailwind tokens map through CSS variables via `@theme inline`; `[data-theme="light"]` overrides.
- Verification: `pnpm exec tsc --noEmit`, `pnpm test`, `cargo test`, `pnpm build` all pass.

## Review Focus

- Old `cli_logs.jsonl` (`summaryZh` string) and old journal files (`errorMessage` string / `warnings` strings) must still load after the type change, mapping to `Message { code: "legacy", params: { text } }`.
- Deleted/invalid settings file or invalid `worktreeRoot` (`../x`, absolute path) must fall back safely without crashing app startup.
- Diff parser must handle CRLF, `\ No newline at end of file`, binary diff, and empty diff without throwing.
- Narrow window (1024px) must keep graph and diff usable with the plan sidebar collapsed.
- Switching locale must immediately change backend-provided explanations/errors/log summaries without refetching.

---

### Task 1: Rust i18n + ApiError foundation

**Files:**
- Create: `src-tauri/src/i18n/mod.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/models/operations.rs`, `src-tauri/src/models/mod.rs`
- Test: unit tests inside `i18n/mod.rs`

**Interfaces:**
- Produces: `Message { pub code: String, pub params: Option<HashMap<String, String>> }` (Serialize/Deserialize camelCase-compatible `{code, params?}`; helper `Message::new(code)` / `Message::with_params(code, params)`), `ApiError { pub code: String, pub params: Option<HashMap<String, String>>, pub detail: Option<String> }` with `ApiError::new(code)`, `with_params`, `with_detail`.
- Produces: `models::{Message, FlagExplanation { flag, meaning: Message }, CliCommandSpec { summary: Message }, OperationExplanation { title: Message, consequence: Message }}`.

- [x] Write failing Rust test asserting `Message` JSON roundtrip (`code`, `params`) and `ApiError` JSON shape (`code`, `params`, `detail`).
- [x] Implement `src-tauri/src/i18n/mod.rs`, export from `lib.rs`, update `models/operations.rs` (remove `*_zh` fields, add `summary`/`meaning`/`title`/`consequence`).
- [x] Run `cargo test i18n` and update `models::operations::tests` JSON fixtures to new shapes.

### Task 2: Rust settings module + commands + worktree exclude

**Files:**
- Create: `src-tauri/src/settings/mod.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/commands/mod.rs`, `src-tauri/src/exec/executor.rs`
- Test: unit tests in `settings/mod.rs`, executor test for exclude.

**Interfaces:**
- Produces: `Settings { version, global: GlobalSettings { theme, locale }, projects: HashMap<String, ProjectSettings { worktree_root }> }`; `SettingsStore::new(path)` with `load() -> Settings`, `save(&Settings)`, default path `~/.justgit/settings.json`; validation normalizes `worktree_root` and rejects absolute/`..`.
- Produces Tauri commands `get_settings() -> Result<Settings, ApiError>`, `save_settings(settings) -> Result<(), ApiError>`.
- `execute_single_op` `WorktreeAdd`: if new path inside main worktree root, append `/<relative-parent>/` to `<commonDir>/info/exclude` when absent.

- [x] Write failing settings tests: missing file → defaults; save/load roundtrip; corrupt JSON → defaults; invalid worktreeRoot rejected; atomic file created under parent dir.
- [x] Implement settings module + commands; write failing executor test verifying `.worktrees/` entry appears in `info/exclude` after `worktreeAdd`, then implement exclude helper in executor.

### Task 3: Rust bilingual domain messages, errors, logs, journals

**Files:**
- Modify: `src-tauri/src/cli_explain/mod.rs`, `src-tauri/src/sim/engine.rs`, `src-tauri/src/exec/executor.rs`, `src-tauri/src/exec/journal.rs`, `src-tauri/src/git/adapter.rs`, `src-tauri/src/log/mod.rs`, `src-tauri/src/commands/mod.rs`
- Test: module tests updated + new compatibility tests.

**Interfaces:**
- All Tauri commands return `Result<T, ApiError>` (`impl From<GitError/ExecError/std::io::Error/...> for ApiError`).
- `StepSimulation.message: Message`; `ExecutionSnapshot.error_message: Option<Message>`, `error_detail: Option<String>`, `warnings: Vec<Message>`.
- `CommandLogEntry.summary: Message`; deserializer accepts legacy `summaryZh: string` and maps it to `Message { code: "legacy", params: { text } }`.
- Journal `error_message`/`warnings` use `Message` with legacy string deserialization mapped to `{ code: "legacy", params: { text } }`.

- [x] Update tests to assert both `zh`/`en` for representative explanations, simulation messages, errors, and old-log/journal compatibility.
- [x] Implement bilingual strings across explainer/sim/executor; map `ExecError::FingerprintMismatch` to `code = "fingerprint_mismatch"`; keep raw git stderr in `detail`; store structured journal fields.

### Task 4: Frontend types, API, i18n dictionary, theme tokens, store settings

**Files:**
- Modify: `src/types/git.ts`, `src/api/tauri.ts`, `src/styles/index.css`, `src/store/useJustGitStore.ts`
- Create: `src/i18n/index.ts`, `src/__tests__/i18nAndSettings.test.ts`
- Test: store tests + i18n tests.

**Interfaces:**
- Types: `Message`, `ApiError`, `ThemeMode`, `Locale`, `Settings`, `ProjectSettings`, `SelectedDiffFile = { source: "wip"; path: string } | { source: "commit"; hash: string; path: string }`.
- API: `getSettings()`, `saveSettings(settings)`; all other signatures unchanged except resulting types.
- Store: `settings`, `loadSettings()`, `updateGlobalSettings(patch)`, `updateProjectSettings(commonDir, patch)`, `focusedBranch`, `setFocusedBranch`, `selectedFile`, `selectFile`, `planSidebarOpen`, `setPlanSidebarOpen`, `formatApiError`; `applyPlan` stale check on `ApiError.code`.
- `src/i18n/index.ts`: `zhCN`/`enUS` dictionaries, `useI18n()` returning `{ locale, t, pick }`; `pickText(text, locale)`.
- CSS: `:root, [data-theme="dark"]` + `[data-theme="light"]` variables; `@theme inline` mapping colors to vars; light Diff/scrollbar colors.

- [x] Write failing tests for settings load/save/update, stale fingerprint by code, theme dataset application helper, and zh/en pick.
- [x] Implement types/api/i18n/tokens/store; keep default locale zh-CN so existing tests mostly continue.

### Task 5: Sidebar v2 + ProjectSettingsModal + GlobalSettingsPopover + TopActionBar

**Files:**
- Modify: `src/components/Sidebar.tsx`, `src/components/TopActionBar.tsx`, `src/components/ProjectTabBar.tsx`, `src/components/GuidedModals.tsx`, `src/App.tsx`
- Create: `src/components/ProjectSettingsModal.tsx`, `src/components/GlobalSettingsPopover.tsx`
- Test: `src/__tests__/ShellNavigation.test.tsx`, `src/__tests__/GuidedModals.test.tsx` updates + new settings tests.

**Interfaces:**
- Sidebar: three collapsible sections persisted in `localStorage` key `justgit:sidebar-collapsed`; branch row click toggles `focusedBranch` (no API mutation); worktree click `setActiveWorktree`; branch "切换" opens confirm dialog → `executeNow(branchSwitch)`; delete/remove stay `addOperation`.
- WorktreeAddModal default path `<mainRoot>/<project worktreeRoot>/<safeBranch>` (branch `/`→`-`); manual edit stops auto-update until reopen.
- ProjectSettingsModal saves `updateProjectSettings(commonDir, { worktreeRoot })`; TopActionBar gains 项目设置 button + plan-sidebar toggle; ProjectTabBar gains GlobalSettingsPopover (theme/locale).
- All strings through `t`/`pick`.

- [x] Update tests for collapse, branch focus (no simulate/apply), switch confirm → executeNow, worktree default path from settings, saving settings persists via `saveSettings`, theme/locale controls call settings save.
- [x] Implement components and i18n text replacement.

### Task 6: Diff parser + DiffViewer

**Files:**
- Create: `src/utils/diff.ts`, `src/components/DiffViewer.tsx`
- Test: `src/__tests__/diff.test.ts`, `src/__tests__/DiffViewer.test.tsx`

**Interfaces:**
- `parseUnifiedDiff(text): ParsedDiff` → `{ isBinary, hunks: [{ header, lines: [{ type: "add"|"del"|"context"|"meta", oldLine: number|null, newLine: number|null, content: string }] }] }`.
- `buildSideBySideRows(hunk): Array<{ left?: DiffRow; right?: DiffRow }>` pairing consecutive del/add lines.
- `DiffViewer` reads `selectedFile`, `snapshot`, `repoPath`, `activeWorktreePath`, `locale`; loads via `getFileDiff` / `getCommitDiff`; toggle Inline / Side by Side; empty/no-file states; line numbers; red/green classes.

- [x] Write failing parser tests (merge diff, CRLF, no-newline marker, binary, empty) and component tests (WIP diff staged flag, commit diff, toggle side-by-side columns).
- [x] Implement parser + viewer with i18n and token colors.

### Task 7: Inline details + GitGraph accordion + PlanSidebar + App three-column layout

**Files:**
- Create: `src/components/InlineDetailsPanel.tsx`, `src/components/PlanSidebar.tsx`
- Modify: `src/components/GitGraph.tsx`, `src/App.tsx`, `src/components/CliLogDrawer.tsx`, `src/components/ConflictResolver.tsx`, `src/components/ProjectHub.tsx`
- Delete: `src/components/InspectorPanel.tsx`, `src/__tests__/InspectorPanel.test.tsx` (replace with Inline/Plan tests)
- Test: `src/__tests__/GitGraph.test.tsx`, new `src/__tests__/InlineDetailsAndPlan.test.tsx`, `App.test.tsx` updates.

**Interfaces:**
- GitGraph: clicking commit/WIP row toggles inline expansion beneath that row (`InlineDetailsPanel`); branch focus dims non-reachable commits; preview toggle preserved.
- InlineDetailsPanel: commit meta + files (click sets `selectedFile {source:"commit", hash, path}`); WIP checkbox/file diff selection + commit composer (`立即 Apply` / `加入计划`) setting `selectedFile {source:"wip", path}`.
- PlanSidebar: right 340px plan-only panel; responsive collapse under 1200px; TopActionBar 计划(N) toggles it (overlay when narrow).
- App center layout: graph column | draggable DiffViewer | PlanSidebar; bottom CLI strip unchanged; all components i18n + pick.

- [x] Write failing tests: commit row click expands inline files, file click sets selectedFile and DiffViewer loads diff; WIP inline commit queue/apply; plan sidebar only; responsive plan collapse; i18n English switch renders English labels.
- [x] Implement components/layout; remove old InspectorPanel; update CliLogDrawer/ProjectHub/ConflictResolver text to i18n and `pick`.

### Task 8: Full verification and cleanup

- [x] Run `cargo test` (all Rust tests updated), `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm build`.
- [x] Browser smoke check (mock `__TAURI_INTERNALS__`) for Project Hub → workspace → expand commit → file diff → Inline/Side-by-Side → theme/locale switch.
- [x] Commit on a feature branch and update design doc/plan checkboxes.
