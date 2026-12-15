# Git Desktop — Cherry-pick GUI
## 产品需求文档与交互设计说明（PRD + Design Spec）

**版本：** 1.0  
**模块：** Cherry-pick  
**产品类型：** 本地桌面 Git GUI 客户端  
**技术方向：** Tauri + React + TypeScript + Git CLI

---

# 1. 产品概述

## 1.1 产品目标

为 Git Desktop 提供完整的 Cherry-pick 可视化操作能力，使用户无需记忆 Git 命令，即可从其他分支选择一个或多个 Commit，并将其应用到目标分支。

产品保留 Git 原生术语，包括：

- Cherry-pick
- Commit
- Source Branch
- Target Branch
- No Commit
- Merge Commit
- Mainline Parent
- Conflict
- Continue
- Abort

每个专业术语都需要提供自然语言解释，帮助用户理解操作的含义和后果。

## 1.2 核心用户场景

1. 我在 feature 分支开发了一些功能，希望只把其中一个 Commit 合并到 main。
2. 我希望从其他分支挑选多个 Commit，而不是合并整个分支。
3. 我希望在 Cherry-pick 前查看 Commit 修改了哪些文件。
4. 我希望能够处理 Cherry-pick 产生的代码冲突。
5. 我希望在执行失败时知道如何继续或取消。
6. 我希望操作完成后，能够清晰地看到哪些 Commit 已经被应用。

## 1.3 设计原则

**原则一：保留 Git 原生概念。**

不隐藏 Git 专业术语，通过解释、示例和可视化降低学习门槛。

**原则二：以 Commit 为操作单位。**

Cherry-pick 的基本对象是 Commit，而不是文件。文件列表和 Diff 用于帮助用户理解 Commit 的内容。

**原则三：执行前可预览。**

执行任何 Cherry-pick 之前，用户都应该知道来源、目标、选中的提交及潜在风险。

**原则四：失败过程可恢复。**

出现冲突时不能简单终止操作。必须提供解决冲突、继续执行和中止操作的完整流程。

**原则五：操作状态透明。**

用户始终能够知道当前执行到了哪个 Commit、哪些已经成功、哪些尚未执行。

---

# 2. 功能范围

## 2.1 本模块包含

| 功能 | 优先级 |
|---|---|
| 从 Git Graph 发起 Cherry-pick | P0 |
| 从独立面板发起 Cherry-pick | P0 |
| 选择来源分支 | P0 |
| 选择一个 Commit | P0 |
| 多选 Commit | P0 |
| 查看 Commit 信息 | P0 |
| 查看 Commit Diff | P0 |
| 选择目标分支 | P0 |
| 执行前状态检查 | P0 |
| Cherry-pick 执行 | P0 |
| 冲突检测 | P0 |
| 冲突文件列表 | P0 |
| 三方冲突解决界面 | P0 |
| Continue / Abort | P0 |
| 执行结果展示 | P0 |
| Merge Commit 的 Mainline Parent 选择 | P1 |
| No Commit 模式 | P1 |
| 编辑提交信息 | P1 |
| 多 Commit 执行进度 | P0 |
| 部分执行失败的恢复 | P0 |

## 2.2 不包含

- 自动化工作流编排。
- Agent 自动决策。
- 自动修改代码并解决冲突。
- 跨多个仓库执行 Cherry-pick。
- 远程仓库直接写入操作。
- Git 内核实现。

底层操作全部使用本地 Git CLI。

---

# 3. 用户入口设计

提供两个入口。

## 3.1 入口 A：Git Graph

在提交图中选择一个 Commit，右键打开上下文菜单。

菜单：

- View Commit Details
- View Diff
- Cherry-pick
- Revert
- Reset Current Branch to This Commit
- Copy Commit Hash

点击 Cherry-pick 后，直接打开 Cherry-pick 操作面板，并自动填充来源 Commit。

如果用户选择的是多个 Commit，可以提供批量 Cherry-pick 入口。

## 3.2 入口 B：Cherry-pick 独立面板

