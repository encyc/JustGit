# JustGit — Git UI 功能覆盖清单与跟踪表

> 用于持续跟踪 JustGit 从 **UI 界面** 层面已实现、部分实现（后端已支持但 UI 未暴露）以及尚未实现的 Git 操作能力。  
> 最后核对日期：2026-12-17（基于 `src/` 与 `src-tauri/src/` 当前代码实现）。

## 状态图例

- `[x]` **已完成**：后端与 UI 入口均已打通可用
- `[-]` **部分实现**：后端已有字段/能力，但 UI 尚未暴露完整入口或选项
- `[ ]` **未实现**：后端与 UI 均未实现

**当前进度**：已完成 68 · 部分实现 0 · 未实现 4（共 72 项）

---

## 一、仓库生命周期与项目切换

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 打开本地仓库 / 最近项目列表 | — | 启动页 `ProjectHub` / 左上角 `ProjectSwitcher` |
| `[x]` | Git 版本检查（≥ 2.38） | `git --version` | 启动时自动检测 |
| `[x]` | 文件监听与手动刷新仓库快照 | `git status` 等 | 顶栏刷新按钮 + 后台 watcher |
| `[x]` | 克隆远端仓库 | `git clone` | `ProjectHub` 「克隆仓库」：https/ssh 地址 + 选择父目录，完成后直接打开；凭据缺失时快速失败（不挂起） |
| `[x]` | 初始化新本地仓库 | `git init` | `ProjectHub` 「初始化新仓库」按钮（选文件夹 → `git init -b main` → 直接打开） |
| `[x]` | 仓库级配置编辑（姓名/邮箱等） | `git config --local` | 设置页 `GitTab` 「仓库级配置」：读全部本地键值 + 提交身份（user.name/email）快捷编辑 + 任意行设值/移除；写入走计划队列，回滚恢复原值（原无则移除） |

---

## 二、工作区变更、暂存区与提交（Working Tree & Commit）

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 查看工作区变更树（Staged / Unstaged 分组） | `git status --porcelain` | 侧栏 `ChangesSection` |
| `[x]` | 单文件暂存 / 取消暂存 | `git add <file>` / `git restore --staged <file>` | 文件行悬停按钮（+/-）与右键菜单 |
| `[x]` | 单文件丢弃变更（带二次确认） | `git restore` / 删除未跟踪文件 | 文件行悬停按钮与右键菜单 |
| `[x]` | 按勾选文件提交（支持立刻执行或加入计划） | `git add` + `git commit -m` | `ChangesSection` 勾选框 + 输入框 + `Cmd/Ctrl+Enter` |
| `[x]` | 修改上次提交（Amend） | `git commit --amend` | `ChangesSection` Amend 勾选框 |
| `[x]` | 批量一键 Stage All / Unstage All / Discard All（Discard 按文件清理未跟踪文件，带二次确认） | `git add -A` / `git reset` / `git restore .` | `ChangesSection` 标题行批量按钮；冲突文件留给冲突解决器 |
| `[x]` | Hunk 级 / 行级 Stage、Unstage、Discard | `git apply --cached` / `git apply -R` | WIP Diff 每个改动块（仅 Diff 与整文件、Inline 与 Split 均支持）上方的「暂存/取消暂存/丢弃此块」按钮；精确补丁 `git apply` 即时生效，部分暂存文件提供 Unstaged/Staged 切换 |
| `[x]` | 快捷添加到 `.gitignore` / `.git/info/exclude` | 编辑 ignore 文件 | 未跟踪文件右键「忽略此文件（.gitignore）」/「仅本地忽略（.git/info/exclude）」：去重写入后立即刷新状态（应用层文件编辑，不走计划队列） |
| `[x]` | 空提交 / 签名提交（GPG / SSH） | `git commit --allow-empty` / `-S` | 提交框「空提交」（未选文件时可用）与「签名提交」勾选；签名状态以 %G? 角标显示在图谱行（有效签名绿色、失效/未知红色） |
| `[x]` | 多行 Commit Message / 历史提交信息复用 | — | 多行输入（textarea，⌘Enter 提交）；Amend 预填完整 HEAD 消息含正文；提交框右上时钟按钮列出最近 10 条去重完整消息，点击回填 |

---

