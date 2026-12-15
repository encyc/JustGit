# JustGit 设置页（Settings Modal）设计文档

**日期：** 2026-12-15  
**状态：** 待确认  
**关联：** 取代 `2026-12-15-justgit-gui-v2-design.md` 中「全局设置弹层 `GlobalSettingsPopover`」与「项目设置弹窗 `ProjectSettingsModal`」的交互形态；该文档关于设置文件位置（`~/.justgit/settings.json`）、原子写入、项目 key 用 `commonDir`、校验后保存的决策继续有效。

---

## 1. 意图与为什么

设置已经存得下东西，界面却没地方放：现在有两个入口、两种形态——右上角齿轮是一个只有「主题 + 语言」的小浮层，侧栏工具栏里的项目设置是一个只有「Worktree 根目录」的独立弹窗。再往里加任何一项，都没有合适的位置。

目标：用一个稍大的设置弹窗承载全部偏好——左侧 tab 分组，右侧显示所选 tab 的参数；全局项始终可见，当前项目的项在打开了仓库时出现。

## 2. 目标 / 非目标 / 反目标

**目标**

- 右上角齿轮打开设置弹窗（不再弹出小浮层）；左侧 rail 分「全局」与「当前项目」两组 tab，右侧 pane 显示所选 tab 的参数。
- 设置项：
  - **外观**：主题（跟随系统 / 浅色 / 深色）、语言（中文 / English）
  - **Diff 与预览**：默认 Diff 视图（行内 / 并排）、默认差异范围（仅 Diff 区域 / 整个文件）
  - **Git 行为**：Fetch 默认 `--prune`、Push 默认 `--set-upstream`、Stash 默认包含未跟踪文件
  - **命令日志**：保留条数（50 / 100 / 200 / 500）、Apply 完成后自动展开日志抽屉
  - **关于**：Git 版本（只读）、设置文件路径（只读）、JustGit 版本（只读）、恢复全局默认
  - **当前项目 · Worktree**：Worktree 根目录（原 `ProjectSettingsModal` 的内容搬进来）
- 除 Worktree 根目录的文本框外，所有改动**立即生效并持久化**（与今天齿轮里的主题/语言一致），没有「保存」按钮。
- 新增字段全部加在 `settings.global`；旧 `settings.json`（只有 `theme`/`locale`）加载时缺的字段取默认值，不报错。
- 侧栏里的项目设置图标保留为**快捷入口**：打开同一个弹窗并直接定位到「Worktree」tab。

**非目标**

- 不做设置搜索、不做快捷键自定义、不做「按仓库覆盖全局项」的通用机制（`projects` 映射仍只有 `worktreeRoot`）。
- 不改设置文件路径、格式版本号（`version` 仍为 1）、原子写入策略。
- 不引入新的配置存储，仍走 `get_settings` / `save_settings`。

**反目标**

- 不允许除 Worktree 输入框外的设置项需要点「保存」才不丢。
- 不把临时会话状态写回设置：用户在 Diff 工具栏临时切换行内/并排，只影响当前会话。
- 不在设置弹窗里放「操作类」入口（建分支、合并等），它只放偏好与只读信息。

## 3. 约束

- 前端 React 19 + Zustand；i18n 词典 `zh-CN`/`en-US` 双份，`t()` 的 key 由 `DictKey` 约束，另有 Rust `msg()`/`ApiError` code 的 parity 测试——新增文案必须两语言齐全，否则测试失败。
- 后端：`src-tauri/src/settings/mod.rs` 的 `Settings` / `GlobalSettings` 使用 `#[serde(rename_all = "camelCase")]`，`validate_settings` 在 `load` 与 `save` 两侧都会跑。
- 主题应用在 `App.tsx` 的 `useEffect`（`document.documentElement.dataset.theme`），语言同步 `documentElement.lang`；这两处不动。
- 既有测试：`src/__tests__/ShellNavigation.test.tsx`、`App.test.tsx` 覆盖 tab bar 与设置入口；`useJustGitStore.test.ts` 覆盖 `updateGlobalSettings`。测试里 `vi.mock("../api/tauri")` 的工厂要跟着新增的命令补 key。

## 4. 方案对比（用户已选定 A）