用户从主导航或仓库操作菜单进入 Cherry-pick。

初始界面：

1. 选择 Source Branch。
2. 浏览该分支提交历史。
3. 搜索 Commit。
4. 勾选一个或多个 Commit。
5. 查看提交详情和 Diff。
6. 进入目标分支配置。

## 3.3 入口一致性

不论用户从哪个入口发起，最终都进入相同的 Cherry-pick 操作流程。

内部统一使用 CherryPickSession 管理状态。

---

# 4. 核心交互流程

整体流程：

```text
Select Commits
      |
      v
Configure Target
      |
      v
Preflight Checks
      |
      v
Review & Confirm
      |
      v
Execute Cherry-pick
      |
      +------ Success ------> Result
      |
      +------ Conflict -----> Resolve Conflict
                                  |
                                  v
                               Continue
                                  |
                                  v
                             Next Commit
                                  |
                                  v
                                Result
                                  
Resolve Conflict
      |
      +------ Continue
      |
      +------ Abort
```

建议使用四阶段主界面：

1. Select Commits
2. Configure
3. Review
4. Execute

发生冲突时进入独立的 Conflict Resolution 页面。

---

# 5. 功能详细设计

## 5.1 Select Commits：选择提交

### 5.1.1 界面组成

顶部：

- 页面标题：Cherry-pick
- Source Branch 下拉选择器
- 搜索框
- 提交列表

提交列表显示：

| 字段 | 说明 |
|---|---|
| Checkbox | 是否选中 |
| Commit Message | 提交说明 |
| Commit Hash | 短 Hash |
| Author | 作者 |
| Date | 提交时间 |
| Changed Files | 修改文件数量 |
| Commit Type | 普通提交或 Merge Commit |

### 5.1.2 提交详情

点击某个 Commit 展开详情：

- 完整 Commit Message
- Commit Hash
- Author
- Author Date
- Committer
- Parent Commit
- 修改文件列表
- 新增、修改、删除文件统计
- 完整 Diff

支持：

- 文件级 Diff
- 行级 Diff
- Unified Diff
- Split Diff

### 5.1.3 多选规则

支持：

- 单选
- 多选
- 全选
- 取消全选
- 连续区间选择
- 搜索过滤
- 按时间排序

多选时必须显示选中数量。

默认应用顺序应遵循 Git 原始提交历史中的依赖顺序，而不是用户勾选的先后顺序。

对于普通线性历史，按从旧到新的顺序应用。

对于复杂提交拓扑，需要计算提交之间的祖先关系，不能简单地依赖界面显示顺序。

### 5.1.4 已存在提交检测

需要检测目标分支是否已经包含所选 Commit。

这里需要区分两种情况：

1. 目标分支已经包含完全相同的 Commit。
2. 目标分支没有相同 Hash，但已经包含等价的 Patch。

可使用：

```bash
git merge-base
git cherry
git patch-id
```

作为辅助判断。

界面显示：

- Already included：目标分支已经包含该提交。
- Possibly equivalent：发现可能相同的变更。
- Not included：尚未发现对应变更。

注意：Patch 等价不代表一定可以安全跳过，尤其是提交经过修改、拆分或组合之后。

允许用户查看详细信息，但默认不重复应用已经确认存在的提交。

---

## 5.2 特殊情况：Merge Commit

Merge Commit 与普通 Commit 不同。

一个 Merge Commit 拥有多个 Parent，因此 Cherry-pick 时必须指定 Mainline Parent。

对应 Git 参数：

```bash
git cherry-pick -m <parent-number> <commit>
```

GUI 不能让用户直接输入数字。

需要提供父分支选择界面。

例如：

**Select Mainline Parent**

- Parent 1 — main
- Parent 2 — feature/authentication

同时显示各自的 Commit Hash 和分支关系。

说明：

Mainline Parent 决定 Git 将 Merge Commit 中相对于哪个父提交的差异应用到目标分支。

如果无法识别父分支名称，则显示 Parent 1、Parent 2 和对应 Hash。

没有选择 Mainline Parent 时禁止执行。

