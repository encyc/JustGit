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

## [Unreleased]

_暂无记录。_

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

[Unreleased]: https://github.com/encyc/JustGit/compare/v0.1.4...HEAD
[0.1.4]: https://github.com/encyc/JustGit/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/encyc/JustGit/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/encyc/JustGit/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/encyc/JustGit/compare/v0.1.0...v0.1.1