- **A（选定）**：单入口单弹窗。齿轮打开设置弹窗；左侧 rail 分「全局」「当前项目」两组，「当前项目」组只在打开了仓库（`snapshot?.commonDir` 存在）时出现，组标题带仓库名；侧栏项目设置图标作为快捷方式打开同一弹窗并定位到 `project.worktree`。
- **B**：弹窗只做全局，项目设置继续独立弹窗。两个入口两种形态，等于没解决本次要解决的问题。
- **C**：弹窗顶部加「全局 / 当前仓库」作用域 switch，rail 只列当前作用域的 tab。多一层作用域心智，tab 总量只有五六个时反而更绕。

## 5. 详细设计

### 5.1 弹窗外壳与入口

- 入口：`ProjectTabBar` 右侧齿轮按钮（组件改为接收 `onOpenSettings: () => void`，不再自己渲染浮层）。
- 打开状态在 `App.tsx`（与 `MergeModal` 等同样放局部 state）：`settingsOpen: boolean` 与 `settingsTab: SettingsTab`（打开时保留上次停留的 tab，初始 `"appearance"`）。侧栏 `onOpenProjectSettings` 改为 `setSettingsTab("project.worktree"); setSettingsOpen(true)`。
- 「当前项目」组出现的条件（设计者裁定）：`activeView === "workspace" && snapshot?.commonDir` 存在。不用单独的 `snapshot` 判断——`goHomeProjects` 只切 `activeView`，不清空 `snapshot`/`repoPath`，只看 `snapshot` 会让 Projects 首页也显示「当前项目」。
- 保留 tab 的兜底（设计者裁定）：若 `settingsTab` 是 `project.worktree` 但此刻没有当前项目（组不出现），右侧 pane 回落显示 `appearance`。不重置 `settingsTab`，下次打开项目时仍记得。
- 形态：居中遮罩 `fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4`；对话框 `w-full max-w-3xl h-[560px] max-h-[85vh]`，圆角 + `border border-subtle` + `bg-surface` + 阴影，与现有 Modal 风格一致。
- 结构：顶部标题栏（标题「设置」+ 右上角 ✕）；主体左右两栏——左侧 rail `w-44 shrink-0 border-r border-subtle`，右侧 pane `flex-1 min-w-0 overflow-y-auto`。
- 关闭：✕、点遮罩、`Esc`。打开时焦点进入对话框；rail 项是真实 `<button>`，可 Tab 遍历。
- **保存失败如何可见（设计者裁定）**：弹窗遮住了顶部的 `errorBanner`，所以在右侧 pane 底部留一条内联错误行（`text-danger`，用 `formatApiError` 格式化），显示最近一次改设置/保存失败的原因，成功一次后清除。为此 store 的 `updateGlobalSettings`、`updateProjectSettings`、`resetGlobalSettings` 改为返回 `Promise<boolean>`（保存成功为真，不向外抛异常；失败原因写入专用 `settingsError`，成功保存时清空，不再复用全局 `errorBanner`——弹窗打开时会清除上次残留的 `settingsError`）。`WorktreeTab` 只在返回真时显示「已保存」状态。
- rail 分组：组标题用小号大写风格（`text-[11px] uppercase tracking-wider text-ink-dim`）。第一组标题「全局」；若 `commonDir` 存在，第二组标题为「当前项目 · `<仓库名>`」（仓库名用 `baseName` 取 `snapshot.worktrees` 主 worktree 或 `repoPath` 的末段）。

```
┌─ 设置 ────────────────────────────────────────────── ✕ ─┐
│ 全局          │ 外观                                     │
│   外观        │ 主题                                     │
│   Diff 与预览 │ [跟随系统] [浅色] [深色]                 │
│   Git 行为    │ 语言                                     │
│   命令日志    │ [中文] [English]                         │
│   关于        │                                          │
│ ───────────   │                                          │
│ 当前项目·repo │                                          │
│   Worktree    │                                          │
└───────────────┴──────────────────────────────────────────┘
```

### 5.2 Tab、设置项与控件

tab key（`SettingsTab`）：`"appearance" | "diff" | "git" | "logs" | "about" | "project.worktree"`。