---

## 5.3 Configure Target：目标分支配置

### 5.3.1 来源信息

显示：

- Source Branch
- Source Commit 数量
- 选中 Commit 范围
- 来源分支最新提交

### 5.3.2 目标信息

提供 Target Branch 下拉菜单。

默认：

当前本地分支。

支持选择：

- 本地分支
- 已配置的远程跟踪分支所对应的本地分支

如果目标分支尚不存在本地分支，需要先创建本地跟踪分支，不允许直接对远程引用执行写入操作。

### 5.3.3 执行选项

**Edit Commit Message**

允许修改 Cherry-pick 生成的新 Commit Message。

默认关闭。

**No Commit（-n）**

只应用变更，不自动创建 Commit。

需要明确说明：

变更将进入目标仓库的 Index / Working Tree，用户需要自行决定后续如何提交。

多 Commit No Commit 模式需要特别处理：各个提交的变更可能累积到同一个暂存状态中，不能将其显示为多个已经独立创建的提交。

**Preserve Original Commit Message**

默认保留原始提交说明。

**Sign-off / GPG Signing**

可以作为后续扩展，不纳入第一版核心功能。

---

# 6. Preflight：执行前检查

这是一个非常重要的安全模块。

点击下一步后，系统必须先检查仓库状态。

## 6.1 检查项目

| 检查项 | 规则 | 不通过时 |
|---|---|---|
| Repository | 当前目录是有效 Git 仓库 | 禁止执行 |
| Target Branch | 目标分支存在 | 禁止执行 |
| Worktree | 工作区干净 | 默认禁止执行 |
| Index | 暂存区干净 | 默认禁止执行 |
| Unmerged Files | 不存在未解决冲突 | 禁止执行 |
| Cherry-pick State | 不存在其他进行中的 Cherry-pick | 禁止执行 |
| Rebase/Merge State | 不存在其他未完成操作 | 禁止执行 |
| Commit Existence | 所选 Commit 存在 | 禁止执行 |
| Commit Relationship | 检查提交依赖关系 | 警告 |
| Already Applied | 检查是否已应用 | 警告 |
| Target Protection | 检查目标分支保护属性 | 警告 |

### 6.1.1 工作区检查

推荐使用：

```bash
git status --porcelain=v2 --branch
```

检查：

- Modified Files
- Untracked Files
- Staged Files
- Unmerged Files

默认要求工作区和 Index 都干净。

如果不干净：

显示文件列表，并提供：

- Return to Changes：返回变更页面。
- Commit Changes：先提交当前修改。
- Stash Changes：暂存当前修改。

不建议在第一版自动帮用户 Stash 后继续操作。

### 6.1.2 提交依赖检查

对于多选 Commit，检查：

- 是否存在未选择的祖先提交。
- 是否存在依赖于未选择提交的后续提交。
- 是否选择了不连续的提交。
- 是否可能产生重复修改。

例如：

```text
C1
 |
C2  Add API
 |
C3  Refactor API
 |
C4  Fix API
```

如果用户只选择 C4，没有选择 C2 和 C3：

显示：

Warning: Selected Commit may depend on previous commits.

可能导致：

- 文件不存在。
- 函数或变量不存在。
- 代码无法正常编译。
- 运行时错误。

允许用户继续，但需要明确提示。

Git GUI 不应仅凭提交图就断言两个提交一定存在代码依赖。

### 6.1.3 预检测冲突

可以通过临时索引或独立临时工作区进行预检测。

但必须明确：

Preflight 不能保证真实执行时绝对不会产生冲突。

最终结果仍然以实际 Git 执行为准。

### 6.1.4 检查结果展示

分为三种状态：

- Passed
- Warning
- Blocked

Blocked 时禁止继续执行。

Warning 时允许用户确认后继续。

---

# 7. Review & Confirm：执行前预览

展示最终操作计划。

示例：

