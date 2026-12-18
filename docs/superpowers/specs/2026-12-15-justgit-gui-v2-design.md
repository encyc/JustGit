# JustGit GUI v2 交互与国际化设计文档

> **注（2026-12-15）：** 全局设置弹层 `GlobalSettingsPopover` 与项目设置弹窗 `ProjectSettingsModal` 的交互形态已被 `2026-12-15-settings-page-design.md` 取代（统一为设置弹窗），本文件其余决策继续有效。
>
> **注（2026-12-18）：** 本文中的计划队列、`PlanSidebar`、计划数量和「加入队列」等设计已由 `5e7c2fe` 及 2026-12-18 架构加固取代；当前是单次动作确认后经后端预检立即执行。其余布局、主题与 i18n 决策仍可参考。现状请以 [README](../../../README.zh-CN.md) 与 [2026-12-18 架构加固规格](2026-12-18-architecture-hardening.md) 为准。

**日期：** 2026-12-15  
**适用阶段：** M1 GUI 重构第二迭代  
**关联文档：** [2026-12-15-justgit-design.md](2026-12-15-justgit-design.md)、[2026-12-15-justgit-gui-design.md](2026-12-15-justgit-gui-design.md)

---

## 1. 背景与目标

v1 GUI 实现了多项目标签与五区工作台，但实际使用中暴露出四个问题：

1. 新建 Worktree 默认路径写成 `${repoPath}-wt`，不符合常见约定，也缺少项目级配置入口。
2. 侧边栏分组不可折叠；点击分支/worktree 的语义不清晰，查看提交与真正切换分支混在一起。
3. 右侧检查器单列且信息层级过浅：查看 commit 修改文件与 Diff 需要反复折叠，不支持 VSCode 式 Inline / Side-by-Side Diff。
4. 只有暗色主题与中文文案，未建立主题与国际化基础。

本次迭代目标：

- 全局/项目设置持久化到 `~/.justgit/settings.json`，项目设置可配置默认 Worktree 根目录（默认 `.worktrees`）。
- 侧边栏分组可折叠；分支点击 = 只读聚焦图谱；worktree 点击 = 切换查看目标；写操作语义清晰。
- 中间工作区常驻「图谱 + Diff」：点击 commit / `// WIP` 在图谱行下方内联展开文件列表，点击文件在右侧 Diff 查看器展示 Inline / Side-by-Side Diff；右侧栏只保留计划队列。
- 建立 Dark/Light（跟随系统）主题与中英文体系：后端返回英文结构化消息码（`Message` / `ApiError`），前端词典渲染中英文。

---

## 2. 非目标

- 不引入远端同步 / Stash（仍为 M3 预留）。
- 不引入语法高亮引擎作为本次硬性要求（Diff 先实现完整解析、行号、红绿行与双栏对齐；语法高亮作为后续增强点）。
- 不做团队共享配置（设置文件为机器本地用户级）。
- 不改变 Git 操作安全模型：写入仍必须经过 `simulate_plan` 预检，不做隐式 stash / force push。

---

## 3. 设计决策与方案对比

### 3.1 设置存储：`~/.justgit/settings.json`（用户选定）

- **方案 A（选中）**：Rust 端统一读写 `~/.justgit/settings.json`；原子写入（临时文件 + rename）。
- 方案 B：存 `localStorage` / Tauri app data。被否决：用户明确要求 `~/.justgit/`，且 Rust 层可统一提供给后端功能（如 locale）。
- 方案 C：仓库存 `.justgit/config.json`。被否决：会污染仓库，且项目设置应属于本机用户。

结构：

```json
{
  "version": 1,
  "global": { "theme": "system", "locale": "zh-CN" },
  "projects": {
    "/path/to/repo/.git": { "worktreeRoot": ".worktrees" }
  }
}
```

- 项目 key 使用仓库 `commonDir`（同一仓库所有 worktree 共享一份项目设置）。
- 缺失或损坏时回退默认值：`theme = "system"`、`locale = "zh-CN"`、默认项目 `worktreeRoot = ".worktrees"`。
- `worktreeRoot` 必须是仓库内相对路径（拒绝绝对路径与 `..`），保存前规范化去除首尾 `/`。
- 设置页保存时写入该文件；Tauri 命令：`get_settings`、`save_settings`。

### 3.2 默认 Worktree 路径与 `.git/info/exclude`

