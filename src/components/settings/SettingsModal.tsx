import { useEffect, useRef } from "react";
import {
  FileDiff,
  FolderGit2,
  GitBranch,
  Github,
  Info,
  Palette,
  Terminal,
  X,
  type LucideIcon,
} from "lucide-react";
import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import type { DictKey } from "../../i18n";
import { baseName } from "../../utils/paths";
import { AppearanceTab } from "./AppearanceTab";
import { DiffTab } from "./DiffTab";
import { GitTab } from "./GitTab";
import { LogsTab } from "./LogsTab";
import { WorktreeTab } from "./WorktreeTab";
import { AboutTab } from "./AboutTab";
import { ProvidersPanel } from "../providers/ProvidersPanel";

export type SettingsTab =
  | "appearance"
  | "diff"
  | "git"
  | "providers"
  | "logs"
  | "about"
  | "project.worktree";

interface TabDef {
  key: SettingsTab;
  labelKey: DictKey;
  icon: LucideIcon;
}

const GLOBAL_TABS: TabDef[] = [
  { key: "appearance", labelKey: "settings.tab.appearance", icon: Palette },
  { key: "diff", labelKey: "settings.tab.diff", icon: FileDiff },
  { key: "git", labelKey: "settings.tab.git", icon: GitBranch },
  { key: "providers", labelKey: "settings.tab.providers", icon: Github },
  { key: "logs", labelKey: "settings.tab.logs", icon: Terminal },
  { key: "about", labelKey: "settings.tab.about", icon: Info },
];

const PROJECT_TABS: TabDef[] = [
  { key: "project.worktree", labelKey: "settings.tab.worktree", icon: FolderGit2 },
];

const ALL_TABS: TabDef[] = [...GLOBAL_TABS, ...PROJECT_TABS];

interface SettingsModalProps {
  isOpen: boolean;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
}

export function SettingsModal({
  isOpen,
  tab,
  onTabChange,
  onClose,
}: SettingsModalProps) {
  const { activeView, snapshot, repoPath, settingsError, clearSettingsError } =
    useJustGitStore();
  const { t } = useI18n();

  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    clearSettingsError();
    dialogRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const commonDir = snapshot?.commonDir ?? "";
  const hasProject = activeView === "workspace" && commonDir.length > 0;
  const effectiveTab: SettingsTab =
    tab === "project.worktree" && !hasProject ? "appearance" : tab;
  const projectName = baseName(
    snapshot?.worktrees.find((w) => w.isMain)?.path ?? repoPath
  );
  const activeDef =
    ALL_TABS.find((def) => def.key === effectiveTab) ?? GLOBAL_TABS[0];

  const railItem = (def: TabDef) => {
    const Icon = def.icon;
    const active = def.key === effectiveTab;
    return (
      <button
        key={def.key}
        type="button"
        data-testid={`settings-tab-${def.key}`}
        aria-current={active ? "page" : undefined}
        onClick={() => onTabChange(def.key)}
        className={`w-full h-8 px-2 rounded-md flex items-center gap-2 text-xs transition cursor-pointer ${
          active
            ? "bg-elevated text-ink"
            : "text-ink-muted hover:text-ink hover:bg-surface"
        }`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{t(def.labelKey)}</span>
      </button>
    );
  };

  return (
    <div
      data-testid="settings-modal"
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label={t("settings.title")}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[560px] max-h-[85vh] bg-surface border border-subtle rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="h-11 px-4 flex items-center justify-between border-b border-subtle shrink-0">
          <h2 className="text-sm font-semibold text-ink">{t("settings.title")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("settings.close")}
            className="h-7 w-7 rounded-md flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          <nav
            data-testid="settings-rail"
            className="w-44 shrink-0 border-r border-subtle p-2 space-y-0.5 overflow-y-auto"
          >
            <div className="px-2 pt-1 pb-1.5 text-[11px] uppercase tracking-wider text-ink-dim">
              {t("settings.group.global")}
            </div>
            {GLOBAL_TABS.map(railItem)}

            {hasProject && (
              <>
                <div className="px-2 pt-3 pb-1.5 text-[11px] uppercase tracking-wider text-ink-dim">
                  {t("settings.group.project", { name: projectName })}
                </div>
                {PROJECT_TABS.map(railItem)}
              </>
            )}
          </nav>

          <div
            data-testid="settings-pane"
            className="flex-1 min-w-0 overflow-y-auto p-5 flex flex-col"
          >
            <h3 className="text-sm font-semibold text-ink mb-4">
              {t(activeDef.labelKey)}
            </h3>
            <div className="flex-1">
              {effectiveTab === "appearance" && <AppearanceTab />}
              {effectiveTab === "diff" && <DiffTab />}
              {effectiveTab === "git" && <GitTab />}
              {effectiveTab === "providers" && <ProvidersPanel />}
              {effectiveTab === "logs" && <LogsTab />}
              {effectiveTab === "about" && <AboutTab />}
              {effectiveTab === "project.worktree" && hasProject && (
                <WorktreeTab />
              )}
            </div>
            {settingsError && (
              <p
                data-testid="settings-error"
                className="mt-4 text-[11px] text-danger leading-relaxed"
              >
                {settingsError}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