```text
Cherry-pick Summary

Source:
feature/authentication

Target:
main

Selected Commits:
3

Commit Order:
1. Add login page
2. Add authentication API
3. Fix token validation

Files:
Modified: 5
Added: 2
Deleted: 0

Execution Mode:
Normal Cherry-pick

Preflight:
Passed with 1 Warning
```

同时提供：

- 查看全部 Commit
- 查看所有 Diff
- 查看风险提示
- 返回修改选择
- 确认执行

点击 Execute 后开始执行。

---

# 8. Execute：执行过程

## 8.1 命令执行

单个普通 Commit：

```bash
git cherry-pick <commit-hash>
```

多个 Commit：

```bash
git cherry-pick <commit-1> <commit-2> <commit-3>
```

也可以使用 Sequencer 管理逐个提交过程。

实现上建议由应用层维护执行会话，并通过 Git 状态判断当前进度。

不要仅依赖终端输出判断是否成功。

## 8.2 执行进度

显示：

```text
Cherry-pick Progress

[Success] Add login page
[Success] Add authentication API
[Running] Fix token validation

2 / 3 Completed
```

每个 Commit 显示：

- Commit Message
- Commit Hash
- 执行状态
- 涉及文件数量

状态：

- Pending
- Running
- Completed
- Conflict
- Failed
- Skipped

## 8.3 执行期间的限制

执行期间：

- 不允许切换目标分支。
- 不允许启动其他 Git 写操作。
- 不允许关闭操作会话而不提示。
- 允许查看日志。
- 允许查看当前执行的 Commit。

执行期间应该使用仓库级操作锁，避免应用自身的其他功能同时修改 Git 状态。

---

# 9. Conflict Resolution：冲突解决

这是 Cherry-pick GUI 最重要的复杂交互。

## 9.1 冲突页面布局

采用三栏或三方 Diff 结构。

```text
------------------------------------------------
Cherry-pick Conflict

Commit: Fix token validation
Target: main

2 Conflicted Files
------------------------------------------------
File Explorer       Diff Editor

auth.ts             Base
user.ts             Current | Incoming | Result
                    ----------------------------
                    Original code
                    Target branch code
                    Incoming code
------------------------------------------------
```

### 左侧：冲突文件列表

显示：

- 文件路径
- 文件名
- 冲突状态
- 已解决 / 未解决

支持：

- 文件过滤
- 全部文件
- 未解决文件
- 已解决文件

### 中间：三方差异视图

需要显示：

**Base**

共同祖先版本。

**Current / Ours**

目标分支当前版本。

**Incoming / Theirs**

正在应用的 Cherry-pick 提交带来的版本。

**Result**

最终合并结果。

注意：对于 Cherry-pick，Current 通常对应目标分支，Incoming 对应待应用的提交变更，但具体三方内容应以 Git 的实际 index stages 为准。

可通过：

```bash
git show :1:path/to/file
git show :2:path/to/file
git show :3:path/to/file
```

读取对应冲突文件的三个阶段内容。

并非所有冲突都一定存在三个阶段。例如新增文件、删除文件等情况需要特殊处理。

## 9.2 冲突解决操作

提供：

- Accept Current
- Accept Incoming
- Accept Both
- Edit Manually

其中：

**Accept Current**

保留目标分支的版本。

**Accept Incoming**

采用 Cherry-pick 带来的版本。

**Accept Both**

尝试同时保留双方内容。

不能保证所有情况下都能正确自动合并。

**Edit Manually**

打开编辑器，让用户直接修改最终内容。

编辑器应当支持语法高亮、行号和 Diff。

## 9.3 文件级解决状态

每个冲突文件具有以下状态：

- Unresolved
- Resolved
- Modified
- Deleted

用户完成修改后，需要点击 Mark as Resolved，或者通过暂存操作将解决后的文件写入 Git Index。

底层可以通过：

```bash
git add <file>
```

标记已解决。

如果冲突解决结果是删除文件，则应通过相应的删除暂存操作处理。

不要只因为用户关闭了 Diff 页面就认为冲突已经解决。

## 9.4 Continue Cherry-pick

当所有冲突文件解决后：

```bash
git cherry-pick --continue
```

GUI 应检查：

