# JustGit GitHub PR 与账号管理设计文档

**日期：** 2026-12-15  
**适用阶段：** M4 GitHub 协作  
**关联文档：** [2026-12-15-justgit-design.md](2026-12-15-justgit-design.md)（本文件把 PR 纳入范围，取代其「非目标」中「不提供托管平台 PR Review」一条）、[2026-12-15-settings-page-design.md](2026-12-15-settings-page-design.md)

---

## 1. 背景与目标

JustGit 目前把**本地**这一层做全了：工作区改动、计划/模拟/回滚、分支与 worktree、合并、冲突、stash/fetch/push。但多人项目里真正决定协作的那一层——一个分支怎么变成 PR、被谁审、CI 过没过——还在浏览器或 `gh` 里，本地 Diff 和协作上下文被切断。

本次目标：**在 JustGit 内完成 PR 的完整生命周期**，并带一个 `gh` 登录态管理：

- **看得清**：当前分支的 PR、仓库 PR 列表（open / closed / merged / all）、PR 详情（描述、提交、变更文件、审阅、检查）。
- **提得出**：从当前分支创建 PR，标题/正文用本地 commit 列表和仓库 PR 模板预填，可存 draft。
- **审得动**：PR 行内评论、回复、resolve/unresolve、提交审阅（评论 / 批准 / 请求修改）。
- **合得掉**：合并（merge / squash / rebase，可选删分支）、关闭 / 重开、draft 标记 ready。
- **账号管理**：查看 `gh` 安装与版本、各 host 的账号/活跃账号/凭据来源/scopes，应用内登录（web flow）、切换账号、登出。

故障（未装 `gh`、版本过低、未登录、非 GitHub 仓库、网络失败、无权限）都要有明确提示和去处，不静默失败。

## 2. 非目标

- **不做 Issue、不做 Actions**（用户已定）。`gh pr checks` 的检查**状态**显示属于 PR 详情的一部分，但不是 Actions 管理：不做重跑、取消、看完整日志、workflow 列表。
- **不做通用 GitHub 客户端**：只针对当前仓库（及其工作区/分支）；不做跨仓通知流、全局搜索、组织/团队/仓库管理、通知已读。
- **不做其他托管平台**：GitLab / Bitbucket / Gitea 一律不支持，非 GitHub remote 直接报 `gh_not_github_repo`。
- **不做 PR 元数据编辑**：改标题/正文/指派人/审阅请求/label/milestone/project、转回 draft、自动合并（`--auto`）不做。
- **不做 fork PR**：v1 只支持 head 分支就在本仓库的 PR（不处理跨仓库 fork 的 head repo / 删除 fork 分支、不处理 fork 的创建）；遇到 fork PR 详情能看，但行内评论与删分支会以 `gh_command_failed` 失败并显示原因为止。
- **不自动 push**：当前分支没推到远端时，创建 PR 会被拦下并指向现有 push 流程，不替用户 push。
- **不存 GitHub 凭据**：token 由 `gh` 自己存（keyring 或 plain file），JustGit 不读、不落盘、不日志、不调 `gh auth status --show-token`。
- **不改本地分支**：合并/关闭 PR 不触发本地 git 写（不自动 checkout / pull / 删本地分支）；合并后刷新 PR 数据，本地同步用现有 fetch/pull 操作。
- **不轮询**：不做定时刷新；在进入 PR / 手动刷新 / 远端写成功后刷新。

## 3. 约束