## 三、分支管理（Branches）

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 本地分支列表、搜索过滤与分支聚焦（图谱高亮） | `git branch` | 侧栏 Branches 区域 + 搜索框 |
| `[x]` | 新建分支（指定起点：分支 / 远端分支 / 任意提交） | `git branch <name> <start>` | 顶栏按钮、分支/远端分支/提交右键菜单 -> `BranchCreateModal` |
| `[x]` | 切换分支（带二次确认） | `git switch <branch>` | 分支悬停按钮、右键菜单；Merge/Cherry-pick 弹窗可一键前置切换 |
| `[x]` | 安全删除本地分支 | `git branch -d <branch>` | 分支悬停删除按钮、右键菜单（走计划队列） |
| `[x]` | 强制删除未合并的本地分支（带确认弹窗 + 勾选） | `git branch -D <branch>` | 分支悬停删除按钮、右键菜单先弹确认框，勾选「强制删除」传 `force: true`，仍走计划队列 |
| `[x]` | 重命名分支 | `git branch -m <old> <new>` | 分支右键菜单「重命名分支…」→ 弹窗输入新名 → 加入计划队列；回滚自动改回原名 |
| `[x]` | 删除远端分支 | `git push <remote> --delete <branch>` | 远端分支右键菜单 → 确认框 → 加入计划队列（不可自动回滚，预演中标注）；本地同名分支不受影响 |
| `[x]` | 设置 / 修改 Upstream 跟踪分支 | `git branch -u <upstream> <branch>` / `--unset-upstream` | 分支右键「设置上游分支…」→ 弹窗（输入 origin/xxx，datalist 提示远端分支；勾选「取消上游跟踪」解除）；只改跟踪关系，回滚恢复原上游（原无则再解除） |
| `[x]` | 检出指定提交（Detached HEAD） | `git switch --detach <hash>` | 图谱提交右键「检出此提交（游离 HEAD）」→ 计划队列；回滚返回原分支（原为游离 HEAD 则回到原提交） |

---

## 四、合并、挑选与历史改写（Merge / Cherry-Pick / Rebase / Reset / Revert）

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 分支合并（`--ff-only` / `--no-ff` / `--squash`） | `git merge` | 顶栏按钮、分支/Worktree 右键菜单 -> `MergeModal` |
| `[x]` | Cherry-Pick（单提交、多选提交、跨分支挑选） | `git cherry-pick` | 顶栏按钮、图谱多选/右键、分支右键 -> `CherryPickModal` |
| `[x]` | Cherry-Pick 进阶选项（`-m` 主线、`-n`、`--keep-empty`、单提交改写信息、等价补丁检测） | `git cherry-pick -m/-n/--keep-empty` | `CherryPickModal` 已完整支持 |
| `[x]` | 安全回滚提交（Revert） | `git revert --no-edit <hash>` | 图谱提交右键菜单「回滚此提交」→ 加入计划队列；冲突走 `revert --continue/--abort`，整计划可回滚 |
| `[x]` | 重置分支指针（Reset：`--soft` / `--mixed` / `--hard`） | `git reset --soft/--mixed/--hard` | 图谱提交右键菜单 → `ResetModal` 三模式卡片；`--hard` 要求工作区干净；回滚按模式镜像恢复 |
| `[x]` | 变基（Rebase 到目标分支） | `git rebase --empty=drop <branch>` | 分支右键菜单「把当前分支变基到此分支」→ 计划队列；冲突走 `rebase --continue/--abort`；合并提交会被丢弃并在预演中提示 |
| `[x]` | 交互式变基（Interactive Rebase：squash / fixup / reword / drop / reorder） | cherry-pick（-n）+ `commit --amend` 序列（等价于 `git rebase -i`） | 分支右键「交互式变基…」→ todo 编辑器（逐提交选动作、上下移动排序、reword/squash 填写最终信息，合并提交自动排除）；执行器把分支移到 upstream 后逐提交重放，冲突走解决器、空提交自动跳过；回滚恢复整个分支到重放前 |
| `[x]` | Reflog 查看与误操作恢复 | `git log -g HEAD` | 图谱标题栏时钟按钮 → Reflog 弹窗（selector / 动作 / hash）；每条可「在此处新建分支…」（复用新建分支计划）或复制 |

---