- 是否仍存在 Unmerged Files。
- 是否所有冲突都已写入 Index。
- 当前 Cherry-pick 状态是否仍然有效。

如果还有未解决文件：

禁止 Continue，并指出具体文件。

如果当前 Commit 成功，且后续还有提交，继续执行剩余 Commit。

## 9.5 Abort Cherry-pick

用户可以随时中止整个正在进行的 Cherry-pick 序列：

```bash
git cherry-pick --abort
```

弹出确认窗口：

**Abort Cherry-pick?**

说明：

- 当前 Cherry-pick 操作将被取消。
- Git 将尝试恢复到操作开始之前的状态。
- 已经成功创建的本次序列中的提交通常会被回退。
- 如果操作开始时存在额外的未保存修改，恢复行为可能受到影响。

因此第一版严格要求执行前工作区干净。

Abort 后刷新仓库状态，检查实际恢复结果。

如果 Git 无法正常恢复，不应伪造成功状态，而应进入 Recovery 页面。

---

# 10. Result：执行完成后的结果页面

成功完成后，展示明确的操作结果。

示例：

```text
Cherry-pick Completed

Target Branch:
main

Applied Commits:
3

New Commits:
3

Changed Files:
7

Status:
Success
```

显示 Commit 映射关系：

| Original Commit | New Commit |
|---|---|
| a82f3c1 | f71a9c2 |
| b71d2e4 | c62b4e1 |
| d42a8c6 | e51d3f7 |

注意：

Cherry-pick 会创建新的 Commit，因此新旧 Commit Hash 通常不同。

### 10.1 结果页面操作

提供：

- View New Commits
- View Changed Files
- View Diff
- Open Commit Graph
- Close

如果目标分支原本与远程分支关联，还可以显示：

```text
Local Branch:
main

Ahead:
3 commits

Remote:
origin/main
```

提供可选的 Push 入口。

但默认不要自动 Push。

Cherry-pick 的完成不等于远程同步完成。

### 10.2 部分成功

例如：

3 个 Commit 中，前两个成功，第三个发生冲突。

此时不能显示 Cherry-pick Failed 就结束。

应该显示：

```text
Cherry-pick Interrupted

Completed:
2 / 3

Current:
Fix token validation

Remaining:
0

Reason:
Merge Conflict
```

用户可以：

- Resolve Conflict
- Continue
- Abort

如果用户 Abort，前两个本次序列已经创建的提交也会按照 Git 的中止语义恢复，而不是保留成已完成状态。

---

# 11. 异常情况设计

| 异常 | 处理方式 |
|---|---|
| 工作区不干净 | 阻止执行，提供 Stash / Commit 入口 |
| 目标分支不存在 | 提示创建或切换分支 |
| Commit 不存在 | 阻止执行 |
| Commit 已经应用 | 提醒用户 |
| 空提交 | 提示 Empty Commit，允许用户选择跳过或保留空提交 |
| Merge Commit 未指定 Parent | 要求选择 Mainline Parent |
| Cherry-pick 冲突 | 进入 Conflict Resolution |
| Commit 被跳过 | 记录原因，继续或终止由用户决定 |
| 执行期间应用关闭 | 重启后检测 Git 状态并恢复会话 |
| Git 执行异常 | 展示错误详情和恢复建议 |
| Abort 失败 | 进入 Recovery 状态，禁止其他写操作 |

对于空提交，可以提供：

- Skip Commit
- Keep Empty Commit

对应的 Git 能力应通过 `--skip` 和 `--allow-empty` 等方式实现，并且要区分原本就是空提交与因为目标分支已有相同变更而变成空提交的情况。

---

# 12. 技术设计

## 12.1 系统架构

```text
React UI
   |
   v
CherryPick Controller
   |
   +---- Commit Selector
   |
   +---- Target Resolver
   |
   +---- Preflight Validator
   |
   +---- CherryPick Executor
   |
   +---- Conflict Manager
   |
   +---- Result Manager
   |
   v
Git Adapter
   |
   v
Git CLI
   |
   v
Local Repository
```

