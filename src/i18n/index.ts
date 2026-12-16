import type { Locale, Message } from "../types/git";

type Dict = Record<string, string>;

const zhCN = {
  // Shared
  "common.cancel": "取消",
  "common.close": "关闭",
  "common.save": "保存",
  "common.applyNow": "立即 Apply",
  "common.addToPlan": "加入计划",
  "common.addToQueue": "加入计划队列",
  "common.moveUp": "上移第 {{index}} 步",
  "common.moveDown": "下移第 {{index}} 步",
  "common.deleteStep": "删除第 {{index}} 步",

  // Project switcher & global settings
  "project.switcher": "切换项目",
  "project.none": "项目",
  "project.currentTitle": "当前项目：{{name}}。点击切换",
  "project.recent": "最近的项目",
  "project.noRecents": "暂无最近的项目",
  "project.openOther": "打开其他项目…",
  "project.allProjects": "所有项目…",
  "settings.title": "设置",
  "settings.close": "关闭设置",
  "settings.group.global": "全局",
  "settings.group.project": "当前项目 · {{name}}",
  "settings.tab.appearance": "外观",
  "settings.tab.diff": "Diff 与预览",
  "settings.tab.git": "Git 行为",
  "settings.tab.logs": "命令日志",
  "settings.tab.about": "关于",
  "settings.tab.github": "GitHub",
  "settings.tab.worktree": "Worktree",
  "settings.diff.view": "默认 Diff 视图",
  "settings.diff.view.inline": "行内",
  "settings.diff.view.split": "并排",
  "settings.diff.scope": "默认差异范围",
  "settings.diff.scope.diff": "仅 Diff 区域",
  "settings.diff.scope.full": "整个文件",
  "settings.git.fetchPrune": "Fetch 默认 --prune",
  "settings.git.fetchPruneHint": "Fetch 时默认勾选清理已删除的远端分支。",
  "settings.git.pushSetUpstream": "Push 默认 --set-upstream",
  "settings.git.pushSetUpstreamHint":
    "Push 时默认把当前分支的上游设为所推远端。",
  "settings.git.stashIncludeUntracked": "Stash 面板默认包含未跟踪文件",
  "settings.git.stashIncludeUntrackedHint":
    "在 Stash 面板暂存改动时默认勾选包含未跟踪文件。",
  "settings.logs.limit": "历史加载条数上限",
  "settings.logs.limitHint":
    "每次读取命令历史时最多加载多少条（只影响查询，不清理日志文件）。",
  "settings.logs.openOnApply": "执行完成后自动展开日志抽屉",
  "settings.logs.openOnApplyHint":
    "Apply、立即执行或冲突续做完成后自动展开底部日志抽屉。",
  "settings.worktree.saved": "已保存",
  "settings.about.gitVersion": "Git 版本",
  "settings.about.settingsPath": "设置文件路径",
  "settings.about.appVersion": "JustGit 版本",
  "settings.about.reset": "恢复默认",
  "settings.about.resetConfirm": "确认恢复",
  "settings.about.resetDone": "已恢复默认",
  "settings.about.update": "软件更新",
  "settings.about.updateIdle": "尚未检查更新。",
  "settings.about.updateChecking": "正在检查更新…",
  "settings.about.updateUpToDate": "已是最新版本。",
  "settings.about.updateAvailable": "发现新版本 v{{version}}（当前 v{{current}}）。",
  "settings.about.updateDownloadingUnknown": "正在下载更新…",
  "settings.about.updateDownloading": "正在下载更新… {{percent}}%",
  "settings.about.updateDownloaded": "更新已下载，重启应用后生效。",
  "settings.about.updateFailed": "更新失败：{{detail}}",
  "settings.about.updateCheck": "检查更新",
  "settings.about.updateInstall": "下载并安装",
  "settings.about.updateRelaunch": "重启应用",
  "global.theme": "主题",
  "global.theme.system": "跟随系统",
  "global.theme.light": "浅色",
  "global.theme.dark": "深色",
  "global.language": "语言",

  // Project Hub
  "hub.title": "选择你的 Git 项目",
  "hub.subtitle":
    "不必记忆 Git 命令。打开本地仓库后，所有分支、Worktree 与合并策略都会以彩色拓扑图与白话说明呈现，支持先预览再 Apply。",
  "hub.openFolder": "打开本地仓库文件夹",
  "hub.pathPlaceholder": "或者直接粘贴本地路径，如 /Users/mac/JustGit",
  "hub.enter": "进入",
  "hub.recentTitle": "最近打开的项目 ({{count}})",
  "hub.empty": "还没有打开过项目。点击上方「打开本地仓库文件夹」开始。",
  "hub.removeRecent": "从最近列表移除",
  "hub.removeAria": "移除 {{name}}",
  "hub.pickerError":
    "无法打开系统文件夹选择器（请确认已通过 pnpm tauri dev 启动桌面端）：{{detail}}",

  // Top action bar
  "top.newBranch": "新建分支",
  "top.mergeBranch": "合并分支",
  "top.newWorktree": "新建 Worktree",
  "top.refresh": "刷新",
  "top.refreshTitle": "刷新仓库状态",
  "top.settings": "设置",
  "top.planCount": "计划 ({{count}})",
  "status.checkingGit": "检测 Git…",

  // Sidebar
  "sidebar.worktrees": "工作区（Worktrees）",
  "sidebar.branches": "本地分支",
  "sidebar.remoteStash": "远端 / Stash",
  "sidebar.prs": "Pull requests",
  "sidebar.mainTag": "主",
  "sidebar.searchPlaceholder": "搜索 worktree 或分支…",
  "sidebar.searchAria": "搜索 worktree 和本地分支",
  "sidebar.clearSearch": "清空搜索",
  "sidebar.noWorktreeMatch": "没有匹配的 worktree",
  "sidebar.noBranchMatch": "没有匹配的分支",
  "sidebar.dirtyTitle": "{{count}} 个未提交改动",
  "sidebar.switch": "切换",
  "sidebar.switchTitle": "切换分支（将改写当前 worktree 工作目录）",
  "sidebar.deleteBranch": "加入删除分支计划",
  "sidebar.deleteBranchAria": "删除分支 {{branch}}",
  "sidebar.removeWorktree": "加入移除 Worktree 计划",
  "sidebar.removeWorktreeAria": "移除 Worktree {{branch}}",
  "sidebar.m3Placeholder": "远端分支与 Stash 将在 M3 接入，此处为结构预留。",
  "sidebar.m3Hint": "remote sync · stash (coming in M3)",
  "sidebar.remoteSelect": "远端",
  "sidebar.fetch": "Fetch",
  "sidebar.fetchTitle": "获取远端更新（不修改本地分支）",
  "sidebar.pull": "Pull",
  "sidebar.pullTitle": "拉取远端更新并合并到当前分支",
  "sidebar.push": "Push",
  "sidebar.pushTitle": "推送当前分支到远端",
  "sidebar.prune": "清理已删除的远端分支",
  "sidebar.noRemote": "未配置远端仓库",
  "sidebar.remoteBranches": "远端分支",
  "sidebar.stashes": "Stash",
  "sidebar.stashMessagePlaceholder": "Stash 说明（可选）",
  "sidebar.stashIncludeUntracked": "包含未跟踪文件",
  "sidebar.stashPush": "Stash 改动",
  "sidebar.stashEmpty": "暂无 Stash",
  "sidebar.stashApply": "应用",
  "sidebar.stashPop": "弹出",
  "sidebar.stashDrop": "删除",
  "sidebar.stashApplyAria": "应用 Stash #{{index}}",
  "sidebar.stashPopAria": "弹出 Stash #{{index}}",
  "sidebar.stashDropAria": "删除 Stash #{{index}}",
  "sidebar.noRemoteBranches": "暂无远端分支",
  "sidebar.detached": "(detached)",
  "sidebar.focusTitle": "点击聚焦查看此分支提交（只读，不切换分支）",
  "sidebar.focusActiveTitle": "当前聚焦：{{branch}}（再次点击取消）",
  "sidebar.switchConfirmTitle": "切换分支？",
  "sidebar.switchConfirmBody":
    "即将把当前 Worktree（{{worktree}}）从 {{current}} 切换到 {{branch}}，会改写该目录的工作文件；如果该目录正被 Agent 或编辑器使用，可能影响它们的上下文。",
  "sidebar.switchConfirmAction": "确认切换",
  "sidebar.collapseSection": "折叠 {{name}}",
  "sidebar.expandSection": "展开 {{name}}",
  "sidebar.collapse": "收起左侧栏",
  "sidebar.expand": "展开左侧栏",
  "sidebar.resize": "拖动调整左侧栏宽度，双击恢复默认",

  // Context menus
  "menu.copyPath": "复制路径",
  "menu.copyBranchName": "复制分支名",
  "menu.copyCommitHash": "复制 Commit Hash",
  "menu.copyCommitMessage": "复制提交说明",
  "menu.copyFilePath": "复制文件路径",
  "menu.copyStashMessage": "复制 Stash 说明",
  "menu.copyRemoteBranchName": "复制远端分支名",
  "menu.copyHash": "复制 Hash",
  "menu.worktree.switch": "切换查看此 Worktree",
  "menu.worktree.mergeInto": "合并分支到 {{branch}}…",
  "menu.worktree.remove": "移除此 Worktree（加入计划）",
  "menu.branch.focus": "聚焦查看此分支",
  "menu.branch.unfocus": "取消聚焦",
  "menu.branch.switch": "切换到此分支…",
  "menu.branch.mergeInto": "合并此分支到 {{target}}…",
  "menu.branch.mergeOthersInto": "合并其他分支到 {{target}}…",
  "menu.branch.newWorktree": "新建 Worktree 使用此分支…",
  "menu.branch.newFrom": "从此分支新建分支…",
  "menu.branch.delete": "删除分支（加入计划）",
  "menu.commit.view": "查看修改文件",
  "menu.commit.collapse": "收起修改文件",
  "menu.commit.newBranch": "从此提交新建分支…",
  "menu.file.viewDiff": "查看 Diff",
  "menu.file.select": "勾选此文件以提交",
  "menu.file.unselect": "取消勾选此文件",
  "menu.stash.apply": "应用 Stash #{{index}}",
  "menu.stash.pop": "弹出 Stash #{{index}}",
  "menu.stash.drop": "删除 Stash #{{index}}",
  "menu.remoteBranch.createLocal": "基于此创建本地分支…",

  // Graph
  "graph.title": "图谱",
  "graph.previewBadge": "+{{count}} 个预览节点",
  "graph.before": "仅看当前（对比前）",
  "graph.after": "叠加预览（对比后）",
  "graph.empty": "当前仓库还没有提交记录。",
  "graph.wip": "// WIP",
  "graph.wipSummary": "{{count}} 个文件有改动",
  "graph.previewAuthor": "计划预览",
  "graph.previewDate": "Apply 后生成",
  "graph.previewRef": "预览 → {{branch}}",
  "graph.focusChip": "聚焦：{{branch}}",
  "graph.clearFocus": "清除聚焦",

  // Inline details
  "inline.externalStaged": "外部已暂存",
  "inline.wipHint": "虚拟勾选不会提前改写 .git/index，Apply 时才真正提交。",
  "inline.clean": "当前工作区干净，没有未提交改动。",
  "inline.commitPlaceholder": "输入 Commit 提交说明...",
  "inline.selectFileAria": "选择 {{path}}",
  "inline.noDiff": "暂无可显示的 Diff 内容。",
  "inline.hash": "Hash",
  "inline.author": "作者",
  "inline.time": "时间",
  "inline.parents": "父节点",
  "inline.filesHeader": "修改文件（{{count}}）",
  "inline.noCommitFiles": "该提交没有文件变更。",
  "inline.unknownCommit": "未知提交",
  "inline.loadingCommit": "正在加载提交信息…",

  // Diff viewer
  "diff.title": "Diff 查看器",
  "diff.selectFile": "点击左侧文件查看 Diff",
  "diff.scopeDiff": "仅 Diff 区域",
  "diff.scopeDiffTitle": "只显示变更附近的代码片段",
  "diff.scopeFull": "整个文件",
  "diff.scopeFullTitle": "显示整个文件，并高亮变更行",
  "diff.overviewTitle": "变更概览：点击或拖动跳转，绿=新增 红=删除 黄=修改",
  "diff.previewToggle": "预览",
  "diff.previewToggleTitle": "打开/关闭文件预览",
  "diff.prevHunk": "上一个改动",
  "diff.nextHunk": "下一个改动",
  "diff.hunkPosition": "第 {{index}} / {{total}} 处改动",
  "preview.title": "文件预览",
  "preview.close": "关闭预览",
  "preview.resize": "拖动调整文件预览宽度，双击恢复默认",
  "preview.loading": "正在加载文件预览…",
  "preview.empty": "文件内容为空。",
  "preview.binary": "二进制文件暂不支持预览。",
  "preview.missing": "当前版本中找不到该文件（可能已删除）。",
  "preview.unsupported": "该文件没有可显示的文本预览。",
  "preview.zoomIn": "放大预览",
  "preview.zoomOut": "缩小预览",
  "preview.zoomReset": "重置缩放",
  "preview.source": "源码",
  "diff.inline": "Inline",
  "diff.sideBySide": "Side by Side",
  "diff.loading": "正在加载 Diff…",
  "diff.empty": "此文件没有文本差异。",
  "diff.binary": "二进制文件无法显示文本 Diff。",
  "diff.noNewline": "\\ No newline at end of file",

  // Plan sidebar
  "plan.title": "操作计划队列",
  "plan.subtitle": "先点选组合并预览，确认符合预期再 Apply",
  "plan.empty":
    "计划队列为空。可从 `// WIP` 提交、分支或合并向导中加入操作，先预览再 Apply。",
  "plan.clear": "清空计划",
  "plan.applyPlan": "Apply Plan ({{count}})",
  "plan.badge.ready": "预计成功",
  "plan.badge.warning": "有风险",
  "plan.badge.conflictPredicted": "预计冲突",
  "plan.badge.blockedByPrevious": "等待前置",
  "plan.badge.invalid": "不可执行",
  "plan.predictedConflicts": "预测冲突文件: {{files}}",
  "plan.collapse": "收起计划侧栏",
  "plan.expand": "展开计划侧栏",
  "plan.resize": "拖动调整计划侧栏宽度，双击恢复默认",

  // CLI log drawer
  "cli.noCommand": "暂无待执行或最近执行的 Git 命令",
  "cli.expand": "展开日志",
  "cli.collapse": "收起日志",
  "cli.upcomingTab": "即将执行的命令 ({{count}})",
  "cli.historyTab": "命令学习日志 ({{count}})",
  "cli.searchPlaceholder": "搜索历史 Git 命令...",
  "cli.upcomingEmpty":
    "向计划队列添加操作后，此处会展示对应的真实 git 命令与参数白话解释。",
  "cli.historyEmpty": "暂无匹配的命令学习记录。",

  // Conflict resolver
  "conflict.title": "三方冲突解决（Conflict Resolution）",
  "conflict.progress": "步骤 {{current}} / {{total}} · 剩余 {{count}} 个冲突文件",
  "conflict.abortStep": "中止当前步骤",
  "conflict.rollbackPlan": "回滚整个计划",
  "conflict.continue": "Continue 继续执行",
  "conflict.fileList": "冲突文件列表",
  "conflict.resizeFiles": "拖动调整冲突文件列表宽度，双击恢复默认",
  "conflict.resizeBase": "拖动调整 Base 列宽度，双击恢复默认",
  "conflict.resizeCurrent": "拖动调整 Current 列宽度，双击恢复默认",
  "conflict.allResolved": "所有冲突已解决！点击右上角 Continue 继续执行剩余计划。",
  "conflict.base": "Base（共同祖先）",
  "conflict.baseMissing": "(此阶段文件不存在)",
  "conflict.current": "Current（当前目标分支）",
  "conflict.currentMissing": "(当前分支已删除或不存在)",
  "conflict.incoming": "Incoming（待合入变更）",
  "conflict.incomingMissing": "(来源分支已删除或不存在)",
  "conflict.acceptCurrent": "Accept Current",
  "conflict.acceptIncoming": "Accept Incoming",
  "conflict.result": "Result（最终合并结果 — 可直接手动编辑）",
  "conflict.acceptBoth": "Accept Both",
  "conflict.deleteResolved": "删除该文件并标记已解决",
  "conflict.markResolved": "Mark as Resolved",
  "conflict.rollbackTitle": "确认回滚整个本次 Apply 计划？",
  "conflict.rollbackBody":
    "系统将中止当前冲突，并按逆序安全回退本次计划中已完成的步骤（已 Commit 的本地文件会通过 reset --mixed 保留在工作区，不会丢失代码）。",
  "conflict.confirmRollback": "确认回滚",

  // Guided modals
  "modal.close": "关闭",
  "modal.merge.title": "合并分支（Merge 策略对比向导）",
  "modal.merge.source": "来源分支",
  "modal.merge.target": "目标分支",
  "modal.merge.targetNotCheckedOut":
    "目标分支 `{{branch}}` 尚未在任何 Worktree 中检出，真实冲突时将没有工作区可承载解决过程。",
  "modal.merge.prependSwitch": "前置切分支步骤",
  "modal.merge.card.ff.title": "Fast-Forward（快进合并）",
  "modal.merge.card.ff.flag": "--ff-only",
  "modal.merge.card.ff.scenario":
    "目标分支没有新提交，可以直接线性推进；若已分叉会直接阻止。",
  "modal.merge.card.ff.graph":
    "不产生合并节点，只前移分支指针，历史保持一条直线。",
  "modal.merge.card.ff.rev":
    "最干净也最安全，提交仍在原分支上，可用 reflog 找回指针。",
  "modal.merge.card.noff.title": "No-FF（保留合并节点）",
  "modal.merge.card.noff.flag": "--no-ff",
  "modal.merge.card.noff.scenario":
    "功能分支合入 main，希望完整保留来源分支的开发轨迹。",
  "modal.merge.card.noff.graph": "生成双父合并节点，拓扑图出现分叉后再汇合。",
  "modal.merge.card.noff.rev": "安全，合并节点可用 reset 回退到第一父提交。",
  "modal.merge.card.squash.title": "Squash（压缩为单提交）",
  "modal.merge.card.squash.flag": "--squash",
  "modal.merge.card.squash.scenario":
    "多个零碎提交（例如 AI Agent 多轮试错）想压成 1 个干净提交。",
  "modal.merge.card.squash.graph":
    "目标分支只多出 1 个单父提交，来源分支的中间提交不进入历史。",
  "modal.merge.card.squash.rev":
    "原分支提交不受影响，但合入历史不可单独回退。",
  "modal.merge.label.scenario": "适用场景：",
  "modal.merge.label.graph": "历史图影响：",
  "modal.merge.label.rev": "可逆性提示：",
  "modal.merge.squashLabel": "Squash 提交说明（必填）",
  "modal.merge.squashPlaceholder":
    "填写 Squash 合并后的单一提交说明...",
  "modal.branch.title": "新建 Branch",
  "modal.branch.namePlaceholder": "例如: feat/login",
  "modal.branch.startPlaceholder": "起点分支，例如: main",
  "modal.branch.hint":
    "新分支会从起点提交处创建，不会自动切换当前分支。",
  "modal.worktree.title": "新建 Worktree（平行工作区）",
  "modal.worktree.desc":
    "为并行开发或 AI Agent 创建独立工作目录，与当前目录互不干扰。",
  "modal.worktree.pathPlaceholder": "Worktree 目录路径",
  "modal.worktree.branchPlaceholder": "分支名称，例如: feat/agent-1",
  "modal.worktree.createBranch": "同时新建该分支（git worktree add -b）",
  // VSCode-style workbench additions
  "changes.title": "更改 ({{count}})",
  "changes.messagePlaceholder": "消息（⌘Enter 提交到 \"{{branch}}\"）",
  "changes.commit": "提交到 {{branch}}",
  "changes.clean": "工作区干净，没有未提交改动。",
  "changes.selected": "已选 {{selected}} / {{total}}",
  "changes.stagedTitle": "暂存的更改",
  "changes.unstagedTitle": "未暂存的更改",
  "editor.tabsAria": "打开的文件",
  "editor.closeTab": "关闭 {{name}}",
  "editor.welcome": "从左侧选择文件以查看更改",
  "status.branch": "分支",
  "status.worktree": "工作区",

  // Project settings modal
  "projectSettings.title": "项目设置",
  "projectSettings.worktreeRoot": "Worktree 默认目录",
  "projectSettings.worktreeRootHint":
    "相对仓库根目录的路径；分支名中的 / 会替换为 -。实际路径示例：{{example}}",
  "projectSettings.excludeHint":
    "位于仓库内的 Worktree 父目录会自动写入 .git/info/exclude，避免污染 git status。",
  "projectSettings.invalidRoot":
    "请输入仓库内的相对路径（不能是绝对路径或包含 ..）。",

  // App shell
  "app.errorClose": "关闭",
  "app.recoveryBanner":
    "检测到中断或异常的计划会话（状态: {{state}}{{error}}）。建议先安全回滚后再继续操作。",
  "app.rollbackSafe": "安全回滚计划",
  "app.toast.planCompleted": "已成功执行 {{count}} 个操作",
  "app.toast.completed": "操作已成功执行",
  "app.toast.conflictResolved": "冲突已解决，计划全部执行完成",
  "app.toast.rolledBack": "已安全回滚本次计划",
  "app.state.idle": "空闲",
  "app.state.executing": "执行中",
  "app.state.completed": "已完成",
  "app.state.aborted": "已中止",
  "app.state.conflictPaused": "冲突暂停",
  "app.state.failed": "失败",
  "app.state.recovery": "待恢复",

  // Backend errors
  "errors.git_spawn_failed": "无法执行 git 命令",
  "errors.git_command_failed": "Git 命令执行失败 ({{code}})",
  "errors.git_version_too_low":
    "当前 Git 版本 {{found}} 过低，JustGit 需要 Git >= 2.38.0 以支持无工作区合并预检，请先升级 Git。",
  "errors.git_version_parse_failed": "无法解析 Git 版本输出",
  "errors.git_parse_error": "无效的仓库路径或状态",
  "errors.fingerprint_mismatch":
    "仓库状态在预览后已发生变化（例如其他工具或 AI Agent 提交了新代码），已拦截执行并刷新预览。",
  "errors.pending_recovery_session":
    "存在未完成的执行或异常恢复会话，请先继续、中止或回滚当前现场后再执行新计划。",
  "errors.no_active_session": "当前没有处于暂停状态的执行计划。",
  "errors.invalid_session_state":
    "当前会话状态不允许该操作（需处于 ConflictPaused 状态）。",
  "errors.unresolved_conflicts":
    "仍有 {{count}} 个冲突文件未解决，请先解决并标记为 Resolved。",
  "errors.merge_target_not_checked_out":
    "目标分支 `{{branch}}` 未在任何 Worktree 中检出，无法执行 Merge。",
  "errors.cherry_pick_target_not_checked_out":
    "目标分支 `{{branch}}` 未在任何 Worktree 中检出，无法执行 Cherry-pick。",
  "errors.worktree_not_clean":
    "目标工作区 `{{path}}` 有 {{count}} 个未提交改动，Cherry-pick 前请先 Commit。",
  "errors.operation_in_progress":
    "工作区 `{{path}}` 有尚未完成的 Git 操作（Merge / Cherry-pick 等），请先处理。",
  "errors.invalid_commit": "无效的提交 ID：`{{hash}}`。",
  "errors.io_error": "文件读写失败",
  "errors.folder_picker_failed": "无法打开文件夹选择器",
  "errors.settings_root_empty": "Worktree 根目录不能为空。",
  "errors.settings_root_absolute": "Worktree 根目录必须是仓库内的相对路径。",
  "errors.settings_root_parent":
    "Worktree 根目录不能包含 `..` 或绝对路径。",
  "errors.settings_root_invalid": "Worktree 根目录无效。",
  "errors.settings_theme_invalid":
    "主题设置无效（仅支持 system / light / dark）。",
  "errors.settings_locale_invalid":
    "语言设置无效（仅支持 zh-CN / en-US）。",
  "errors.settings_diff_view_invalid":
    "默认 Diff 视图设置无效（仅支持 inline / split）。",
  "errors.settings_diff_scope_invalid":
    "默认差异范围设置无效（仅支持 diff / full）。",
  "errors.settings_log_limit_invalid": "日志条数上限需在 10 到 1000 之间。",
  "errors.settings_serialize_failed": "无法序列化设置",

  // Backend CLI explanations
  "cli.commit.title": "Commit 提交 {{count}} 个文件",
  "cli.commit.consequence":
    "将勾选的文件改动打包为一个新的 Commit 记录到当前分支，不会影响其他分支或远程仓库。",
  "cli.commit.addSummary": "将选中的文件加入暂存区（Index）",
  "cli.commit.addFlagSep": "分隔参数与文件路径，防止文件名被误认为选项",
  "cli.commit.commitSummary": "生成新的 Commit 提交记录",
  "cli.commit.flagM": "直接指定本次提交的说明文字",
  "cli.branchCreate.title": "创建 Branch `{{name}}`",
  "cli.branchCreate.consequence":
    "从 `{{startPoint}}` 所在位置创建新分支 `{{name}}`，不会切换当前工作区。",
  "cli.branchCreate.summary": "创建新分支指针",
  "cli.branchSwitch.title": "切换到 Branch `{{branch}}`",
  "cli.branchSwitch.consequence":
    "将当前工作区切换到分支 `{{branch}}`（要求工作区先保持干净）。",
  "cli.branchSwitch.summary": "安全切换当前工作区所在分支",
  "cli.branchDelete.title": "删除 Branch `{{branch}}`",
  "cli.branchDelete.consequenceForce":
    "强制删除分支 `{{branch}}`（即使它还有未合并的提交；后续可通过 reflog 找回）。",
  "cli.branchDelete.consequenceSafe":
    "安全删除已合并的分支 `{{branch}}`（如果还有未合并提交，Git 会阻止删除）。",
  "cli.branchDelete.summary": "删除本地分支引用",
  "cli.branchDelete.flagForce": "强制删除分支，忽略是否已经合并",
  "cli.branchDelete.flagSafe": "仅在分支已完全合并时才允许删除",
  "cli.merge.ff.title": "Merge（Fast-Forward）：`{{source}}` → `{{target}}`",
  "cli.merge.ff.consequence":
    "直接把 `{{target}}` 的指针快进移动到 `{{source}}`，不产生额外的合并提交；如果两条分支已经分叉，会拒绝执行。",
  "cli.merge.ff.summary": "仅允许 Fast-Forward 快进合并，保持线性历史",
  "cli.merge.ff.flag": "若无法直接快进则中止合并，绝不产生分叉合并节点",
  "cli.merge.noff.title": "Merge（No-FF）：`{{source}}` → `{{target}}`",
  "cli.merge.noff.consequence":
    "无论是否能快进，都在 `{{target}}` 上创建一个双父合并提交，完整保留 `{{source}}` 的分支开发轨迹。",
  "cli.merge.noff.summary": "强制生成合并提交（保留分支历史）",
  "cli.merge.noff.flag": "禁止快进，强制创建一个双父 Merge Commit",
  "cli.merge.squash.title": "Merge（Squash）：`{{source}}` → `{{target}}`",
  "cli.merge.squash.consequence":
    "把 `{{source}}` 上的多个零碎提交压缩成 1 个干净的新提交合入 `{{target}}`。",
  "cli.merge.squash.mergeSummary": "将来源分支的所有改动压缩到暂存区",
  "cli.merge.squash.flag": "压缩所有来源提交的改动，不保留合并父节点",
  "cli.merge.squash.commitSummary": "将压缩后的改动生成 1 个新 Commit",
  "cli.worktreeAdd.title": "新建 Worktree（分支 `{{branch}}`）",
  "cli.worktreeAdd.consequence":
    "在独立目录 `{{path}}` 检出分支 `{{branch}}`，可同时开另一个编辑器或 AI Agent 并行开发而互不干扰。",
  "cli.worktreeAdd.summary": "创建独立的关联工作区目录",
  "cli.worktreeAdd.flagNewBranch": "在创建 Worktree 的同时新建一个本地分支",
  "cli.worktreeRemove.title": "移除 Worktree `{{path}}`",
  "cli.worktreeRemove.consequence":
    "从磁盘删除工作区目录 `{{path}}`（对应的分支本身不会被删除，但未提交文件将永久丢失）。",
  "cli.worktreeRemove.summary": "移除不再需要的 Worktree 目录",
  "cli.worktreeRemove.flagForce":
    "强制删除即使存在未提交改动的工作区目录（不可逆！）",

  // Backend simulation messages
  "sim.blockedPrevious":
    "前置步骤预计发生冲突或无法执行，需在 Apply 解决前置步骤后继续。",
  "sim.commit.noFiles": "未勾选任何要提交的文件。",
  "sim.commit.noMessage": "请填写 Commit 提交说明。",
  "sim.worktree.missing": "目标 Worktree 不存在。",
  "sim.commit.detached": "当前处于游离 HEAD，暂不支持直接 Commit。",
  "sim.commit.created": "预计创建新提交（{{count}} 个文件）",
  "sim.branch.nameEmpty": "分支名称不能为空。",
  "sim.branch.exists": "分支 `{{name}}` 已存在。",
  "sim.branch.startInvalid": "起点引用 `{{startPoint}}` 不存在或无效。",
  "sim.branch.created": "将从 `{{startPoint}}` 创建分支 `{{name}}`",
  "sim.branch.missing": "分支 `{{branch}}` 不存在。",
  "sim.branch.checkedOutElsewhere":
    "分支 `{{branch}}` 已在另一个 Worktree（{{path}}）中检出。",
  "sim.branchSwitch.dirty":
    "当前工作区还有 {{count}} 个未提交改动，切换分支前请先在队列前排入 Commit。",
  "sim.branchSwitch.ready": "将切换工作区到分支 `{{branch}}`",
  "sim.branchDelete.checkedOut":
    "分支 `{{branch}}` 当前正被某个 Worktree 检出，无法删除。",
  "sim.branchDelete.unmerged":
    "分支 `{{branch}}` 尚有未合并提交，安全删除会被 Git 阻止（可改选强制删除）。",
  "sim.branchDelete.warning":
    "警告：分支 `{{branch}}` 存在未合并提交，将强制删除（可通过 reflog 恢复）。",
  "sim.branchDelete.ready": "将安全删除已合并分支 `{{branch}}`",
  "sim.merge.sourceMissing": "来源分支 `{{sourceBranch}}` 不存在。",
  "sim.merge.targetMissing": "目标分支 `{{targetBranch}}` 不存在。",
  "sim.merge.targetNotCheckedOut":
    "目标分支 `{{targetBranch}}` 尚未在任何 Worktree 中检出。请先在队列前排入 Branch Switch 或 Worktree Add。",
  "sim.merge.targetDirty":
    "目标分支 `{{targetBranch}}` 所在工作区有 {{count}} 个未提交改动，合并前请先 Commit。",
  "sim.merge.ffDiverged":
    "`{{targetBranch}}` 与 `{{sourceBranch}}` 已经分叉，无法使用 Fast-Forward（--ff-only）合并。建议改用 No-FF 或 Squash。",
  "sim.merge.ffReady":
    "Fast-Forward 快进合并：`{{targetBranch}}` 指针将直接前移至 `{{sourceBranch}}`",
  "sim.merge.conflicts":
    "预检发现 {{count}} 个文件存在合并冲突，Apply 时将暂停并进入三方冲突解决器。",
  "sim.merge.clean": "预计无冲突合入 `{{targetBranch}}`（{{count}} 个文件变更）",
  "sim.cherryPick.noCommits": "至少选择一个要 Cherry-pick 的提交。",
  "sim.cherryPick.targetDirty":
    "目标分支 `{{targetBranch}}` 所在工作区有 {{count}} 个未提交改动，Cherry-pick 前请先 Commit。",
  "sim.cherryPick.commitInvalid": "无效的提交 ID：`{{hash}}`。",
  "sim.cherryPick.commitMissing": "提交 `{{hash}}` 不存在。",
  "sim.cherryPick.mainlineRequired":
    "`{{hash}}`（{{subject}}）是 Merge Commit，需要选择 Mainline Parent。",
  "sim.cherryPick.mainlineInvalid":
    "Mainline Parent `-m {{n}}` 超出范围：该 Merge Commit 只有 {{count}} 个父提交。",
  "sim.cherryPick.noPrediction":
    "当前 Git {{version}} 低于 2.40，无法预演 Cherry-pick 的冲突结果；仍可加入计划队列执行。",
  "sim.cherryPick.gapWarning":
    "所选提交之间跳过了 {{count}} 个提交，可能存在依赖遗漏。",
  "sim.cherryPick.conflicts":
    "预检发现 cherry-pick `{{hash}}`（{{subject}}）时有 {{count}} 个文件冲突，Apply 时将暂停并进入冲突解决器。",
  "sim.cherryPick.emptySkipped":
    "有 {{count}} 个提交的改动已存在，执行时将跳过（空提交）。",
  "sim.cherryPick.readyNoCommit":
    "预计应用 {{count}} 个提交的改动到 `{{targetBranch}}` 的暂存区（--no-commit，不创建提交）",
  "sim.cherryPick.ready":
    "预计 Cherry-pick {{count}} 个提交到 `{{targetBranch}}`（{{files}} 个文件变更）",
  "sim.worktreeAdd.dirExists": "目录 `{{path}}` 已存在。",
  "sim.worktreeAdd.branchExists": "分支 `{{branch}}` 已存在。",
  "sim.worktreeAdd.branchCheckedOut":
    "分支 `{{branch}}` 已被其他 Worktree 检出。",
  "sim.worktreeAdd.ready": "将新建 Worktree 目录 `{{path}}` 并检出 `{{branch}}`",
  "sim.worktreeRemove.missing": "要移除的 Worktree 不存在。",
  "sim.worktreeRemove.dirty":
    "该 Worktree 存在未提交改动，安全移除会被阻止（需先 Commit 或勾选强制移除）。",
  "sim.worktreeRemove.ready":
    "注意：将从磁盘永久移除 Worktree `{{path}}`（不可逆操作）。",

  // Remote sync & stash
  "cli.fetch.title": "Fetch：从 `{{remote}}` 获取远端更新",
  "cli.fetch.consequence": "只更新远端跟踪引用，不会修改当前分支或工作目录。",
  "cli.fetch.summary": "从远端下载最新提交与分支引用",
  "cli.fetch.flagPrune": "同时清理远端已删除的分支引用",
  "cli.pull.title": "Pull：从 `{{remote}}` 拉取并合并",
  "cli.pull.consequence": "把 `{{remote}}` 的新提交合并到当前分支；若有冲突会暂停并进入冲突解决器。",
  "cli.pull.summary": "拉取远端更新并合并到当前分支",
  "cli.pull.flagNoRebase": "使用 Merge 方式整合远端提交，不改写已有提交历史",
  "cli.push.title": "Push：把 `{{branch}}` 推送到 `{{remote}}`",
  "cli.push.consequence": "将本地 `{{branch}}` 的提交上传到远端 `{{remote}}`。",
  "cli.push.summary": "上传本地提交到远端",
  "cli.push.flagUpstream": "设置当前分支的上游跟踪分支",
  "cli.stashPush.title": "Stash：保存当前未提交改动",
  "cli.stashPush.consequence": "把当前工作目录的改动保存到 Stash 栈，并恢复干净的工作区。",
  "cli.stashPush.summary": "把当前改动存入 Stash",
  "cli.stashPush.flagUntracked": "同时保存未跟踪文件",
  "cli.stashApply.title": "Stash Apply：恢复第 {{index}} 条 Stash",
  "cli.stashApply.consequence": "把 `stash@{{{index}}}` 的改动应用到当前工作区，保留该 Stash 条目。",
  "cli.stashApply.summary": "应用 Stash 改动但保留条目",
  "cli.stashPop.title": "Stash Pop：恢复并移除第 {{index}} 条 Stash",
  "cli.stashPop.consequence": "把 `stash@{{{index}}}` 的改动应用到当前工作区，并在成功后删除该条目。",
  "cli.stashPop.summary": "应用并移除 Stash 条目",
  "cli.stashDrop.title": "Stash Drop：删除第 {{index}} 条 Stash",
  "cli.stashDrop.consequence": "永久删除 `stash@{{{index}}}`，该条目中的改动通常只能通过 reflog 找回。",
  "cli.stashDrop.summary": "永久删除 Stash 条目",
  "cli.cherryPick.title": "Cherry-pick {{count}} 个提交到 `{{target}}`",
  "cli.cherryPick.consequence":
    "按顺序把所选提交重新应用到 `{{target}}`；若有冲突会暂停并进入冲突解决器，可继续、跳过或中止。",
  "cli.cherryPick.consequenceNoCommit":
    "把所选提交的改动依次应用到 `{{target}}` 的暂存区，不创建提交（--no-commit）。",
  "cli.cherryPick.summary": "应用所选提交的改动",
  "cli.cherryPick.amendSummary": "改写最后一个提交的提交信息",
  "cli.cherryPick.flagNoCommit": "只应用改动到暂存区，不创建提交",
  "cli.cherryPick.flagAllowEmpty": "原本为空的提交也保留（--allow-empty）",
  "cli.cherryPick.flagMainline": "对 Merge Commit 指定主线父提交",
  "cli.cherryPick.flagAmend": "改写刚生成的提交信息",
  "sim.remote.unknown": "远端 `{{remote}}` 不存在，请先配置远端。",
  "sim.remote.fetch": "预计从 `{{remote}}` 获取远端更新（prune={{prune}}）。",
  "sim.remote.pull": "预计从 `{{remote}}` 拉取更新并合并到当前分支。",
  "sim.remote.push": "预计把 `{{branch}}` 推送到 `{{remote}}`（设置上游={{setUpstream}}）。",
  "sim.push.branchMissing": "本地分支 `{{branch}}` 不存在，无法推送。",
  "sim.stash.push": "预计保存 {{count}} 个未提交文件到 Stash（包含未跟踪文件={{includeUntracked}}）。",
  "sim.stash.nothing": "当前工作区没有可 Stash 的改动。",
  "sim.stash.missing": "Stash 条目 `stash@{{{index}}}` 不存在（可能已被其他操作修改）。",
  "sim.stash.apply": "预计应用 Stash `stash@{{{index}}}`（保留条目）。",
  "sim.stash.pop": "预计应用并移除 Stash `stash@{{{index}}}`。",
  "sim.stash.drop": "警告：将永久删除 Stash `stash@{{{index}}}`。",

  // Backend execution log summaries & warnings
  "exec.log.fetch": "从远端获取更新",
  "exec.log.pull": "拉取远端更新",
  "exec.log.push": "推送到远端",
  "exec.log.stashPush": "保存 Stash",
  "exec.log.stashApply": "应用 Stash",
  "exec.log.stashPop": "弹出 Stash",
  "exec.log.stashDrop": "删除 Stash",  "exec.log.squashCommit": "完成 Squash Merge 提交",
  "exec.log.mergeContinue": "继续完成 Merge",
  "exec.log.rollbackCommit": "回退 Commit（保留工作区改动）",
  "exec.log.rollbackMerge": "回退 Merge 提交",
  "exec.log.rollbackDeleteBranch": "删除本次新建的分支",
  "exec.log.rollbackSwitch": "切回原分支",
  "exec.log.rollbackWorktree": "清理新建的干净 Worktree",
  "exec.log.abortMerge": "中止 Merge",
  "exec.log.resetSquash": "重置 Squash Merge",
  "exec.log.abortCherryPick": "中止 Cherry-pick",
  "exec.log.cherryPick": "执行 Cherry-pick",
  "exec.log.cherryPickContinue": "继续完成 Cherry-pick",
  "exec.log.cherryPickQuit": "结束 Cherry-pick 序列",
  "exec.log.cherryPickSkip": "跳过空提交并继续 Cherry-pick",
  "exec.log.cherryPickKeepEmpty": "保留空提交并继续 Cherry-pick",
  "exec.log.cherryPickAmend": "改写 Cherry-pick 后的提交信息",
  "exec.log.resetCherryPick": "重置无提交 Cherry-pick",
  "exec.log.rollbackCherryPick": "回退 Cherry-pick 提交",
  "exec.log.stageFiles": "暂存勾选文件",
  "exec.log.commit": "创建 Commit 提交（仅提交勾选文件）",
  "exec.log.createBranch": "创建新分支",
  "exec.log.switchBranch": "切换分支",
  "exec.log.deleteBranch": "删除分支",
  "exec.log.merge": "执行分支合并",
  "exec.log.squashCommitChanges": "提交 Squash Merge 改动",
  "exec.log.addWorktree": "创建 Worktree",
  "exec.log.removeWorktree": "移除 Worktree",
  "exec.warning.worktreeDirty":
    "新建的 Worktree `{{path}}` 存在未提交改动，已保留以防数据丢失。",
  "exec.error.abortConflict": "中止当前冲突失败，请手动检查仓库状态。",
  "exec.error.rollback": "回滚失败，请手动检查仓库状态。",
  legacy: "{{text}}",
  // File actions (stage / unstage / stash / discard)
  "menu.file.stage": "暂存此文件（Stage）",
  "menu.file.unstage": "取消暂存此文件",
  "menu.file.stash": "Stash 此文件",
  "menu.file.discard": "放弃此文件的更改…",
  "changes.discardTitle": "放弃更改？",
  "changes.discardBody":
    "将放弃文件 `{{path}}` 的所有更改：已跟踪文件会恢复为 HEAD 版本，未跟踪/新增文件会被删除。此操作不可撤销。",
  "changes.discardConfirm": "放弃更改",
  "cli.stage.title": "Stage：暂存 {{count}} 个文件",
  "cli.stage.consequence": "把选中文件的当前改动写入暂存区（.git/index），不会创建提交。",
  "cli.stage.summary": "将文件改动加入暂存区",
  "cli.unstage.title": "Unstage：取消暂存 {{count}} 个文件",
  "cli.unstage.consequence": "把选中文件从暂存区移出，保留工作区中的改动。",
  "cli.unstage.summary": "把文件改动移出暂存区",
  "cli.discard.title": "Discard：放弃 {{count}} 个文件的更改",
  "cli.discard.consequence": "把已跟踪文件恢复为 HEAD 版本，并删除未跟踪/新增文件；此操作不可撤销。",
  "cli.discard.summary": "放弃文件更改并恢复为 HEAD",
  "cli.discard.flagWorktree": "同时改写工作区文件为 HEAD 内容",
  "sim.stage.noFiles": "没有选择要暂存的文件。",
  "sim.stage.nothing": "这些文件当前没有可暂存的改动。",
  "sim.stage.ready": "预计暂存 {{count}} 个文件的改动。",
  "sim.unstage.noFiles": "没有选择要取消暂存的文件。",
  "sim.unstage.ready": "预计取消暂存 {{count}} 个文件。",
  "sim.discard.noFiles": "没有选择要放弃更改的文件。",
  "sim.discard.notDirty": "文件 `{{file}}` 当前没有未提交改动，无需放弃。",
  "sim.discard.warning": "警告：将永久放弃 {{count}} 个文件的更改（不可撤销）。",
  "exec.log.stage": "暂存文件",
  "exec.log.unstage": "取消暂存文件",
  "exec.log.discard": "放弃文件更改",

  // GitHub
  "github.loading": "正在检查 gh…",
  "github.filter.open": "打开",
  "github.filter.closed": "已关闭",
  "github.filter.merged": "已合并",
  "github.filter.all": "全部",
  "github.listEmpty": "这个状态过滤下没有 PR。",
  "github.listLoading": "正在加载 PR…",
  "github.notGithubRepo": "当前仓库不是 GitHub 仓库（没有 GitHub 远端）。",
  "github.openSettings": "去设置 GitHub",
  "github.draft": "Draft",
  "github.createPr": "创建 PR",
  "github.statusPr": "PR #{{number}}",
  "editor.workspaceTab": "工作区",
  "github.prNumber": "PR #{{number}}",
  "github.openOnGithub": "在 GitHub 打开",
  "github.tab.conversation": "讨论",
  "github.tab.files": "文件",
  "github.tab.commits": "提交",
  "github.tabsAria": "PR 子视图",
  "github.state.open": "Open",
  "github.state.closed": "Closed",
  "github.state.merged": "Merged",
  "github.noConversation": "还没有描述或评论。",
  "github.checks.title": "检查",
  "github.checks.open": "查看详情",
  "github.fileNoDiff": "这个文件没有可显示的 diff（可能是二进制或仅重命名）。",
  "github.createTitle": "创建 Pull Request",
  "github.createBase": "合并到（base）",
  "github.createHead": "来源分支（head）",
  "github.createTitleLabel": "标题",
  "github.createBody": "正文",
  "github.createDraft": "保存为 Draft",
  "github.createSubmit": "创建 PR",
  "github.createLoading": "正在准备 PR 内容…",
  "github.needPush": "当前分支还没推到远端，先 push 再创建 PR。",
  "github.review.comment": "评论",
  "github.review.approve": "批准",
  "github.review.requestChanges": "请求修改",
  "github.review.bodyLabel": "总结（可选）",
  "github.review.placeholder": "写点审阅意见…",
  "github.review.submit": "提交审阅",
  "github.thread.reply": "回复",
  "github.thread.resolve": "标记已解决",
  "github.thread.unresolve": "重新打开",
  "github.thread.replyAria": "回复此线程",
  "github.comment.addRight": "评论新文件第 {{line}} 行",
  "github.comment.addLeft": "评论旧文件第 {{line}} 行",
  "github.comment.submit": "发表评论",
  "github.comment.submitAria": "行内评论",
  "github.comment.placeholder": "写下评论…",
  "github.outdatedThreads": "过时的评论",
  "github.filesResize": "拖动调整 PR 文件列表宽度，双击恢复默认",
  "github.merge.method.merge": "Merge 提交",
  "github.merge.method.squash": "Squash",
  "github.merge.method.rebase": "Rebase",
  "github.merge.deleteBranch": "合并后删除远端分支（本地分支与 worktree 保留）",
  "github.merge.submit": "合并 PR",
  "github.merge.confirmTitle": "确认合并 #{{number}}？",
  "github.merge.confirmBody": "{{method}} 合并 {{branch}}。合并后无法撤销。",
  "github.merge.confirmSubmit": "确认合并",
  "github.merge.blockedReason": "当前不可合并（{{status}}）。",
  "github.merge.merged": "这个 PR 已合并。",
  "github.close.submit": "关闭 PR",
  "github.close.confirmTitle": "确认关闭 #{{number}}？",
  "github.close.confirmBody": "关闭后仍可在 GitHub 上重新打开。",
  "github.close.confirmSubmit": "确认关闭",
  "github.close.deleteBranch": "关闭后删除远端分支（本地分支与 worktree 保留）",
  "github.reopen": "重新打开",
  "github.ready": "标记为可审阅",
  "gh.log.authLogin": "登录 GitHub 账号",
  "gh.log.authLogout": "登出 GitHub 账号",
  "gh.log.authSwitch": "切换 GitHub 账号",
  "gh.log.prCreate": "创建 PR",
  "gh.log.prComment": "评论 PR",
  "gh.log.prResolveThread": "标记评论线程已解决",
  "gh.log.prReview": "提交 PR 审阅",
  "gh.log.prMerge": "合并 PR",
  "gh.log.prClose": "关闭 PR",
  "gh.log.prReopen": "重新打开 PR",
  "gh.log.prReady": "标记 PR 可审阅",
  "github.versionLabel": "gh 版本",
  "github.installTitle": "未安装 gh",
  "github.installGuide":
    "JustGit 通过 GitHub CLI（gh）访问 PR。请先安装并登录，然后点刷新：brew install gh && gh auth login",
  "github.tooOld": "gh 版本过低，需要 {{required}} 或更高版本，请运行 brew upgrade gh 后点刷新。",
  "github.copy": "复制",
  "github.copied": "已复制",
  "github.refresh": "刷新",
  "github.notLoggedIn": "还没有登录任何 GitHub 账号。",
  "github.login": "登录 GitHub 账号",
  "github.loginToHost": "登录 {{host}}",
  "github.retry": "重试",
  "github.plainTextWarning": "token 以明文存于 gh 配置文件（hosts.yml），建议改用系统钥匙串。",
  "github.loggingIn": "等待浏览器完成登录…",
  "github.cancel": "取消",
  "github.logout": "登出",
  "github.logoutConfirmTitle": "登出 {{login}}？",
  "github.logoutConfirmBody":
    "只会删除本机 gh 保存的凭据，不会在 GitHub 上吊销该 token。",
  "github.switchAccount": "切换",
  "github.active": "活跃",
  "github.source.keyring": "系统钥匙串",
  "github.source.plainText": "明文文件",
  "github.source.environment": "环境变量",
  "github.source.unknown": "未知来源",
  "github.missingScope":
    "缺少 repo scope，无法访问 PR；运行 gh auth refresh -h {{host}} -s repo 重新授权后点刷新。",
  "github.loginCodeHint":
    "在浏览器里输入一次性码完成登录（已尝试为你打开 github.com/login/device）：",
  "github.loginFallback": "如果浏览器没有打开，请在终端运行 gh auth login 后点刷新。",
  "github.scopesLabel": "scopes",
  "github.confirm": "确认",
  "errors.gh_not_installed": "未安装或找不到 gh（GitHub CLI）。",
  "errors.gh_too_old": "gh 版本过低，需要 {{required}} 或更高版本。",
  "errors.gh_not_authenticated": "还没有登录 GitHub 账号，请先在设置 → GitHub 登录。",
  "errors.gh_not_github_repo": "当前仓库没有 GitHub 远端。",
  "errors.gh_command_failed": "gh 命令执行失败",
  "errors.gh_timeout": "gh 命令超时。",
  "errors.gh_cancelled": "已取消。",
  "errors.gh_parse_failed": "无法解析 gh 的输出。",
  "errors.gh_invalid_url": "链接无效（只允许 http/https）。",
  "errors.gh_no_pr": "当前分支没有 Pull Request。",

} satisfies Dict;

