# JustGit — 通用可解释 Git Desktop 设计文档

**日期：** 2026-12-15  
**状态：** 已确认（**计划队列相关设计已于 2026-12-18 被取代**，见下方说明）  
**关联参考：** `writing-block.md`（Cherry-pick 领域规则参考）

---

> **已被取代（2026-12-18）— 持久化计划队列设计不再描述现状。**
> 本文件第 1.2 节第 2 条、第 2.1/2.3 节、第 4 节方案 B，以及第 5–7 节中关于多操作
> 计划队列、`PlanSidebar`、Before/After（虚拟节点）图谱预览与实时多步推演的段落是
> 2026-12-15 的原始设计。`5e7c2fe` 已移除计划队列 UI，后续架构加固也删除了 store 中
> 的队列状态与动作：当前流程是**单次动作确认后先过后端模拟预检，再立即执行**；
> journal 回滚、冲突续跑与 CLI 学习日志仍保留。当前实际行为请以
> [README](../../../README.zh-CN.md) 和
> [2026-12-18 架构加固规格](2026-12-18-architecture-hardening.md) 为准。

## 1. 产品定位与核心意图（Intent & Why）

### 1.1 目标用户与痛点

JustGit 面向**日常高频使用 Git，但不想背命令、不想系统学习 Git 底层操作**的开发者（典型场景包括同时开多个 AI Agent 在不同 Worktree 上并行开发、频繁切分支、提交、合并与挑拣提交）。

现有 Git GUI（如 GitHub Desktop、Sourcetree、Fork 等）的核心问题是：**它们只是把 Git 命令翻译成了冷冰冰的按钮**。界面上直接抛出 `Merge / Rebase / Fast-forward / No-ff / Reset / Revert / Cherry-pick`，却不解释「我该选哪个」「点了之后我的代码和历史会变成什么样」「点错了能不能撤回」。如果用户本来就懂 Git，直接敲命令反而更快；如果不懂 Git，面对一堆无解释的按钮依然无从下手。

### 1.2 核心产品理念

1. **决策向导与白话解释**：保留 Git 原生专业术语（不造黑盒新词），但每一个操作、选项和参数都配以自然语言解释、适用场景对比（如 `--ff-only` vs `--no-ff` vs `--squash`）以及明确的可逆性/风险提示。
2. **先预演，再 Apply（Plan → Preview → Apply）**：用户可以在客户端里点选一个或多个 Git 操作放进操作计划队列，实时看到执行后的提交图预览、文件变更摘要、潜在冲突预警以及即将执行的真实 `git` CLI 命令；确认完全符合预期后，点击 **Apply** 才真正修改仓库。
3. **命令透明化与顺道学习**：每一步操作都透明展示对应的真实 `git` CLI 命令和参数拆解，并将每次执行记录持久化为「命令学习日志」，让用户在点选操作的过程中自然看懂 Git。
4. **过程安全可控、冲突可恢复**：严格前置检查（Preflight）、内置三方冲突解决器、显式状态机与中断恢复机制，绝不静默覆盖或隐式推送。

---

## 2. 目标、非目标与反目标

### 2.1 目标（Goals）

- 提供完整、通用的本地桌面 Git GUI，通过纯点选覆盖日常开发全流程。
- 建立统一的「声明式操作队列 + 零拷贝实时模拟预览 + 一键 Apply + CLI 学习日志」通用内核，所有 Git 操作（Commit、Branch、Merge、Worktree、Cherry-pick、Remote 等）均接入同一引擎。
- 在不拷贝工作区文件的前提下，实现毫秒级模拟预览与精确冲突预检。
- 当真实执行发生冲突时，提供完整的三方冲突解决（Base / Current / Incoming / Result）与 Continue / Abort 闭环。

### 2.2 非目标（Non-goals）

- 不自己实现 Git 底层存储内核（全部通过封装本地 Git CLI 完成）。
- 不做 AI 自动修改代码或自动帮用户决策解决代码冲突。
- 不做跨多个独立仓库的分布式事务操作。
- ~~不提供托管平台（GitHub/GitLab）的 PR Review、Issue 管理等平台专属功能（聚焦本地 Git 操作与基础远端同步）。~~ **2026-12-15 更新：GitHub PR 生命周期（含 `gh` 账号管理）已纳入范围，见 [2026-12-15-github-pr-design.md](2026-12-15-github-pr-design.md)；Issue 与 Actions 仍为非目标，GitLab 等其他平台仍不支持。**

