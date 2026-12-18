# JustGit GUI 交互架构与视觉设计开发文档

> **已被取代（2026-12-18）— 计划队列相关交互。** 本文中「计划 (N)」按钮、
> Plan Queue 面板、`addOperation` / 双轨「加入计划队列 + 立即 Apply」、
> 虚拟节点预览等设计已由 `5e7c2fe` 及 2026-12-18 架构加固移除；
> 当前是单次动作确认后经后端预检立即执行。其余视觉与组件规范仍有参考价值。
> 现状请以 [README](../../../README.zh-CN.md) 与
> [2026-12-18 架构加固规格](2026-12-18-architecture-hardening.md) 为准。

**日期：** 2026-12-15  
**适用阶段：** GUI 重构（M1 之后、M3 通用能力扩展之前）  
**关联主设计文档：** [2026-12-15-justgit-design.md](file:///Users/mac/JustGit/docs/superpowers/specs/2026-12-15-justgit-design.md)

---

## 1. 设计目标与产品定位

### 1.1 解决的问题
重塑 M1 初版「四宫格表单壳子」的交互割裂问题，建立一套面向**不记 Git 命令的开发者**的桌面级专业 GUI 交互框架：
- 从**项目层（Project Hub + 多标签）**自然进入单项目工作台，彻底消除手输路径的门槛；
- 以 **GitKraken 的高信息密度空间布局**为参考骨架，砍掉团队协同噪音（Jira、Teams、PR、Actions），把空间聚焦于本地 Git 与多 Worktree 并行开发；
- 将 JustGit 独有的**「白话决策引导 + 实时预演 → Apply + CLI 命令学习」**无缝编织进日常操作动线，而非割裂成孤立面板。

### 1.2 核心视觉主张：精密制图工作台
- **唯一视觉主角**：中间的**多泳道彩色拓扑提交图（真实历史 + `// WIP` 节点 + 虚线模拟推演层）**。
- **克制的四周框架**：顶栏、侧边栏、右侧检查器、底部命令条保持安静、紧凑、高对比度，统一使用 `1px` 结构分隔线界定边界，不使用廉价的 SaaS 圆角卡片墙、重阴影或装饰性渐变。
- **聚焦弹窗使用卡片**：仅在需要用户做策略判断的引导弹窗（如 Merge 的 `Fast-Forward / No-FF / Squash` 三选一）中使用对比卡片。

---

## 2. 视觉设计 Token 规范

### 2.1 色彩体系

| Token | Hex | 使用场景 |
|---|---|---|
| `--bg-canvas` | `#16191F` | 主画布、拓扑图区域底色 |
| `--bg-surface` | `#1E222B` | 顶部主动作栏、左侧导航栏、右侧检查器、弹窗底色 |
| `--bg-tabbar` | `#13161B` | 最顶部多 Project 标签栏底色 |
| `--bg-elevated` | `#262B36` | 激活标签、选中行、悬浮按钮背景 |
| `--border-subtle` | `#2D3340` | 所有 `1px` 结构分隔线与输入框描边 |
| `--ink-primary` | `#E6EAF2` | 主文字（提交说明、分支名、主按钮标签） |
| `--ink-muted` | `#8B95A7` | 辅助文字（白话解释、路径、时间戳、次级图标） |
| `--ink-dim` | `#6E778A` | 弱化元信息（Hash、版本状态） |

#### 语义强调色（仅编码信息，不作装饰）
- **多泳道拓扑色组（6 色循环，左侧分支胶囊与对应泳道严格同色）**：
  - Lane 0（主干）：`#38BDF8`（天蓝）
  - Lane 1：`#A78BFA`（功能紫）
  - Lane 2：`#34D399`（热修翠绿）
  - Lane 3：`#F59E0B`（实验琥珀）
  - Lane 4：`#F472B6`（分支玫红）
  - Lane 5：`#2DD4BF`（青碧）
- **模拟预演态（Preview）**：`#818CF8` 虚线描边与虚线贝塞尔连线 + 半透明高亮底色。
- **WIP 工作区改动**：`#F59E0B`（琥珀黄，提示存在未提交变更）。
- **冲突与不可逆危险操作**：`#F87171`（警示红）。

### 2.2 字体与排版纪律

- **界面字体**：`"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif`
  - 页面标题（Project Hub）：`24px / 600 / tracking-tight`
  - 面板标题 / 弹窗标题：`14px / 600`
  - 列表项 / 提交说明：`12px–13px / 400–500`
  - 白话引导说明 / 辅助元信息：`11px / 400`
- **等宽代码字体**：`"JetBrains Mono", "SF Mono", ui-monospace, Menlo, monospace`
  - 严格限定用于：7 位 Commit Hash、文件路径、Diff 代码行、底部真实 `git` CLI 命令及 Flag 徽章。
- **文案与排版规则**：
  - 全部左对齐；禁止全大写拉宽字距的英文小标签（用自然中文分组标题，如「工作区（Worktrees）」「本地分支」）。
  - 主动语态、直白准确：按钮直接说明动作结果（如「打开本地仓库文件夹」「立即 Apply」「加入计划队列」），避免模糊词（如「提交表单」「确定」）。

### 2.3 动效原则
- 仅在用户主动触发交互（切换标签、展开底部 CLI 抽屉、打开引导弹窗、勾选对比前/后预览）时使用 `120ms–180ms` 平滑过渡；不做页面加载瀑布流渐入或卡片悬浮弹跳等装饰动效。

---

## 3. 两层信息架构与页面规格

### 3.1 Level 0：Project 多标签层与 Project Hub

#### 顶部 Project 标签栏（固定高度 `38px`）
- 左侧：`[项目]` 主页按钮（点击回到 Project Hub）+ 垂直分割线 + 已打开的 Project Tabs（`[JustGit ×] [my-app ×]`）+ `[+]` 按钮（直接唤起系统原生文件夹选择器打开新项目）。
- 右侧：本地 Git 版本号（如 `git 2.54.0`），若低于 `2.38` 则在下方弹出版本升级横幅。

#### Project Hub（项目管理主页）
- 触发时机：首次启动、点击顶部「项目」按钮、或关闭最后一个项目标签时显示。
- 布局（左对齐，最大宽度 `768px`）：
  1. 标题与一句话定位说明；
  2. 主操作行：**「打开本地仓库文件夹」主按钮**（调用 `pick_repository_folder` 唤起原生 Finder）+ **快捷路径粘贴输入框**（支持回车进入）；
  3. **「最近打开的项目」网格**（持久化于本地 `localStorage`，最多 12 条）：每项展示项目名、绝对路径、悬浮移除按钮；点击直接打开对应 Tab 并进入工作台。

---

### 3.2 Level 1：单个 Project 主工作台

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [项目] | [JustGit ×] [my-app ×] [+]                               git 2.54 │  38px Project TabBar
├────────────────────────────────────────────────────────────────────────────┤
│ JustGit / main-wt / main │ [新建分支] [合并分支] [新建Worktree] │ [计划(2) ▶ Apply] │  48px Top ActionBar
├──────────────┬───────────────────────────────────────────┬─────────────────┤
│ 工作区 (2)    │ 分支标签     提交图谱         提交说明       │ [详情] [计划(2)] │
│  ● main  (3) │ ───────────────────────────────────────── │                 │
│  ○ feat  (0) │             ◌ 虚线预览       Merge feat   │ (选 WIP 时：     │
│              │ main        ●──╮             // WIP (3)   │  文件列表+虚拟勾 │
│ 本地分支 (4)  │ feat/a      │  ●             feat: login  │  选+Diff+提交框  │
│  ✓ main      │             ●──╯             init repo    │  [立即Apply]     │
│    feat/a    │                                           │  [加入计划])     │
│              │ (多泳道彩色 SVG 拓扑连线 + 顶部 // WIP      │                 │
│ 远端 / Stash  │  + 虚线模拟节点，右上角一键「对比前/后」)   │ (选 Commit 时：  │
│ (M3 预留)     │                                           │  文件列表+Diff)  │
├──────────────┴───────────────────────────────────────────┴─────────────────┤
│ >_ 即将执行: git merge --no-ff feat/a  (--no-ff: 保留分支轨迹)   [展开日志 ▲] │  34px CLI Learning Strip
└────────────────────────────────────────────────────────────────────────────┘
```

#### 区域 1：顶部主动作栏（高度 `48px`）
- **左侧面包屑**：`项目名 / 当前 Worktree 名称 / 当前分支名`（清晰提示上下文，切换 Worktree 时同步更新）。
- **中间高频动作按钮组**（常驻可见，绝不藏在 hover 中）：
  - `新建分支`（打开 BranchCreateModal）
  - `合并分支`（打开 MergeModal 策略对比向导）
  - `新建 Worktree`（打开 WorktreeAddModal）
  - `刷新`（手动触发 `refreshRepo`）
- **右侧计划执行胶囊**：
  - 展示 `计划 (N)` 按钮（点击切换右侧检查器到「计划队列」Tab）；
  - 当队列非空时展示高亮的 `Apply (N)` 按钮（若 `canApply === false` 则置灰并提示原因）。

#### 区域 2：左侧结构导航栏（宽度 `232px`）
- **工作区（Worktrees）**：
  - 展示主仓库与所有 linked worktree；每项显示绑定分支名、`[主]` 标识、路径缩写、以及未提交文件数徽章（琥珀黄）。
  - 点击即切换当前活跃 Worktree（刷新 `// WIP` 与提交上下文）；非主 Worktree 悬浮提供移除入口。
- **本地分支（Branches）**：
  - 列出所有本地分支，当前检出分支带高亮圆点；未检出分支提供快捷「切换」「删除」入口（均走引导或安全检查）。
- **远端 / Stash（折叠占位）**：
  - 为 M3 远端同步与 Stash 预留清晰结构分组，避免后续大改布局。

#### 区域 3：中间多泳道彩色拓扑图（弹性主区域）
- **三列对齐结构**：`分支标签列（132px）` | `SVG 拓扑泳道列（动态宽度）` | `提交说明 + Hash + 作者列（弹性）`。
- **第 0 行：`// WIP` 虚拟工作区行**：
  - 当活跃 Worktree 存在未提交改动时自动置顶显示，展示 `// WIP` 标识与「N 个文件有改动」，虚线琥珀圆点连向当前 `HEAD`。
  - 点击即选中 `selectedTarget = { type: "wip" }`，右侧检查器自动展示文件列表、Diff 与提交框。
- **模拟预演叠加层（虚拟节点与虚拟分支标签）**：
  - 队列非空时，将 `simulation.virtualCommits` 置顶以 `#818CF8` 虚线圆点与虚线连线渲染在对应泳道，并标注 `预览 → <branch>`。
  - 图谱顶栏右侧提供「仅看当前（对比前）」与「叠加预览（对比后）」一键切换。
- **多泳道 SVG 贝塞尔连线算法**：
  - 行高固定 `34px`，泳道间距 `16px`；
  - 遍历提交列表按 `parents` 动态维护活跃泳道数组 `lanes: (string | null)[]`：
    - 第一父提交延续当前泳道（垂直直线）；
    - 多父（Merge Commit）或分叉提交分配空闲泳道并绘制平滑三次贝塞尔曲线（`C x1,yMid x2,yMid x2,y2`）；
  - 每条泳道按索引映射 6 色循环色板，左侧分支标签胶囊复用相同泳道色。

#### 区域 4：右侧上下文智能检查器（宽度 `340px`）
顶部提供两枚切换标签：`详情` 与 `计划 (N)`：
- **模式 A：`详情` — 选中 `// WIP` 时（Changes & 虚拟暂存提交）**：
  - 展示变更文件列表（每项带虚拟勾选框、`外部已暂存` 标记、点击文件在下方折叠/展开查看行级 Diff，绝不提前改写 `.git/index`）；
  - 底部固定提交区：Commit 说明输入框 + 双轨按钮：**`立即 Apply`**（主按钮，自动预检并提交）与 **`加入计划`**（次按钮，入队预演）。
- **模式 B：`详情` — 选中任意历史 Commit 时**：
  - 展示完整 Commit Message、完整 Hash、作者、提交时间、父节点；
  - 展示该 Commit 的修改文件列表（调用 `get_commit_files`），点击任意文件展示语法高亮/红绿行 Diff（调用 `get_commit_diff`）。
- **模式 C：`计划 (N)` — 操作计划队列面板**：
  - 展示待执行操作步骤列表、推演状态徽章（预计成功 / 有风险 / 预计冲突 / 等待前置 / 不可执行）、预测冲突文件清单、上移/下移/删除按钮、以及底部 `Apply Plan` 与 `清空计划`。
- **冲突接管**：一旦进入 `conflictPaused` 状态，中间 + 右侧区域整体切换为全宽 **三方冲突解决器（ConflictResolver）**，解决完毕点 Continue 后自动回到工作台。

#### 区域 5：底部单行可展开 CLI 学习条（收起 `34px` / 展开 `220px`）
- **收起态（默认）**：单行紧凑显示 `>_` 终端图标 + 当前待执行/最近执行的一条真实 `git` 命令 + 参数白话摘要 + 右侧「展开日志 ▲」按钮。
- **展开态**：Tab 1「即将执行的命令」（每步命令 + Flag 白话卡片）与 Tab 2「命令学习日志」（可按关键词搜索历史执行记录、退出码与耗时）。

---

## 4. 核心交互契约

### 4.1 双轨执行节奏（即时 Apply + 计划队列）
1. **`executeNow(op)`（立即 Apply）**：
   - 在前端触发时，先静默调用 `simulate_plan(repoPath, [op])` 获取最新 `RepoFingerprint` 并校验 `canApply`；
   - 若 `canApply === false`，直接在顶部错误横幅显示具体中文原因，不执行写入；
   - 若通过，直接调用 `apply_plan(repoPath, sim.fingerprint, [op])`：成功则弹轻量 Toast 提示并刷新仓库与学习日志；遇冲突自动切入三方冲突解决器。
2. **`addOperation(op)`（加入计划队列）**：
   - 将操作追加到 `planQueue`，自动切右侧检查器到「计划」Tab，150ms 防抖触发 `simulate_plan` 并在多泳道拓扑图上叠加虚线预览；
   - 用户确认预览符合预期后，点击 `Apply Plan` 一次性顺序执行。

### 4.2 引导式弹窗规范（Merge / Branch / Worktree）
- 所有弹窗打开时通过 `useEffect` 基于最新 `snapshot` 重置默认选项；
- 底部统一提供三个按钮：`取消`、`加入计划队列`、`立即 Apply`；
- **Merge 弹窗**：三张策略对比卡片（`Fast-Forward --ff-only` / `No-FF --no-ff` / `Squash --squash`），每张明确写出「适用场景」「历史图影响」「可逆性提示」；若目标分支未在任何 Worktree 检出，显示黄色提示条与「前置切分支步骤」快捷按钮。

---

## 5. 前端组件与状态文件映射

| 文件路径 | 职责 |
|---|---|
| `src/styles/index.css` | 设计 Token 变量、字体、暗色精密滚动条 |
| `src/types/git.ts` | 共享领域类型（含 `CommitFileEntry`、`ProjectRecord`、`InspectorTarget`） |
| `src/api/tauri.ts` | Tauri IPC 强类型封装（含 `pickRepositoryFolder`、`getCommitFiles`、`getCommitDiff`） |
| `src/store/useJustGitStore.ts` | 多 Project 标签 & 最近项目、Worktree 切换、`selectedTarget`、`inspectorTab`、双轨 `executeNow` & `addOperation` |
| `src/components/ProjectTabBar.tsx` | 顶部 `38px` 多 Project 标签栏与 Git 版本指示 |
| `src/components/ProjectHub.tsx` | Level 0 项目管理主页（原生文件夹选择 + 最近项目网格） |
| `src/components/TopActionBar.tsx` | 顶部 `48px` 面包屑 + 高频动作按钮组 + Plan Apply 胶囊 |
| `src/components/Sidebar.tsx` | 左侧 `232px` 精简导航（Worktrees / 本地分支 / M3 折叠占位） |
| `src/components/GitGraph.tsx` | 中间多泳道彩色 SVG 贝塞尔拓扑图 + `// WIP` 行 + 虚线模拟预览 |
| `src/components/InspectorPanel.tsx` | 右侧 `340px` 智能检查器（WIP Changes / Commit 详情 Diff / Plan Queue） |
| `src/components/CliLogDrawer.tsx` | 底部 `34px` 单行可展开 CLI 命令与学习日志条 |
| `src/components/GuidedModals.tsx` | Merge / Branch / Worktree 引导弹窗（支持 `立即 Apply` 与 `加入计划队列`） |
| `src/components/ConflictResolver.tsx` | 全宽三方冲突解决器（Base / Current / Incoming / Result） |
| `src/App.tsx` | 两层视图装配（ProjectTabBar + ProjectHub / Workspace + Recovery Banner + Toast） |

---

## 6. 验收清单

- [ ] 启动进入 Project Hub，可一键唤起系统原生文件夹选择器打开仓库，并记住最近项目。
- [ ] 顶部多标签支持同时打开多个项目并一键切换、关闭。
- [ ] 主工作台呈精密 5 区布局（顶 48px + 左 232px + 中多泳道图谱 + 右 340px 智能检查器 + 底 34px 可展开 CLI 条）。
- [ ] 中间 Git Graph 绘制真实的彩色多泳道 SVG 贝塞尔分叉/合并连线；有未提交改动时顶部出现 `// WIP` 行；队列非空时虚线预览节点直接叠加在泳道上并支持对比前/后切换。
- [ ] 点击 `// WIP` 右侧显示文件虚拟勾选 + Diff + 提交框；点击任意历史 Commit 右侧显示该 Commit 的真实文件列表与 Diff。
- [ ] 提交框与 Merge / Branch / Worktree 弹窗均支持 **`立即 Apply`** 和 **`加入计划队列`** 双轨操作。
- [ ] 底部 CLI 条默认收起为单行（不占屏），点击可向上展开查看 Flag 白话解释与历史命令学习日志。
- [ ] 全量 `pnpm exec tsc --noEmit`、`pnpm test`、`cargo test` 与 `pnpm build` 全部通过。