| tab | 设置项 | 字段（`settings.*`） | 控件 | 默认值 |
|---|---|---|---|---|
| `appearance` 外观 | 主题 | `global.theme`：`system` \| `light` \| `dark` | 三选分段按钮 | `system` |
| | 语言 | `global.locale`：`zh-CN` \| `en-US` | 二选分段按钮 | `zh-CN` |
| `diff` Diff 与预览 | 默认 Diff 视图 | `global.diffViewMode`：`inline` \| `split` | 二选分段按钮 | `inline` |
| | 默认差异范围 | `global.diffScope`：`diff` \| `full` | 二选分段按钮 | `diff` |
| `git` Git 行为 | Fetch 默认 `--prune` | `global.fetchPrune`: boolean | 开关 | `false` |
| | Push 默认 `--set-upstream` | `global.pushSetUpstream`: boolean | 开关 | `true` |
| | Stash 面板默认包含未跟踪文件 | `global.stashIncludeUntracked`: boolean | 开关 | `true` |
| `logs` 命令日志 | 历史加载条数上限 | `global.cliLogLimit`: number（50/100/200/500） | 四选分段按钮 | `100` |
| | 执行完成后自动展开日志抽屉 | `global.openLogOnApply`: boolean | 开关 | `false` |
| `about` 关于 | Git 版本 | 只读，来自 store `gitVersion` | 文本 | — |
| | 设置文件路径 | 只读，来自新增命令 `get_settings_path` | 文本（等宽） | — |
| | JustGit 版本 | 只读 `0.1.0`（构建期常量） | 文本 | — |
| | 恢复默认 | 按钮，重置 `global`（保留 `projects`），行内二次确认 | 按钮 | — |
| `project.worktree` Worktree | Worktree 根目录 | `projects[commonDir].worktreeRoot` | 文本框 + 行内错误 + 「保存」按钮 | `.worktrees` |

- 每个参数一行：左侧标签 + 一行说明（复用现有 `global.theme`/`global.language` 等键，新增项加 `settings.*` 键），右侧控件。
- 「恢复默认」：第一次点击按钮变成「确认恢复？撤销/确认」，确认后调 `resetGlobalSettings()`；不弹系统对话框。
- `project.worktree` 沿用现有行为：受控输入、本地校验、解释性提示（示例路径 + exclude 说明）、「保存」后 `updateProjectSettings(commonDir, { worktreeRoot })`。**保存后停留并显示已保存状态，不关闭弹窗**；点「取消」放弃编辑（回到已保存值）。
- 本地校验与 Rust `normalize_worktree_root` 对齐（设计者裁定）：拒绝空、绝对路径、`..`、以及规范化后为空的值（`.` 或全是 `.` 的段），统一用 `projectSettings.invalidRoot` 文案；Rust 仍保留 `settings_root_*` 错误作为最终守卫，返回 `false` 时内联错误行显示其文案。

### 5.3 新设置项如何被消费

- **`diffViewMode` / `diffScope`（DiffViewer）**：`viewMode` 与 `fullFile` 的**初始值**取设置；工具栏按钮仍可临时切换，只改组件本地状态，不回写设置（反目标）。组件挂载后设置变化不覆盖当前会话状态。
- **`fetchPrune` / `stashIncludeUntracked`（RemoteStashPanel）**：`prune`、`includeUntracked` 的 `useState` 初始值改为读 `settings.global.*`（现在分别是 `false`、`true`，默认值保持现状所以行为不变，只是可改）。**只作用于 RemoteStashPanel 的默认勾选**；`ChangesSection` 的「Stash 此文件」是按路径暂存，保持硬编码 `includeUntracked: true` 不动（设计者裁定：按路径 stash 未跟踪文件依赖这个标志，不能跟着设置关掉）。
- **`pushSetUpstream`（RemoteStashPanel）**：Push 按钮构造操作时 `setUpstream` 取 `settings.global.pushSetUpstream`（现在是硬编码 `true`）。
- **`cliLogLimit`（store）**：`loadCliLogs` 把 `limit` 从写死的 `100` 改为 `get().settings.global.cliLogLimit`。**语义是查询条数上限，不是存储裁剪**（设计者裁定）：`cli_logs.jsonl` 仍然只追加、不清理；改这个值后立即调一次 `loadCliLogs()`（在 `updateGlobalSettings` 里，patch 含 `cliLogLimit` 时）让界面马上反映。
- **`openLogOnApply`（store + CliLogDrawer）**：`CliLogDrawer` 的 `expanded` 状态上提到 store（新增 `cliLogExpanded: boolean` / `setCliLogExpanded`）；`applyOutcome` 在 `execution.state === "completed"` 且设置为真时把 `cliLogExpanded` 置 `true`；其余情况不动。**适用范围（设计者裁定）**：`applyOutcome` 的完成路径全部算——`applyPlan`（Apply 按钮）、`executeNow`（立即执行）、`continueAfterConflict`（冲突续做完成），所以文案用「执行完成后」而不是「Apply 完成后」。

### 5.4 设置模型与校验（Rust，`src-tauri/src/settings/mod.rs`）