### 2.3 反目标（Anti-goals）

- **绝不做「无解释按钮堆砌」**：任何可能让新手犹豫的选项都不允许只显示冷冰冰的术语或 CLI Flag。
- **绝不静默执行高风险或隐式操作**：不允许未预览确认就直接执行写入；不允许自动 Force Push 或自动 Push；不允许自动隐式 Stash 掩盖工作区改动。
- **绝不因预览污染真实仓库**：模拟推演不得修改工作区文件，不得向原仓库 `.git/objects` 写入孤立垃圾对象。

---

## 3. 技术约束与运行环境（Constraints）

- **技术栈**：Tauri v2 + React + TypeScript + Rust 后端（Git Adapter 与核心引擎）。
- **底层调用规范**：所有 Git 操作由 Rust 层封装本地 Git CLI 执行；禁止前端拼接 Shell 字符串；所有用户输入均以独立参数数组传入 `Command::args`，彻底杜绝命令注入。
- **跨平台支持**：架构面向 macOS / Windows / Linux 跨平台（第一阶段在 macOS 优先开发与验证，路径与换行符处理保持跨平台兼容）。
- **Git 版本要求**：
  - 依赖 Git >= 2.38（支持 `git merge-tree --write-tree` 无工作区三方合并与冲突检测；当前开发机为 Git 2.54.0）。
  - 启动时检测本地 Git 版本；若低于 2.38，明确提示用户升级并说明受影响的预检能力（不静默降级为错误结果）。

---

## 4. 架构方案对比与选型（Approaches）

在讨论阶段，我们评估了三个架构与交付方向：

| 方案 | 核心思路 | 权衡与取舍 |
|---|---|---|
| **方案 A**：单操作图谱预览 + Worktree/Merge 优先 | 围绕多 Agent Worktree 工作流设计，每次预览单个操作或预设组合动作 | 实现简单，但 Worktree 只是场景之一，无法支撑任意多步操作的通用预演 |
| **方案 B（已选定）**：通用操作计划队列 + 零拷贝对象层推演 + Apply | 将所有 Git 操作抽象为声明式 Action，支持任意编排入队、在隔离对象层毫秒级实时试跑并预览，确认后按状态机 Apply | 架构彻底通用，完美契合“先点选看结果再生效”的核心体验；工程难点（性能、冲突链、并发变更）通过零拷贝对象层推演、逐步骤状态链与指纹门禁系统解决 |
| **方案 C**：先按现有文档落地 Cherry-pick 独立模块，再扩展通用能力 | 以 `writing-block.md` 为中心先做独立 Cherry-pick 流程 | 容易造成 Cherry-pick 与后续通用操作架构割裂，且日常高频的 Commit/Branch/Merge/Worktree 需延后 |

**最终决策**：采用 **方案 B** 作为整个 JustGit 的通用底座架构，按 **M1 → M2 → M3** 分里程碑接入具体 Git 操作；Cherry-pick 在 M2 阶段原生融入该统一架构（吸收 `writing-block.md` 中的领域规则，不再重复造独立的状态机与冲突解决器）。

---

## 5. 核心系统架构设计

### 5.1 分层架构

```text
+-------------------------------------------------------------------+
|                      React + TypeScript UI                        |
|  Repo/Worktree Nav | Git Graph (Real + Preview) | Plan Queue Panel|
|  Guided Dialogs    | 3-Way Conflict Resolver    | CLI Learning Log|
+-------------------------------------------------------------------+
                              | Tauri IPC (Typed Commands & Events)
+-------------------------------------------------------------------+
|                        Rust Core Backend                          |
|  +----------------------+   +----------------------------------+  |
|  | Plan & State Machine |   | Zero-copy Simulation Engine      |  |
|  | (ExecutionJournal)   |   | (Ephemeral ODB + VirtualRefMap)  |  |
|  +----------------------+   +----------------------------------+  |
|  +----------------------+   +----------------------------------+  |
|  | Conflict Manager     |   | Repo Watcher & Concurrency Guard |  |
|  +----------------------+   +----------------------------------+  |
|  +----------------------+   +----------------------------------+  |
|  | CLI Learning Logger  |   | Git Adapter (Safe CLI Wrapper)   |  |
|  +----------------------+   +----------------------------------+  |
+-------------------------------------------------------------------+
                              |
                       Local Git CLI (>= 2.38)
```

### 5.2 声明式操作模型（`GitOperation`）