- 依赖用户机器上的 `gh`；最低版本 **2.40.0**（`pr list/view/checks --json`、`auth switch --user`、`auth login --web`）。未装或过低时整个 GitHub 区域降级为引导态，不影响本地功能。
- `gh auth status` 在当前 `gh`（2.73）**没有 `--json`**，只能解析其文本输出；解析逻辑必须有 fixture 单测覆盖 gh 的常见输出形态（单账号、多账号、未登录、过期、企业 host）。
- 所有 `gh` 命令以**当前 worktree 路径为 cwd** 运行，不传 `-R`（让 `gh` 按仓库 remote 解析，正确处理 fork / 多 remote 的默认行为）。
- 远端写**不可回滚、不能预演**，因此**不进入** `simulate_plan → apply_plan` 体系（见 4.2）。
- 「删除分支」只删**远端**分支（`gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/<head>`），因为 `gh pr merge/close --delete-branch` 会连本地分支一起删、合并时还会 checkout/pull base 甚至移除 worktree——违反 §2「不改本地分支」。
- **`gh` 可执行文件要自己解析**：打包后的 Tauri 应用从 Finder 启动时 PATH 不含 Homebrew（`/opt/homebrew/bin`、`/usr/local/bin`），直接 `Command::new("gh")` 会把装了 `gh` 的用户判成未安装。`GhClient::locate()` 依次尝试：当前 PATH 上的 `gh` → 登录 shell（`$SHELL -lc 'command -v gh'`）→ 候选路径（`/opt/homebrew/bin/gh`、`/usr/local/bin/gh`、`~/.local/bin/gh`）；找不到才报 `gh_not_installed`。`git` 沿用现状（`/usr/bin/git` 在 GUI PATH 上），本次不改。
- 检查（checks）**不单独调 `gh pr checks`**（`--json` 从 gh 2.50 才有，且无检查时退出码 1、stdout 为空）：直接用 `gh pr view --json` 里的 `statusCheckRollup` 推导，见 §5.3。因此最低版本仍是 **2.40.0**。
- 不新增 Rust 依赖（没有 regex）：`gh auth status` 解析、remote URL 解析、PR diff 拆分都用标准库手写并配单测。
- 打开外部链接用新增的小命令 `open_external(url)`（只允许 `http`/`https`，macOS 用 `open`，其它平台 `xdg-open`）；仓库里没有 opener 插件，不加依赖。
- 远端读超时 30 秒；`gh auth login` 最长等 5 分钟，可取消（kill 子进程，前端调 `gh_auth_cancel`）。
- 沿用现有体系：后端返回 `ApiError { code }`，前端 i18n 词典拥有中英文案（`DictKey` 约束 + parity 测试）；CLI 日志复用 `CliLogStore`。

## 4. 方案

### 4.1 访问 GitHub：包 `gh` CLI（用户选定）

- **方案 A（选中）**：Rust 子进程调用 `gh`（`--json` / `gh api graphql` 取数据），复用用户已有的 `gh auth` 登录态。理由：不发明凭据存储与登录流程；PR 模板、仓库远端解析、mergeability 等由 `gh` 处理；JustGit 现有的「唯一 argv 来源 + 子进程 + 结构化错误码 + 前端词典」设施可复用；这台机器 `gh 2.73` 已装且已登录。
- **方案 B（未选）**：Rust 直连 GitHub REST/GraphQL，自己存 PAT。需要自建认证 UX、凭据存储、HTTP/限流/重试层，工作量和出错面大得多。
- 混合（读走 `gh` 写走 API）不选：双套维护。

### 4.2 远端写通道：独立「远程操作」

- **方案 A（未选）**：把远端写塞进 `simulate_plan → apply_plan`。否决：远端写不可预演、不可回滚，模拟没有意义，且会污染本地 plan 队列与恢复状态机。
- **方案 B（选中）**：每条远端写是一次直连命令：前端弹确认（不可逆动作）→ 调 `gh_pr_*` / `gh_auth_*` → Rust 执行 `gh` → 写一条 CLI 日志 → 返回结果/错误 → 前端刷新对应数据。
  - 确认：**合并 PR、关闭 PR、登出、切换账号**必须二次确认（弹窗内说明后果，合并要选方式并看到能否合并）；创建、评论、resolve、审阅提交是「显式按钮 + 乐观 busy 态」，不再加一层确认。
  - 可见性：每条写记入 `CliLogStore`（`command` 如 `gh pr merge 12 --squash`，`op_kind = "gh_pr_merge"` 等，真实 exit code 与耗时），底部日志抽屉可查；读命令不记日志。
  - 失败：不吞错，错误码 + `detail`（stderr 摘要）在操作处可见；表单内容保留，可原地重试。

## 5. 设计

### 5.1 账号管理（`gh auth`）