- `GlobalSettings` 新增字段，全部带 `#[serde(default = "...")]` 与 `Default` 实现里的对应默认值：

  ```rust
  pub struct GlobalSettings {
      pub theme: String,
      pub locale: String,
      pub diff_view_mode: String,     // "inline" | "split"
      pub diff_scope: String,         // "diff" | "full"
      pub fetch_prune: bool,
      pub push_set_upstream: bool,
      pub stash_include_untracked: bool,
      pub cli_log_limit: u32,         // 10..=1000
      pub open_log_on_apply: bool,
  }
  ```

- `validate_settings` 增加：
  - `diff_view_mode` ∉ {`inline`,`split`} → `ApiError::new("settings_diff_view_invalid")`
  - `diff_scope` ∉ {`diff`,`full`} → `ApiError::new("settings_diff_scope_invalid")`
  - `cli_log_limit` 不在 `10..=1000` → `ApiError::new("settings_log_limit_invalid")`
  - theme / locale / worktreeRoot 校验不变。
- `settings.version` 保持 `1`：新字段靠 serde default 兼容旧文件，不做迁移。
- 新增只读命令 `get_settings_path`（`src-tauri/src/commands/mod.rs` + `lib.rs` 注册）：返回 `SettingsStore::default_store().path()` 的字符串，供「关于」tab 展示。

### 5.5 文件映射

| 文件 | 变更 |
|---|---|
| `src/components/settings/SettingsModal.tsx` | 新增：外壳（遮罩、标题、rail、pane 切换、Esc/遮罩关闭） |
| `src/components/settings/AppearanceTab.tsx` | 新增：主题 + 语言 |
| `src/components/settings/DiffTab.tsx` | 新增：默认视图 + 默认范围 |
| `src/components/settings/GitTab.tsx` | 新增：三个 Git 行为开关 |
| `src/components/settings/LogsTab.tsx` | 新增：保留条数 + 自动展开 |
| `src/components/settings/AboutTab.tsx` | 新增：只读信息 + 恢复默认 |
| `src/components/settings/WorktreeTab.tsx` | 新增：Worktree 根目录（搬自 `ProjectSettingsModal`） |
| `src/components/settings/controls.tsx` | 新增：`SettingRow`、`Switch`、`SegmentedControl` 小控件 |
| `src/components/GlobalSettingsPopover.tsx` | 删除 |
| `src/components/ProjectSettingsModal.tsx` | 删除（内容并入 `WorktreeTab`） |
| `src/components/ProjectTabBar.tsx` | 齿轮改为 `onOpenSettings` 回调 |
| `src/App.tsx` | `settingsOpen` / `settingsTab` state；渲染 `<SettingsModal>`；侧栏回调定位到 `project.worktree` |
| `src/components/DiffViewer.tsx` | `viewMode`/`fullFile` 初值取设置 |
| `src/components/RemoteStashPanel.tsx` | `prune`/`includeUntracked` 初值与 Push `setUpstream` 取设置 |
| `src/components/CliLogDrawer.tsx` | `expanded` 改用 store 的 `cliLogExpanded` |
| `src/store/useJustGitStore.ts` | 新增 `resetGlobalSettings`、`cliLogExpanded`/`setCliLogExpanded`；`updateGlobalSettings`/`updateProjectSettings`/`resetGlobalSettings` 返回 `Promise<boolean>`；`updateGlobalSettings` 在 patch 含 `cliLogLimit` 时重载日志，`resetGlobalSettings` 在默认值改变了 `cliLogLimit` 时同样重载；新增 `settingsError`/`clearSettingsError`；`loadCliLogs` 用 `cliLogLimit`；`applyOutcome` 用 `openLogOnApply` |
| `src/api/tauri.ts` | 新增 `getSettingsPath` |
| `src/types/git.ts` | `GlobalSettings` 新字段、`DiffViewMode`/`DiffScope` 字面量类型 |
| `src/i18n/index.ts` | 新增 `settings.*`、`errors.settings_*` 键（中英各一份） |
| `src-tauri/src/settings/mod.rs` | 新字段 + 默认值 + 校验 |
| `src-tauri/src/commands/mod.rs`、`src-tauri/src/lib.rs` | `get_settings_path` 命令与注册 |

### 5.6 测试

新增：