- 计算方式：`<主 worktree 根目录>/<worktreeRoot>/<branch 安全名>`，分支名中的 `/` 替换为 `-`（例如 `feat/login` → `.worktrees/feat-login`）。
- `WorktreeAddModal` 打开或分支名变化时自动推导默认路径；用户手动修改路径后不再覆盖，直到弹窗重新打开。
- 后端执行 `worktreeAdd` 时，若新路径位于主 worktree 根目录内，自动把其相对父目录（如 `.worktrees/`）追加到 `<commonDir>/info/exclude`（去重），避免污染 `git status`。

### 3.3 中间区域布局：图谱内联展开 + Diff 常驻 + 右侧仅计划（用户选定）

```text
┌────────────┬────────────────────────────────────────────────┬──────────────┐
│ 左侧栏 232  │ 中间工作区                                      │ 右侧栏 340    │
│            │ ┌────────────────────────┬────────────────────┐ │ 计划队列      │
│ ▾ 工作区    │ │ 图谱（常驻）             │ Diff 查看器（常驻） │ │ 步骤 + 徽章   │
│ ▾ 本地分支  │ │  ●─╮ Merge ...         │ [Inline][Split]    │ │ 上移/下移/删  │
│ ▾ 远端/Stash│ │  ● │ ▼ 展开：提交信息+文件 │ 行号 + 红绿行      │ │ Apply Plan    │
│            │ │      ● feat ...        │                    │ │ 清空计划      │
│            │ │  ● init ...            │                    │ │              │
│            │ └────────────────────────┴────────────────────┘ │              │
├────────────┴────────────────────────────────────────────────┴──────────────┤
│ 底部 CLI 学习条（折叠 34px / 展开 220px）                                      │
└────────────────────────────────────────────────────────────────────────────┘
```

- 一次只展开一个目标（手风琴）：点击 commit 行在其下方内联展开提交元信息 + 修改文件列表；点击 `// WIP` 行在下方内联展开 WIP 文件列表（虚拟勾选、外部已暂存标记）+ 提交说明框 + `立即 Apply` / `加入计划`。
- 点击文件行设置全局 `selectedFile`，右侧 Diff 查看器即时加载并渲染：
  - WIP 文件调用 `get_file_diff`（外部已暂存且 worktree 干净时传 `staged=true`）；
  - Commit 文件调用 `get_commit_diff`。
- Diff 查看器支持 `Inline`（统一 diff：旧行号 / 新行号 / 标记 / 内容）与 `Side by Side`（两栏对齐：del 与 add 按顺序配对，不足处留空占位）切换；无选中文件时显示空状态。
- 图谱与 Diff 之间提供可拖拽分隔条（常规窗口下 Diff 最小 320px、图谱最小 360px）。
- 右侧栏 `PlanSidebar` 只显示计划队列（原 `InspectorPanel` 的「详情」迁入图谱内联展开）。TopActionBar 的 `计划 (N)` 按钮用于展开/收起右侧栏。
- 窄窗口（`window.innerWidth < 1200`，窗口最小宽度仍为 1024px）下，右侧栏默认收起（仍可手动展开，展开时作为浮层覆盖在中间区域右侧），图谱与 Diff 最小宽度放宽到 280px，不修改 `tauri.conf.json` 的 `minWidth`。

### 3.4 侧边栏折叠与点击语义

- `工作区（Worktrees）`、`本地分支`、`远端 / Stash` 三个分组均可折叠/展开，折叠状态记在 `localStorage`（`justgit:sidebar-collapsed`），默认全部展开。
- Worktree 行点击 = 切换当前查看的 worktree（纯视图切换，`setActiveWorktree`），无 Git 写入、不进计划。
- 分支行点击 = 只读聚焦：高亮该分支可达的提交（按 `headOid` 沿 `parents` 遍历），其余提交降低不透明度；再次点击或点击图谱顶部清除聚焦。不调用任何 Git 写命令。
- 关于 `git switch`：它改写当前 worktree 的 HEAD 与工作目录文件，是真实写操作，可能影响同一 worktree 目录中的 Agent/编辑器。
  - **切换分支按钮**（仅对未检出分支显示）：打开确认弹窗，说明将影响当前 worktree 工作目录；确认后走 `executeNow`（先 `simulate_plan` 预检，通过后 `apply_plan`），失败在错误横幅展示原因；不进入计划队列。
  - 删除分支、移除 Worktree、Merge、新建分支/Worktree 等仍走计划队列/双轨弹窗。
  - `branchSwitch` 仍是计划队列的合法操作类型，`MergeModal` 的「前置切分支步骤」继续通过 `prependOperations` 写入队列；仅侧边栏的快捷切换走确认后立即执行。

### 3.5 主题（Dark / Light / System）