所有可排入计划队列的 Git 写操作均实现统一数据结构：

- `id`: 唯一步骤 ID
- `kind`: 操作类型（M1：`commit` | `branch_create` | `branch_switch` | `branch_delete` | `merge` | `worktree_add` | `worktree_remove`；M2：`cherry_pick`；M3：`fetch` | `pull` | `push` | `stash_*` | `revert` | `reset`）
- `worktreePath`: 目标工作区路径（支持主仓库及任意 linked worktree）
- `params`: 强类型操作参数（如 Merge 的 `strategy: "ff-only" | "no-ff" | "squash"`、`sourceBranch`、`targetBranch`）
- `cliPreview`: 对应真实 `git` 命令数组及每个 Flag 的白话解释卡片
- `reversibility`: 可逆性等级（`safe` / `recoverable_via_reflog` / `destructive`）与自然语言后果说明

### 5.3 零拷贝对象层模拟引擎（解决「慢」与「不污染仓库」）

为了实现毫秒级多步推演且绝不拷贝整个工作区目录，模拟引擎运行在 **纯 Git 对象层**：

1. **隔离临时对象目录（Ephemeral ODB）**：
   - 每次模拟在系统临时目录创建轻量空对象库 `temp_odb/`。
   - 调用底层 Git plumbing 命令时设置环境变量：
     - `GIT_ALTERNATE_OBJECT_DIRECTORIES=<repo_common_dir>/objects`（只读复用原仓库全部历史对象）
     - `GIT_OBJECT_DIRECTORY=<temp_odb>`（模拟产生的新 tree / commit 对象全部写入临时目录）
   - 模拟结束或刷新时直接销毁旧 `temp_odb`，**原仓库 `.git` 零写入、零垃圾对象、零工作区文件拷贝**。
2. **虚拟状态投影（`VirtualRepoState`）**：
   - 引擎在内存中维护 `VirtualRefMap`（`branch -> commit_hash`）、`VirtualWorktreeMap`（各 worktree 的路径、绑定分支、以及**虚拟未提交文件集合 `virtualDirtyFiles`**）以及当前队列的累计模拟节点（用于 Git Graph 虚线叠加渲染）。
   - **虚拟暂存机制（设计决策）**：在 Changes 视图勾选要提交的文件时，**绝不提前写入真实 `.git/index`**，而是作为 `CommitOperation` 的参数保存并延迟到 Apply 执行。若外部工具（如 CLI / AI Agent）已预先向真实 `.git/index` 暂存了部分改动，界面默认将其预勾选并标出「外部已暂存」标记；Apply 时严格按本次 Commit 勾选的文件集提交。同时，`VirtualWorktreeMap` 会记录前置 `Commit` 步骤消耗掉的改动文件，从而支持同一队列内无缝衔接「Step 1 提交 → Step 2 切分支/合并」。
3. **分类型零拷贝推演策略**：
   - **Commit**：通过临时 `GIT_INDEX_FILE` 写入用户勾选的暂存变更 → `git write-tree` → `git commit-tree` 生成虚拟提交节点并前移目标分支的虚拟指针，同时从对应 worktree 的 `virtualDirtyFiles` 中移除已提交文件。
   - **Branch（创建/切换/删除）**：
     - 直接更新 `VirtualRefMap` 与 `VirtualWorktreeMap`，同时校验目标分支是否已被其他 worktree 检出、删除分支是否存在未合并提交等。
     - **脏工作区切分支约束（设计决策）**：`branch_switch` 默认要求目标 worktree 在推演态下处于干净状态（`virtualDirtyFiles` 为空，允许由同一队列中前置的 `Commit` 步骤将其变为干净）；若仍存在未提交改动，则直接标为 `INVALID` 并引导用户先排入 `Commit`（或 M3 的 `Stash`），不采用容易引发意外覆盖的脏文件带入（carry-over）行为。
   - **Merge（`--ff-only` / `--no-ff` / `--squash`）**：
     - **目标分支路由约束（设计决策）**：`Merge` 仅允许合并到「已在某个 Worktree 检出」的本地分支（系统自动路由至该 Worktree 执行并检查其干净状态）；若用户选择了尚未在任何 Worktree 检出的分支，界面直接提示一键在队列前自动插入 `branch_switch` 或 `worktree_add` 步骤，确保发生真实冲突时必定有工作区可承载三方冲突解决器。
     - 先用 `git merge-base` 判断是否可 Fast-Forward；若用户选了 `--ff-only` 但不可快进，直接标为 `INVALID` 并给出白话原因与一键切换建议。
     - **Squash Merge 原子语义（设计决策）**：`--squash` 封装为「压缩合并 + 自动生成 1 个新提交」的原子步骤（弹窗要求填写 Commit Message，CLI 预览透明展示 `git merge --squash <src>` + `git commit -m "..."` 两条命令）。
     - 通过 `git merge-tree --write-tree <target> <source>`（无需检出任何文件）直接算出合并后的新 Tree Hash；若存在冲突，`merge-tree` 直接返回精确的冲突文件列表与冲突内容；无冲突则用 `git commit-tree`（`--no-ff` 为双父，`--squash` 为单父）生成虚拟提交节点，并用 `git diff-tree` 计算文件级变更预览。
   - **Cherry-pick（M2）**：按拓扑顺序对每个选中 Commit 执行 `git merge-tree --write-tree --merge-base=<parent> <current_virtual_head> <commit>`，逐个推演新节点、空提交检测与冲突预警。
   - **Worktree（创建/删除）**：不提前在磁盘上创建/删除真实目录；仅校验目标路径是否冲突、目标分支是否已被占用、删除前目标 worktree 是否存在未提交变更，并在 `VirtualWorktreeMap` 中投影操作后的状态。