入口两处：设置弹窗全局分组新增 tab **「GitHub」**（`SettingsTab = "github"`）；PR 区域的未装/未登录空白态里的按钮直达同一 tab。

展示（`gh_auth_status`）：

```
GitHub
  已安装 gh 2.73.0（低于 2.40.0 时显示「版本过低」+ 升级指引）

账号
  github.com
    encyc        活跃   来源 keyring   scopes: gist, read:org, repo, workflow   [切换] [登出]
    alice                 来源 keyring   scopes: repo                              [切换] [登出]
  [+ 登录 github.com 账号]
```

- 凭据来源显示 `keyring` / `plain text`（plain text 时给一行警告：「token 以明文存于 gh 配置文件」）。
- token 只显示 `gh` 自带的掩码（如 `gho_****`），绝不请求明文。
- 缺 `repo` scope 时在账号行下方提示，并给「重新授权」按钮（引导 `gh auth refresh -h <host> -s repo`，弹出可复制的命令）。
- 「在 GitHub 打开」链接、检查链接与登录时的设备验证页都走 `open_external(url)`。
- 环境变量 token（`GH_TOKEN`/`GITHUB_TOKEN`）由 `gh auth status` 报告时，按来源 `environment` 展示。

行动：

| 动作 | 后端 | 细节 |
|---|---|---|
| 登录（web flow） | `gh_auth_login(host)` / `gh_auth_cancel()` | `gh_auth_login` spawn `gh auth login --web --hostname <host> --git-protocol https`；逐行读 stdout，匹配 `one-time code: XXXX-XXXX` 后 emit Tauri 事件 `gh-auth-code { host, code }` 给前端（显示一次性码 + 复制按钮，并用 `open_external` 打开 `https://github.com/login/device`），随后向 stdin 写 `\n` 让 gh 继续；等进程退出（最长 5 分钟）后重新取 status 返回。超时/失败：返回错误，前端展示备选「在终端运行 `gh auth login`」（复制按钮）+「重新检查」。取消按钮调 `gh_auth_cancel()` kill 子进程（待处理子进程句柄挂在 `AppState` 上）。 |
| 切换账号 | `gh_auth_switch(host, login)` | `gh auth switch -h <host> -u <login>`；成功后返回新 status |
| 登出 | `gh_auth_logout(host, login)` | `gh auth logout -h <host> --user <login>`；确认弹窗里写明「只删本地凭据，不会在 GitHub 侧吊销 token」 |
| 刷新 | `gh_auth_status()` | 重新取 status |

`gh auth status` 文本解析（`github::auth::parse_auth_status`，纯函数 + fixture 单测）：

- host 行：无缩进的裸域名行（`github.com`）。
- 账号行：`✓ Logged in to <host> account <login> (<source>)`（`!`/`✗` 开头视为问题账号，带后随说明行文本）。
- 属性行（以 `- ` 缩进）：`Active account: true|false`、`Git operations protocol: <p>`、`Token: <masked>`、`Token scopes: 'a', 'b'`。
- exit code 1 时 stdout 仍可能有可解析内容；stdout 为空且 stderr 有内容 → 未认证，stderr 存 `detail`；完全不可识别 → `gh_parse_failed`。

### 5.2 仓库与远端解析

`gh_repo_info(worktree_path) -> GhRepoInfo { host, owner, name, defaultBranch? }`：从 `git remote -v` 输出解析（优先 `origin`，否则第一个 GitHub host 的 remote；支持 `https://`、`git@host:owner/name.git`、`ssh://`）。没有 GitHub remote → `gh_not_github_repo`。`defaultBranch` 用 `gh repo view --json defaultBranchRef`（失败不阻断，创建 PR 弹窗里退回让用户选 base）。

### 5.3 数据模型（`src/types/github.ts` + Rust 结构，均 camelCase）