## 12.2 Git CLI 命令映射

| GUI 功能 | Git 命令 |
|---|---|
| 获取分支 | `git branch` |
| 获取远程分支 | `git branch -r` |
| 获取提交历史 | `git log` |
| 获取提交详情 | `git show` |
| 获取文件差异 | `git diff` |
| 检查仓库状态 | `git status --porcelain=v2` |
| 应用 Commit | `git cherry-pick` |
| 中止 | `git cherry-pick --abort` |
| 继续 | `git cherry-pick --continue` |
| 跳过 | `git cherry-pick --skip` |
| 获取冲突阶段 | `git show :1:path` 等 |
| 标记解决 | `git add` |
| 查看操作状态 | `git status`、`git rev-parse` |

具体命令参数应由 Git Adapter 统一封装。

禁止前端直接拼接 Shell 命令。

所有用户输入都必须作为独立参数传递，避免 Shell 注入。

## 12.3 Repository State

需要统一维护仓库状态：

```typescript
interface RepositoryState {
  repositoryPath: string;

  currentBranch: string | null;

  workingTreeClean: boolean;

  indexClean: boolean;

  hasConflicts: boolean;

  operationInProgress:
    | "none"
    | "cherry-pick"
    | "merge"
    | "rebase";
}
```

## 12.4 CherryPickSession

建议定义：

```typescript
interface CherryPickSession {
  id: string;

  repositoryPath: string;

  sourceRef: string;

  targetBranch: string;

  selectedCommits: CherryPickCommit[];

  executionMode: "normal" | "no-commit";

  status:
    | "selecting"
    | "configuring"
    | "preflight"
    | "ready"
    | "executing"
    | "conflict"
    | "completed"
    | "aborted"
    | "failed"
    | "recovery";

  currentCommitIndex: number;

  completedCommits: string[];

  pendingCommits: string[];

  conflictedFiles: string[];

  createdCommits: string[];
}
```

Commit：

```typescript
interface CherryPickCommit {
  hash: string;

  shortHash: string;

  message: string;

  author: string;

  date: string;

  parents: string[];

  changedFiles: number;

  selected: boolean;

  isMergeCommit: boolean;

  mainlineParent?: number;
}
```

实际开发时还需要保存原始 HEAD、目标分支引用、操作前状态摘要和执行记录，以支持恢复及异常诊断。

---

# 13. 执行状态机

建议采用显式状态机，而不是依赖一系列分散的 Boolean 状态。

```text
SELECTING
    |
    v
CONFIGURING
    |
    v
PREFLIGHT
    |
    +---- BLOCKED
    |
    v
READY
    |
    v
EXECUTING
    |
    +---- COMPLETED
    |         |
    |         v
    |       RESULT
    |
    +---- CONFLICT
    |         |
    |         +---- CONTINUE
    |         |        |
    |         |        v
    |         |    EXECUTING
    |         |
    |         +---- ABORT
    |                  |
    |                  v
    |               ABORTED
    |
    +---- FAILED
              |
              v
           RECOVERY
```

重要约束：

- 同一仓库同一时间只允许一个 Git 写操作。
- 只有在正确的 Git 操作状态下才能执行 Continue。
- Abort 后必须重新读取仓库真实状态。
- 应用程序的 Session 状态不能代替 Git 仓库的真实状态。
- 应用重启后，需要通过 Git 状态重新识别是否存在未完成的 Cherry-pick。

---

# 14. UI 页面清单

| 页面 | 核心内容 |
|---|---|
| Cherry-pick Entry | 操作入口 |
| Commit Selector | 来源分支和 Commit 选择 |
| Commit Detail | Commit 信息和 Diff |
| Target Config | 目标分支和执行选项 |
| Preflight | 执行前检查 |
| Review | 最终操作预览 |
| Execution | 执行进度 |
| Conflict Resolution | 三方冲突解决 |
| Result | 执行结果 |
| Recovery | 异常恢复 |

---

# 15. 非功能性需求

## 15.1 安全性