## 五、Worktree 管理

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | Worktree 列表、搜索过滤、脏状态角标与切换上下文 | `git worktree list` | 侧栏 Worktrees 区域 |
| `[x]` | 新建 Worktree（新建或复用分支、自动写入 `.git/info/exclude`） | `git worktree add` | 顶栏按钮、分支右键菜单 -> `WorktreeAddModal` |
| `[x]` | 移除干净的 Worktree | `git worktree remove <path>` | Worktree 悬停按钮、右键菜单（走计划队列） |
| `[x]` | 强制移除含未提交变更的 Worktree（带确认弹窗 + 勾选） | `git worktree remove --force` | Worktree 悬停按钮、右键菜单先弹确认框，勾选「强制移除」传 `force: true`，仍走计划队列 |
| `[x]` | 清理失效 Worktree 元数据 | `git worktree prune` | Worktree 弹窗标题行「清理失效的 Worktree」→ 计划队列；只删目录已丢失的元数据，安全可预演 |
| `[x]` | 锁定 / 解锁 / 移动 Worktree | `git worktree lock/unlock/move` | Worktree 右键「锁定 / 解锁」（porcelain 识别当前 locked 状态，自动给对应项）与「移动 Worktree…」弹窗（新位置绝对路径，含未提交修改整体迁移）；lock 回滚反向执行，move 回滚移回原位 |

---

## 六、远端同步与 Remote 配置（Remote）

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 选择 Remote 并 Fetch（支持 `--prune`） | `git fetch <remote> [--prune]` | `RemoteStashPanel` |
| `[x]` | Pull 当前分支 | `git pull <remote>` | `RemoteStashPanel`（策略可选，见下） |
| `[x]` | Push 当前分支（支持 `-u` 设置 upstream） | `git push [-u] <remote> <branch>` | `RemoteStashPanel` |
| `[x]` | 查看远端分支列表 & 基于远端分支建本地分支 | `git branch -r` | `RemoteStashPanel` 右键菜单 |
| `[x]` | Pull 策略选择（`--rebase` / `--ff-only` / merge） | `git pull --rebase` / `--ff-only` | 三种模式齐全：面板临时选择 + 设置默认值；预演拒绝分叉的 ff-only，rebase 冲突走解决流程 |
| `[x]` | Fetch All / Fetch Tags | `git fetch --all` / `--tags` | `RemoteStashPanel`：「拉取全部远端」按钮（`--all`，无需选 remote）+「包含 Tags」勾选（与 prune 并列，单 remote fetch 同样生效） |
| `[ ]` | 安全强推（`--force-with-lease`，配合 Amend/Rebase） | `git push --force-with-lease` | 当前安全规则禁止 force push，后续可评估受控开放 |
| `[x]` | 管理 Remote（新增 / 修改 URL / 重命名 / 删除） | `git remote add/set-url/rename/remove` | 远端面板「管理远端…」弹窗：列表带 fetch 地址、逐行改地址 / 重命名 / 删除、底部新增表单；全部走计划队列。add / set-url / rename 回滚恢复原状；delete 连同跟踪引用一起移除，无法自动回滚（预演标注） |

---

## 七、储藏（Stash）

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 储藏整个工作区（自定义备注 + `--include-untracked`） | `git stash push [-m] [-u]` | `RemoteStashPanel` |
| `[x]` | 储藏单个文件 | `git stash push -u -- <file>` | `ChangesSection` 文件行悬停按钮与右键菜单 |
| `[x]` | 查看 Stash 列表并执行 Apply / Pop / Drop | `git stash apply/pop/drop` | `RemoteStashPanel` 行内按钮与右键菜单 |
| `[x]` | 预览 Stash 的 Diff | `git stash show -p [--include-untracked] stash@{n}` | `RemoteStashPanel` 行内眼睛按钮展开差异（未跟踪文件包含在内），Apply/Pop 前可先看内容 |
| `[x]` | 从 Stash 创建新分支 | `git stash branch <name> stash@{n}` | 储藏行右键「从储藏创建分支…」→ 弹窗命名 → 计划队列；在储藏基点建分支并应用为未提交修改；回滚自动：重置、切回、删分支、`stash store` 还原该条储藏 |
| `[x]` | 清空全部 Stash | `git stash clear` | 储藏区标题「清空储藏」→ 确认框（标注不可自动恢复）→ 计划队列；预演显示将删除的条数，无回滚（破坏性） |

---

## 八、冲突解决与计划预演（JustGit 特色核心能力）