```ts
export interface GhStatus { installed: boolean; version: string | null; tooOld: boolean; auth: AuthStatus }
export interface AuthStatus { hosts: AuthHost[] }
export interface AuthHost { host: string; accounts: GhAccount[] }
export interface GhAccount { login: string; active: boolean; source: "keyring" | "plainText" | "environment" | "unknown"; tokenMasked: string | null; scopes: string[]; missingRepoScope: boolean; problem: string | null }

export interface PrChecksSummary { passing: number; failing: number; pending: number; total: number }
export interface PrSummary {
  number: number; title: string; state: "OPEN" | "CLOSED" | "MERGED"; isDraft: boolean;
  author: string; headRefName: string; baseRefName: string; url: string;
  createdAt: string; updatedAt: string; reviewDecision: string | null; mergeable: string | null;
  checksSummary: PrChecksSummary;
}
export interface PrDetail extends PrSummary {
  body: string; headRefOid: string; mergeStateStatus: string | null;
  commits: { oid: string; headline: string; author: string; date: string }[];
  files: { path: string; additions: number; deletions: number }[];
  comments: { author: string; body: string; createdAt: string }[];
  reviews: { author: string; state: string; body: string; submittedAt: string }[];
  threads: PrThread[];
  checks: PrCheck[];
}
export interface PrPrefill {
  title: string; body: string; base: string; baseOptions: string[];
  headPushed: boolean; // false → 创建按钮禁用并提示「先 push 当前分支」
}
export interface PrThread { id: string; path: string; line: number | null; side: "RIGHT" | "LEFT"; isResolved: boolean; isOutdated: boolean; comments: { id: string; databaseId: number | null; author: string; body: string; createdAt: string }[] }
export interface PrCheck { name: string; bucket: string; state: string; link: string | null; description: string | null; workflow: string | null; startedAt: string | null; completedAt: string | null }
```

取数路径：

- 列表：`gh pr list --state <state> --limit <n> --json number,title,state,isDraft,author,headRefName,baseRefName,url,createdAt,updatedAt,reviewDecision,mergeable,statusCheckRollup` → 前端算 `checks` 汇总。
- 当前分支 PR：`gh pr list --head <branch> --state all --limit 5 --json ...`，取 open 的最近一条；没有不是错误。
- 详情：`gh pr view <n> --json number,title,state,isDraft,author,headRefName,baseRefName,headRefOid,url,createdAt,updatedAt,body,reviewDecision,mergeable,mergeStateStatus,commits,files,comments,reviews,statusCheckRollup`。
- 行内线程：`gh api graphql` 一次查 `repository.pullRequest.reviewThreads(first: 100)`：`id isResolved isOutdated path line diffSide comments(first: 50) { nodes { id databaseId author{login} body createdAt } }`（REST 拿不到「已解决」状态）。
- 检查：**不单独调 `gh pr checks`**（`--json` 要 gh 2.50，且无检查时退出码 1 且 stdout 为空）。`checks` / `checksSummary` 全部从 `gh pr view` 的 `statusCheckRollup` 推导：CheckRun 取 `name/status/conclusion/detailsUrl/startedAt/completedAt/workflow`，StatusContext 取 `context/state/targetUrl/description`；空 rollup → 0 个检查，不算错。
- Diff：`gh pr diff <n>` 一次取整份 patch，前端按 `diff --git` 拆成每文件段缓存；`SelectedDiffFile` 扩一型 `{ source: "pr"; prNumber: number; path: string }`，从缓存取该文件段交给现有 `parseUnifiedDiff`。

### 5.4 界面

**左侧栏** `Pull requests` 分组（可折叠，Lazy 加载）：
- 头部：状态切换（open / closed / merged / all 小分段控件）+ 刷新按钮 +「新建 PR」按钮（`可仅当当前分支有未提 PR 的提交时启用`，实现上始终可点，弹窗内校验）。
- 列表项：`#号 标题`、作者、`Draft` 标记、检查汇总点（绿/红/灰）、`head → base`。点击打开中间主区 PR 标签。
- 「当前分支」条目旁显示 PR 徽章（`#123` + 检查点）；无 PR 时显示「创建 PR」快捷按钮。

**中间主区标签**：`WorkspaceTabs` 取代现在 EditorTabs 的顶部位置：固定 `工作区` 标签（渲染原有 EditorTabs + DiffViewer）+ 每个打开的 PR 一个 `PR #123` 标签（可关闭）。打开的是 PR 标签时，中间区域渲染 `PrView` 而不是工作区。

