# Settings Modal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用一个带左侧 tab 栏的设置弹窗取代现有「齿轮小浮层 + 项目设置弹窗」两个入口，并把 Diff 默认值、Git 行为默认值、命令日志条数与自动展开等新设置持久化到 `~/.justgit/settings.json`。

**Architecture:** 后端在 `GlobalSettings` 上加 7 个带 serde 默认值的字段并校验，新增只读命令 `get_settings_path`；前端把三个设置写入函数改成返回 `Promise<boolean>`，新增 `resetGlobalSettings` 与 `cliLogExpanded` 等 store 状态；UI 新增 `src/components/settings/` 目录（外壳 + 一 tab 一文件 + 共享控件），删除 `GlobalSettingsPopover.tsx` 与 `ProjectSettingsModal.tsx`。

**Tech Stack:** Rust（Tauri v2, serde）、React 19 + Zustand + TypeScript、Vitest + Testing Library、i18n 词典（zh-CN / en-US）+ `DictKey` 类型 + parity 测试。

**Spec:** `docs/superpowers/specs/2026-12-15-settings-page-design.md`

## Global Constraints

- 设置文件路径 `~/.justgit/settings.json`，`settings.version` 保持 `1`；旧文件缺字段时取默认值，不报错。
- 新字段 camelCase 序列化：`diffViewMode`(默认 `"inline"`)、`diffScope`(默认 `"diff"`)、`fetchPrune`(默认 `false`)、`pushSetUpstream`(默认 `true`)、`stashIncludeUntracked`(默认 `true`)、`cliLogLimit`(默认 `100`，合法 10..=1000)、`openLogOnApply`(默认 `false`)。
- 新增文案必须 zh-CN 与 en-US 各一份，占位符一致（`i18nParity.test.ts` 会查）；Rust 新错误码：`settings_diff_view_invalid`、`settings_diff_scope_invalid`、`settings_log_limit_invalid`（前端词典里是 `errors.<code>`）。
- 除 Worktree 根目录外，设置改动立即生效并 `saveSettings`，没有「保存」按钮。
- `t()` 的 key 受 `DictKey` 约束；不要写未在词典里出现的字面量 key。
- 每个任务结束都要 `cd src-tauri && cargo test` 与 `npx vitest run`、`npx tsc --noEmit` 全绿再提交。

## Review Focus

- **回首页后再开设置**：`goHomeProjects` 只切 `activeView`，不清 `snapshot`；「当前项目」组必须只在 `activeView === "workspace"` 且有 `commonDir` 时出现（Task 4 测试）。
- **旧版 settings.json**：只有 `theme`/`locale` 的文件加载后新字段必须是默认值，且原 theme/locale 保留（Task 1 测试）。
- **手改坏的 settings.json**：`load()` 在任意校验失败时回落整套默认设置（既有行为，新校验继承之）；`save()` 必须拒绝非法 `diffViewMode`/`diffScope`/`cliLogLimit`（Task 1 测试）。
- **保存失败**：read-only 文件 / 磁盘错误时，切换设置不能显示成功，且原因要在弹窗内可见（`settings-error` 行）（Task 3、Task 8 测试）。
- **改小 `cliLogLimit` 后立刻看日志抽屉**：改完要立即按新上限重新 `queryCliLogs`，不等下次刷新（Task 3 测试）。

---

### Task 1: Rust 设置模型——新字段、默认值、校验

**Files:**
- Modify: `src-tauri/src/settings/mod.rs`
- Modify: `src/i18n/index.ts`（仅补三个 `errors.settings_*` 键，parity 测试需要）

**Interfaces:**
- Consumes: 现有 `GlobalSettings`、`validate_settings`、`SettingsStore::{load,save}`
- Produces: `GlobalSettings { theme: String, locale: String, diff_view_mode: String, diff_scope: String, fetch_prune: bool, push_set_upstream: bool, stash_include_untracked: bool, cli_log_limit: u32, open_log_on_apply: bool }`

- [ ] **Step 1: 写失败测试**（`src-tauri/src/settings/mod.rs` 的 `mod tests` 内）