const enUS = {
  // Shared
  "common.cancel": "Cancel",
  "common.close": "Close",
  "common.save": "Save",
  "common.applyNow": "Apply now",
  "common.addToPlan": "Add to plan",
  "common.addToQueue": "Add to plan queue",
  "common.moveUp": "Move step {{index}} up",
  "common.moveDown": "Move step {{index}} down",
  "common.deleteStep": "Delete step {{index}}",

  // Project switcher & global settings
  "project.switcher": "Switch project",
  "project.none": "Project",
  "project.currentTitle": "Current project: {{name}}. Click to switch",
  "project.recent": "Recent projects",
  "project.noRecents": "No recent projects yet",
  "project.openOther": "Open another project…",
  "project.allProjects": "All projects…",
  "settings.title": "Settings",
  "settings.close": "Close settings",
  "settings.group.global": "Global",
  "settings.group.project": "Current project · {{name}}",
  "settings.tab.appearance": "Appearance",
  "settings.tab.diff": "Diff & preview",
  "settings.tab.git": "Git behavior",
  "settings.tab.logs": "Command log",
  "settings.tab.about": "About",
  "settings.tab.github": "GitHub",
  "settings.tab.worktree": "Worktree",
  "settings.diff.view": "Default diff view",
  "settings.diff.view.inline": "Inline",
  "settings.diff.view.split": "Side by side",
  "settings.diff.scope": "Default diff scope",
  "settings.diff.scope.diff": "Diff only",
  "settings.diff.scope.full": "Whole file",
  "settings.git.fetchPrune": "Fetch with --prune by default",
  "settings.git.fetchPruneHint":
    "Pre-check pruning deleted remote branches when fetching.",
  "settings.git.pushSetUpstream": "Push sets upstream by default",
  "settings.git.pushSetUpstreamHint":
    "Set the upstream branch to the remote when pushing.",
  "settings.git.stashIncludeUntracked":
    "Stash panel includes untracked files by default",
  "settings.git.stashIncludeUntrackedHint":
    "Pre-check including untracked files in the stash panel.",
  "settings.logs.limit": "History load limit",
  "settings.logs.limitHint":
    "How many command log entries to load at a time (a query cap only; the log file is never trimmed).",
  "settings.logs.openOnApply":
    "Auto-expand the log drawer after a completed execution",
  "settings.logs.openOnApplyHint":
    "Expand the bottom log drawer when an Apply, immediate run or conflict continuation completes.",
  "settings.worktree.saved": "Saved",
  "settings.about.gitVersion": "Git version",
  "settings.about.settingsPath": "Settings file",
  "settings.about.appVersion": "JustGit version",
  "settings.about.reset": "Restore defaults",
  "settings.about.resetConfirm": "Restore",
  "settings.about.resetDone": "Defaults restored",
  "settings.about.update": "Software update",
  "settings.about.updateIdle": "Not checked yet.",
  "settings.about.updateChecking": "Checking for updates…",
  "settings.about.updateUpToDate": "You are on the latest version.",
  "settings.about.updateAvailable": "Version v{{version}} is available (current v{{current}}).",
  "settings.about.updateDownloadingUnknown": "Downloading update…",
  "settings.about.updateDownloading": "Downloading update… {{percent}}%",
  "settings.about.updateDownloaded": "Update downloaded; restart the app to apply it.",
  "settings.about.updateFailed": "Update failed: {{detail}}",
  "settings.about.updateCheck": "Check for updates",
  "settings.about.updateInstall": "Download and install",
  "settings.about.updateRelaunch": "Restart app",
  "global.theme": "Theme",
  "global.theme.system": "System",
  "global.theme.light": "Light",
  "global.theme.dark": "Dark",
  "global.language": "Language",

  // Project Hub
  "hub.title": "Choose your Git project",
  "hub.subtitle":
    "No need to memorize Git commands. Open a local repository to explore branches, worktrees, and merge strategies through a colored topology graph with plain-language guidance—preview first, then Apply.",
  "hub.openFolder": "Open local repository folder",
  "hub.pathPlaceholder": "Or paste a local path, e.g. /Users/mac/JustGit",
  "hub.enter": "Open",
  "hub.recentTitle": "Recent projects ({{count}})",
  "hub.empty":
    'No projects opened yet. Click "Open local repository folder" above to get started.',
  "hub.removeRecent": "Remove from recent list",
  "hub.removeAria": "Remove {{name}}",
  "hub.pickerError":
    "Unable to open the system folder picker (make sure the desktop app is running via pnpm tauri dev): {{detail}}",

  // Top action bar
  "top.newBranch": "New branch",
  "top.mergeBranch": "Merge branch",
  "top.newWorktree": "New Worktree",
  "top.refresh": "Refresh",
  "top.refreshTitle": "Refresh repository status",
  "top.settings": "Settings",
  "top.planCount": "Plan ({{count}})",
  "status.checkingGit": "Checking Git…",

  // Sidebar
  "sidebar.worktrees": "Worktrees",
  "sidebar.branches": "Local branches",
  "sidebar.remoteStash": "Remotes / Stash",
  "sidebar.prs": "Pull requests",
  "sidebar.mainTag": "main",
  "sidebar.searchPlaceholder": "Search worktrees or branches…",
  "sidebar.searchAria": "Search worktrees and local branches",
  "sidebar.clearSearch": "Clear search",
  "sidebar.noWorktreeMatch": "No matching worktrees",
  "sidebar.noBranchMatch": "No matching branches",
  "sidebar.dirtyTitle": "{{count}} uncommitted change(s)",
  "sidebar.switch": "Switch",
  "sidebar.switchTitle":
    "Switch branch (rewrites files in the current worktree directory)",
  "sidebar.deleteBranch": "Add branch deletion to plan",
  "sidebar.deleteBranchAria": "Delete branch {{branch}}",
  "sidebar.removeWorktree": "Add worktree removal to plan",
  "sidebar.removeWorktreeAria": "Remove worktree {{branch}}",
  "sidebar.m3Placeholder":
    "Remote branches and Stash will arrive in M3; reserved structure for now.",
  "sidebar.m3Hint": "remote sync · stash (coming in M3)",
  "sidebar.remoteSelect": "Remote",
  "sidebar.fetch": "Fetch",
  "sidebar.fetchTitle": "Fetch remote updates (does not touch local branches)",
  "sidebar.pull": "Pull",
  "sidebar.pullTitle": "Fetch and merge remote updates into the current branch",
  "sidebar.push": "Push",
  "sidebar.pushTitle": "Push the current branch to the remote",
  "sidebar.prune": "Prune deleted remote branches",
  "sidebar.noRemote": "No remote configured",
  "sidebar.remoteBranches": "Remote branches",
  "sidebar.stashes": "Stash",
  "sidebar.stashMessagePlaceholder": "Stash message (optional)",
  "sidebar.stashIncludeUntracked": "Include untracked files",
  "sidebar.stashPush": "Stash changes",
  "sidebar.stashEmpty": "No stashes",
  "sidebar.stashApply": "Apply",
  "sidebar.stashPop": "Pop",
  "sidebar.stashDrop": "Drop",
  "sidebar.stashApplyAria": "Apply stash #{{index}}",
  "sidebar.stashPopAria": "Pop stash #{{index}}",
  "sidebar.stashDropAria": "Drop stash #{{index}}",
  "sidebar.noRemoteBranches": "No remote branches",
  "sidebar.detached": "(detached)",
  "sidebar.focusTitle":
    "Click to focus commits on this branch (read-only, does not switch branches)",
  "sidebar.focusActiveTitle":
    "Focused: {{branch}} (click again to clear)",
  "sidebar.switchConfirmTitle": "Switch branch?",
  "sidebar.switchConfirmBody":
    "This will switch the current worktree ({{worktree}}) from {{current}} to {{branch}} and rewrite files in that directory. If an agent or editor is using this directory, its context may be affected.",
  "sidebar.switchConfirmAction": "Switch now",
  "sidebar.collapseSection": "Collapse {{name}}",
  "sidebar.expandSection": "Expand {{name}}",
  "sidebar.collapse": "Collapse left sidebar",
  "sidebar.expand": "Show left sidebar",
  "sidebar.resize": "Drag to resize the left sidebar. Double-click to reset",

  // Context menus
  "menu.copyPath": "Copy path",
  "menu.copyBranchName": "Copy branch name",
  "menu.copyCommitHash": "Copy commit hash",
  "menu.copyCommitMessage": "Copy commit message",
  "menu.copyFilePath": "Copy file path",
  "menu.copyStashMessage": "Copy stash message",
  "menu.copyRemoteBranchName": "Copy remote branch name",
  "menu.copyHash": "Copy hash",
  "menu.worktree.switch": "Switch view to this worktree",
  "menu.worktree.mergeInto": "Merge branch into {{branch}}…",
  "menu.worktree.remove": "Remove this worktree (add to plan)",
  "menu.branch.focus": "Focus commits of this branch",
  "menu.branch.unfocus": "Clear focus",
  "menu.branch.switch": "Switch to this branch…",
  "menu.branch.mergeInto": "Merge this branch into {{target}}…",
  "menu.branch.mergeOthersInto": "Merge another branch into {{target}}…",
  "menu.branch.newWorktree": "New worktree using this branch…",
  "menu.branch.newFrom": "New branch from this branch…",
  "menu.branch.delete": "Delete branch (add to plan)",
  "menu.commit.view": "View changed files",
  "menu.commit.collapse": "Collapse changed files",
  "menu.commit.newBranch": "New branch from this commit…",
  "menu.file.viewDiff": "View diff",
  "menu.file.select": "Select this file to commit",
  "menu.file.unselect": "Unselect this file",
  "menu.stash.apply": "Apply stash #{{index}}",
  "menu.stash.pop": "Pop stash #{{index}}",
  "menu.stash.drop": "Drop stash #{{index}}",
  "menu.remoteBranch.createLocal": "Create local branch from this…",

  // Graph
  "graph.title": "Graph",
  "graph.previewBadge": "+{{count}} preview node(s)",
  "graph.before": "Current only (before)",
  "graph.after": "Overlay preview (after)",
  "graph.empty": "No commits in this repository yet.",
  "graph.wip": "// WIP",
  "graph.wipSummary": "{{count}} file(s) modified",
  "graph.previewAuthor": "Plan preview",
  "graph.previewDate": "Created after Apply",
  "graph.previewRef": "Preview → {{branch}}",
  "graph.focusChip": "Focus: {{branch}}",
  "graph.clearFocus": "Clear focus",

  // Inline details
  "inline.externalStaged": "Externally staged",
  "inline.wipHint":
    "Virtual selection never touches .git/index until Apply commits it.",
  "inline.clean": "Working tree is clean; no uncommitted changes.",
  "inline.commitPlaceholder": "Enter commit message...",
  "inline.selectFileAria": "Select {{path}}",
  "inline.noDiff": "No diff content to display.",
  "inline.hash": "Hash",
  "inline.author": "Author",
  "inline.time": "Time",
  "inline.parents": "Parents",
  "inline.filesHeader": "Changed files ({{count}})",
  "inline.noCommitFiles": "This commit has no file changes.",
  "inline.unknownCommit": "Unknown commit",
  "inline.loadingCommit": "Loading commit details…",

  // Diff viewer
  "diff.title": "Diff viewer",
  "diff.selectFile": "Select a file on the left to view its diff",
  "diff.scopeDiff": "Diff only",
  "diff.scopeDiffTitle": "Show only code around changed lines",
  "diff.scopeFull": "Whole file",
  "diff.scopeFullTitle": "Show the entire file with changed lines highlighted",
  "diff.overviewTitle": "Overview: click or drag to jump; green=add red=delete yellow=change",
  "diff.previewToggle": "Preview",
  "diff.previewToggleTitle": "Open/close file preview",
  "diff.prevHunk": "Previous change",
  "diff.nextHunk": "Next change",
  "diff.hunkPosition": "Change {{index}} of {{total}}",
  "preview.title": "File preview",
  "preview.close": "Close preview",
  "preview.resize": "Drag to resize the file preview. Double-click to reset",
  "preview.loading": "Loading file preview…",
  "preview.empty": "This file is empty.",
  "preview.binary": "Binary files cannot be previewed.",
  "preview.missing": "This file does not exist at the selected revision (it may have been deleted).",
  "preview.unsupported": "No text preview is available for this file.",
  "preview.zoomIn": "Zoom in preview",
  "preview.zoomOut": "Zoom out preview",
  "preview.zoomReset": "Reset zoom",
  "preview.source": "Source",
  "diff.inline": "Inline",
  "diff.sideBySide": "Side by Side",
  "diff.loading": "Loading diff…",
  "diff.empty": "No textual diff for this file.",
  "diff.binary": "Binary files cannot be shown as text diff.",
  "diff.noNewline": "\\ No newline at end of file",

  // Plan sidebar
  "plan.title": "Plan queue",
  "plan.subtitle": "Combine operations, preview, then Apply",
  "plan.empty":
    "Plan queue is empty. Add commits, branches, or merges from WIP, the sidebar, or the merge wizard—preview first, then Apply.",
  "plan.clear": "Clear plan",
  "plan.applyPlan": "Apply Plan ({{count}})",
  "plan.badge.ready": "Expected OK",
  "plan.badge.warning": "Risky",
  "plan.badge.conflictPredicted": "Conflict expected",
  "plan.badge.blockedByPrevious": "Waiting on previous",
  "plan.badge.invalid": "Not executable",
  "plan.predictedConflicts": "Predicted conflict files: {{files}}",
  "plan.collapse": "Collapse plan sidebar",
  "plan.expand": "Expand plan sidebar",
  "plan.resize": "Drag to resize the plan sidebar. Double-click to reset",

  // CLI log drawer
  "cli.noCommand": "No pending or recent Git commands",
  "cli.expand": "Expand log",
  "cli.collapse": "Collapse log",
  "cli.upcomingTab": "Upcoming commands ({{count}})",
  "cli.historyTab": "Command learning log ({{count}})",
  "cli.searchPlaceholder": "Search command history...",
  "cli.upcomingEmpty":
    "Add operations to the plan queue to see the real git commands and flag explanations here.",
  "cli.historyEmpty": "No matching command history.",

  // Conflict resolver
  "conflict.title": "3-way Conflict Resolution",
  "conflict.progress":
    "Step {{current}} / {{total}} · {{count}} conflicted file(s) remaining",
  "conflict.abortStep": "Abort current step",
  "conflict.rollbackPlan": "Roll back whole plan",
  "conflict.continue": "Continue execution",
  "conflict.fileList": "Conflicted files",
  "conflict.resizeFiles":
    "Drag to resize the conflicted-file list. Double-click to reset",
  "conflict.resizeBase":
    "Drag to resize the Base column. Double-click to reset",
  "conflict.resizeCurrent":
    "Drag to resize the Current column. Double-click to reset",
  "conflict.allResolved":
    "All conflicts resolved! Click Continue at the top right to finish the remaining plan.",
  "conflict.base": "Base (common ancestor)",
  "conflict.baseMissing": "(file does not exist at this stage)",
  "conflict.current": "Current (target branch)",
  "conflict.currentMissing": "(deleted or missing in the current branch)",
  "conflict.incoming": "Incoming (changes to merge)",
  "conflict.incomingMissing": "(deleted or missing in the source branch)",
  "conflict.acceptCurrent": "Accept Current",
  "conflict.acceptIncoming": "Accept Incoming",
  "conflict.result": "Result (final merged content — editable)",
  "conflict.acceptBoth": "Accept Both",
  "conflict.deleteResolved": "Delete file and mark resolved",
  "conflict.markResolved": "Mark as Resolved",
  "conflict.rollbackTitle": "Roll back the entire Apply plan?",
  "conflict.rollbackBody":
    "This aborts the current conflict and safely undoes completed steps in reverse order (committed local files are kept in the working tree via reset --mixed so no code is lost).",
  "conflict.confirmRollback": "Confirm rollback",

  // Guided modals
  "modal.close": "Close",
  "modal.merge.title": "Merge branch (strategy comparison)",
  "modal.merge.source": "Source branch",
  "modal.merge.target": "Target branch",
  "modal.merge.targetNotCheckedOut":
    "Target branch `{{branch}}` is not checked out in any worktree; a real conflict would have no worktree to resolve in.",
  "modal.merge.prependSwitch": "Prepend branch switch step",
  "modal.merge.card.ff.title": "Fast-Forward",
  "modal.merge.card.ff.flag": "--ff-only",
  "modal.merge.card.ff.scenario":
    "The target has no new commits and can move forward linearly; blocked if diverged.",
  "modal.merge.card.ff.graph":
    "No merge node; only moves the branch pointer and keeps history linear.",
  "modal.merge.card.ff.rev":
    "Cleanest and safest; commits stay on the source branch and reflog can restore the pointer.",
  "modal.merge.card.noff.title": "No-FF (preserve merge commit)",
  "modal.merge.card.noff.flag": "--no-ff",
  "modal.merge.card.noff.scenario":
    "Merge a feature branch into main while preserving its development history.",
  "modal.merge.card.noff.graph":
    "Creates a two-parent merge commit; the graph forks then joins.",
  "modal.merge.card.noff.rev":
    "Safe; the merge commit can be reset back to its first parent.",
  "modal.merge.card.squash.title": "Squash (single commit)",
  "modal.merge.card.squash.flag": "--squash",
  "modal.merge.card.squash.scenario":
    "Squash many small commits (e.g. AI agent iterations) into one clean commit.",
  "modal.merge.card.squash.graph":
    "Adds one single-parent commit; intermediate source commits stay out of history.",
  "modal.merge.card.squash.rev":
    "Source commits are untouched, but the squashed history cannot be reverted individually.",
  "modal.merge.label.scenario": "Scenario: ",
  "modal.merge.label.graph": "Graph impact: ",
  "modal.merge.label.rev": "Reversibility: ",
  "modal.merge.squashLabel": "Squash commit message (required)",
  "modal.merge.squashPlaceholder":
    "Enter the single commit message for the squash merge...",
  "modal.branch.title": "Create branch",
  "modal.branch.namePlaceholder": "e.g. feat/login",
  "modal.branch.startPlaceholder": "Start point, e.g. main",
  "modal.branch.hint":
    "Creates a new branch at the start point without switching the current branch.",
  "modal.worktree.title": "Add worktree (parallel workspace)",
  "modal.worktree.desc":
    "Create an isolated working directory for parallel development or AI agents without interfering with the current one.",
  "modal.worktree.pathPlaceholder": "Worktree directory path",
  "modal.worktree.branchPlaceholder": "Branch name, e.g. feat/agent-1",
  "modal.worktree.createBranch": "Create this branch as well (git worktree add -b)",

  // VSCode-style workbench additions
  "changes.title": "Changes ({{count}})",
  "changes.messagePlaceholder": "Message (⌘Enter to commit on \"{{branch}}\")",
  "changes.commit": "Commit to {{branch}}",
  "changes.clean": "Working tree clean.",
  "changes.selected": "{{selected}} of {{total}} selected",
  "changes.stagedTitle": "Staged Changes",
  "changes.unstagedTitle": "Unstaged Changes",
  "editor.tabsAria": "Open files",
  "editor.closeTab": "Close {{name}}",
  "editor.welcome": "Select a file on the left to view changes",
  "status.branch": "branch",
  "status.worktree": "worktree",

  // Project settings modal
  "projectSettings.title": "Project settings",
  "projectSettings.worktreeRoot": "Default worktree directory",
  "projectSettings.worktreeRootHint":
    'Relative to the repo root; "/" in branch names becomes "-". Example path: {{example}}',
  "projectSettings.excludeHint":
    "In-repo worktree parent directories are automatically added to .git/info/exclude so git status stays clean.",
  "projectSettings.invalidRoot":
    "Enter a relative path inside the repository (no absolute paths or ..).",

  // App shell
  "app.errorClose": "Close",
  "app.recoveryBanner":
    "Detected an interrupted or failed plan session (state: {{state}}{{error}}). Roll it back safely before continuing.",
  "app.rollbackSafe": "Roll back plan safely",
  "app.toast.planCompleted": "Completed {{count}} operation(s)",
  "app.toast.completed": "Operation completed",
  "app.toast.conflictResolved": "Conflicts resolved; plan completed",
  "app.toast.rolledBack": "Plan rolled back safely",
  "app.state.idle": "Idle",
  "app.state.executing": "Executing",
  "app.state.completed": "Completed",
  "app.state.aborted": "Aborted",
  "app.state.conflictPaused": "Conflict paused",
  "app.state.failed": "Failed",
  "app.state.recovery": "Recovery needed",

  // Backend errors
  "errors.git_spawn_failed": "Failed to run the git command",
  "errors.git_command_failed": "Git command failed ({{code}})",
  "errors.git_version_too_low":
    "Git version {{found}} is too old. JustGit requires Git >= 2.38.0 for workspace-free merge preflight. Please upgrade Git.",
  "errors.git_version_parse_failed": "Could not parse the git version output",
  "errors.git_parse_error": "Invalid repository path or state",
  "errors.fingerprint_mismatch":
    "The repository changed after the preview (for example, another tool or AI agent committed new code). Execution was blocked and the preview was refreshed.",
  "errors.pending_recovery_session":
    "There is an unfinished execution or recovery session. Continue, abort, or roll it back before starting a new plan.",
  "errors.no_active_session": "There is no paused execution plan.",
  "errors.invalid_session_state":
    "The current session state does not allow this action (it must be ConflictPaused).",
  "errors.unresolved_conflicts":
    "{{count}} conflicted file(s) are still unresolved. Resolve them and mark them as Resolved first.",
  "errors.merge_target_not_checked_out":
    "The target branch `{{branch}}` is not checked out in any worktree, so Merge cannot run.",
  "errors.cherry_pick_target_not_checked_out":
    "The target branch `{{branch}}` is not checked out in any worktree, so Cherry-pick cannot run.",
  "errors.worktree_not_clean":
    "The target worktree `{{path}}` has {{count}} uncommitted change(s); commit them before cherry-picking.",
  "errors.operation_in_progress":
    "The worktree `{{path}}` has an unfinished Git operation (merge, cherry-pick, etc.); finish or abort it first.",
  "errors.invalid_commit": "Invalid commit id: `{{hash}}`.",
  "errors.io_error": "File I/O failed",
  "errors.folder_picker_failed": "Failed to open the folder picker",
  "errors.settings_root_empty": "The worktree root directory cannot be empty.",
  "errors.settings_root_absolute":
    "The worktree root must be a relative path inside the repository.",
  "errors.settings_root_parent":
    "The worktree root cannot contain `..` or be an absolute path.",
  "errors.settings_root_invalid": "The worktree root directory is invalid.",
  "errors.settings_theme_invalid":
    "Invalid theme setting (expected system, light, or dark).",
  "errors.settings_locale_invalid":
    "Invalid locale setting (expected zh-CN or en-US).",
  "errors.settings_diff_view_invalid":
    "Invalid default diff view (only inline / split are supported).",
  "errors.settings_diff_scope_invalid":
    "Invalid default diff scope (only diff / full are supported).",
  "errors.settings_log_limit_invalid":
    "The log history limit must be between 10 and 1000.",
  "errors.settings_serialize_failed": "Failed to serialize settings",

  // Backend CLI explanations
  "cli.commit.title": "Commit {{count}} file(s)",
  "cli.commit.consequence":
    "Package the selected file changes into a new commit on the current branch without affecting other branches or remotes.",
  "cli.commit.addSummary": "Stage the selected files into the index",
  "cli.commit.addFlagSep":
    "Separate options from file paths so filenames are never treated as flags",
  "cli.commit.commitSummary": "Create a new commit record",
  "cli.commit.flagM": "Specify the commit message directly",
  "cli.branchCreate.title": "Create branch `{{name}}`",
  "cli.branchCreate.consequence":
    "Create a new branch `{{name}}` at `{{startPoint}}` without switching the current worktree.",
  "cli.branchCreate.summary": "Create a new branch pointer",
  "cli.branchSwitch.title": "Switch to branch `{{branch}}`",
  "cli.branchSwitch.consequence":
    "Switch the current worktree to branch `{{branch}}` (requires a clean working tree).",
  "cli.branchSwitch.summary":
    "Safely switch the branch checked out in the current worktree",
  "cli.branchDelete.title": "Delete branch `{{branch}}`",
  "cli.branchDelete.consequenceForce":
    "Force-delete branch `{{branch}}` even if it has unmerged commits (recoverable via reflog).",
  "cli.branchDelete.consequenceSafe":
    "Safely delete the merged branch `{{branch}}` (Git refuses if it still has unmerged commits).",
  "cli.branchDelete.summary": "Delete the local branch reference",
  "cli.branchDelete.flagForce":
    "Force deletion regardless of merge status",
  "cli.branchDelete.flagSafe": "Only allow deletion when fully merged",
  "cli.merge.ff.title": "Merge (Fast-Forward): `{{source}}` → `{{target}}`",
  "cli.merge.ff.consequence":
    "Fast-forward `{{target}}` directly to `{{source}}` without a merge commit; refuses if the branches have diverged.",
  "cli.merge.ff.summary":
    "Allow fast-forward merges only, keeping history linear",
  "cli.merge.ff.flag":
    "Abort the merge if fast-forward is not possible; never creates a merge commit",
  "cli.merge.noff.title": "Merge (No-FF): `{{source}}` → `{{target}}`",
  "cli.merge.noff.consequence":
    "Always create a two-parent merge commit on `{{target}}`, preserving the development history of `{{source}}`.",
  "cli.merge.noff.summary":
    "Force a merge commit to preserve branch history",
  "cli.merge.noff.flag":
    "Disable fast-forward and always create a two-parent merge commit",
  "cli.merge.squash.title": "Merge (Squash): `{{source}}` → `{{target}}`",
  "cli.merge.squash.consequence":
    "Squash the commits on `{{source}}` into one clean commit on `{{target}}`.",
  "cli.merge.squash.mergeSummary":
    "Squash all source branch changes into the index",
  "cli.merge.squash.flag":
    "Squash all source commits without keeping a merge parent",
  "cli.merge.squash.commitSummary":
    "Create one new commit from the squashed changes",
  "cli.worktreeAdd.title": "Add worktree (branch `{{branch}}`)",
  "cli.worktreeAdd.consequence":
    "Check out branch `{{branch}}` in the separate directory `{{path}}` so another editor or AI agent can work in parallel without interference.",
  "cli.worktreeAdd.summary": "Create a separate linked worktree directory",
  "cli.worktreeAdd.flagNewBranch":
    "Create a new local branch while adding the worktree",
  "cli.worktreeRemove.title": "Remove worktree `{{path}}`",
  "cli.worktreeRemove.consequence":
    "Delete the worktree directory `{{path}}` from disk (the branch itself is kept, but uncommitted files will be lost permanently).",
  "cli.worktreeRemove.summary":
    "Remove the no-longer-needed worktree directory",
  "cli.worktreeRemove.flagForce":
    "Force-remove the worktree directory even with uncommitted changes (irreversible!)",

  // Backend simulation messages
  "sim.blockedPrevious":
    "A previous step is predicted to conflict or fail; resolve it during Apply before continuing.",
  "sim.commit.noFiles": "No files selected to commit.",
  "sim.commit.noMessage": "Enter a commit message.",
  "sim.worktree.missing": "The target worktree does not exist.",
  "sim.commit.detached":
    "Detached HEAD is not supported for direct commits yet.",
  "sim.commit.created": "Expected to create a new commit ({{count}} file(s))",
  "sim.branch.nameEmpty": "Branch name cannot be empty.",
  "sim.branch.exists": "Branch `{{name}}` already exists.",
  "sim.branch.startInvalid":
    "Start point `{{startPoint}}` does not exist or is invalid.",
  "sim.branch.created": "Will create branch `{{name}}` from `{{startPoint}}`",
  "sim.branch.missing": "Branch `{{branch}}` does not exist.",
  "sim.branch.checkedOutElsewhere":
    "Branch `{{branch}}` is already checked out in another worktree ({{path}}).",
  "sim.branchSwitch.dirty":
    "The current worktree has {{count}} uncommitted change(s); queue a Commit before switching branches.",
  "sim.branchSwitch.ready": "Will switch the worktree to branch `{{branch}}`",
  "sim.branchDelete.checkedOut":
    "Branch `{{branch}}` is currently checked out in a worktree and cannot be deleted.",
  "sim.branchDelete.unmerged":
    "Branch `{{branch}}` has unmerged commits; safe delete would be blocked by Git (choose force delete instead).",
  "sim.branchDelete.warning":
    "Warning: branch `{{branch}}` has unmerged commits and will be force-deleted (recoverable via reflog).",
  "sim.branchDelete.ready": "Will safely delete merged branch `{{branch}}`",
  "sim.merge.sourceMissing": "Source branch `{{sourceBranch}}` does not exist.",
  "sim.merge.targetMissing": "Target branch `{{targetBranch}}` does not exist.",
  "sim.merge.targetNotCheckedOut":
    "Target branch `{{targetBranch}}` is not checked out in any worktree. Queue a Branch Switch or Worktree Add first.",
  "sim.merge.targetDirty":
    "The worktree for target branch `{{targetBranch}}` has {{count}} uncommitted change(s); commit them before merging.",
  "sim.merge.ffDiverged":
    "`{{targetBranch}}` and `{{sourceBranch}}` have diverged; Fast-Forward (--ff-only) is not possible. Use No-FF or Squash instead.",
  "sim.merge.ffReady":
    "Fast-Forward merge: `{{targetBranch}}` will move directly to `{{sourceBranch}}`",
  "sim.merge.conflicts":
    "Preflight found merge conflicts in {{count}} file(s); Apply will pause and open the 3-way conflict resolver.",
  "sim.merge.clean":
    "Expected clean merge into `{{targetBranch}}` ({{count}} file change(s))",
  "sim.cherryPick.noCommits": "Select at least one commit to cherry-pick.",
  "sim.cherryPick.targetDirty":
    "The worktree for target branch `{{targetBranch}}` has {{count}} uncommitted change(s); commit them before cherry-picking.",
  "sim.cherryPick.commitInvalid": "Invalid commit id: `{{hash}}`.",
  "sim.cherryPick.commitMissing": "Commit `{{hash}}` does not exist.",
  "sim.cherryPick.mainlineRequired":
    "`{{hash}}` ({{subject}}) is a merge commit; choose a mainline parent.",
  "sim.cherryPick.mainlineInvalid":
    "Mainline parent `-m {{n}}` is out of range: the merge commit has only {{count}} parent(s).",
  "sim.cherryPick.noPrediction":
    "Git {{version}} is older than 2.40, so cherry-pick conflicts cannot be predicted; the step can still run from the plan queue.",
  "sim.cherryPick.gapWarning":
    "{{count}} commit(s) were skipped between the selected ones; a dependency may be missing.",
  "sim.cherryPick.conflicts":
    "Preflight predicts {{count}} conflicted file(s) when cherry-picking `{{hash}}` ({{subject}}); Apply will pause into the conflict resolver.",
  "sim.cherryPick.emptySkipped":
    "{{count}} commit(s) add nothing new and will be skipped as empty.",
  "sim.cherryPick.readyNoCommit":
    "Will stage the changes of {{count}} commit(s) onto `{{targetBranch}}` (--no-commit, no commit created)",
  "sim.cherryPick.ready":
    "Will cherry-pick {{count}} commit(s) onto `{{targetBranch}}` ({{files}} file change(s))",
  "sim.worktreeAdd.dirExists": "Directory `{{path}}` already exists.",
  "sim.worktreeAdd.branchExists": "Branch `{{branch}}` already exists.",
  "sim.worktreeAdd.branchCheckedOut":
    "Branch `{{branch}}` is already checked out by another worktree.",
  "sim.worktreeAdd.ready":
    "Will add worktree directory `{{path}}` and check out `{{branch}}`",
  "sim.worktreeRemove.missing": "The worktree to remove does not exist.",
  "sim.worktreeRemove.dirty":
    "This worktree has uncommitted changes; safe removal would be blocked (commit first or choose force removal).",
  "sim.worktreeRemove.ready":
    "Warning: worktree `{{path}}` will be permanently removed from disk (irreversible).",

  // Remote sync & stash
  "cli.fetch.title": "Fetch: get remote updates from `{{remote}}`",
  "cli.fetch.consequence": "Only updates remote-tracking refs; local branches and working tree stay untouched.",
  "cli.fetch.summary": "Download latest commits and branch refs from remote",
  "cli.fetch.flagPrune": "Also remove stale remote-tracking refs deleted on the remote",
  "cli.pull.title": "Pull: fetch and merge from `{{remote}}`",
  "cli.pull.consequence": "Merges new commits from `{{remote}}` into the current branch; conflicts pause into the conflict resolver.",
  "cli.pull.summary": "Fetch remote updates and merge into the current branch",
  "cli.pull.flagNoRebase": "Integrate remote commits with Merge instead of rewriting history",
  "cli.push.title": "Push: send `{{branch}}` to `{{remote}}`",
  "cli.push.consequence": "Uploads local commits on `{{branch}}` to remote `{{remote}}`.",
  "cli.push.summary": "Upload local commits to the remote",
  "cli.push.flagUpstream": "Set the upstream tracking branch for the current branch",
  "cli.stashPush.title": "Stash: save uncommitted changes",
  "cli.stashPush.consequence": "Saves working-tree changes onto the stash stack and leaves a clean working tree.",
  "cli.stashPush.summary": "Store current changes in a stash entry",
  "cli.stashPush.flagUntracked": "Also include untracked files",
  "cli.stashApply.title": "Stash Apply: restore stash #{{index}}",
  "cli.stashApply.consequence": "Applies `stash@{{{index}}}` to the working tree while keeping the stash entry.",
  "cli.stashApply.summary": "Apply stash changes and keep the entry",
  "cli.stashPop.title": "Stash Pop: restore and remove stash #{{index}}",
  "cli.stashPop.consequence": "Applies `stash@{{{index}}}` to the working tree and drops it on success.",
  "cli.stashPop.summary": "Apply and remove the stash entry",
  "cli.stashDrop.title": "Stash Drop: delete stash #{{index}}",
  "cli.stashDrop.consequence": "Permanently deletes `stash@{{{index}}}`; its changes are usually only recoverable via reflog.",
  "cli.stashDrop.summary": "Permanently delete a stash entry",
  "cli.cherryPick.title": "Cherry-pick {{count}} commit(s) onto `{{target}}`",
  "cli.cherryPick.consequence":
    "Replays the selected commits onto `{{target}}` in order; conflicts pause into the resolver, where you can continue, skip, or abort.",
  "cli.cherryPick.consequenceNoCommit":
    "Stages the changes of the selected commits onto `{{target}}` without creating commits (--no-commit).",
  "cli.cherryPick.summary": "Apply the selected commit changes",
  "cli.cherryPick.amendSummary": "Rewrite the last commit message",
  "cli.cherryPick.flagNoCommit": "Only stage the changes; do not create commits",
  "cli.cherryPick.flagAllowEmpty": "Keep commits that were originally empty (--allow-empty)",
  "cli.cherryPick.flagMainline": "Pick the mainline parent for a merge commit",
  "cli.cherryPick.flagAmend": "Rewrite the message of the commit just created",
  "sim.remote.unknown": "Remote `{{remote}}` does not exist; configure a remote first.",
  "sim.remote.fetch": "Will fetch updates from `{{remote}}` (prune={{prune}}).",
  "sim.remote.pull": "Will pull from `{{remote}}` and merge into the current branch.",
  "sim.remote.push": "Will push `{{branch}}` to `{{remote}}` (set upstream={{setUpstream}}).",
  "sim.push.branchMissing": "Local branch `{{branch}}` does not exist and cannot be pushed.",
  "sim.stash.push": "Will save {{count}} uncommitted file(s) to stash (include untracked={{includeUntracked}}).",
  "sim.stash.nothing": "There are no local changes to stash.",
  "sim.stash.missing": "Stash entry `stash@{{{index}}}` no longer exists (it may have changed).",
  "sim.stash.apply": "Will apply stash `stash@{{{index}}}` and keep the entry.",
  "sim.stash.pop": "Will apply and remove stash `stash@{{{index}}}`.",
  "sim.stash.drop": "Warning: stash `stash@{{{index}}}` will be permanently deleted.",

  // Backend execution log summaries & warnings
  "exec.log.fetch": "Fetch from remote",
  "exec.log.pull": "Pull remote updates",
  "exec.log.push": "Push to remote",
  "exec.log.stashPush": "Save stash",
  "exec.log.stashApply": "Apply stash",
  "exec.log.stashPop": "Pop stash",
  "exec.log.stashDrop": "Drop stash",
  "exec.log.squashCommit": "Complete Squash Merge commit",
  "exec.log.mergeContinue": "Continue Merge",
  "exec.log.rollbackCommit": "Roll back commit (keep working tree changes)",
  "exec.log.rollbackMerge": "Roll back merge commit",
  "exec.log.rollbackDeleteBranch": "Delete branch created by this plan",
  "exec.log.rollbackSwitch": "Switch back to the previous branch",
  "exec.log.rollbackWorktree": "Clean up the newly created clean worktree",
  "exec.log.abortMerge": "Abort Merge",
  "exec.log.resetSquash": "Reset Squash Merge",
  "exec.log.abortCherryPick": "Abort Cherry-pick",
  "exec.log.cherryPick": "Cherry-pick commits",
  "exec.log.cherryPickContinue": "Continue Cherry-pick",
  "exec.log.cherryPickQuit": "Finish Cherry-pick sequence",
  "exec.log.cherryPickSkip": "Skip empty pick and continue",
  "exec.log.cherryPickKeepEmpty": "Keep empty pick and continue",
  "exec.log.cherryPickAmend": "Rewrite the commit message after cherry-pick",
  "exec.log.resetCherryPick": "Reset --no-commit cherry-pick",
  "exec.log.rollbackCherryPick": "Roll back cherry-pick commit",
  "exec.log.stageFiles": "Stage selected files",
  "exec.log.commit": "Create commit (selected files only)",
  "exec.log.createBranch": "Create branch",
  "exec.log.switchBranch": "Switch branch",
  "exec.log.deleteBranch": "Delete branch",
  "exec.log.merge": "Merge branches",
  "exec.log.squashCommitChanges": "Commit Squash Merge changes",
  "exec.log.addWorktree": "Add worktree",
  "exec.log.removeWorktree": "Remove worktree",
  "exec.warning.worktreeDirty":
    "The newly created worktree `{{path}}` has uncommitted changes and was kept to avoid data loss.",
  "exec.error.abortConflict":
    "Failed to abort the active conflict; inspect the repository state manually.",
  "exec.error.rollback":
    "Rollback failed; inspect the repository state manually.",
  legacy: "{{text}}",
  // File actions (stage / unstage / stash / discard)
  "menu.file.stage": "Stage this file",
  "menu.file.unstage": "Unstage this file",
  "menu.file.stash": "Stash this file",
  "menu.file.discard": "Discard changes in this file…",
  "changes.discardTitle": "Discard changes?",
  "changes.discardBody":
    "All changes in `{{path}}` will be discarded: tracked files are restored to HEAD, and untracked/added files are deleted. This cannot be undone.",
  "changes.discardConfirm": "Discard changes",
  "cli.stage.title": "Stage: stage {{count}} file(s)",
  "cli.stage.consequence":
    "Writes the selected files' current changes into the index (.git/index) without creating a commit.",
  "cli.stage.summary": "Add file changes to the staging area",
  "cli.unstage.title": "Unstage: unstage {{count}} file(s)",
  "cli.unstage.consequence":
    "Removes the selected files from the staging area while keeping working tree changes.",
  "cli.unstage.summary": "Remove file changes from the staging area",
  "cli.discard.title": "Discard: discard changes in {{count}} file(s)",
  "cli.discard.consequence":
    "Restores tracked files to HEAD and deletes untracked/added files; this cannot be undone.",
  "cli.discard.summary": "Discard file changes and restore to HEAD",
  "cli.discard.flagWorktree": "Also overwrite the working tree file with HEAD content",
  "sim.stage.noFiles": "No files selected to stage.",
  "sim.stage.nothing": "The selected files have no changes to stage.",
  "sim.stage.ready": "Will stage changes in {{count}} file(s).",
  "sim.unstage.noFiles": "No files selected to unstage.",
  "sim.unstage.ready": "Will unstage {{count}} file(s).",
  "sim.discard.noFiles": "No files selected to discard.",
  "sim.discard.notDirty": "File `{{file}}` has no uncommitted changes to discard.",
  "sim.discard.warning":
    "Warning: changes in {{count}} file(s) will be permanently discarded (irreversible).",
  "exec.log.stage": "Stage files",
  "exec.log.unstage": "Unstage files",
  "exec.log.discard": "Discard file changes",

  // GitHub
  "github.loading": "Checking gh…",
  "github.filter.open": "Open",
  "github.filter.closed": "Closed",
  "github.filter.merged": "Merged",
  "github.filter.all": "All",
  "github.listEmpty": "No pull requests for this filter.",
  "github.listLoading": "Loading pull requests…",
  "github.notGithubRepo": "This repository is not a GitHub repository (no GitHub remote).",
  "github.openSettings": "Open GitHub settings",
  "github.draft": "Draft",
  "github.createPr": "Create PR",
  "github.statusPr": "PR #{{number}}",
  "editor.workspaceTab": "Workspace",
  "github.prNumber": "PR #{{number}}",
  "github.openOnGithub": "Open on GitHub",
  "github.tab.conversation": "Conversation",
  "github.tab.files": "Files",
  "github.tab.commits": "Commits",
  "github.tabsAria": "Pull request views",
  "github.state.open": "Open",
  "github.state.closed": "Closed",
  "github.state.merged": "Merged",
  "github.noConversation": "No description or comments yet.",
  "github.checks.title": "Checks",
  "github.checks.open": "View details",
  "github.fileNoDiff": "No diff to show for this file (binary or rename only).",
  "github.createTitle": "Create pull request",
  "github.createBase": "Base branch",
  "github.createHead": "Head branch",
  "github.createTitleLabel": "Title",
  "github.createBody": "Description",
  "github.createDraft": "Create as draft",
  "github.createSubmit": "Create PR",
  "github.createLoading": "Preparing the pull request…",
  "github.needPush": "The branch is not pushed yet; push it before creating the PR.",
  "github.review.comment": "Comment",
  "github.review.approve": "Approve",
  "github.review.requestChanges": "Request changes",
  "github.review.bodyLabel": "Summary (optional)",
  "github.review.placeholder": "Leave review feedback…",
  "github.review.submit": "Submit review",
  "github.thread.reply": "Reply",
  "github.thread.resolve": "Resolve",
  "github.thread.unresolve": "Unresolve",
  "github.thread.replyAria": "Reply to this thread",
  "github.comment.addRight": "Comment on new line {{line}}",
  "github.comment.addLeft": "Comment on old line {{line}}",
  "github.comment.submit": "Post comment",
  "github.comment.submitAria": "Inline comment",
  "github.comment.placeholder": "Write a comment…",
  "github.outdatedThreads": "Outdated comments",
  "github.filesResize":
    "Drag to resize the pull request file list. Double-click to reset",
  "github.merge.method.merge": "Merge commit",
  "github.merge.method.squash": "Squash",
  "github.merge.method.rebase": "Rebase",
  "github.merge.deleteBranch": "Delete the remote branch after merging (local branch and worktree stay)",
  "github.merge.submit": "Merge PR",
  "github.merge.confirmTitle": "Merge #{{number}}?",
  "github.merge.confirmBody": "{{method}} merge of {{branch}}. This cannot be undone.",
  "github.merge.confirmSubmit": "Confirm merge",
  "github.merge.blockedReason": "This pull request cannot be merged right now ({{status}}).",
  "github.merge.merged": "This pull request is merged.",
  "github.close.submit": "Close PR",
  "github.close.confirmTitle": "Close #{{number}}?",
  "github.close.confirmBody": "A closed pull request can still be reopened on GitHub.",
  "github.close.confirmSubmit": "Confirm close",
  "github.close.deleteBranch": "Delete the remote branch after closing (local branch and worktree stay)",
  "github.reopen": "Reopen",
  "github.ready": "Mark ready for review",
  "gh.log.authLogin": "Sign in to GitHub",
  "gh.log.authLogout": "Sign out of GitHub",
  "gh.log.authSwitch": "Switch GitHub account",
  "gh.log.prCreate": "Create pull request",
  "gh.log.prComment": "Comment on pull request",
  "gh.log.prResolveThread": "Resolve review thread",
  "gh.log.prReview": "Submit pull request review",
  "gh.log.prMerge": "Merge pull request",
  "gh.log.prClose": "Close pull request",
  "gh.log.prReopen": "Reopen pull request",
  "gh.log.prReady": "Mark pull request ready",
  "github.versionLabel": "gh version",
  "github.installTitle": "gh is not installed",
  "github.installGuide":
    "JustGit uses the GitHub CLI (gh) to access pull requests. Install and sign in, then refresh: brew install gh && gh auth login",
  "github.tooOld": "gh is too old; {{required}} or newer is required. Run brew upgrade gh, then refresh.",
  "github.copy": "Copy",
  "github.copied": "Copied",
  "github.refresh": "Refresh",
  "github.notLoggedIn": "No GitHub account is signed in yet.",
  "github.login": "Sign in to GitHub",
  "github.loginToHost": "Sign in to {{host}}",
  "github.retry": "Retry",
  "github.plainTextWarning": "The token is stored in plain text in gh hosts.yml; consider switching to the system keyring.",
  "github.loggingIn": "Waiting for the browser to finish…",
  "github.cancel": "Cancel",
  "github.logout": "Sign out",
  "github.logoutConfirmTitle": "Sign out {{login}}?",
  "github.logoutConfirmBody":
    "This only removes the local gh credential; the token is not revoked on GitHub.",
  "github.switchAccount": "Switch",
  "github.active": "Active",
  "github.source.keyring": "Keychain",
  "github.source.plainText": "Plain text file",
  "github.source.environment": "Environment",
  "github.source.unknown": "Unknown",
  "github.missingScope":
    "Missing the repo scope, so pull requests are unavailable; run gh auth refresh -h {{host}} -s repo, then refresh.",
  "github.loginCodeHint":
    "Enter this one-time code in the browser to finish signing in (we tried to open github.com/login/device):",
  "github.loginFallback":
    "If the browser did not open, run gh auth login in a terminal, then refresh.",
  "github.scopesLabel": "scopes",
  "github.confirm": "Confirm",
  "errors.gh_not_installed": "gh (GitHub CLI) is not installed or could not be found.",
  "errors.gh_too_old": "gh is too old; {{required}} or newer is required.",
  "errors.gh_not_authenticated":
    "No GitHub account is signed in. Sign in from Settings → GitHub first.",
  "errors.gh_not_github_repo": "This repository has no GitHub remote.",
  "errors.gh_command_failed": "gh command failed",
  "errors.gh_timeout": "gh command timed out.",
  "errors.gh_cancelled": "Cancelled.",
  "errors.gh_parse_failed": "Could not parse the gh output.",
  "errors.gh_invalid_url": "Invalid URL (only http/https are allowed).",
  "errors.gh_no_pr": "There is no pull request for this branch.",

} satisfies Dict;

/** Every copy key, derived from the Chinese dictionary itself. */
export type DictKey = keyof typeof zhCN;

export const DICTIONARIES: Record<Locale, Dict> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

export function translate(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>
): string {
  const dict: Dict = DICTIONARIES[locale] ?? zhCN;
  const template = dict[key] ?? (zhCN as Dict)[key] ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = params?.[name];
    return value === undefined ? `{{${name}}}` : String(value);
  });
}

export function pickMessage(
  message: Message | null | undefined,
  locale: Locale
): string {
  if (!message) return "";
  return translate(locale, message.code, message.params);
}

function isApiError(value: unknown): value is {
  code: string;
  params?: Record<string, string>;
  detail?: string;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { code?: unknown }).code === "string"
  );
}

export function formatApiError(error: unknown, locale: Locale): string {
  if (isApiError(error)) {
    const base = translate(locale, `errors.${error.code}`, error.params);
    return error.detail ? `${base}: ${error.detail}` : base;
  }
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}