**PR 文件选中状态是 PR 本地的**：不进主 store 的 `selectedFile` / `diffTabs`，不改 `SelectedDiffFile`（避免把 PR 文件拖进 `EditorTabs`、`FilePreviewPane`、`rootFor` 的穷举分支）。`PrFilesPane` 自己持有「当前文件」状态，从 `useGithubStore` 的 patch 缓存取段，交给从 `DiffViewer` 抽出的 `DiffContent` 渲染。

**`PrView` 布局**：

```
┌ #123 标题                              [open] [draft]  [在 GitHub 打开]  ┐
│ encyc · feat/login → main · 更新于 2 小时前                            │
│ [评论] [批准] [请求修改]                                  [关闭] [重开]  │
├ 讨论 | 文件 (3) | 提交 (5) ─────────────────────────────────────────┤
│ （讨论）：描述（markdown 渲染）+ 审阅摘要 + 评论时间线 + 检查列表     │
│ （文件）：左侧文件树列表 | 右侧 DiffViewer（带行内线程与 [+评论]）    │
│ （提交）：PR 提交列表（oid、标题、作者、时间）                        │
├ 合并区: [merge|squash|rebase] [×删分支] [合并 PR]  原因/提示         ┘
```

- 描述正文与评论用 markdown 渲染：从 `FilePreviewPane` 抽出 `MarkdownView` 复用。
- 文件视图复用 Diff 渲染：从 `DiffViewer` 抽出 `DiffContent`（parse 结果 → 行渲染），`DiffViewer` 与 PR 文件视图共用；PR 文件视图在每行下方插槽渲染该行线程与评论框（`DiffContent` 提供行级 `renderAfterLine` / `renderGutter` 插槽或等价的受控扩展点）。
- 讨论视图的评论时间线包含普通评论（`comments`）、审阅摘要（`reviews`）与描述，按时间排列。
- 合并区：合并方式选择（项目里已有的分段控件风格）、删分支开关、合并按钮；`mergeable` / `mergeStateStatus` 不是可合并时按钮禁用并显示原因；合并后刷新详情与列表（不碰本地 git，见 §2）。
- 审阅按钮打开小弹窗：`批准` / `请求修改` / `评论` + 可选总结正文；提交后刷新详情。
- 创建 PR 弹窗：base（下拉，选项来自 `gh_pr_prefill().baseOptions`，默认 `defaultBranch`）、head（当前分支只读）、标题、正文（预填）、draft 开关；提交后打开新 PR 标签。`headPushed` 为 false 时提交按钮禁用并显示「当前分支还没推到远端，先 push」+ 指向现有 push 流程（不自动 push）。创建时总是同时传 `--title` 与 `--body`（空正文也传 `--body ""`），因为管道 stdio 下 `gh` 非交互。
- 空白/错误态：未装 gh / 版本过低 / 未登录 / 非 GitHub 仓库 → 整块说明 + 去处按钮（去设置 GitHub tab / 复制安装命令）。网络失败 → 内联错误 + 重试按钮。

**状态栏**：右端追加当前分支 PR 摘要（`PR #123 · ✓/✗/…`），无 PR 不显示。

### 5.5 后端模块与 IPC

Rust 新模块 `src-tauri/src/github/`：
- `mod.rs`：`GhClient { binary: "gh", runner: Arc<dyn GhRunner> }`，`run(args, cwd, timeout) -> GhOutput { code, stdout, stderr }`、`run_with_stdin_interactive(...)`（登录用）、`check_version()`。`GhRunner` trait 可注入，单测用假 runner 测 argv 组装与输出解析；不依赖真 `gh`。
- `remote.rs`：remote URL 解析（纯函数 + 单测）。
- `auth.rs`：`parse_auth_status`（纯函数 + fixture）、`status()`、`login(host, emitter)`、`logout(host, login)`、`switch(host, login)`。
- `pr.rs`：每命令一个 `*_args(...) -> Vec<String>` 纯函数（沿用 `ops::invocations` 的唯一 argv 来源思路）+ 执行函数 + JSON 反序列化结构（`#[serde(rename_all = "camelCase")]`，未知字段忽略）+ `split_pr_diff` 解析辅助（纯函数 + 单测）。