4. **逐步骤推演链（解决「中途冲突」）**：
   - 队列中每一步输出明确推演状态：
     - `READY`：预计成功，可查看模拟提交图与文件 Diff 预览
     - `WARNING`：可执行但有风险提示（如未合并分支删除、非连续提交可能存在依赖）
     - `CONFLICT_PREDICTED`：预检发现冲突，展示冲突文件列表与原因
     - `BLOCKED_BY_PREVIOUS`：前置步骤预计冲突或非法，明确提示「需在 Apply 时先解决上一步冲突后继续」，不伪造后续结果
     - `INVALID`：前置条件不满足（如 `--ff-only` 无法快进、分支名冲突），禁止 Apply 直至用户修改或移除该步骤
5. **响应速度保障**：
   - 队列变更或外部文件变化触发 150ms 防抖；单仓库同时只运行最新一次模拟任务，新任务自动取消过期模拟进程。

### 5.4 外部变更监听与 Apply 前门禁（解决「多 Agent 并发修改」）

1. **状态指纹（`RepoFingerprint`）**：
   - 每次模拟完成时，记录该计划涉及的所有分支 `HEAD` Hash 以及涉及工作区的 `git status --porcelain=v2` 摘要指纹。
2. **后台文件监听**：
   - 使用 Rust `notify` 监听 `.git/HEAD`、`.git/refs`、`.git/worktrees` 及活跃工作区变更。
   - 当外部工具（如并行运行的 AI Agent）提交代码或修改文件时，静默重新运行模拟引擎并刷新预览；若预览结果发生变化，在计划队列顶部给出轻量提示条。
3. **Apply 前最终门禁**：
   - 点击 **Apply** 时，首先获取该仓库的全局互斥写锁（同一仓库同一时间仅允许一个写流水线）。
   - 执行最终 Preflight 指纹校验：若当前仓库真实状态与刚刚预览的指纹不一致，**阻止盲目执行**，立即刷新最新预览并要求用户再次确认。

### 5.5 显式执行状态机、三方冲突解决与崩溃恢复

1. **显式状态机**：
   ```text
   IDLE -> PLANNING -> PREFLIGHT -> EXECUTING
                                       |---> CONFLICT_PAUSED --(Continue)--> EXECUTING
                                       |---> CONFLICT_PAUSED --(Abort)-----> ABORTED
                                       |---> COMPLETED
                                       |---> FAILED -----------------------> RECOVERY
   ```
2. **持久化执行日志（`ExecutionJournal`）**：
   - 点击 Apply 进入 `EXECUTING` 前，先在本地应用数据目录写入 `ExecutionJournal`，记录：
     - 本次计划涉及的所有分支与 `HEAD` 的**执行前原始 Hash 快照**（`PreApplyRefSnapshot`）
     - 完整步骤列表、当前执行索引、已完成步骤及新旧 Commit Hash 映射