```rust
#[test]
fn legacy_settings_file_gets_defaults_for_new_global_fields() {
    let tmp = TempDir::new().unwrap();
    let path = tmp.path().join("settings.json");
    std::fs::write(
        &path,
        r#"{"version":1,"global":{"theme":"dark","locale":"en-US"},"projects":{}}"#,
    )
    .unwrap();
    let loaded = SettingsStore::new(path).load();
    assert_eq!(loaded.global.theme, "dark");
    assert_eq!(loaded.global.locale, "en-US");
    assert_eq!(loaded.global.diff_view_mode, "inline");
    assert_eq!(loaded.global.diff_scope, "diff");
    assert!(!loaded.global.fetch_prune);
    assert!(loaded.global.push_set_upstream);
    assert!(loaded.global.stash_include_untracked);
    assert_eq!(loaded.global.cli_log_limit, 100);
    assert!(!loaded.global.open_log_on_apply);
}

#[test]
fn validate_rejects_unknown_diff_view_scope_and_log_limit() {
    let mut s = Settings::default();
    s.global.diff_view_mode = "wat".into();
    assert_eq!(validate_settings(&mut s).unwrap_err().code, "settings_diff_view_invalid");
    let mut s = Settings::default();
    s.global.diff_scope = "side".into();
    assert_eq!(validate_settings(&mut s).unwrap_err().code, "settings_diff_scope_invalid");
    let mut s = Settings::default();
    s.global.cli_log_limit = 5;
    assert_eq!(validate_settings(&mut s).unwrap_err().code, "settings_log_limit_invalid");
}

#[test]
fn invalid_new_field_in_file_falls_back_to_defaults() {
    let tmp = TempDir::new().unwrap();
    let path = tmp.path().join("settings.json");
    std::fs::write(
        &path,
        r#"{"version":1,"global":{"theme":"dark","locale":"en-US","diffViewMode":"wat"},"projects":{}}"#,
    )
    .unwrap();
    let loaded = SettingsStore::new(path).load();
    assert_eq!(loaded.global.theme, "system");
    assert_eq!(loaded.global.diff_view_mode, "inline");
}
```

- [ ] **Step 2: 运行确认失败**：`cd src-tauri && cargo test settings::` → 编译失败（缺字段）。

- [ ] **Step 3: 实现**：给 `GlobalSettings` 加 7 个字段，每个 `#[serde(default = "…")]` 指向小函数（如 `fn default_diff_view_mode() -> String { "inline".into() }`、`fn default_log_limit() -> u32 { 100 }`、`fn default_true() -> bool { true }`），并把 `impl Default for GlobalSettings` 补齐成同样取值。在 `validate_settings` 的 theme/locale 校验之后追加：

```rust
if !matches!(settings.global.diff_view_mode.as_str(), "inline" | "split") {
    return Err(ApiError::new("settings_diff_view_invalid"));
}
if !matches!(settings.global.diff_scope.as_str(), "diff" | "full") {
    return Err(ApiError::new("settings_diff_scope_invalid"));
}
if !(10..=1000).contains(&settings.global.cli_log_limit) {
    return Err(ApiError::new("settings_log_limit_invalid"));
}
```

同时往 `src/i18n/index.ts` 的 zhCN 与 enUS 各加三行 `errors.settings_diff_view_invalid` / `errors.settings_diff_scope_invalid` / `errors.settings_log_limit_invalid`（中文如「Diff 视图设置无效」，英文 "Invalid diff view setting" 等）。

- [ ] **Step 4: 验证**：`cd src-tauri && cargo test settings::` 通过；`npx vitest run src/__tests__/i18nParity.test.ts` 通过；`npx tsc --noEmit` 通过。
- [ ] **Step 5: Commit**：`feat(settings): extend global settings with diff, git and log defaults`

---

### Task 2: Rust 只读命令 `get_settings_path`

