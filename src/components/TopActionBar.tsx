import {
  FolderPlus,
  GitBranch,
  GitMerge,
  ListChecks,
  Play,
  RefreshCw,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";

interface TopActionBarProps {
  onOpenBranchCreate: () => void;
  onOpenMerge: () => void;
  onOpenWorktreeAdd: () => void;
}

function baseName(path: string | null): string {
  if (!path) return "";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function TopActionBar({
  onOpenBranchCreate,
  onOpenMerge,
  onOpenWorktreeAdd,
}: TopActionBarProps) {
  const {
    repoPath,
    activeWorktreePath,
    snapshot,
    planQueue,
    simulation,
    simulating,
    inspectorTab,
    setInspectorTab,
    refreshRepo,
    applyPlan,
  } = useJustGitStore();

  const branch = snapshot?.activeStatus.branch ?? "detached HEAD";
  const projectName = baseName(repoPath);
  const worktreeName = baseName(activeWorktreePath);

  const canApply =
    planQueue.length > 0 && !simulating && (simulation?.canApply ?? false);
  const applyTitle = canApply
    ? "按顺序执行计划队列中的全部操作"
    : planQueue.length === 0
      ? "计划队列为空"
      : simulating
        ? "正在推演最新计划…"
        : "预演显示存在不可执行或预计冲突的步骤，请先检查右侧计划面板";

  const iconBtn =
    "h-7 px-2 rounded-md text-xs flex items-center gap-1.5 text-ink-muted hover:text-ink hover:bg-elevated transition cursor-pointer";

  return (
    <header className="h-12 px-3 border-b border-subtle bg-surface flex items-center justify-between gap-3 shrink-0">
      <div
        className="flex items-center gap-1.5 text-xs min-w-0"
        data-testid="breadcrumb"
      >
        <span className="text-ink font-medium truncate">{projectName}</span>
        <span className="text-ink-dim">/</span>
        <span className="text-ink-muted truncate" title={activeWorktreePath ?? ""}>
          {worktreeName}
        </span>
        <span className="text-ink-dim">/</span>
        <span className="font-mono text-[11px] text-lane-0 bg-lane-0/10 border border-lane-0/30 rounded px-1.5 py-0.5 truncate">
          {branch}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button onClick={onOpenBranchCreate} className={iconBtn} title="新建分支">
          <GitBranch className="w-3.5 h-3.5" />
          <span>新建分支</span>
        </button>
        <button onClick={onOpenMerge} className={iconBtn} title="合并分支">
          <GitMerge className="w-3.5 h-3.5" />
          <span>合并分支</span>
        </button>
        <button onClick={onOpenWorktreeAdd} className={iconBtn} title="新建 Worktree">
          <FolderPlus className="w-3.5 h-3.5" />
          <span>新建 Worktree</span>
        </button>
        <button
          onClick={() => void refreshRepo()}
          className={iconBtn}
          title="刷新仓库状态"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>刷新</span>
        </button>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={() => setInspectorTab("plan")}
          className={`h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 border transition cursor-pointer ${
            inspectorTab === "plan"
              ? "bg-elevated border-subtle text-ink"
              : "border-subtle text-ink-muted hover:text-ink hover:bg-elevated"
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          <span>计划 ({planQueue.length})</span>
        </button>

        {planQueue.length > 0 && (
          <button
            onClick={() => void applyPlan()}
            disabled={!canApply}
            title={applyTitle}
            className="h-7 px-2.5 rounded-md text-xs font-semibold flex items-center gap-1.5 bg-lane-0 text-canvas hover:bg-sky-300 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>Apply ({planQueue.length})</span>
          </button>
        )}
      </div>
    </header>
  );
}
