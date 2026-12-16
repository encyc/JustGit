import type { ReactNode } from "react";
import { ListChecks, X } from "lucide-react";
import { useGithubStore } from "../store/useGithubStore";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { PrView } from "./github/PrView";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { SidebarToggle } from "./SidebarToggle";

export function WorkspaceTabs({
  worktreePath,
  children,
}: {
  worktreePath: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const { openPrTabs, activePrTab, closePrTab, setActivePrTab } =
    useGithubStore();
  const { sidebarOpen, planSidebarOpen, planQueue, setPlanSidebarOpen } =
    useJustGitStore();
  const showingWorkspace = activePrTab === null;

  return (
    <div data-testid="workspace-tabs" className="flex-1 min-h-0 min-w-0 flex flex-col">
      <div
        data-tauri-drag-region="deep"
        className="h-[34px] shrink-0 bg-tabbar border-b border-subtle flex items-stretch select-none"
      >
        {/* Sits on the edge of the sidebar it hides and shows. With the sidebar
            gone this row becomes the window's first, so it clears the traffic
            lights and takes over the project switcher. */}
        <div
          className={`${sidebarOpen ? "pl-1" : "pl-(--titlebar-inset)"} pr-1 flex items-center gap-0.5 shrink-0`}
        >
          <SidebarToggle />
          {!sidebarOpen && <ProjectSwitcher />}
        </div>
        <div
          role="tablist"
          aria-label={t("editor.tabsAria")}
          className="flex-1 min-w-0 flex items-stretch overflow-x-auto"
        >
          <button
            role="tab"
            aria-selected={showingWorkspace}
            onClick={() => setActivePrTab(null)}
            className={`h-full px-3 flex items-center text-[12px] cursor-pointer border-r border-subtle transition shrink-0 ${
              showingWorkspace
                ? "bg-canvas text-ink border-t-2 border-t-accent"
                : "bg-transparent text-ink-muted hover:text-ink"
            }`}
          >
            {t("editor.workspaceTab")}
          </button>
          {openPrTabs.map((number) => {
            const active = activePrTab === number;
            const label = t("github.prNumber", { number });
            return (
              <div
                key={number}
                role="tab"
                aria-selected={active}
                onClick={() => setActivePrTab(number)}
                className={`group h-full pl-3 pr-1 flex items-center gap-1 text-[12px] cursor-pointer border-r border-subtle transition shrink-0 ${
                  active
                    ? "bg-canvas text-ink border-t-2 border-t-accent"
                    : "bg-transparent text-ink-muted hover:text-ink"
                }`}
              >
                <span className="font-mono">{label}</span>
                <button
                  aria-label={t("editor.closeTab", { name: label })}
                  onClick={(event) => {
                    event.stopPropagation();
                    closePrTab(number);
                  }}
                  className="ml-1 p-0.5 rounded hover:bg-elevated text-ink-dim hover:text-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
        {/* Sits on the edge of the plan sidebar it shows and hides. */}
        <div className="pl-2 pr-1.5 flex items-center shrink-0">
          <button
            onClick={() => setPlanSidebarOpen(!planSidebarOpen)}
            aria-pressed={planSidebarOpen}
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
        </div>
      </div>

      <div
        className={
          showingWorkspace
            ? "flex-1 min-h-0 min-w-0 flex flex-col"
            : "hidden"
        }
      >
        {children}
      </div>
      {!showingWorkspace && (
        <div className="flex-1 min-h-0 min-w-0 flex flex-col">
          <PrView worktreePath={worktreePath} />
        </div>
      )}
    </div>
  );
}