| 状态 | 功能 | 对应 Git 命令 / 机制 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 操作计划队列（增删、排序、零拷贝预演、图谱虚拟节点预览） | `simulate_plan` | 右侧 `PlanSidebar` + `GitGraph` Before/After 切换 |
| `[x]` | 每个操作的真实 CLI 命令与 Flag 解释 | `explain_git_operation` | 各操作弹窗内嵌解释面板 |
| `[x]` | 持久化 CLI 命令日志抽屉（搜索、退出码、耗时） | `query_cli_logs` | 底部 `CliLogDrawer` |
| `[x]` | 三方冲突解决器（Base / Current / Incoming / Result + 删除冲突处理） | `git ls-files -u` / `git show :1/:2/:3` / `git add` | 冲突时自动切换 `ConflictResolver` |
| `[x]` | 冲突态恢复：Continue / Abort 当前步 / 回滚整个计划 | `git merge/cherry-pick --continue/--abort` + Journal 回滚 | `ConflictResolver` 顶部操作栏 |
| `[x]` | 逐冲突块（Hunk 级）选择 Ours / Theirs / Both | — | `ConflictResolver` 三视图（hunks / compare / editor）：逐冲突块卡片选择当前 / 传入 / 两者 / 自定义，也支持整文件一键采纳 |

---

## 九、标签、历史检索与代码分析（Tags & History & Inspection）

| 状态 | 功能 | 对应 Git 命令 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 提交图谱（Swimlane DAG）与单提交改动文件展开 | `git log --all` / `git show --name-status` | 侧栏 `GitGraph` |
| `[x]` | Diff 查看器（Inline / Split、局部 / 全文件、Hunk 跳转、Minimap、语法高亮） | `git diff` | 主区域 `DiffViewer` |
| `[x]` | 源码 / Markdown / 图片 / 二进制文件预览 | `git show <ref>:<path>` | `DiffViewer` 联动 `FilePreviewPane` |
| `[x]` | **Tag 标签管理全套**（列表、新建轻量/附注 Tag、删除、推送 Tag） | `git tag [-a -m]` / `tag -d` / `push refs/tags/…` | 侧栏「标签」区：列表（附注角标 + 目标提交）、点击选中提交、右键推送/删除（均走计划队列，删除带确认）；新建走弹窗（可选说明 → 附注标签） |
| `[x]` | 提交历史搜索与筛选（按信息 / 作者 / Hash） | `git log --grep / --author` | 图谱面板搜索框：信息（大小写不敏感）/ 作者 / Hash 前缀合并检索，结果平铺可点击，支持翻页加载；历史窗口上限 200 → 1000。按路径筛选未做 |
| `[x]` | 单文件提交历史（File History） | `git log --follow -- <file>` | 更改区文件右键「查看此文件的提交历史…」→ 弹窗逐提交列出（自动跟踪改名）；点击行即打开该提交中的此文件 |
| `[x]` | 逐行代码追溯（Blame / Annotate） | `git blame --porcelain` | 文件预览栏 blame 开关（文本文件）：每行显示引入提交 / 作者 / 行号；wip 目标看工作区版本（未提交行标注），commit 目标看该提交版本 |
| `[x]` | 任意两个 Commit / Branch 对比 Diff | `git diff <refA>...<refB>` | 图谱双选 → 选择栏「对比这 2 个提交」（新→旧为 head→base）；分支右键「与当前分支对比…」→ 弹窗列出单侧提交与改动文件（三点 merge-base），文件行展开逐文件 diff |
| `[x]` | Patch 导入 / 导出 | `git format-patch` / `git am -3` | 提交右键「导出为 Patch…」选目录写出（纯文件操作）；图谱标题「导入 Patch…」选文件走计划队列：`am -3` 保留作者信息，预演用 `apply --check --3way` 验证可应用性，冲突进解决器（am 状态识别 + --continue/--abort），回滚恢复分支 |
| `[ ]` | 二分查错（Bisect） | `git bisect` | 暂无入口 |

---

## 十、进阶 / 扩展（Submodules / LFS / 托管平台）

| 状态 | 功能 | 对应 Git 命令 / 机制 | UI 入口 / 备注 |
| :---: | --- | --- | --- |
| `[x]` | 托管平台 PR / MR 集成（GitHub `gh`、GitLab、Gitee） | 平台 CLI / API | 侧栏 `PrListSection`、`PrView`、设置 `ProvidersPanel` |
| `[ ]` | Submodule 管理（列表、init、update、sync） | `git submodule` | 暂无支持 |
| `[ ]` | Git LFS 文件状态与拉取 | `git lfs` | 暂无支持 |

---

## 推荐迭代优先级（Roadmap 建议）

