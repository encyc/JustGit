import {
  FolderPlus,
  GitBranch,
  GitMerge,
  ListChecks,
  Play,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

interface TopActionBarProps {
  onOpenBranchCreate: () => void;
  onOpenMerge: () => void;
  onOpenWorktreeAdd: () => void;
  onOpenProjectSettings: () => void;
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
  onOpenProjectSettings,
}: TopActionBarProps) {
  const {
    repoPath,
    activeWorktreePath,
    snapshot,
    planQueue,
    simulation,
    simulating,
    planSidebarOpen,
    setPlanSidebarOpen,
    refreshRepo,
    applyPlan,
  } = useJustGitStore();
  const { t } = useI18n();

  const branch = snapshot?.activeStatus.branch ?? "detached HEAD";
  const projectName = baseName(repoPath);
  const worktreeName = baseName(activeWorktreePath);

  const canApply =
    planQueue.length > 0 && !simulating && (simulation?.canApply ?? false);
  const applyTitle = canApply
    ? t("top.applyTitleOk")
    : planQueue.length === 0
      ? t("top.applyTitleEmpty")
      : simulating
        ? t("top.applyTitleSimulating")
        : t("top.applyTitleBlocked");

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
        <button
          onClick={onOpenBranchCreate}
          className={iconBtn}
          title={t("top.newBranch")}
        >
          <GitBranch className="w-3.5 h-3.5" />
          <span>{t("top.newBranch")}</span>
        </button>
        <button
          onClick={onOpenMerge}
          className={iconBtn}
          title={t("top.mergeBranch")}
        >
          <GitMerge className="w-3.5 h-3.5" />
          <span>{t("top.mergeBranch")}</span>
        </button>
        <button
          onClick={onOpenWorktreeAdd}
          className={iconBtn}
          title={t("top.newWorktree")}
        >
          <FolderPlus className="w-3.5 h-3.5" />
          <span>{t("top.newWorktree")}</span>
        </button>
        <button
          onClick={() => void refreshRepo()}
          className={iconBtn}
          title={t("top.refreshTitle")}
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{t("top.refresh")}</span>
        </button>
        <button
          onClick={onOpenProjectSettings}
          className={iconBtn}
          title={t("top.projectSettings")}
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>{t("top.projectSettings")}</span>
        </button>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={() => setPlanSidebarOpen(!planSidebarOpen)}
          title={planSidebarOpen ? t("plan.collapse") : t("plan.expand")}
          className={`h-7 px-2.5 rounded-md text-xs flex items-center gap-1.5 border transition cursor-pointer ${
            planSidebarOpen
              ? "bg-elevated border-subtle text-ink"
              : "border-subtle text-ink-muted hover:text-ink hover:bg-elevated"
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          <span>{t("top.planCount", { count: planQueue.length })}</span>
        </button>

        {planQueue.length > 0 && (
          <button
            onClick={() => void applyPlan()}
            disabled={!canApply}
            title={applyTitle}
            className="h-7 px-2.5 rounded-md text-xs font-semibold flex items-center gap-1.5 bg-lane-0 text-canvas hover:bg-sky-300 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{t("top.applyCount", { count: planQueue.length })}</span>
          </button>
        )}
      </div>
    </header>
  );
}
