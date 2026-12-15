import { FolderGit2, Home, Plus, X } from "lucide-react";
import { pickRepositoryFolder } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { GlobalSettingsPopover } from "./GlobalSettingsPopover";

export function ProjectTabBar() {
  const {
    activeView,
    openTabs,
    repoPath,
    gitVersion,
    goHomeProjects,
    switchProjectTab,
    closeProjectTab,
    openRepo,
  } = useJustGitStore();
  const { t } = useI18n();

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
    <div className="h-[38px] bg-tabbar border-b border-subtle flex items-center justify-between px-2 select-none shrink-0">
      <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
        <button
          onClick={goHomeProjects}
          title={t("tabbar.projects")}
          className={`h-7 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-medium transition cursor-pointer ${
            activeView === "projects"
              ? "bg-elevated text-ink"
              : "text-ink-muted hover:text-ink hover:bg-surface"
          }`}
        >
          <Home className="w-3.5 h-3.5 text-lane-0" />
          <span>{t("tabbar.projects")}</span>
        </button>

        <div className="h-4 w-px bg-subtle mx-1" />

        {openTabs.map((tab) => {
          const isActive = activeView === "workspace" && repoPath === tab.path;
          return (
            <div
              key={tab.path}
              onClick={() => void switchProjectTab(tab.path)}
              className={`group h-7 pl-2.5 pr-1.5 rounded-md flex items-center gap-2 text-xs cursor-pointer transition max-w-[200px] border ${
                isActive
                  ? "bg-surface border-lane-0/40 text-ink font-medium"
                  : "bg-transparent border-transparent text-ink-muted hover:bg-surface hover:text-ink"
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
                className="p-0.5 rounded hover:bg-subtle text-ink-muted hover:text-ink cursor-pointer"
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
          className="h-7 w-7 rounded-md flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-2 px-2 shrink-0">
        <span className="text-[11px] font-mono text-ink-dim">
          {gitVersion
            ? `git ${gitVersion.major}.${gitVersion.minor}.${gitVersion.patch}`
            : t("tabbar.checkingGit")}
        </span>
        <GlobalSettingsPopover />
      </div>
    </div>
  );
}