- 不允许未经确认直接执行 Cherry-pick。
- 默认要求干净的工作区和暂存区。
- Abort 操作需要二次确认。
- 不允许自动强制覆盖目标分支。
- 不自动 Push。
- 所有执行命令保留可审计日志。
- 不允许通过未经验证的路径执行文件操作。

## 15.2 性能

- 提交列表采用分页或虚拟滚动。
- Diff 按需加载。
- 不一次性加载整个大型仓库的所有文件差异。
- Git 命令执行采用异步任务，避免阻塞 UI。
- 支持取消尚未开始的操作任务。
- 已经进入 Git 操作过程的任务，必须通过明确的 Git 中止机制处理，不能简单杀掉进程后假设仓库已恢复。

## 15.3 兼容性

第一版支持：

- macOS
- Windows
- Linux

需要检测 Git 版本，并对不支持的参数给出明确提示。

---

# 16. MVP 验收标准

以下测试全部通过，才认为 Cherry-pick 模块达到第一版交付要求。

### 基础操作

- [ ] 可以从 Git Graph 发起 Cherry-pick。
- [ ] 可以从独立面板发起 Cherry-pick。
- [ ] 可以选择其他分支上的 Commit。
- [ ] 可以多选 Commit。
- [ ] 可以查看 Commit 详情。
- [ ] 可以查看 Commit Diff。
- [ ] 可以选择目标分支。
- [ ] 可以完成单 Commit Cherry-pick。
- [ ] 可以完成多 Commit Cherry-pick。

### 检查机制

- [ ] 工作区不干净时阻止执行。
- [ ] 存在未解决冲突时阻止执行。
- [ ] 能识别已经存在的提交。
- [ ] 能识别 Merge Commit。
- [ ] 能提示非连续提交可能存在依赖。
- [ ] 能显示完整的执行预览。

### 冲突处理

- [ ] 能识别冲突文件。
- [ ] 能展示 Current / Incoming / Base。
- [ ] 能展示最终 Result。
- [ ] 支持手动编辑。
- [ ] 支持 Accept Current。
- [ ] 支持 Accept Incoming。
- [ ] 能正确标记文件解决状态。
- [ ] 所有冲突解决后可以 Continue。
- [ ] 可以 Abort 整个操作序列。

### 结果展示

- [ ] 能展示成功创建的 Commit。
- [ ] 能展示新旧 Commit Hash 映射。
- [ ] 能展示修改文件。
- [ ] 能显示本地分支领先远程的提交数量。
- [ ] 多提交部分失败时能够恢复操作。
- [ ] 应用程序重启后能够识别未完成的 Cherry-pick。

---

# 17. 推荐开发顺序

建议分四个开发阶段。

| 阶段 | 开发内容 | 交付目标 |
|---|---|---|
| Phase 1 | Commit Selector、单 Commit、Target Config | 完成基础 Cherry-pick |
| Phase 2 | 多选、依赖检查、Preflight、执行进度 | 完成批量操作 |
| Phase 3 | Conflict Resolution、Continue、Abort | 完成冲突处理闭环 |
| Phase 4 | Merge Commit、No Commit、Recovery、异常处理 | 完成完整模块 |

第一阶段就应该建立 CherryPickSession 和状态机，避免后续冲突处理需要重构整个模块。

---

# 18. 最终产品体验目标

用户完成整个操作时，应该经历这样的过程：

1. 在 feature 分支中发现一个自己需要的 Commit。
2. 点击 Cherry-pick。
3. 查看 Commit 的内容。
4. 选择目标分支 main。
5. 系统检查仓库状态。
6. 查看操作预览。
7. 点击 Execute。
8. 如果发生冲突，进入可视化 Diff 编辑器。
9. 解决冲突，点击 Continue。
10. 查看成功生成的新 Commit。

整个过程中，用户不需要输入 Git 命令，也不需要理解命令参数。

但用户始终可以看到 Git 原生概念、对应操作和它们的含义。

**最终目标：让 Git 的专业能力保持完整，同时让日常操作变得直观、透明和可控。**