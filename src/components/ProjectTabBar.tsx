import { FolderGit2, Home, ListChecks, Play, Plus, Settings, X } from "lucide-react";
import { pickRepositoryFolder } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

export function ProjectTabBar({
  onOpenSettings,
}: {
  onOpenSettings: () => void;
}) {
  const {
    activeView,
    openTabs,
    repoPath,
    gitVersion,
    goHomeProjects,
    switchProjectTab,
    closeProjectTab,
    openRepo,
    planQueue,
    simulation,
    simulating,
    planSidebarOpen,
    setPlanSidebarOpen,
    applyPlan,
  } = useJustGitStore();
  const { t } = useI18n();

  const canApply =
    planQueue.length > 0 && !simulating && (simulation?.canApply ?? false);
  const applyTitle = canApply
    ? t("top.applyTitleOk")
    : planQueue.length === 0
      ? t("top.applyTitleEmpty")
      : simulating
        ? t("top.applyTitleSimulating")
        : t("top.applyTitleBlocked");

  const handleQuickAddProject = async () => {
    try {
      const picked = await pickRepositoryFolder();
      if (picked) {
        await openRepo(picked);
      }
    } catch {
      goHomeProjects();
    }
  };

  return (
    <div className="h-[34px] bg-tabbar border-b border-subtle flex items-center justify-between px-2 select-none shrink-0">
      <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
        <button
          onClick={goHomeProjects}
          title={t("tabbar.projects")}
          aria-label={t("tabbar.projects")}
          className={`h-[26px] px-2 rounded-[2px] flex items-center gap-1.5 text-[12px] transition cursor-pointer ${
            activeView === "projects"
              ? "bg-elevated text-ink"
              : "text-ink-muted hover:text-ink hover:bg-surface"
          }`}
        >
          <Home className="w-3.5 h-3.5 text-lane-0" />
          <span>{t("tabbar.projects")}</span>
        </button>

        <div className="h-3.5 w-px bg-subtle mx-0.5" />

        {openTabs.map((tab) => {
          const isActive = activeView === "workspace" && repoPath === tab.path;
          return (
            <div
              key={tab.path}
              onClick={() => void switchProjectTab(tab.path)}
              className={`group h-[26px] pl-2 pr-1 rounded-[2px] flex items-center gap-1.5 text-[12px] cursor-pointer transition max-w-[180px] ${
                isActive
                  ? "bg-surface text-ink border-t border-t-accent"
                  : "bg-transparent text-ink-muted hover:bg-surface hover:text-ink border-t border-t-transparent"
              }`}
            >
              <FolderGit2 className="w-3.5 h-3.5 shrink-0 text-lane-0" />
              <span className="truncate">{tab.name}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  void closeProjectTab(tab.path);
                }}
                aria-label={t("tabbar.closeTab", { name: tab.name })}
                className="p-0.5 rounded-[2px] hover:bg-elevated text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          onClick={() => void handleQuickAddProject()}
          title={t("tabbar.openNewProject")}
          aria-label={t("tabbar.openNewProject")}
          className="h-[26px] w-[26px] rounded-[2px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-1 px-2 shrink-0">
        <span className="text-[11px] font-mono text-ink-dim mr-1">
          {gitVersion
            ? `git ${gitVersion.major}.${gitVersion.minor}.${gitVersion.patch}`
            : t("tabbar.checkingGit")}
        </span>
        <button
          onClick={() => setPlanSidebarOpen(!planSidebarOpen)}
          title={planSidebarOpen ? t("plan.collapse") : t("plan.expand")}
          className={`h-[24px] px-1.5 rounded-[2px] text-[11px] flex items-center gap-1 border transition cursor-pointer ${
            planSidebarOpen
              ? "bg-elevated border-subtle text-ink"
              : "border-transparent text-ink-muted hover:text-ink hover:bg-surface"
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
            className="h-[24px] px-2 rounded-[2px] text-[11px] font-semibold flex items-center gap-1 bg-accent text-white hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{t("top.applyCount", { count: planQueue.length })}</span>
          </button>
        )}
        <button
          onClick={onOpenSettings}
          title={t("tabbar.settings")}
          aria-label={t("tabbar.settings")}
          className="h-7 w-7 rounded-md flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface transition cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