Tauri 命令放 `src-tauri/src/commands/github.rs`（`lib.rs` 注册）：

| 命令 | 说明 |
|---|---|
| `gh_status() -> GhStatus` | 版本 + 认证汇总（设置页一进就调） |
| `gh_auth_status() -> AuthStatus` | 刷新 |
| `gh_auth_login(host) -> AuthStatus` | 期间 emit `gh-auth-code { host, code }` |
| `gh_auth_cancel() -> ()` | kill 正在进行中的 `gh auth login` 子进程 |
| `open_external(url) -> ()` | 只允许 http/https；打开 PR、检查链接与 GitHub 设备验证页 |
| `gh_auth_logout(host, login) -> AuthStatus` | 写，记日志 |
| `gh_auth_switch(host, login) -> AuthStatus` | 写，记日志 |
| `gh_repo_info(worktree_path) -> GhRepoInfo` | 无 GitHub remote → `gh_not_github_repo` |
| `gh_pr_list(worktree_path, state, limit) -> PrSummary[]` | |
| `gh_pr_for_branch(worktree_path, branch) -> Option<PrSummary>` | |
| `gh_pr_view(worktree_path, number) -> PrDetail` | 含 `statusCheckRollup` 推导的 `checks` / `checksSummary` |
| `gh_pr_diff(worktree_path, number) -> String` | 整份 patch 文本 |
| `gh_pr_prefill(worktree_path, branch, base) -> PrPrefill` | 本地计算：标题（唯一 commit 用 headline；多个用分支名）、正文（PR 模板 + commit 列表）、默认 base 与 `baseOptions`（远端分支 + 默认分支）、`headPushed`（本地分支是否已有远端跟踪分支） |
| `gh_pr_create(worktree_path, input) -> PrSummary` | 写 |
| `gh_pr_comment(worktree_path, number, input) -> ()` | 写；`input: { body, commitId?, path?, line?, side?, replyToCommentId? }`；无 `path/line` 且无 `replyToCommentId` → `gh pr comment <n> --body`；带 `replyToCommentId` → REST `pulls/{n}/comments/{id}/replies`；否则 `pulls/{n}/comments`（`commitId` 取详情里的 `headRefOid`） |
| `gh_pr_resolve_thread(worktree_path, threadId, resolved) -> ()` | 写（GraphQL `resolveReviewThread`/`unresolveReviewThread`） |
| `gh_pr_review(worktree_path, number, verdict, body?) -> ()` | 写；`verdict: "approve" \| "requestChanges" \| "comment"` |
| `gh_pr_merge(worktree_path, number, method, deleteBranch, headBranch) -> ()` | 写；`method: "merge" \| "squash" \| "rebase"`；**不传 `--delete-branch`**（它会删本地分支并 checkout/pull base）；`deleteBranch` 为 true 时合并成功后再 `gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/<headBranch>` 只删远端分支（fork PR 跳过，见 §2）；`headBranch` 由前端从详情 `headRefName` 传入（后端不额外查一次 PR） |
| `gh_pr_close(worktree_path, number, deleteBranch, headBranch) -> ()` | 写；同上，删分支只走 API 删远端，`headBranch` 含义同 `gh_pr_merge` |
| `gh_pr_reopen(worktree_path, number) -> ()` | 写 |
| `gh_pr_ready(worktree_path, number) -> ()` | 写 |
| — 已移除 | `gh_pr_checks`：checks 从 `gh pr view` 的 `statusCheckRollup` 推导，不单独调 |