- `settings.global.theme` 取值 `system | light | dark`。App 启动读取设置：`system` 时按 `matchMedia('(prefers-color-scheme: dark)')` 解析并在系统切换时更新；应用到 `document.documentElement.dataset.theme = "dark" | "light"`。
- CSS Token 改为 `:root, [data-theme="dark"]` 定义暗色变量，`[data-theme="light"]` 覆盖浅色变量；Tailwind v4 使用 `@theme inline` 映射 `--color-*` 到 CSS 变量，保证运行时切换即时生效。
- 浅色色板：`--bg-canvas: #FFFFFF`、`--bg-surface: #F6F8FA`、`--bg-tabbar: #EEF1F5`、`--bg-elevated: #E6EAF0`、`--border-subtle: #D5DBE4`、`--ink-primary: #1A202C`、`--ink-muted: #5A6474`、`--ink-dim: #7A8494`；泳道 6 色使用在白底上对比更深的同色系（`#0284C7/#7C3AED/#059669/#D97706/#DB2777/#0D9488`）；`--preview: #6366F1`、`--wip: #D97706`、`--danger: #DC2626`；Diff 行颜色同步适配。
- 全局设置弹层入口在 `ProjectTabBar` 右侧齿轮：主题三选（跟随系统/浅色/深色）与语言二选（中文/English）。修改立即生效并写入 `~/.justgit/settings.json`。

### 3.6 国际化（后端英文结构化 + 前端词典）

- **最终方案（用户确认）**：后端不再返回 `{zh,en}` 双语文本，只返回**纯英文结构化**的稳定消息码与参数；中文 / 英文由前端词典区分。
  ```rust
  pub struct Message { pub code: String, pub params: Option<HashMap<String, String>> }
  ```
  JSON 形态 `{ "code": "sim.commit.created", "params": { "count": "2" } }`；后端不拼写任何面向用户的自然语言句子，不使用中文。
- 前端 `src/i18n/index.ts` 维护 `zh-CN` / `en-US` 两套词典（键即消息码），`pickMessage(message, locale)` / `translate(locale, key, params)` 渲染文本；未知 code 回退为 code 本身；切换语言无需重新请求后端数据，响应式重渲染即可。
- 后端 `ApiError` 形状为 `{ code: String, params: Option<Map<String,String>>, detail: Option<String> }`；`detail` 仅承载原始 git stderr / IO 细节。前端 `formatApiError(error, locale)` 用 `errors.<code>` 渲染，并拼接 `detail`。
- 涉及的后端字段：`OperationExplanation.{title, consequence}`、`CliCommandSpec.summary`、`FlagExplanation.meaning`、`StepSimulation.message`、`ExecutionSnapshot.{error_message, warnings}`、`CommandLogEntry.summary` 均为 `Message`；后端错误统一返回 `ApiError`。
- `applyPlan` 对陈旧指纹的特判改用 `ApiError.code === "fingerprint_mismatch"`，继续触发 `staleWarning` 与自动重算。
- `ExecutionSnapshot` 新增 `error_detail: Option<String>` 承载原始 git 错误细节（Journal 同步保存）；恢复横幅按当前语言显示 `error_message` 与 `detail`。
- 兼容旧持久化数据：`cli_logs.jsonl` 的旧 `summaryZh: string` 与 Journal 的旧 `errorMessage: string` / `warnings: [string]` 通过容忍式反序列化映射为 `Message { code: "legacy", params: { text: 旧值 } }`（前端 `legacy` 词典键直接显示 `text`），避免旧日志消失或旧 Journal 导致仓库打不开。
- 语言也是全局设置，保存在 `settings.global.locale`（`zh-CN` | `en-US`）；切换后 `document.documentElement.lang` 同步更新。
- 前端静态 UI 文案：`src/i18n/useI18n()` 返回 `{ locale, t, pick, errorText }`，覆盖所有组件、弹窗、按钮、占位符与提示；所有组件不硬编码中文。

### 3.7 VSCode 风格工作台改版（v2.1）

参考 VSCode Source Control + Editor 截图对工作区重新组织：