- `src/__tests__/SettingsModal.test.tsx`：rail 切换显示对应 pane；切主题调用 `updateGlobalSettings({ theme })`；`activeView === "projects"` 时即便有 `snapshot` 也不出现「当前项目」组，workspace 下出现且带仓库名；`settingsTab` 停在 `project.worktree` 但没有当前项目时回落显示「外观」；`project.worktree` 非法输入（含 `.`）显示 `projectSettings.invalidRoot`，合法保存调用 `updateProjectSettings`，返回 `false` 时显示内联错误且不显示「已保存」；「恢复默认」确认后调用 `resetGlobalSettings`；「关于」显示 Git 版本与设置路径；Esc 关闭。
- `useJustGitStore.test.ts` 补充：`resetGlobalSettings` 只重置 `global` 并保存；`updateGlobalSettings` 保存失败返回 `false` 且 `errorBanner` 有值；改 `cliLogLimit` 后立即以新 limit 调用 `queryCliLogs`；`loadCliLogs` 以 `cliLogLimit` 调用 `queryCliLogs`；`openLogOnApply` 为真时 `applyPlan` / `executeNow` / `continueAfterConflict` 完成都展开日志抽屉，为假时 `cliLogExpanded` 保持原状。
- Rust `settings` 测试补充：旧 JSON（只有 theme/locale）加载得到新字段默认值；非法 `diffViewMode` / `diffScope` / `cliLogLimit` 被 `validate_settings` 拒绝；`save` 后 `projects` 保留。
- `i18nParity.test.ts` 自动覆盖新增文案键与 `errors.settings_*`。

修改既有测试：

- `ShellNavigation.test.tsx` / `App.test.tsx`：针对齿轮与设置入口的断言改为设置弹窗；`ProjectTabBar` 多了必填的 `onOpenSettings` prop，直接渲染它的测试要传；`vi.mock("../api/tauri")` 工厂补 `getSettingsPath`。
- `CliLogDrawer.test.tsx`：`expanded` 进 store 后，`beforeEach` 要重置 `cliLogExpanded`。
- `useJustGitStore.test.ts`：断言 `settings.global` 整对象相等的地方补上新字段。

### 5.7 验收清单

- [x] 点右上角齿轮打开设置弹窗（不是浮层）；左侧两组 tab，点 tab 右侧显示对应参数
- [x] 未打开仓库时不显示「当前项目」组；打开仓库后显示，标题带仓库名
- [x] 主题、语言切换立即生效并写入 `settings.json`
- [x] Diff 默认视图/范围、三个 Git 行为开关、日志条数与自动展开都落盘，重启/重开后生效并影响对应控件
- [x] 旧 `settings.json`（只有 theme/locale）加载不报错，新字段取其默认值
- [x] Worktree 根目录仍可修改，非法值沿用现有错误文案；侧栏图标直接打开到该 tab
- [x] 「关于」显示 Git 版本、设置文件路径、JustGit 版本；「恢复默认」只重置全局项
- [x] `cargo test`、`npx vitest run`、`npx tsc --noEmit`、`pnpm build` 全绿

## 6. 留给实现者的

- 各 tab 的具体间距、图标选择、rail 选中态样式细节。
- rail 是否拆成 `settings/` 目录下的一文件一 tab（上表给了建议，可按实际调整）。
- `SettingsTab` 类型的落点（组件文件或 `types/git.ts`）。
- 焦点陷阱（focus trap）的具体实现方式；最低要求是打开后焦点进入对话框、Esc 可关闭。

## 7. 实现者检查后的裁定记录

写完后按流程请了一位没参与讨论的工程师只读检查，带回 5 个“不答就得猜”的问题；以下都是设计者裁定，已并入上面各节，不需要再问用户：

1. **保存失败要在弹窗里看得见**：内联错误行 + store 更新函数返回 `Promise<boolean>` + Worktree 本地校验与 Rust 对齐（§5.1、§5.2）。原设计让错误只进顶部 banner，会被遮罩挡住。
2. **`stashIncludeUntracked` 只作用于 RemoteStashPanel 的默认勾选**，`ChangesSection` 的按文件 stash 不动（§5.3）。
3. **「当前项目」组的条件是 `activeView === "workspace" && commonDir`**；`settingsTab` 停在项目 tab 而无当前项目时回落显示外观（§5.1）。
4. **`openLogOnApply` 覆盖全部 `applyOutcome` 完成路径**（Apply / 立即执行 / 冲突续做），文案改「执行完成后」（§5.3）。
5. **`cliLogLimit` 是查询上限不是存储裁剪**，文案改「历史加载条数上限」，改值后立即重载日志（§5.3）。