- PR 模板查找（`gh_pr_prefill`）：在 cwd 下按 `gh` 的约定顺序找 `.github/pull_request_template.md`、`.github/PULL_REQUEST_TEMPLATE.md`、`docs/pull_request_template.md`、`pull_request_template.md`（大小写不敏感），找到则作为正文开头（模板文本原样保留，commit 列表追加在末尾）；找不到则正文只有 commit 列表。
- 错误码（`ApiError.code`，均带 `errors.gh_*` 中英文案）：
  - `gh_not_installed`、`gh_too_old`（param `required`）、`gh_not_authenticated`、`gh_not_github_repo`
  - `gh_command_failed`（`detail` = stderr 首 300 字符）、`gh_timeout`、`gh_parse_failed`
  - `gh_no_pr`（分支没有 PR，仅 `gh_pr_view` 用；列表查询返回空不算错）
  - `gh_cancelled`（应用内登录被用户取消，子进程已结束）
  - `gh_invalid_url`（`open_external` 拒绝非 http/https 链接）
  - 业务拒绝（无权限、不可合并、必须审阅等）一律走 `gh_command_failed` + `detail`（gh 的 human stderr 信息量足够，不逐一枚举）。
- 日志：写命令经现有 hook 风格写入 `CliLogStore`（`command = "gh ..."`，`args` 为 gh 参数，`op_kind` = `gh_auth_login` / `gh_pr_create` / …，`repo_path` 归一化为 commonDir；auth 命令用 `"-"`；`CliLogStore::query` 在按仓库过滤时同时返回 `repo_path == "-"` 的应用级条目，使 auth 写操作也出现在任一仓库的日志抽屉中）。

### 5.6 前端结构

- `src/types/github.ts`、`src/api/github.ts`（invoke 封装 + 事件监听 `gh-auth-code`）。
- 新独立 store `src/store/useGithubStore.ts`（zustand）：`{ status, auth, repoInfo, prs, prState, branchPr, openPrTabs, activePrTab, detailByNumber, diffByNumber, threadsByNumber, loading/错误 }`；切换 `repoPath` 时整体重置（订阅主 store 或由调用方调用 `resetGithubStore(repoPath)`）；读主 store 的 `repoPath` / `activeWorktreePath` 由调用方传入。
- 新组件：`src/components/github/{GithubAuthPanel,PrListSection,PrView,PrFilesPane,PrConversation,PrCommits,PrMergeBox,PrCreateModal,PrReviewModal,PrCommentBox}.tsx`；设置弹窗加 `GithubTab`（或复用 `GithubAuthPanel`）。
- 改动现有：`Sidebar`（加 `Pull requests` 分组 + 当前分支 PR 徽章）、`App`（主区标签切换 / PR 视图渲染）、`EditorTabs`（改为 `WorkspaceTabs` 的一部分）、`DiffViewer`（抽出 `DiffContent` 供 PR 文件视图复用）、`FilePreviewPane`（抽出 `MarkdownView`）、`SettingsModal`（新 tab）、`StatusBar`（PR 摘要）。`store/useJustGitStore`、`api/tauri.ts`、`SelectedDiffFile` **不改**。
- i18n：`github.*` 全量文案 + `errors.gh_*`，中英文同加（`DictKey` 编译期强制 + parity 测试兜底）。

### 5.7 验收清单

- [x] 未装 `gh` / 版本低于 2.40.0 / 未登录 / 非 GitHub 仓库：GitHub 区域显示对应说明与去处按钮，其他功能不受影响。
- [x] 设置「GitHub」tab 显示 gh 版本、各 host 账号、活跃标记、凭据来源、scopes；缺 `repo` scope 有提示。
- [x] 应用内登录：显示一次性码并可复制、浏览器被打开、完成后账号出现在列表并可切为活跃；中途取消会结束进程；终端备选命令可复制。
- [x] `gh` 不在 PATH（模拟打包应用的启动 PATH）但装在 `/opt/homebrew/bin/gh` 时仍能识别为已安装。
- [x] 切换多账号后活跃标记改变；登出有确认弹窗且文案说明不会吊销远端 token。
- [x] 侧栏 PR 列表按状态过滤、刷新、显示检查汇总点；当前分支有 PR 时侧栏和状态栏显示徽章，无 PR 显示「创建 PR」。
- [x] PR 详情三个子视图（讨论/文件/提交）正确渲染：描述与评论 markdown 渲染；文件 diff 复用现有 Inline/Split 与 minimap；检查列表显示名称与状态并可点开链接。
- [x] 创建 PR：预填标题/正文（含模板与 commit 列表）、base 可选、可 draft；创建后打开 PR 标签；正文可编辑后提交；当前分支没推到远端时提交被拦下并提示先 push。
- [x] 审阅：批准/请求修改/评论提交成功并刷新详情；行内评论能贴到指定行（含 LEFT/RIGHT 与 reply），已有线程显示且可 resolve/unresolve。
- [x] 合并：可选 merge/squash/rebase 与删分支（只删远端分支，本地分支与 worktree 不受影响），二次确认，成功后状态变为 MERGED；不可合并时按钮禁用并显示原因；关闭/重开、draft→ready 可用。
- [x] 每条远端写在 CLI 日志抽屉中出现（含退出码与耗时）；读操作不产生日志。
- [x] 失败路径：网络失败/无权限/不可合并时操作处有内联错误 + 可重试，表单内容不丢。
- [x] `cargo test` / `npx vitest run` / `npx tsc --noEmit` / `pnpm build` 全绿；`gh` 解析与 argv 组装为纯函数单测（假 runner），不依赖真实网络。