> 排序依据：缺失时是否迫使日常流程回到终端（按发生频率），以及在现有架构里的成本。
> 进计划队列的写操作每个都要走完整条链路：操作模型 → argv → 解释 → 模拟 → 执行 → 回滚，
> 再加前端的类型 / i18n / store / 计划侧栏；只读功能只需 adapter 函数 + Tauri command + UI，
> 不碰执行器，也没有数据风险。因此只读项的性价比普遍高于写操作。

### 第一批 — 零成本补齐（基本只动 UI）
- [x] **Stage All / Unstage All / Discard All**（`ChangesSection`）
- [x] **多行 Commit Message**（textarea，Cmd/Ctrl+Enter 提交）
- [x] 暴露 `BranchDelete { force: true }`（强制删除未合并分支，带二次确认）
- [x] 暴露 `WorktreeRemove { force: true }`（强制移除脏 Worktree，带二次确认）
- [x] **查看 Stash Diff 详情**（`RemoteStashPanel`）
- [x] **`git init` 入口**（`ProjectHub`）

### 第二批 — 补上日常流程里"只能离开应用"的缺口
- [x] **Revert + Reset（soft / mixed / hard）**（进计划队列，走完整预演/冲突/回滚管线）
- [x] **Commit 搜索与翻页**（图谱窗口同时扩到 1000 条）
- [x] **Clone** 仓库入口
- [x] **Branch 重命名** & **删除远端分支**
- [x] **Pull `--ff-only`**（现并入三态模式选择：面板 + 设置默认值；预演拒绝分叉）

### 第三批 — Rebase 一组（一起做才闭环）
- [x] **Rebase**（普通 Rebase + 冲突接入现有 `ConflictResolver`）
- [ ] **安全强推 `--force-with-lease`**（需先调整"不 force push"安全规则，待定）
- [x] **Pull `--rebase`**（三态模式选择：merge / ffOnly / rebase，冲突走解决流程）
- [x] **Tag 管理**（查看、创建、删除、推送；独立项，可提前）

### 第四批 — 只读检视（互不依赖、零数据风险，可穿插在大项之间）
- [x] **任意双 Commit / Branch 对比 Diff**
- [x] **单文件历史（File History）**
- [x] **Blame**
- [x] **Reflog 浏览器**（+ 在该点新建分支）

### 第五批 — 长尾（部分完成）
> Hunk 级暂存与交互式 Rebase 深度涉及 `DiffViewer` / 图谱交互，与样式重构协同排期。
- [x] **Hunk / 行级 Stage & Discard**（v0.1.11 随冲突解决器重构落地）
- [ ] **交互式 Rebase（Interactive Rebase）**
- [x] 冲突解决器升级为 **Hunk 级冲突块选择**（current / incoming / both / custom 卡片，hunks/compare/editor 三视图）
- [ ] Patch 导入导出 / Bisect / Submodule / LFS / 签名提交 / Detached HEAD

### 第六批 — 轻量补齐（已完成）
- [x] **快捷忽略文件**（.gitignore / 仅本地 exclude）
- [x] **设置 / 取消 Upstream**（含回滚恢复原绑定）
- [x] **Worktree prune**
- [x] **Stash branch**（回滚还原储藏）/ **Stash clear**（确认 + 无回滚）
- [x] **Fetch `--all` / `--tags`**
- [x] **仓库级 config 编辑**（走计划队列，可回滚）

### 第七批 — 轻量补齐 II（已完成）
- [x] **Remote 增删改**（add / set-url / rename / delete，管理弹窗）
- [x] **Detached HEAD 检出**（图谱提交右键，回滚返回原分支）
- [x] **Worktree lock / unlock / move**
- [x] **提交信息历史复用**（最近 10 条去重回填）

### 第八批 — 交互式 Rebase（已完成）
- [x] **交互式 Rebase**（todo 编辑器：pick / squash / fixup / reword / drop / 排序；执行器以 cherry-pick+amend 序列驱动，冲突接入解决器，回滚恢复分支）

### 第九批 — Patch 与提交选项（已完成）
- [x] **Patch 导入 / 导出**（format-patch 导出 + `git am -3` 导入，冲突接入解决器）
- [x] **空提交 / 签名提交**（提交框勾选 + %G? 签名角标）

### 剩余（最后一批候选）
- [ ] Bisect / Submodule / LFS
- [ ] `--force-with-lease`（待定：需先修订「不 force push」安全规则）