- 移除独立 `TopActionBar`；`ProjectTabBar` 右侧提供计划侧栏开关与 Apply 按钮；侧栏头部内嵌图标工具栏（新建分支 / 合并 / 新建 Worktree / 刷新 / 项目设置）。
- 左侧 380px 源代码管理侧栏：
  - 可折叠工作区（Worktrees）列表，点击仅切换查看；移除按钮加入计划；
  - 本地分支（只读聚焦、切换确认、删除进计划）位于工作区与 Changes 之间；
  - `ChangesSection`：单行 commit message 输入（⌘/Ctrl+Enter 提交）、主按钮「提交到 <branch>」（预检后立即执行）、次按钮「加入计划」、按目录分组的可折叠文件树（复选框、文件图标与 M/A/D/U 状态色，点击文件打开 Diff 标签）；
  - `GitGraph`：可折叠（状态存 `localStorage` `justgit:graph-collapsed`）；紧凑 26px 行高、左侧竖向泳道、选中 commit 蓝色高亮、分支/预览徽标、行下内联展开按目录分组的修改文件树（点击文件打开 Diff）；分支聚焦淡化不可达提交；展开文件面板位于 SVG 竖条右侧，无固定高度/最大最小值，随文件树内容自适应；
  - 可折叠「远端 / Stash」：远端选择、Fetch/Pull/Push、远端分支列表、Stash 说明输入与 Stash Push、Stash 列表（Apply / Pop / Drop）。
- 中央编辑器区：`EditorTabs` 文件标签栏（打开多个 Diff 标签，可切换/关闭）、`DiffViewer` 面包屑 + 范围切换（仅 Diff 区域 / 整个文件）+ Inline / Side by Side 切换 + 文件预览开关 + VSCode 风格行号/红绿行；未选中文件显示居中的编辑器空态提示。
- 右侧 320px 计划队列侧栏保持可收起/窄屏浮层；底部 22px 状态栏显示当前分支、worktree、计划数量、语言与主题；CLI 日志抽屉保留。
- 主题色板切换为 VSCode Dark Modern / Light Modern（中性灰底 + 蓝色 accent `#0078d4` / `#005fb8`，选中行、Diff 行与滚动条颜色随主题适配）。
- WIP 提交表单从图谱内联迁移到 Changes 区；点击 commit 仍在行下展开文件树；点击文件在编辑器标签中打开 Diff。

---

### 3.8 右键上下文菜单（v2.2）

为降低功能发现成本，列表/图谱/文件/Stash/远端分支统一提供鼠标右键菜单（`ContextMenu`：Portal 渲染、视口边距翻转、Esc/点击外部/滚动关闭、禁用项与危险项）。

| 右键对象 | 菜单项 |
|---|---|
| Worktree | 切换查看此 Worktree；合并分支到此 Worktree 的分支…；复制路径；移除此 Worktree（加入计划，主 Worktree 禁用） |
| 本地分支 | 聚焦/取消聚焦；切换到此分支…（非当前且未被检出）；合并此分支到当前分支 / main…；合并其他分支到本分支…；新建 Worktree 使用此分支…（已检出禁用）；从此分支新建分支…；复制分支名；删除分支（加入计划，当前/已检出禁用） |
| 图谱 Commit | 查看/收起修改文件；从此提交新建分支…；复制 Commit Hash；复制提交说明 |
| Changes 文件 | 查看 Diff；勾选/取消勾选以提交；暂存/取消暂存（Stage/Unstage）；Stash 此文件；放弃此文件的更改（确认弹窗，危险项）；复制文件路径 |
| 远端分支 | 基于此创建本地分支…；复制远端分支名；复制 Hash |
| Stash | 应用 Stash；弹出 Stash；复制 Stash 说明；删除 Stash（危险项） |

所有上下文动作复用既有计划/模拟/模态框能力：新建分支预填 `startPoint`，新建 Worktree 预填分支并关闭「同时创建分支」，合并预填来源/目标分支。Changes 文件行悬停时还直接显示 Stage/Unstage、Stash、Discard 三个快捷图标。

### 3.9 文件预览条（File Preview Pane）

- Diff 查看器工具栏新增「预览」开关，打开后在工作区右侧显示可折叠的文件预览面板（`FilePreviewPane`）。
- 内容来源于完整文件（WIP 读工作区文件，Commit 读 `git cat-file -p <hash>:<path>`），不依赖 Diff hunk。
- 按扩展名渲染：Markdown（标题/粗斜体/行内代码/代码块/列表/引用/表格/链接）、JSON/JSONL 格式化、CSV/TSV 表格；其余文本显示带行号源码。
- 支持缩放（70%–180% 与重置）、关闭按钮；二进制、缺失文件与空文件有明确提示。
- Diff 内容右侧常驻变更概览条（`DiffOverviewBar`）：按文件总行数定位，绿色=新增、红色=删除、黄色=修改；半透明滑块显示当前滚动视口在文件中的位置，点击或拖动概览条跳转；悬浮标题显示当前可见行范围。

---

## 4. 后端接口变更