## 6. 留给实现者

- 行内评论框与线程气泡的具体视觉；`DiffContent` 插槽的具体 props 形状；窄屏（<1200px）下 PR 详情三子视图与文件面板的折叠方式；`statusCheckRollup` 的 bucket 到绿/红/灰的映射。
- 列表分页：v1 固定 `--limit 30`（all 时 50），不做翻页/搜索框；如果实现时发现 `--search` 很便宜可加，但不作为验收项。
- `gh pr list` 的 `statusCheckRollup` 汇总算法实现细节（bucket 到绿/红/灰的映射）由实现者定，验收只看汇总点正确。
- gh 登录交互的伪终端/管道细节（是否需要 `--skip-ssh-key`、gh 是否要求 tty）——实现时以真实 `gh 2.73` 行为为准，不稳则退回「终端命令 + 重新检查」为主路径。

## 7. 我做出的判断（供检查）

- `gh auth status` 没有 `--json`，选文本解析 + fixture 单测，没有改用 `gh api /user` 等间接手段。
- 远端写独立通道 + 日志 + 二次确认范围（合并/关闭/登出/切换），不加进 plan 体系。
- 合并/关闭后不动本地分支。
- **「删分支」= 只删远端分支**（API 删除），不用 `gh --delete-branch`（builder check 查出：gh 的 `--delete-branch` 会删本地分支并且合并时会 checkout/pull base、还可能移除 worktree）；fork PR 跳过删分支。
- **checks 从 `gh pr view` 的 `statusCheckRollup` 推导**，删掉单独的 `gh pr checks`（builder check 查出：`gh pr checks --json` 要 gh 2.50.0，无检查时退出码 1 且 stdout 为空）；最低 gh 版本仍是 2.40.0。
- **`gh` 自行解析路径**（PATH → 登录 shell → 候选路径），避免打包应用从 Finder 启动时 PATH 缺失导致误报未安装；`git` 沿用现状。
- **PR 文件选中状态是 PR 本地的**，不进 `SelectedDiffFile` / `selectedFile` / `diffTabs`，`api/tauri.ts` 不感知 PR。
- **讨论时间线包含普通评论**：`PrDetail` 加 `comments`，`gh pr view --json` 加 `comments`；普通评论走 `gh pr comment`，行内评论走 REST API。
- **创建 PR 前检查 `headPushed`**，未 push 时拦截并指向现有 push 流程，不自动 push；v1 不支持 fork PR。
- **取消登录有 `gh_auth_cancel()` 命令**；打开外链有 `open_external(url)` 命令（http/https 白名单）。
- 不加 Rust 依赖（没有 regex），解析器手写 + 单测；`PrDetail` 与 `PrSummary` 的 checks 字段改名区分（`checksSummary` vs `checks`）。
- 模板在本地读取并预填（`gh_pr_prefill`），不依赖 `gh pr create --template`。
- 缺 `repo` scope 时只给指引，不自动跑 `gh auth refresh`。