3. **三方冲突解决器**：
   - 真实执行命中冲突时，状态机暂停于 `CONFLICT_PAUSED`，自动打开三方冲突解决视图。
   - 通过 `git show :1:<path>`（Base）、`:2:<path>`（Current/Ours）、`:3:<path>`（Incoming/Theirs）读取冲突阶段内容（妥善处理新增/删除文件导致某一 stage 缺失的场景）。
   - 提供 **Accept Current / Accept Incoming / Accept Both / 手动编辑**，编辑完成后通过 `git add`（或删除场景下的 `git rm`）标记为 Resolved。
   - 全部冲突文件标记解决且 `git status` 确认无 Unmerged Files 后，允许点击 **Continue**：
     - 普通 Merge / Cherry-pick 执行对应的 `git merge --continue` / `git cherry-pick --continue`；
     - **Squash Merge 特殊处理**：由于原生 `git merge --squash` 不写入 `MERGE_HEAD`（仅写入 `SQUASH_MSG`），状态机将识别 `SQUASH_MSG` 并以 `git commit -m <msg>` 作为 Continue 动作，随后继续执行队列剩余步骤。
4. **中止与回滚语义（Abort，设计决策）**：
   - 执行中途暂停时，用户可选择：
     - **仅中止当前步骤**：中止当前冲突的 Git 操作（普通 Merge 用 `git merge --abort`；Squash Merge 冲突用 `git reset --merge` 并清理 `SQUASH_MSG`），保留此前已完成的步骤，队列终止。
     - **回滚整个本次 Apply 计划**：二次确认并清晰展示每一步的逆向补偿动作，按**逆序逐步骤安全补偿**（绝不对包含用户原有未提交改动的 Commit 执行 `reset --hard`）：
       - 已执行的 `Commit`：执行 `git reset --mixed <step_pre_head>`，**安全保留用户原本的工作区文件改动**；
       - 已执行的 `Merge` / `Cherry-pick`（执行前工作区必为干净）：先中止当前未完成操作，再重置到 `step_pre_head`；
       - 已执行的 `branch_create`：删除本次新建的分支；
       - 已执行的 `branch_switch`：切回原分支；
       - 已执行的 `worktree_add`：若该新建目录干净则自动 `git worktree remove` 清理，否则保留并提示用户；
       - 不可逆的 `worktree_remove` / `branch_delete` 会在队列预览时标为 `destructive` 并建议排在队列末尾，回滚时提示无法自动还原已删除目录（分支删除可通过 `PreApplyRefSnapshot` 重建引用）。
     - 回滚结束后必须重新读取 `.git` 真实状态校验；若恢复异常则进入 `RECOVERY` 状态禁止其他写操作。
5. **应用重启恢复**：
   - 启动并打开仓库时，先检查 `.git` 真实状态（`MERGE_HEAD`、`SQUASH_MSG`、`CHERRY_PICK_HEAD`、`REBASE_HEAD`、Unmerged Files）并与 `ExecutionJournal` 对齐，自动恢复中断的冲突解决或恢复界面。

### 5.6 CLI 命令透明化与学习日志

- **实时命令透出**：计划队列中每个步骤都可以展开查看即将执行的精确 `git` 命令，以及每个参数的白话拆解（例如：`git merge --no-ff feature/auth` → `--no-ff`：即使可以直接快进，也强制创建一个合并提交，保留该分支的完整开发轨迹）。
- **持久化学习日志**：每次 Apply 执行的每一条实际 `git` 命令都会写入本地审计日志（包含时间、仓库、自然语言摘要、完整命令数组、退出码、耗时与输出摘要），支持在底部抽屉按仓库/操作类型搜索与回看。

---

## 6. 核心界面与交互布局

主窗口采用四区结构：

1. **左侧导航栏**：
   - 仓库选择器（M3 支持多标签页）
   - **工作区与 Worktree 列表**（主仓库 + 所有 linked worktree，显示各自当前分支、未提交文件数、是否与主分支可合并）
   - 本地/远端分支列表
2. **中间主视图（可切换）**：
   - **Git Graph 视图**：展示真实提交历史；当右侧计划队列非空时，**以虚线节点与高亮虚拟分支标签实时叠加展示 Apply 后的预期历史形态**，支持一键切换「对比前 / 对比后」。
   - **Changes 视图**：当前选中工作区的未暂存/已暂存文件列表与 Unified / Split Diff。
   - **3-Way Conflict 视图**：冲突发生时接管主区域，左侧冲突文件清单 + 右侧 Base / Current / Incoming / Result 三方合并编辑器。