| 命令 / 类型 | 变更 |
|---|---|
| `get_settings` | 新增：读取 `~/.justgit/settings.json`，缺失/损坏返回默认设置 |
| `save_settings` | 新增：校验并原子写入设置文件 |
| `get_file_diff` / `get_commit_diff` | 行为不变，仍返回 unified diff 文本 |
| `worktreeAdd`（executor） | 创建前自动把仓库内新 worktree 的父目录写入 `<commonDir>/info/exclude` |
| `OperationExplanation` / `StepSimulation` / `CommandLogEntry` / `ExecutionSnapshot` | 中文字段改为 `Message { code, params? }` 结构 |
| 所有 Tauri 命令错误 | `Result<T, ApiError>`，`ApiError` 可序列化为 `{ code, params?, detail? }` |

---

## 5. 前端文件映射

| 文件 | 职责 |
|---|---|
| `src/types/git.ts` | `Message`、`ApiError`、`Settings`、`ProjectSettings`、`SelectedDiffFile` 等类型；字段更新为结构化消息 |
| `src/i18n/index.ts` | zh/en 词典（覆盖 UI 与后端消息码）、`translate`、`pickMessage`、`formatApiError`；`src/i18n/useI18n.ts` 提供 hook |
| `src/utils/diff.ts` | unified diff 解析器（hunks / 行号 / add-del-context），Inline 与 Side-by-Side 行配对算法 |
| `src/components/DiffViewer.tsx` | 右侧常驻 Diff 查看器：Inline / Side by Side 切换、行号、红绿行、空状态 |
| `src/components/InlineDetailsPanel.tsx` | 图谱行下方内联展开：Commit 元信息+文件列表 / WIP 虚拟勾选+提交框 |
| `src/components/GitGraph.tsx` | 内联手风琴展开、分支聚焦降噪高亮、虚拟预览与 WIP 行保留 |
| `src/components/PlanSidebar.tsx` | 右侧 340px 计划队列（替代 `InspectorPanel`） |
| `src/components/Sidebar.tsx` | 三组可折叠、分支只读聚焦、worktree 视图切换、切换分支确认弹窗、删除/移除进计划 |
| `src/components/ProjectSettingsModal.tsx` | 项目设置弹窗（Worktree 根目录，默认 `.worktrees`） |
| `src/components/GlobalSettingsPopover.tsx` | 主题与语言切换弹层（ProjectTabBar 右侧） |
| `src/components/TopActionBar.tsx` | 增加项目设置入口；计划按钮展开/收起右侧栏 |
| `src/components/ProjectTabBar.tsx` | 右侧增加全局设置齿轮与弹层 |
| `src/components/GuidedModals.tsx` | Worktree 默认路径使用项目设置；文案 i18n |
| `src/components/CliLogDrawer.tsx` 等 | 全部文案接入 i18n，后端消息用 `pick` |
| `src/store/useJustGitStore.ts` | settings 加载/保存、主题应用、focusedBranch、selectedFile、planSidebarOpen；错误格式化 |
| `src/App.tsx` | 新三栏布局装配、主题/语言 effect |
| 删除 | `src/components/InspectorPanel.tsx`（拆为 InlineDetailsPanel + PlanSidebar） |

---

## 6. 验收清单

- [x] `~/.justgit/settings.json` 可读写；默认项目设置 `worktreeRoot = ".worktrees"`，设置页可修改并即时影响 Worktree 默认路径。
- [x] 新 Worktree 默认路径为 `<主仓库根>/.worktrees/<分支安全名>`，目录会被写入 `.git/info/exclude`。
- [x] 左侧三个分组可折叠并记住状态；点击分支只聚焦图谱不写仓库；点击 worktree 只切换查看；切换分支需确认并走预检后立即执行；删除/移除/Merge 仍进计划队列。
- [x] 中间区域图谱与 Diff 常驻：点击 commit/WIP 行下方内联展开文件列表，点击文件右侧显示 Diff，支持 Inline 与 Side by Side 切换；右侧栏只有计划队列。
- [x] 主题支持 System/Dark/Light 且即时切换；界面全部文案支持中文/English 切换，后端返回的结构化消息（解释、模拟消息、错误、CLI 摘要）由前端词典随语言切换。
- [x] 布局对齐 VSCode Source Control 工作台：左侧 Changes + 图谱 + 文件树，中央编辑器标签与 Diff，底部状态栏，主题选中态/Diff 行随 Dark/Light 适配。
- [x] `pnpm exec tsc --noEmit`、`pnpm test`、`cargo test`、`pnpm build` 全部通过。
