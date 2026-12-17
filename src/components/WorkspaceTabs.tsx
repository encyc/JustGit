import type { ReactNode } from "react";
import { GitPullRequest, Layers, X } from "lucide-react";
import { usePrStore } from "../store/usePrStore";
import { useI18n } from "../i18n/useI18n";
import { PrView } from "./pr/PrView";

export function WorkspaceTabs({
  worktreePath,
  children,
}: {
  worktreePath: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const { openPrTabs, activePrTab, closePrTab, setActivePrTab } = usePrStore();
  const showingWorkspace = activePrTab === null;

  return (
    <div
      data-testid="workspace-tabs"
      className="flex-1 min-h-0 min-w-0 flex flex-col bg-canvas"
    >
      <div className="h-[40px] px-2.5 shrink-0 bg-surface/50 border-b border-subtle flex items-center gap-1.5 select-none">
        <div
          role="tablist"
          aria-label={t("editor.tabsAria")}
          className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto"
        >
          <button
            role="tab"
            aria-selected={showingWorkspace}
            onClick={() => setActivePrTab(null)}
            className={`h-[28px] px-3 rounded-[7px] flex items-center gap-1.5 text-[12.5px] font-medium cursor-pointer transition shrink-0 ${
              showingWorkspace
                ? "bg-elevated text-ink border border-strong/80 shadow-xs"
                : "bg-transparent text-ink-muted hover:text-ink hover:bg-elevated/55 border border-transparent"
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-accent shrink-0" />
            <span>{t("editor.workspaceTab")}</span>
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
                className={`group h-[28px] pl-3 pr-1.5 rounded-[7px] flex items-center gap-1.5 text-[12.5px] font-medium cursor-pointer transition shrink-0 ${
                  active
                    ? "bg-elevated text-ink border border-strong/80 shadow-xs"
                    : "bg-transparent text-ink-muted hover:text-ink hover:bg-elevated/55 border border-transparent"
                }`}
              >
                <GitPullRequest className="w-3.5 h-3.5 text-lane-0 shrink-0" />
                <span className="font-mono text-[11.5px]">{label}</span>
                <button
                  aria-label={t("editor.closeTab", { name: label })}
                  onClick={(event) => {
                    event.stopPropagation();
                    closePrTab(number);
                  }}
                  className={`ml-0.5 p-0.5 rounded-[4px] hover:bg-canvas text-ink-dim hover:text-ink cursor-pointer transition ${
                    active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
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
