# JustGit Interaction P0 Implementation Plan

> **For agentic workers:** Use `executing-plans` to implement task-by-task. Steps use `- [ ]`.

**Goal:** 为 JustGit 增加统一动作目录、命令面板、作用域快捷键和可搜索帮助。

**Architecture:** 纯函数负责查询解析、匹配与键位匹配；React 组件只负责展示和键盘导航；`App.tsx` 用现有 store/modal 回调组装动作条目，不新增 Git 写路径。

**Tech Stack:** React 19、TypeScript、Zustand、Vitest + Testing Library、Tailwind。

**Spec:** `docs/superpowers/specs/2026-12-18-interaction-p0-design.md`

## Global Constraints

- 不触碰当前工作树中已有的无关未提交改动。
- 不自动提交或推送。
- 新增界面文案必须同时补 `zh-CN` 与 `en-US`，并保持 i18n parity 测试通过。
- 所有写操作仍走 `useJustGitStore.executeNow` 的模拟与 fingerprint 链路。

## Review Focus

- 输入框/终端中按 `?`、`c` 等单字母时不得触发动作。
- 模态层或命令面板打开时，背景的全局快捷键不得抢键。
- 快照刷新后，已打开面板里的分支/提交/文件条目不得执行过期对象；面板关闭时清理结果。

### Task 1: 纯动作查询与键位模型

**Files:** Create `src/commands/model.ts`, `src/__tests__/commandModel.test.ts`.

- [x] 写测试：`parsePaletteQuery(" @ main ")` 解析出分支模式和 `main`；空串与 `>` 是命令模式；`#`、`/` 同理。
- [x] 运行新测试确认因模块不存在失败。
- [x] 实现 `parsePaletteQuery`、`searchEntries`、`matchesBinding`、`formatBinding`、`isEditableTarget`。
- [x] 运行测试确认按标题、关键词、快捷键匹配且空查询保持原顺序。

### Task 2: 命令面板

**Files:** Create `src/components/CommandPalette.tsx`, `src/__tests__/CommandPalette.test.tsx`.

- [x] 写测试：输入过滤；ArrowDown + Enter 调用选中项且先关闭；Escape 关闭并把焦点还给 opener；禁用项显示原因且不执行。
- [x] 运行确认失败。
- [x] 实现带 `role="dialog"`/`aria-modal` 的面板、自动聚焦、模式提示、分组、结果计数、空结果、无匹配和页脚键盘提示。
- [x] 运行测试确认通过。

### Task 3: 可搜索快捷键帮助

**Files:** Create `src/components/ShortcutHelp.tsx`, `src/__tests__/ShortcutHelp.test.tsx`.

- [x] 写测试：只显示有键位的动作；搜索标题/键位能过滤；`scope="workspace"` 时不显示其他作用域；Escape 关闭。
- [x] 运行确认失败。
- [x] 实现帮助面板、搜索框、作用域标签与空状态，沿用同一组 `CommandEntry`。
- [x] 运行测试确认通过。

### Task 4: App 接入、动态模式与确认

**Files:** Modify `src/App.tsx`, `src/components/TopContextBar.tsx`, `src/i18n/index.ts`, add integration tests.

- [x] 写失败测试：App 中按 `Cmd/Ctrl+Shift+P` 打开面板；`@` 列表选分支出现确认而不直接写；`#` 选择提交只切换 target；输入框内单字母不触发。
- [x] 建立 `commands` 数据：npm 常见的 Pull/Push/Refresh、新建分支/Merge/Cherry-pick/交互式 Rebase、聚焦提交信息、侧栏/终端、设置/首页/帮助。
- [x] 将面板和帮助挂到 App 根部；全局 keydown 按当前状态判断可用性，排除文本输入和模态层。
- [x] 动态提供已加载提交、分支、工作区文件；分支切换走确认并随后 `executeNow`。
- [x] 顶栏加显眼的命令入口按钮（同一 `openPalette` 回调），快捷键帮助可从命令面板与按钮到达。
- [x] 在 `ChangesSection` 的提交快捷键提示中按平台提供文案。

### Task 5: 验证与收尾

- [x] `pnpm typecheck`
- [x] `pnpm exec vitest run --exclude '.agents/**' --exclude 'node_modules/**'`
- [x] `pnpm lint`、`pnpm format:check`
- [x] `pnpm build`
- [x] `git diff --check`，检查未覆盖原有修改。

## 第三批：Blame 行归属

### Task 6: 将 Blame 从预览栏移到 Diff 左侧

**Files:** Modify `src/components/DiffViewer.tsx`, `src/components/DiffContent.tsx`,
`src/components/FilePreviewPane.tsx`, `src/styles/index.css`; add `src/utils/blame.ts`.

- [x] 先写测试：选中文件后立即请求 blame；作者按人着色；commit 与 worktree 使用正确 root；
  失败时 Diff 仍可用并可重试；预览栏不再出现 blame 开关。
- [x] 在 Diff 左槽渲染作者和短 commit；同一文件内为每个作者分配不同主题色，未提交行单独标注。
- [x] 读取失败显示可重试提示，但不影响 Diff 的加载、hunk 操作与预览。
- [x] 移除预览栏的 blame 按钮、状态与请求。
- [x] `pnpm typecheck`、相关测试、全量测试、lint、format、build 与 `git diff --check`。