3. **右侧「操作计划队列（Plan Queue）」面板**：
   - 展示已点选的操作列表、每一步的推演状态徽章、风险警告、调整顺序/删除步骤按钮。
   - 底部固定 **Apply Plan**（带总览摘要与风险确认）和 **Clear Plan** 按钮。
4. **底部可折叠抽屉（CLI 预览与学习日志）**：
   - Tab 1：**即将执行的命令**（当前队列对应的完整 CLI 命令与参数白话解释）。
   - Tab 2：**命令学习日志**（历史执行记录，可一键复制命令或查看当时做了什么）。

**决策向导规范**：凡涉及易混淆决策的操作弹窗（例如 Merge 弹窗中的 `Fast-Forward` / `No-Fast-Forward` / `Squash`），均采用可视化卡片对比：展示「提交图变化示意图 + 适用场景一句话 + 对应 Git 参数 + 是否容易撤销」。

---

## 7. 分阶段里程碑规划（Milestones）

### Milestone 1（M1）：通用核心内核 + 日常高频闭环

交付目标：可每天实际用于日常开发与多 Agent Worktree 协作的完整可用版本。

- Tauri v2 + React + TS 桌面应用骨架与本地 Git 版本检测
- Rust `GitAdapter`（安全参数传递、状态解析 `git status --porcelain=v2`）
- **零拷贝模拟引擎（Ephemeral ODB + `VirtualRepoState`）** 与 **Repo Watcher / 指纹门禁**
- **Plan Queue 状态机、`ExecutionJournal`、崩溃恢复与三方冲突解决器**
- **Git Graph（真实态 + 预览态叠加）** 与 **CLI 命令预览 / 学习日志**
- 首批接入操作：
  1. **Commit**：Changes 查看、文件级暂存、生成提交
  2. **Branch**：创建、切换、删除（含未合并风险提示）
  3. **Merge**：`--ff-only` / `--no-ff` / `--squash` 决策向导卡片 + 实时图谱预览与冲突预检
  4. **Worktree**：创建新 Worktree（选已有或新建分支 + 目标目录）、一键切换查看、安全清理 Worktree

### Milestone 2（M2）：Cherry-pick 原生接入

交付目标：将 `writing-block.md` 中的专业 Cherry-pick 能力原生融入 Plan Queue 统一架构（复用 M1 的 Graph、模拟引擎、三方冲突解决器与学习日志）。

- 入口：支持从 Git Graph 右键单/多选发起，或从独立 Cherry-pick 选择器发起
- 领域规则：
  - 多选 Commit 自动按 Git 祖先拓扑排序（非勾选顺序）
  - 已存在提交检测（精确 Hash 匹配 + `git cherry` / `git patch-id` 等价检测，区分 `Already included` / `Possibly equivalent` / `Not included`）
  - Merge Commit 识别与可视化 **Mainline Parent** 选择（禁止让用户手输 `-m 1/2`）
  - 非连续提交依赖警告、**No Commit（`-n`）** 模式、编辑提交信息、空提交处理（Skip / Keep Empty）
  - 执行结果展示新旧 Commit Hash 映射关系

### Milestone 3（M3）：完整通用 Git Desktop 增强

交付目标：补齐其余日常通用能力，彻底替代命令行与传统 Git GUI。

- **远端同步向导**：Fetch / Pull（对比 Merge vs Rebase 拉取）/ Push（展示 Ahead/Behind，永不自动 Push，Force Push 强风险拦截）
- **Stash 管理**：暂存、预览、Apply / Pop 差异解释与删除
- **撤销安全向导（Revert vs Reset）**：用白话和历史图对比「新建反向提交（安全，适合已推送）」与「移动分支指针（Soft/Mixed/Hard，适合未推送）」
- **多仓库标签页**与全局偏好设置

---

## 8. 留给实现阶段自主决定的事项（Left to the Builder）

以下工程细节无需再回溯需求，由实现计划与开发阶段自主选型：

1. 前端样式体系与基础 UI 组件库（建议 Tailwind CSS + Radix/shadcn 风格组件）。
2. 代码 Diff 与冲突编辑器的底层控件选型（如 Monaco Editor 或 CodeMirror 6）。
3. 本地 `ExecutionJournal` 与 CLI 学习日志的存储介质（SQLite 或应用数据目录下的结构化 JSONL 文件）。
4. Git Graph 的具体渲染引擎（SVG 或 Canvas）与大仓库提交列表虚拟滚动实现。
5. 键盘快捷键方案、窗口默认尺寸与深色/浅色视觉主题细节。
