# 更新日志

JustGit 的所有值得记录的变更都写在这份文件里。

格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本号遵循
[语义化版本](https://semver.org/lang/zh-CN/)。条目从 0.1.1 开始；0.1.0 及更早的变更
只保留在提交历史里。

简体中文 · [English](CHANGELOG.md)

## 维护方式

- 做出变更的同一批改动里，就在 **Unreleased** 下记一条。按类别放进对应的小节：
  新增、变更、弃用、移除、修复、安全；用不到的小节不写。
- 写使用者会注意到什么、为什么要紧。实现细节留在提交信息里。
- 发版时把 **Unreleased** 改名为 `## [x.y.z] - YYYY-MM-DD`，在它上面新开一个空的
  **Unreleased**，并在文件底部补上版本对比链接。
- [CHANGELOG.md](CHANGELOG.md) 是本文件的英文版，两份一起更新。
- 涉及新增、补齐或变更 Git UI 操作能力时，在同一批改动中同步更新
  [docs/git-ui-feature-matrix.md](docs/git-ui-feature-matrix.md) 的功能状态。

## [Unreleased]

_暂无记录。_

## [0.1.8] - 2026-12-17

### 新增

- **Revert（回滚提交）**：在图谱中右键任意提交即可把其反向内容加入计划队列。
  预演会预测冲突（以及会产生空提交的回滚）；冲突进入三方解决器，用
  `git revert --continue` 继续；整计划回滚会恢复到回滚前的 HEAD。
- **Reset（重置分支指针）**：右键提交即可把当前分支指针移到那里，soft /
  mixed / hard 三种模式并排解释。工作区不干净时 `--hard` 会被拒绝，内置回滚
  总能恢复原状；soft 与 mixed 的回滚按模式镜像，不会动工作区自身的改动。
- **Rebase（变基）**：右键任意分支即可把当前分支的提交重放到它之上。预演逐个
  推演每个重放提交并预测首个冲突；合并提交会被丢弃（带提示），与普通
  `git rebase` 一致。冲突可用 `git rebase --continue` 继续，或整计划安全回退。
- 三者都进入计划队列，像其他写操作一样展示真实 `git` 命令与逐 flag 解释。

### 修复

- 「关于」页测试硬编码了应用版本号，导致每次发版都有一个测试失败；现在从
  package.json 读取。

## [0.1.7] - 2026-12-17

### 新增

- **批量暂存操作**：更改面板标题栏新增「全部暂存 / 全部取消暂存 / 全部放弃更改」。
  放弃更改带二次确认，同时按文件清理未跟踪文件；冲突文件留给冲突解决器处理，
  不会被批量放弃。
- **多行提交说明**：提交输入框改为可拖高的多行文本域；Cmd/Ctrl+Enter 仍是提交。
- **Amend 保留提交正文**：勾选 Amend 时改为从 git 读取 HEAD 的完整提交说明
  （含正文），不再只预填图谱里显示的单行主题，避免 Amend 悄悄丢掉正文；
  git 不可用时回退为主题。
- **Stash 预览**：每条 Stash 新增「查看改动」，展开其补丁（含未跟踪文件），
  在应用 / 弹出之前先看内容。
- **初始化仓库**：项目起始页可以在选中的文件夹里 `git init` 新仓库并直接打开；
  文件夹选择器的提示语也随之区分「初始化位置」与「选择仓库」。
- **明确的强制删除**：删除分支、移除 Worktree 现在先弹确认框，并提供显式的
  「强制」勾选，暴露 `git branch -D` / `git worktree remove --force`，
  用于未合并分支与有未提交改动的 Worktree；两者仍加入计划队列预演后才执行。

## [0.1.6] - 2026-12-16

### 新增

- **多平台 PR / MR 支持（GitHub / Gitee / GitLab）**：将原有 GitHub 协作层抽象为
  Provider 架构。GitHub 继续通过 `gh` CLI 工作；Gitee 与 GitLab（含自建 GitLab
  实例）通过内置 HTTP 客户端直连，访问令牌保存在本机
  `~/.justgit/provider_credentials.json`（`0600` 权限，绝不写入命令日志）。
- **「代码托管」设置页**：整合 GitHub 账号管理与 Gitee / GitLab 令牌配置
  （支持保存、测试连接、清除）。
- **按平台能力自动门控 PR 界面**：根据平台能力自动隐藏不支持的操作（如审阅、
  行内评论线程、Draft、Rebase 合并、删分支选项等）。
- **Commit Amend（追加到最新提交）**：在更改面板新增「追加到最新提交 (Amend)」
  勾选框，勾选时自动预填最新提交说明，并通过 `git commit --amend --only`
  将所选文件（或仅修改说明）合并进最新 Commit，不影响其他已暂存文件。

## [0.1.5] - 2026-12-16

### 新增

- Cherry-pick：图谱中提交的右键菜单、分支右键菜单、侧栏工具栏按钮三个入口。
  可从分支的第一父提交线挑选一个或多个提交（或在图谱里用 ⌘/Ctrl 点击多选、
  Shift 点击选区间），选定目标分支后先预检预览再执行；提交按依赖顺序从旧到新
  应用，而不是按勾选顺序。
- 选择器会把目标分支已包含的提交标为「已包含」（相同 Hash），并用较慢的
  patch-id 比对标出「可能等价」的改动；不连续的勾选会提示可能缺少前置依赖；
  选中 Merge Commit 时需要选择 Mainline Parent（无需手填 `-m` 数字）。
- Cherry-pick 选项支持 No Commit（`-n`，改动进入暂存区但不提交）、空提交的
  跳过 / 保留、以及单提交时改写提交信息；选择器复用计划队列的模拟预检，实时
  显示预测冲突、警告和将执行的 Git 命令。
- Cherry-pick 遇到冲突时进入现有的三方冲突解决界面，顶栏和文件栏显示逐提交的
  进度（已完成 / 冲突 / 待执行 / 已跳过 / 已暂存），Continue 后可能停在下一个
  冲突提交；中止当前步骤会回退整个序列。
- 完成后弹出结果对话框，列出旧提交到新提交的映射（新 Hash、已跳过，或 `-n`
  模式下的已暂存）；结果会写入日志，计划里后续步骤执行完仍能查看。

## [0.1.4] - 2026-12-16

### 新增

- 暂存文件后，Changes 列表顶部出现可折叠的「暂存的更改」分组，其余文件归入
  「未暂存的更改」。index 与工作区都有改动的文件会在两个分组里各出现一次；
  没有暂存内容时列表保持原来的单一形态。

## [0.1.3] - 2026-12-16

### 新增

- Diff 工具栏新增「上一个改动 / 下一个改动」按钮和位置计数（如 1/3），一键跳到每处改动，
  手动滚动时计数和按钮也会跟着更新。
- 打开文件 diff（从 commit 或从 Changes 列表）时直接定位到第一处改动（上方空间够时
  居中显示），不再沿用上一个文件的滚动位置。
- Diff、源码文件预览和 Markdown 代码块支持语法高亮，覆盖 Python、TypeScript/JavaScript、
  Rust、Go、C/C++、Java、Kotlin、Swift、Ruby、PHP、C#、Bash、JSON、YAML、TOML、
  Markdown、CSS/Sass、HTML/XML、SQL、Dockerfile、Makefile 等；配色跟随明暗主题，
  未知文件类型保持纯文本。
- 左侧栏新增搜索框，输入即按分支名或路径过滤 worktree 和本地分支；折叠的小节里有
  匹配项也会自动展开，按 Esc 或点清空按钮恢复。

### 变更

- Worktree 与本地分支按时间由近到远排列，`main` 始终固定在最上面。git 没有记录
  worktree 的最后使用时间，因此用它所处提交的时间代表。
- 展开后的 worktree / 分支 / PR 列表都有了最小与最大高度并改为内部滚动，列表再长
  也不会把左侧栏其余部分顶走。

## [0.1.2] - 2026-12-16

### 新增

- 各处面板都可以拖动调宽：左侧栏、计划侧栏、文件预览、PR 文件列表和冲突解决的各列，
  拖动内边缘即可调整，双击恢复默认；宽度会被记住。
- Diff 与文件预览联动滚动，两边对齐到同一源码行；Markdown 预览和 Split 视图补上了
  按行的锚点。
- 状态栏显示 JustGit 正在调用的 `git` 版本。

### 变更

- 多项目标签栏改为左上角的项目切换按钮；左侧栏折叠成一个开关按钮，在项目首页也能直接
  打开设置。
- macOS：隐藏原生标题栏，由应用自己的首行负责拖动窗口，并为红绿灯按钮留出位置。

### 移除

- 多项目标签。

## [0.1.1] - 2026-12-16

### 修复

- macOS：安装包现在带 ad-hoc 签名，首次打开不会再被 Gatekeeper 判为「已损坏」而
  无从打开。由于没有 Apple Developer ID，应用仍未通过公证，首次打开前系统会询问
  一次：macOS 15 及以上先打开一次并关掉提示，再到「系统设置 → 隐私与安全性 →
  仍要打开」放行；更早的系统右键 App 选「打开」。拷贝到「应用程序」后执行
  `xattr -cr /Applications/JustGit.app` 可以跳过提示。

### 变更

- 发布流程默认对 macOS 产物做 ad-hoc 签名（`APPLE_SIGNING_IDENTITY`，该 secret
  未配置时为 `-`），`codesign --verify --deep --strict` 校验不通过就中止发布，
  签名不完整的安装包不会再发出去。
- README 补充了首次打开的说明。

[Unreleased]: https://github.com/encyc/JustGit/compare/v0.1.8...HEAD
[0.1.8]: https://github.com/encyc/JustGit/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/encyc/JustGit/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/encyc/JustGit/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/encyc/JustGit/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/encyc/JustGit/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/encyc/JustGit/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/encyc/JustGit/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/encyc/JustGit/compare/v0.1.0...v0.1.1
