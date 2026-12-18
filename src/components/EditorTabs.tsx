import { FileText, X } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { baseName } from "../utils/paths";
import { useI18n } from "../i18n/useI18n";
import type { SelectedDiffFile } from "../types/git";

function sameFile(a: SelectedDiffFile, b: SelectedDiffFile): boolean {
  return (
    a.source === b.source &&
    a.path === b.path &&
    (a.source === "wip" || (b.source !== "wip" && a.hash === b.hash))
  );
}

export function EditorTabs() {
  const { diffTabs, selectedFile, closeDiffTab, selectFile } =
    useJustGitStore();
  const { t } = useI18n();

  if (diffTabs.length === 0) return null;

  return (
    <div
      role="tablist"
      aria-label={t("editor.tabsAria")}
      className="h-[34px] px-2 shrink-0 bg-canvas border-b border-subtle/80 flex items-center gap-1 overflow-x-auto select-none"
    >
      {diffTabs.map((tab) => {
        const active = !!selectedFile && sameFile(tab, selectedFile);
        const name = baseName(tab.path);
        return (
          <div
            key={`${tab.source}:${tab.path}:${tab.source !== "wip" ? tab.hash : ""}`}
            role="tab"
            aria-selected={active}
            onClick={() => selectFile(tab)}
            title={
              tab.source === "commitToWip"
                ? `${tab.path} (${tab.hash.slice(0, 7)} ↔ WIP)`
                : tab.path
            }
            className={`group h-[24px] pl-2.5 pr-1.5 rounded-[6px] flex items-center gap-1.5 text-[12px] cursor-pointer max-w-[240px] shrink-0 border transition ${
              active
                ? "bg-[var(--sel-bg)] border-[var(--sel-border)] text-[var(--sel-fg)] font-medium"
                : "bg-transparent border-transparent text-ink-muted hover:text-ink hover:bg-elevated/60"
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0 text-lane-0" />
            <span className="truncate">{name}</span>
            {tab.source === "commitToWip" && (
              <span className="shrink-0 px-1 rounded-[3px] bg-elevated text-[9.5px] font-mono text-ink-dim">
                vs WIP
              </span>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                closeDiffTab(tab);
              }}
              aria-label={t("editor.closeTab", { name })}
              className={`ml-0.5 p-0.5 rounded-[4px] hover:bg-canvas/80 text-ink-dim hover:text-ink cursor-pointer transition ${
                active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
              }`}
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
