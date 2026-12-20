# JustGit

[![CI](https://github.com/encyc/JustGit/actions/workflows/ci.yml/badge.svg)](https://github.com/encyc/JustGit/actions/workflows/ci.yml)
[![release](https://github.com/encyc/JustGit/actions/workflows/release.yml/badge.svg)](https://github.com/encyc/JustGit/actions/workflows/release.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)](https://tauri.app)

简体中文 · [English](README.md)

一个面向日常 Git 工作的桌面客户端：操作有确认、有解释，后端有护栏。确认后动作立即执行，
**没有持久化计划队列**。操作执行前会先过后端模拟预检，写入带 journal 以支持回滚，Git 停下时
进入冲突解决器；直接文件编辑与操作执行共享同一把仓库写锁。JustGit 覆盖文件、提交、分支、合并、
worktree、远端、stash 与冲突，并在你已有的 `gh` 登录态上接入 GitHub PR 生命周期。

## 截图

**工作台。** 顶部上下文栏集中当前 worktree、分支、合并与 cherry-pick、远端、PR 与终端入口；
左侧栏由 Changes 与提交图谱共用，Diff 查看器里直接提供逐 Hunk 的 Stage Hunk / Discard 操作。

![JustGit 工作台：顶部上下文栏、Changes 与提交图谱，以及带逐 Hunk Stage Hunk / Discard 操作的 Diff 查看器](assets/screenshot-workspace.png)

**冲突解决器。** Current 与 Incoming 逐块左右对照，支持 Accept Current、Accept Incoming、
Accept Both 和 Edit，并保留继续 / 中止操作。

![JustGit 冲突解决器：Current 与 Incoming 双栏卡片，支持 Accept Current、Accept Incoming、Accept Both 和 Edit](assets/screenshot-conflict.png)

**GitHub PR。** 原地查看改动与已有审阅线程，直接在线程上方写新的行内评论；评审决定和合并选项
都留在同一个 PR 视图里。

![JustGit 的 GitHub PR 视图：已有审阅线程上方展开行内评论输入框，带评审按钮与底部合并操作框](assets/screenshot-pr.png)

<details>
<summary><b>更多截图</b> — 远端与 Stash、Cherry-pick、合并策略、交互式 Rebase、Worktree、Reflog</summary>

<br>

| | |
| --- | --- |
| **远端、Stash 与 Tag。** fetch / pull / push 与远端分支、Stash 控制、Tag 管理收在同一个浮层里。<br><br>[![JustGit 远端 / Stash 浮层：Fetch、Fetch All、Pull、Push 按钮，远端分支、Stash 与 Tag](assets/screenshot-remotes-stash.png)](assets/screenshot-remotes-stash.png) | **有解释的 Cherry-pick。** 勾选提交、为合并提交选择主线父提交，并在执行前设置 No Commit 与空提交策略。<br><br>[![JustGit Cherry-pick commits 弹窗：选中合并提交、Parent 1/2、No Commit 与空提交处理，以及底部 Apply now 按钮](assets/screenshot-cherry-pick.png)](assets/screenshot-cherry-pick.png) |
| **合并策略。** 按适用场景、历史图影响和可逆性对照 Fast-Forward、No-FF 与 Squash，再决定怎么合并。<br><br>[![JustGit 合并分支策略对比：Fast-Forward、No-FF 与 Squash 三张卡片，说明场景、历史图影响和可逆性](assets/screenshot-merge.png)](assets/screenshot-merge.png) | **交互式 Rebase。** 用表单编排 Keep / Reword / Squash / Fixup / Drop，调整顺序、编辑提交说明后再执行。<br><br>[![JustGit Interactive rebase 弹窗：五个提交的 Keep、Reword、Squash、Drop 操作与可编辑说明，并提示排除合并提交](assets/screenshot-rebase.png)](assets/screenshot-rebase.png) |
| **Worktree。** main 与功能 worktree 并列展示，带未提交计数、搜索、清理和新建操作。<br><br>[![JustGit Worktree 浮层：main 有 4 处未提交改动，feat/terminal 在独立目录中且干净](assets/screenshot-worktrees.png)](assets/screenshot-worktrees.png) | **Reflog 浏览器。** 查看最近的 HEAD 移动记录，并可从任意一条记录新建分支。<br><br>[![JustGit Reflog 弹窗：最近的提交、切换、合并、reset、rebase 与 pull 记录，每条都带新建分支操作](assets/screenshot-reflog.png)](assets/screenshot-reflog.png) |

</details>

## 功能

**确认即执行，执行有护栏。** 提交、新建/切换/重命名/删除分支、`--ff-only` / `--no-ff` /
`--squash` 合并、Cherry-pick、Revert、Reset、Rebase、Tag 新建/推送/删除、添加/移除
worktree、fetch、pull（merge / 仅快进 / rebase）、push、暂存/取消暂存/丢弃、stash
推送/应用/弹出/删除都可在界面完成。每个确认的操作先过后端预检；失败与冲突走 journal 回滚
或冲突解决器。**没有多操作计划队列或虚拟图谱预览。**

**在需要选择的地方有解释。** 引导弹窗说明操作后果与可逆性（安全 / 可经 reflog 恢复 /
破坏性）；Cherry-pick 的预览展示各步骤的真实 `git` argv 与逐 flag 解释，已执行的真实命令
进入持久化 CLI 命令学习日志。

**现代浮岛工作台。** 顶部一体化上下文栏集成 项目 / Worktree / 分支独立浮层、一键合并与
Cherry-pick、Pull/Push、远端/Stash/Tag 浮层、PR 浮层，以及内置的**原生多 Tab PTY 终端**
（`xterm.js` + `portable-pty`，只上抬右侧工作区，收起保活）。左侧栏专供可上下拖拽的
**Changes + 提交图谱**双分屏。Diff 查看器支持 Inline / Split、仅 Diff / 整个文件、按真实改动块
上下跳转、**Hunk 级暂存 / 取消暂存 / 丢弃**、部分暂存（未暂存 | 已暂存）切换、像素级 overview
minimap、代码语法高亮、Markdown 与图片预览（工作区或所选提交中的 PNG、JPEG、GIF、WebP、BMP、
AVIF、ICO）、单文件历史、Blame、提交/分支对比、Reflog 浏览器，以及
**逐块冲突解决器**（折叠无关上下文、Current vs Incoming 双栏对照卡片、可选全文件对比与源码编辑、
完成后一键继续或返回工作区）。

**Worktree 优先。** 在可配置的项目级根目录（默认 `.worktrees/`，自动加入 `.git/info/exclude`）下创建
worktree，按 worktree 并行开发，从顶部上下文栏一键切换目录不丢上下文。

**远端、Stash 与 Tag。** fetch（可 prune）、pull（merge / 仅快进 / rebase）、push（可设置
upstream）、远端分支、Stash 与本地/附注 Tag 管理；远端写操作与其他操作一样走预检与回滚路径。

**GitHub PR。** 依赖本机已登录的 `gh` CLI（需要 2.40+）：从顶部 PR 浮层按状态筛选 PR 列表，
当前分支 PR 直接在顶栏显示 `#PR` 徽章；查看讨论 / 检查 / 提交 / 逐文件 diff；用预填标题和正文
（含 PR 模板与 commit 列表、未推送拦截）创建 PR；批准 / 请求修改 / 评论；贴行内评论并回复或
resolve 线程；合并（merge / squash / rebase，可只删远端分支，fork PR 有保护）、关闭、重开、
标记可审阅。设置 → 托管平台统一管理 `gh` 账号与 GitLab/Bitbucket 凭据。

**设置、更新与国际化。** 设置弹窗（外观、Diff 与预览、Git 行为、GitHub、命令日志、关于、当前项目 /
Worktree）持久化到 `~/.justgit/settings.json`；深色 / 浅色 / 跟随系统主题；中英文完整双语，后端返回
结构化消息码保证两种语言同步。设置 → 关于 可以检查签名后的更新清单（最新 GitHub Release 里的
`latest.json`），原地下载安装新版本并重启，无需重新安装。

**安全规则。** 不做隐式 stash、不自动 push、不 force push；所有 git 与 `gh` 调用都走 argv（不经 shell）；
破坏性操作二次确认；写入失败会把界面状态回滚到已保存的值。

**功能清单与路线图。** 已实现、部分实现与待开发的 Git UI 操作进度统一在
[Git UI 功能覆盖清单](docs/git-ui-feature-matrix.md) 中跟踪维护。

## 环境要求

- **Git ≥ 2.38**（启动时检查）
- **`gh` ≥ 2.40**（仅 GitHub 区域需要；其余功能不依赖）
- 预构建安装包：macOS（Apple 芯片 / Intel 的 `.dmg`）、Linux（AppImage / `.deb`，x64 / arm64）、
  Windows（NSIS `.exe`，x64 / arm64）

## 安装

从 [Releases](https://github.com/encyc/JustGit/releases) 下载对应平台的安装包。

macOS 构建为 ad-hoc 签名（没有 Apple Developer ID），首次打开会被 Gatekeeper 拦下询问。
macOS 15 及以上：先打开一次并关掉提示，再到 **系统设置 → 隐私与安全性 → 仍要打开** 放行；
更早的系统：右键 App 选「打开」。拷贝到「应用程序」后执行 `xattr -cr /Applications/JustGit.app`
去掉隔离属性，也可以跳过提示。

从源码构建：

```bash
pnpm install
pnpm tauri build        # 产物在 src-tauri/target/release/bundle/
```

Tauri 2 的前置依赖：Node 24 + pnpm 10、稳定版 Rust，以及各平台工具链（macOS 需 Xcode 命令行工具；
Linux 需 `libwebkit2gtk-4.1-dev`、`libayatana-appindicator3-dev`、`librsvg2-dev`、`libxdo-dev`、`patchelf`；
Windows 需 WebView2，Windows 11 已预装）。

## 开发

```bash
pnpm tauri dev                                        # 桌面端热更新
pnpm check                                            # 类型检查、lint、格式检查、测试、构建
pnpm test                                             # vitest（单元 + 组件测试）
pnpm typecheck                                        # TypeScript 检查
pnpm build                                            # 只构建前端
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml       # Rust 测试（假 gh runner + 临时仓库）
```

开发模式下 GitHub 区域需要本机有 `gh auth login` 的登录态，或在 设置 → GitHub 里登录。

## 发版

推送 `v*` 标签，[`.github/workflows/release.yml`](.github/workflows/release.yml) 会为六个目标构建并发布
安装包；手动触发该工作流是 dry run，但同样会先通过全部验证门禁，再只把安装包上传到运行页面。
每次发版都会检查 package、Tauri 与 Cargo 版本一致。除安装包外，工作流会用
`TAURI_SIGNING_PRIVATE_KEY` 为每个平台的更新包签名并发布 `latest.json`，已安装的应用从
`releases/latest/download/latest.json` 读取它来原地更新。macOS 产物使用 ad-hoc 签名
（`APPLE_SIGNING_IDENTITY`，该 secret 未配置时为 `-`），Gatekeeper 因此把它当作“无法验证”
而不是“已损坏”。标签必须与 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`
中的版本号一致。

```bash
git tag v0.1.0 && git push origin v0.1.0
```

## 项目结构

| 路径 | 内容 |
|---|---|
| `src/` | React 19 + Zustand 界面：store、i18n 词典、diff / 图谱组件、设置、GitHub PR 视图 |
| `src-tauri/src/git/` | Git CLI 适配器、纯 argv 调用、版本门禁 |
| `src-tauri/src/ops/` `sim/` | 操作模型、解释、零拷贝模拟与预检 |
| `src-tauri/src/exec/` | 操作执行器、journal、回滚、冲突状态机 |
| `src-tauri/src/github/` | `gh` 客户端、二进制查找、auth 解析、PR 读写 argv 构造 |
| `src-tauri/src/commands/` | Tauri IPC 命令（git、设置、日志、gh） |
| `docs/git-ui-feature-matrix.md` | Git UI 功能覆盖清单与迭代跟踪表 |
| `docs/superpowers/` | 设计文档与实现计划 |

## 许可

[MITNC-1.0](LICENSE) — MIT + NO CLAUDE License。另见
[the-shop/mitnc](https://github.com/the-shop/mitnc)。
