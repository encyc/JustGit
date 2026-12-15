import { FileText, X } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import type { SelectedDiffFile } from "../types/git";

function baseName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

function sameFile(a: SelectedDiffFile, b: SelectedDiffFile): boolean {
  return (
    a.source === b.source &&
    a.path === b.path &&
    (a.source === "wip" || (b.source === "commit" && a.hash === b.hash))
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
      className="h-[34px] shrink-0 bg-tabbar flex items-stretch overflow-x-auto select-none"
    >
      {diffTabs.map((tab) => {
        const active = !!selectedFile && sameFile(tab, selectedFile);
        const name = baseName(tab.path);
        return (
          <div
            key={`${tab.source}:${tab.path}:${tab.source === "commit" ? tab.hash : ""}`}
            role="tab"
            aria-selected={active}
            onClick={() => selectFile(tab)}
            title={tab.path}
            className={`group h-full px-3 flex items-center gap-1.5 text-[12px] cursor-pointer border-r border-subtle max-w-[220px] shrink-0 ${
              active
                ? "bg-canvas text-ink border-t-2 border-t-accent"
                : "bg-surface text-ink-muted hover:text-ink"
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0 text-lane-0" />
            <span className={`truncate ${active ? "text-ink" : ""}`}>
              {name}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                closeDiffTab(tab);
              }}
              aria-label={t("editor.closeTab", { name })}
              className="ml-1 p-0.5 rounded hover:bg-elevated text-ink-dim hover:text-ink cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