**Files:**
- Modify: `src-tauri/src/commands/mod.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `crate::settings::default_settings_path() -> PathBuf`
- Produces: Tauri 命令 `get_settings_path() -> String`（返回 `~/.justgit/settings.json` 的绝对路径）

- [ ] **Step 1: 实现**：在 `commands/mod.rs` 加：

```rust
#[tauri::command]
pub fn get_settings_path() -> String {
    crate::settings::default_settings_path()
        .to_string_lossy()
        .to_string()
}
```

并在 `lib.rs` 的 `generate_handler![…]` 里加 `commands::get_settings_path,`。

- [ ] **Step 2: 验证**：`cd src-tauri && cargo build` 无错误无 warning；`cargo test` 通过。
- [ ] **Step 3: Commit**：`feat(settings): expose settings file path command`

---

### Task 3: 前端设置类型、store 语义与日志抽屉状态上提

**Files:**
- Modify: `src/types/git.ts`
- Modify: `src/api/tauri.ts`
- Modify: `src/store/useJustGitStore.ts`
- Modify: `src/components/CliLogDrawer.tsx`
- Modify: `src/__tests__/useJustGitStore.test.ts`、`src/__tests__/CliLogDrawer.test.tsx`
- Modify: 所有 `src/__tests__/*.test.*` 的 `vi.mock("../api/tauri")` 工厂（补 `getSettingsPath: vi.fn(),`）

**Interfaces:**
- Consumes: Task 1 的字段、Task 2 的命令
- Produces:
  - `type DiffViewMode = "inline" | "split"`、`type DiffScope = "diff" | "full"`
  - `GlobalSettings` 含 7 个新字段；`getSettingsPath(): Promise<string>`
  - store：`updateGlobalSettings(patch: Partial<GlobalSettings>): Promise<boolean>`、`updateProjectSettings(projectKey: string, patch: Partial<ProjectSettings>): Promise<boolean>`、`resetGlobalSettings(): Promise<boolean>`、`cliLogExpanded: boolean`、`setCliLogExpanded(expanded: boolean): void`
  - `DEFAULT_SETTINGS.global` 是新字段默认值的唯一来源

- [ ] **Step 1: 写失败测试**（`useJustGitStore.test.ts` 新增，`CliLogDrawer.test.tsx` 的 `beforeEach` 加 `useJustGitStore.setState({ cliLogExpanded: false })`）

```ts
it("updateGlobalSettings returns false and keeps the error banner when saving fails", async () => {
  vi.mocked(tauriApi.saveSettings).mockRejectedValue({
    code: "io_error",
    detail: "read-only",
  });
  const ok = await useJustGitStore.getState().updateGlobalSettings({ theme: "dark" });
  expect(ok).toBe(false);
  expect(useJustGitStore.getState().errorBanner).toContain("read-only");
});

it("resetGlobalSettings restores global defaults and keeps project settings", async () => {
  const store = useJustGitStore.getState();
  useJustGitStore.setState({
    settings: {
      ...store.settings,
      global: { ...store.settings.global, theme: "dark", locale: "en-US", cliLogLimit: 500 },
      projects: { "/repo/.git": { worktreeRoot: ".wt" } },
    },
  });
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  const ok = await useJustGitStore.getState().resetGlobalSettings();
  expect(ok).toBe(true);
  expect(useJustGitStore.getState().settings.global).toEqual(
    expect.objectContaining({ theme: "system", locale: "zh-CN", cliLogLimit: 100 })
  );
  expect(useJustGitStore.getState().settings.projects).toEqual({ "/repo/.git": { worktreeRoot: ".wt" } });
});

it("loadCliLogs passes the configured history limit", async () => {
  useJustGitStore.setState({
    settings: {
      ...useJustGitStore.getState().settings,
      global: { ...useJustGitStore.getState().settings.global, cliLogLimit: 200 },
    },
  });
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  await useJustGitStore.getState().loadCliLogs();
  expect(tauriApi.queryCliLogs).toHaveBeenCalledWith("/repo", null, 200);
});

it("changing cliLogLimit reloads the CLI log immediately", async () => {
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  vi.clearAllMocks();
  await useJustGitStore.getState().updateGlobalSettings({ cliLogLimit: 500 });
  expect(tauriApi.queryCliLogs).toHaveBeenCalledWith("/repo", null, 500);
});

it("openLogOnApply expands the log drawer after a completed apply", async () => {
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.applyPlan).mockResolvedValue(
    planOutcome(makeSnapshot("/repo", false), { sessionId: "s1" })
  );
  useJustGitStore.setState({
    cliLogExpanded: false,
    settings: {
      ...useJustGitStore.getState().settings,
      global: { ...useJustGitStore.getState().settings.global, openLogOnApply: true },
    },
  });
  await useJustGitStore.getState().executeNow({
    id: "op-1",
    worktreePath: "/repo",
    kind: { type: "commit", files: ["a.ts"], message: "feat: a" },
  });
  expect(useJustGitStore.getState().cliLogExpanded).toBe(true);
});
```

- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/useJustGitStore.test.ts` → 缺属性/方法。

- [ ] **Step 3: 实现**
  1. `types/git.ts`：加 `DiffViewMode`/`DiffScope` 两个类型与 `GlobalSettings` 7 个字段。
  2. `api/tauri.ts`：`export const getSettingsPath = (): Promise<string> => invoke("get_settings_path");`
  3. `useJustGitStore.ts`：
     - `DEFAULT_SETTINGS.global` 补齐 7 个默认值（见 Global Constraints）。
     - `loadSettings` 合并默认值：`global: { ...DEFAULT_SETTINGS.global, ...loaded.global }`。
     - 三个 mutator 改为 `async … : Promise<boolean>`；成功 `set({ errorBanner: null })` 并 `return true`，失败 `set({ errorBanner: … })` 并 `return false`。
     - `updateGlobalSettings` 成功且 `patch.cliLogLimit !== undefined` 时 `await get().loadCliLogs()`。
     - 新增 `resetGlobalSettings`：`next = { ...prev, global: { ...DEFAULT_SETTINGS.global } }`（保留 `projects`），乐观 set 后 `api.saveSettings(next)`。
     - 新增状态 `cliLogExpanded: false` 与 `setCliLogExpanded: (expanded) => set({ cliLogExpanded: expanded })`。
     - `loadCliLogs` 的 limit 改为 `get().settings.global.cliLogLimit`。
     - `applyOutcome` 里：`const openLog = get().settings.global.openLogOnApply && outcome.execution.state === "completed";`，`set({ …, ...(openLog ? { cliLogExpanded: true } : {}), ...extra })`。
  4. `CliLogDrawer.tsx`：删掉本地 `useState`，改用 store 的 `cliLogExpanded` / `setCliLogExpanded`。
  5. 测试 fixture：`useJustGitStore.test.ts` 里 `getSettings` mock 的返回值补新字段，并把断言 `settings.global` 整对象相等处补新字段；所有测试工厂补 `getSettingsPath: vi.fn(),`。

- [ ] **Step 4: 验证**：`npx tsc --noEmit` 与 `npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): widen settings store API and lift CLI log drawer state`

---

### Task 4: 设置弹窗外壳、共享控件、外观 tab，并接上两个入口

**Files:**
- Create: `src/components/settings/controls.tsx`、`SettingsModal.tsx`、`AppearanceTab.tsx`
- Modify: `src/components/ProjectTabBar.tsx`、`src/App.tsx`
- Delete: `src/components/GlobalSettingsPopover.tsx`
- Modify: `src/__tests__/ShellNavigation.test.tsx`、`src/__tests__/App.test.tsx`
- Create: `src/__tests__/SettingsModal.test.tsx`
- Modify: `src/i18n/index.ts`

**Interfaces:**
- Consumes: Task 3 的 store（`updateGlobalSettings` 等）
- Produces:
  - `type SettingsTab = "appearance" | "diff" | "git" | "logs" | "about" | "project.worktree"`（从 `SettingsModal.tsx` 导出）
  - `SettingsModal(props: { isOpen: boolean; tab: SettingsTab; onTabChange: (tab: SettingsTab) => void; onClose: () => void })`
  - `ProjectTabBar(props: { onOpenSettings: () => void })`
  - `controls.tsx`：`SettingRow({ label, hint?, children })`、`SegmentedControl<T extends string | number>({ value, options: { value: T; label: string }[], onChange, ariaLabel? })`（按钮 `aria-pressed`）、`Switch({ checked, onChange, label })`（`role="switch"` + `aria-checked` + `aria-label`）
  - 测试 id：`settings-modal`、`settings-rail`、`settings-pane`、`settings-error`、每项 `settings-tab-<tab key>`

- [ ] **Step 1: 写失败测试**（新建 `src/__tests__/SettingsModal.test.tsx`，带 `vi.mock("../api/tauri")` 工厂，含 `getSettingsPath`；store 里设 `repoPath: "/repo"`、`activeWorktreePath: "/repo"`、`snapshot: makeSnapshot()`、`activeView: "workspace"`、`settings` 默认值、`saveSettings` mock resolve）

```tsx
it("shows the global tabs and the appearance params", () => {
  render(<Harness />);           // Harness 持有 settingsOpen/tab state，默认打开到 appearance
  expect(screen.getByTestId("settings-modal")).toBeInTheDocument();
  expect(screen.getByTestId("settings-tab-appearance")).toBeInTheDocument();
  expect(screen.getByTestId("settings-tab-about")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "深色" })).toBeInTheDocument();
});

it("switches the pane when a rail tab is clicked", () => {
  render(<Harness />);
  fireEvent.click(screen.getByTestId("settings-tab-about"));
  expect(screen.getByTestId("settings-pane")).toHaveTextContent("关于");
});

it("changing the theme saves immediately", async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "深色" }));
  await waitFor(() => expect(tauriApi.saveSettings).toHaveBeenCalled());
  expect(useJustGitStore.getState().settings.global.theme).toBe("dark");
});

it("hides the current-project group when no repository is open", () => {
  useJustGitStore.setState({ activeView: "projects" });   // snapshot 仍在，模拟 goHomeProjects
  render(<Harness />);
  expect(screen.queryByTestId("settings-tab-project.worktree")).not.toBeInTheDocument();
});

it("shows the current-project group with the repo name in the workspace", () => {
  render(<Harness />);
  expect(screen.getByTestId("settings-tab-project.worktree")).toBeInTheDocument();
  expect(screen.getByText(/当前项目 · repo/)).toBeInTheDocument();
});

it("falls back to appearance when the retained tab is a project tab but no project is open", () => {
  useJustGitStore.setState({ activeView: "projects" });
  render(<Harness tab="project.worktree" />);
  expect(screen.getByTestId("settings-pane")).toHaveTextContent("外观");
});

it("closes on Escape and on overlay click", () => {
  render(<Harness />);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();
});
```

- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/SettingsModal.test.tsx` → 组件不存在。

- [ ] **Step 3: 实现**
  - `controls.tsx`：按上面签名实现三个控件（样式沿用现有 `bg-elevated border-lane-0/50` 选中态、`bg-canvas border-subtle` 未选态）。
  - `AppearanceTab.tsx`：两行 `SettingRow`——主题 `SegmentedControl<ThemeMode>`（label 用 ``t(`global.theme.${mode}`)``，onChange `void updateGlobalSettings({ theme })`）与语言 `SegmentedControl<Locale>`（中文/English，onChange `void updateGlobalSettings({ locale })`）。
  - `SettingsModal.tsx`：`if (!isOpen) return null`；打开时 `window.addEventListener("keydown", …Escape→onClose)`；外层 `fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4`、`data-testid="settings-modal"`、`onClick={onClose}`；对话框 `w-full max-w-3xl h-[560px] max-h-[85vh] bg-surface border border-subtle rounded-xl flex flex-col overflow-hidden`、`role="dialog" aria-modal="true"`、`onClick={(e) => e.stopPropagation()}`；标题栏 `t("settings.title")` + ✕（`aria-label={t("settings.close")}`）；主体 `flex flex-1 min-h-0`：rail（`w-44 shrink-0 border-r border-subtle p-2 space-y-0.5`，组标题用 `t("settings.group.global")` / `t("settings.group.project", { name })`，rail 项是 `<button data-testid={`settings-tab-${key}`}>`，选中态 `bg-elevated text-ink`）；pane（`flex-1 min-w-0 overflow-y-auto p-5 space-y-5`，`data-testid="settings-pane"`，顶部 tab 标题 `t(labelKey)`，主体按 `effectiveTab` 分支渲染（本任务只有 `appearance`，其余 tab 留给后续任务加 `{tab === "diff" && <DiffTab />}` 等分支），底部 `{errorBanner && <p data-testid="settings-error" className="text-[11px] text-danger">{errorBanner}</p>}`）。`effectiveTab = tab === "project.worktree" && !hasProject ? "appearance" : tab`，`hasProject = activeView === "workspace" && !!snapshot?.commonDir`。仓库名用 `baseName(snapshot?.worktrees.find((w) => w.isMain)?.path ?? repoPath)`。
  - 文案（zh/en 各一份）：`settings.title` 设置/Settings、`settings.close` 关闭设置/Close settings、`settings.group.global` 全局/Global、`settings.group.project` `当前项目 · {{name}}`/`Current project · {{name}}`、`settings.tab.appearance` 外观/Appearance、`settings.tab.diff` Diff 与预览/Diff & preview、`settings.tab.git` Git 行为/Git behavior、`settings.tab.logs` 命令日志/Command log、`settings.tab.about` 关于/About、`settings.tab.worktree` Worktree/Worktree。
  - `ProjectTabBar.tsx`：接收 `onOpenSettings`，删掉 `GlobalSettingsPopover`，原位置换成齿轮按钮（`title`/`aria-label` 仍用 `t("tabbar.settings")`）。
  - `App.tsx`：删 `ProjectSettingsModal` 引入与 `projectSettingsOpen`；加 `settingsOpen`/`settingsTab` state；`<ProjectTabBar onOpenSettings={() => setSettingsOpen(true)} />`；Sidebar 的 `onOpenProjectSettings` 改为 `setSettingsTab("project.worktree"); setSettingsOpen(true)`；文末渲染 `<SettingsModal isOpen={settingsOpen} tab={settingsTab} onTabChange={setSettingsTab} onClose={() => setSettingsOpen(false)} />`（此时 `project.worktree` 分支未实现，先不渲染内容）。
  - 删除 `GlobalSettingsPopover.tsx`。
  - 更新既有测试：`ShellNavigation.test.tsx` 给 `<ProjectTabBar />` 传 `onOpenSettings={() => {}}`；`App.test.tsx` 把断言 `global-settings-popover` 改为点击齿轮后出现 `settings-modal`。

- [ ] **Step 4: 验证**：`npx tsc --noEmit`、`npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): add tabbed settings modal shell and appearance tab`

---

### Task 5: Diff 与预览 tab，并让 DiffViewer 的初值取设置

**Files:**
- Create: `src/components/settings/DiffTab.tsx`
- Modify: `src/components/settings/SettingsModal.tsx`、`src/components/DiffViewer.tsx`、`src/i18n/index.ts`
- Modify: `src/__tests__/SettingsModal.test.tsx`、`src/__tests__/DiffViewer.test.tsx`

**Interfaces:**
- Consumes: Task 4 的 `SettingRow`/`SegmentedControl`、`SettingsTab`
- Produces: `DiffTab()`；DiffViewer 的 `viewMode`/`fullFile` 初值来自 `settings.global.diffViewMode` / `diffScope === "full"`

- [ ] **Step 1: 写失败测试**

```tsx
// SettingsModal.test.tsx
it("persists the default diff view and scope", async () => {
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  render(<Harness tab="diff" />);
  fireEvent.click(screen.getByRole("button", { name: "并排" }));
  await waitFor(() =>
    expect(useJustGitStore.getState().settings.global.diffViewMode).toBe("split")
  );
  fireEvent.click(screen.getByRole("button", { name: "整个文件" }));
  await waitFor(() =>
    expect(useJustGitStore.getState().settings.global.diffScope).toBe("full")
  );
});

// DiffViewer.test.tsx（新增）
it("starts in split view with whole-file context when settings say so", async () => {
  useJustGitStore.setState({
    settings: {
      ...useJustGitStore.getState().settings,
      global: { ...useJustGitStore.getState().settings.global, diffViewMode: "split", diffScope: "full" },
    },
    selectedFile: { source: "wip", path: "a.ts" },
  });
  render(<DiffViewer />);
  await waitFor(() =>
    expect(tauriApi.fetchDiff).toHaveBeenCalledWith(
      { source: "wip", path: "a.ts" },
      "/repo",
      { staged: false, fullContext: true }
    )
  );
  expect(screen.getByRole("button", { name: "Side by Side" })).toHaveAttribute("aria-pressed", "true");
});
```

- [ ] **Step 2: 运行确认失败**：`npx vitest run src/__tests__/SettingsModal.test.tsx src/__tests__/DiffViewer.test.tsx`。

- [ ] **Step 3: 实现**
  - `DiffTab.tsx`：两行——`settings.diff.view`（`SegmentedControl<DiffViewMode>`，选项 `inline`/`split`，文案 `settings.diff.view.inline` 行内/Inline、`settings.diff.view.split` 并排/Side by side）与 `settings.diff.scope`（`SegmentedControl<DiffScope>`，`diff`/`full`，文案 `settings.diff.scope.diff` 仅 Diff 区域/Diff only、`settings.diff.scope.full` 整个文件/Whole file），各自 `onChange` 调 `void updateGlobalSettings({ diffViewMode: … })` / `{ diffScope: … }`。`SettingsModal.tsx` 加 `{effectiveTab === "diff" && <DiffTab />}`。
  - 文案 key：`settings.diff.view` 默认 Diff 视图/Default diff view、`settings.diff.view.inline` 行内/Inline、`settings.diff.view.split` 并排/Side by side、`settings.diff.scope` 默认差异范围/Default diff scope、`settings.diff.scope.diff` 仅 Diff 区域/Diff only、`settings.diff.scope.full` 整个文件/Whole file。
  - `DiffViewer.tsx`：`useState<"inline" | "split">(settings.global.diffViewMode)`、`useState(settings.global.diffScope === "full")`；不改工具栏按钮逻辑（只改本地状态）。

- [ ] **Step 4: 验证**：`npx tsc --noEmit`、`npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): add diff defaults tab and use them as DiffViewer initial state`

---

### Task 6: Git 行为 tab，并把它接进 RemoteStashPanel

**Files:**
- Create: `src/components/settings/GitTab.tsx`
- Modify: `src/components/settings/SettingsModal.tsx`、`src/components/RemoteStashPanel.tsx`、`src/i18n/index.ts`
- Create: `src/__tests__/RemoteStashPanel.test.tsx`
- Modify: `src/__tests__/SettingsModal.test.tsx`

**Interfaces:**
- Consumes: `Switch`、`SettingRow`、`SettingsTab`
- Produces: `GitTab()`；`RemoteStashPanel` 的 `prune` / `includeUntracked` 初值读 `settings.global.fetchPrune` / `stashIncludeUntracked`，Push 操作 `setUpstream` 读 `settings.global.pushSetUpstream`

- [ ] **Step 1: 写失败测试**

```tsx
// SettingsModal.test.tsx
it("toggles git behavior defaults and saves", async () => {
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  render(<Harness tab="git" />);
  fireEvent.click(screen.getByRole("switch", { name: "Fetch 默认 --prune" }));
  await waitFor(() => expect(useJustGitStore.getState().settings.global.fetchPrune).toBe(true));
  fireEvent.click(screen.getByRole("switch", { name: "Push 默认 --set-upstream" }));
  await waitFor(() => expect(useJustGitStore.getState().settings.global.pushSetUpstream).toBe(false));
});

// RemoteStashPanel.test.tsx（新建，mock ../api/tauri，store 设 snapshot/activeWorktreePath/default settings，渲染 <RemoteStashPanel />）
it("reads fetch/stash defaults from settings", () => {
  useJustGitStore.setState({
    settings: {
      ...useJustGitStore.getState().settings,
      global: {
        ...useJustGitStore.getState().settings.global,
        fetchPrune: true,
        stashIncludeUntracked: false,
      },
    },
  });
  render(<RemoteStashPanel />);
  expect(screen.getByLabelText("Prune")).toBeChecked();   // 用该文件里 prune 复选框现有的 aria-label/title 文本
  expect(screen.getByLabelText("包含未跟踪文件")).not.toBeChecked();
});
```

（`RemoteStashPanel` 里复选框现有文案来自 `t("sidebar.prune")` 与 includeUntracked 的现有标签；实现者按现有可访问名断言，若现有 label 不匹配则改用 `getByRole("checkbox")` + 顺序断言。）

- [ ] **Step 2: 运行确认失败**。

- [ ] **Step 3: 实现**
  - `GitTab.tsx`：三行 `SettingRow` + `Switch`——`settings.git.fetchPrune`（Fetch 默认 `--prune` / Fetch with `--prune` by default）、`settings.git.pushSetUpstream`（Push 默认 `--set-upstream` / Push sets upstream by default）、`settings.git.stashIncludeUntracked`（Stash 面板默认包含未跟踪文件 / Stash panel includes untracked files by default），`onChange` 调 `void updateGlobalSettings({ … })`。每行带一句 `hint`（新 key `settings.git.*Hint`）。
  - `SettingsModal.tsx` 加 `{effectiveTab === "git" && <GitTab />}`。
  - `RemoteStashPanel.tsx`：`const { snapshot, activeWorktreePath, executeNow, settings } = useJustGitStore();`，`prune` / `includeUntracked` 初值取设置，Push 的 `setUpstream: settings.global.pushSetUpstream`。`ChangesSection.tsx` 的按文件 stash **不改**。

- [ ] **Step 4: 验证**：`npx tsc --noEmit`、`npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): add git behavior tab and use defaults in RemoteStashPanel`

---

### Task 7: 命令日志 tab

**Files:**
- Create: `src/components/settings/LogsTab.tsx`
- Modify: `src/components/settings/SettingsModal.tsx`、`src/i18n/index.ts`
- Modify: `src/__tests__/SettingsModal.test.tsx`

**Interfaces:**
- Consumes: `SegmentedControl`、`Switch`、`SettingRow`
- Produces: `LogsTab()`

- [ ] **Step 1: 写失败测试**

```tsx
it("changes the history limit and the auto-expand switch", async () => {
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  render(<Harness tab="logs" />);
  fireEvent.click(screen.getByRole("button", { name: "200" }));
  await waitFor(() => expect(useJustGitStore.getState().settings.global.cliLogLimit).toBe(200));
  expect(tauriApi.queryCliLogs).toHaveBeenCalledWith("/repo", null, 200);
  fireEvent.click(screen.getByRole("switch", { name: "执行完成后自动展开日志抽屉" }));
  await waitFor(() => expect(useJustGitStore.getState().settings.global.openLogOnApply).toBe(true));
});
```

- [ ] **Step 2: 运行确认失败**。

- [ ] **Step 3: 实现**：`LogsTab.tsx` 两行——`settings.logs.limit` 历史加载条数上限/History load limit，`SegmentedControl<number>` 选项 `50/100/200/500`（label 为数字字符串），onChange `void updateGlobalSettings({ cliLogLimit: value })`；`settings.logs.openOnApply` 执行完成后自动展开日志抽屉/Auto-expand the log drawer after a completed execution，`Switch`，onChange `void updateGlobalSettings({ openLogOnApply: next })`。每行带 `hint`（`settings.logs.limitHint`、`settings.logs.openOnApplyHint`）。`SettingsModal.tsx` 加 `{effectiveTab === "logs" && <LogsTab />}`。

- [ ] **Step 4: 验证**：`npx tsc --noEmit`、`npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): add command log tab`

---

### Task 8: 当前项目 · Worktree tab，删除项目设置弹窗，侧栏图标改快捷入口

**Files:**
- Create: `src/components/settings/WorktreeTab.tsx`
- Modify: `src/components/settings/SettingsModal.tsx`、`src/App.tsx`、`src/i18n/index.ts`
- Delete: `src/components/ProjectSettingsModal.tsx`
- Modify: `src/__tests__/SettingsModal.test.tsx`

**Interfaces:**
- Consumes: `projectSettingsFor(settings, commonDir)`（store 导出）、`updateProjectSettings(commonDir, { worktreeRoot }) => Promise<boolean>`
- Produces: `WorktreeTab()`；测试 id `worktree-saved`（仅保存成功后渲染）

- [ ] **Step 1: 写失败测试**

```tsx
it("rejects a '.' worktree root and saves a valid one", async () => {
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  render(<Harness tab="project.worktree" />);
  const input = screen.getByPlaceholderText(".worktrees");
  fireEvent.change(input, { target: { value: "." } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(screen.getByText("Worktree 根目录必须是仓库内的相对路径")).toBeInTheDocument(); // projectSettings.invalidRoot 现有文案
  fireEvent.change(input, { target: { value: ".wt" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.getByTestId("worktree-saved")).toBeInTheDocument());
  expect(useJustGitStore.getState().settings.projects["/repo/.git"]).toEqual({ worktreeRoot: ".wt" });
});

it("shows the inline error and no saved marker when the backend rejects the save", async () => {
  vi.mocked(tauriApi.saveSettings).mockRejectedValue({
    code: "settings_root_parent",
    params: {},
  });
  render(<Harness tab="project.worktree" />);
  fireEvent.change(screen.getByPlaceholderText(".worktrees"), { target: { value: ".wt" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.getByTestId("settings-error")).toBeInTheDocument());
  expect(screen.queryByTestId("worktree-saved")).not.toBeInTheDocument();
});

it("opens the worktree tab from the sidebar shortcut", () => {
  // 在 App.test.tsx 或 ShellNavigation.test.tsx 里断言：点击 aria-label 为 top.projectSettings 的按钮后出现 settings-modal 且 pane 标题是 Worktree
});
```

- [ ] **Step 2: 运行确认失败**。

- [ ] **Step 3: 实现**
  - 把 `ProjectSettingsModal.tsx` 的表单搬进 `WorktreeTab.tsx`：受控 `root`、本地 `error`（`projectSettings.invalidRoot` 文案）、`saved` 状态、`useEffect` 在 `commonDir` 变化时重置。校验规则与 Rust `normalize_worktree_root` 对齐：trim、`\` → `/`，拒绝空、以 `/` 开头或盘符开头、任一段为 `..`、以及去掉空段与 `.` 段后为空（即 `.` 不合法）。
  - 「保存」：校验通过后 `const ok = await updateProjectSettings(commonDir, { worktreeRoot: normalized })`，`ok` 时 `setSaved(true)`，否则 `setSaved(false)`；成功时渲染 `<p data-testid="worktree-saved">{t("settings.worktree.saved")}</p>`。「取消」恢复为 `projectSettingsFor(settings, commonDir).worktreeRoot` 并清 `saved`/`error`。
  - 保留 `projectSettings.worktreeRoot`、`projectSettings.worktreeRootHint`、`projectSettings.excludeHint` 文案与示例路径计算（`mainRoot` 取主 worktree 路径）。
  - 新文案：`settings.worktree.saved` 已保存/Saved。
  - `SettingsModal.tsx` 加 `{effectiveTab === "project.worktree" && hasProject && <WorktreeTab />}`。
  - 删除 `ProjectSettingsModal.tsx` 并从 `App.tsx` 移除引用（Task 4 已移除渲染，这里删文件）。
  - `App.tsx` 的侧栏快捷入口已在 Task 4 改为定位 `project.worktree`；在 `App.test.tsx`/`ShellNavigation.test.tsx` 加一条断言覆盖它。

- [ ] **Step 4: 验证**：`npx tsc --noEmit`、`npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): add project worktree tab and drop the standalone project settings modal`

---

### Task 9: 关于 tab

**Files:**
- Create: `src/components/settings/AboutTab.tsx`
- Modify: `src/components/settings/SettingsModal.tsx`、`src/i18n/index.ts`
- Modify: `src/__tests__/SettingsModal.test.tsx`

**Interfaces:**
- Consumes: `gitVersion`（store）、`getSettingsPath()`（api）、`resetGlobalSettings()`（store）
- Produces: `AboutTab()`

- [ ] **Step 1: 写失败测试**

```tsx
it("shows git version and settings path, and restores global defaults after confirmation", async () => {
  vi.mocked(tauriApi.getSettingsPath).mockResolvedValue("/Users/me/.justgit/settings.json");
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  useJustGitStore.setState({
    gitVersion: { major: 2, minor: 54, patch: 0, raw: "git version 2.54.0" },
  });
  render(<Harness tab="about" />);
  expect(screen.getByText("2.54.0")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByText("/Users/me/.justgit/settings.json")).toBeInTheDocument()
  );
  expect(screen.getByText("0.1.0")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));
  fireEvent.click(screen.getByRole("button", { name: "确认恢复" }));
  await waitFor(() => expect(tauriApi.saveSettings).toHaveBeenCalled());
  expect(useJustGitStore.getState().settings.global.theme).toBe("system");
});
```

- [ ] **Step 2: 运行确认失败**。

- [ ] **Step 3: 实现**
  - `AboutTab.tsx`：三行只读 `SettingRow`——`settings.about.gitVersion`（`gitVersion ? `${major}.${minor}.${patch}` : "—"`）、`settings.about.settingsPath`（`useEffect` 调 `getSettingsPath()` 存本地 state，等宽字体 `<span className="font-mono">`）、`settings.about.appVersion`（常量 `"0.1.0"`）。底部恢复默认区：`confirming` 本地状态——首次按钮文案 `settings.about.reset`（恢复默认/Restore defaults），点击后换成 `settings.about.resetConfirm`（确认恢复/Restore）与 `common.cancel`；确认后 `const ok = await resetGlobalSettings()`，`ok` 时显示 `settings.about.resetDone`（已恢复默认/Defaults restored）。
  - `SettingsModal.tsx` 加 `{effectiveTab === "about" && <AboutTab />}`。
  - 文案 key：`settings.about.gitVersion` Git 版本/Git version、`settings.about.settingsPath` 设置文件路径/Settings file、`settings.about.appVersion` JustGit 版本/JustGit version、`settings.about.reset` 恢复默认/Restore defaults、`settings.about.resetConfirm` 确认恢复/Restore、`settings.about.resetDone` 已恢复默认/Defaults restored。

- [ ] **Step 4: 验证**：`npx tsc --noEmit`、`npx vitest run` 全绿。
- [ ] **Step 5: Commit**：`feat(settings): add about tab with reset-to-defaults`

---

### Task 10: 全量验证与收尾

**Files:**
- Modify: `docs/superpowers/specs/2026-12-15-settings-page-design.md`（把 §5.7 验收清单逐条打勾）

**Interfaces:**
- Consumes: Tasks 1–9
- Produces: 全绿验证结果

- [ ] **Step 1:** `cd src-tauri && cargo test` → 全部 passed、无 warning。
- [ ] **Step 2:** `npx vitest run` → 全部 passed；`npx tsc --noEmit` → 无输出；`pnpm build` → 构建成功。
- [ ] **Step 3:** 对照 spec §5.7 验收清单逐条确认，勾上复选框。
- [ ] **Step 4:** 确认 `src/components/GlobalSettingsPopover.tsx` 与 `src/components/ProjectSettingsModal.tsx` 已删除且无残留引用（`grep -rn "GlobalSettingsPopover\|ProjectSettingsModal" src`）。
- [ ] **Step 5: Commit**：`docs: tick settings page acceptance checklist`
