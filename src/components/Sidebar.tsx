import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  FolderPlus,
  GitBranch,
  GitMerge,
  Layers,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { ChangesSection } from "./ChangesSection";
import { GitGraph } from "./GitGraph";

const COLLAPSE_KEY = "justgit:sidebar-collapsed";

type SectionKey = "worktrees" | "branches" | "remote";
type CollapsedState = Record<SectionKey, boolean>;

const DEFAULT_COLLAPSED: CollapsedState = {
  worktrees: false,
  branches: false,
  remote: true,
};

function loadCollapsed(): CollapsedState {
  try {
    const raw = globalThis.localStorage?.getItem(COLLAPSE_KEY);
    if (!raw) return DEFAULT_COLLAPSED;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_COLLAPSED, ...parsed };
  } catch {
    return DEFAULT_COLLAPSED;
  }
}

function saveCollapsed(state: CollapsedState) {
  try {
    globalThis.localStorage?.setItem(COLLAPSE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors in test environments
  }
}

function abbreviatePath(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return cleaned;
  return `…/${parts.slice(-2).join("/")}`;
}

function baseName(path: string | null): string {
  if (!path) return "";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

interface SidebarProps {
  onOpenBranchCreate?: () => void;
  onOpenMerge?: (sourceBranch?: string) => void;
  onOpenWorktreeAdd?: () => void;
  onOpenProjectSettings?: () => void;
}

export function Sidebar({
  onOpenBranchCreate,
  onOpenMerge,
  onOpenWorktreeAdd,
  onOpenProjectSettings,
}: SidebarProps = {}) {
  const {
    snapshot,
    activeWorktreePath,
    focusedBranch,
    setActiveWorktree,
    setFocusedBranch,
    addOperation,
    executeNow,
    refreshRepo,
  } = useJustGitStore();
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState<CollapsedState>(loadCollapsed);
  const [confirmBranch, setConfirmBranch] = useState<string | null>(null);

  const worktrees = snapshot?.worktrees ?? [];
  const branches = snapshot?.branches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;

  const toggleSection = (key: SectionKey) => {
    setCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveCollapsed(next);
      return next;
    });
  };

  const iconBtn =
    "h-[22px] w-[22px] rounded-[2px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated transition cursor-pointer";

  const renderSectionHeader = (
    key: SectionKey,
    icon: React.ReactNode,
    label: string,
    count?: number
  ) => (
    <button
      onClick={() => toggleSection(key)}
      aria-expanded={!collapsed[key]}
      aria-label={
        collapsed[key]
          ? t("sidebar.expandSection", { name: label })
          : t("sidebar.collapseSection", { name: label })
      }
      className="w-full h-[24px] px-2 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted hover:text-ink cursor-pointer"
    >
      {collapsed[key] ? (
        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
      )}
      {icon}
      <span className="truncate normal-case">{label}</span>
      {count !== undefined && (
        <span className="text-ink-dim font-normal normal-case">({count})</span>
      )}
    </button>
  );

  const handleConfirmSwitch = async () => {
    if (!confirmBranch || !activeWorktreePath) return;
    const branch = confirmBranch;
    setConfirmBranch(null);
    await executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "branchSwitch", branch },
    });
  };

  return (
    <aside
      data-testid="source-control-sidebar"
      className="w-[380px] shrink-0 border-r border-subtle bg-surface flex flex-col h-full min-w-0"
    >
      <div className="h-[35px] px-3 flex items-center justify-between gap-2 border-b border-subtle shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted truncate">
          {t("sidebar.sourceControl")}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={onOpenBranchCreate}
            title={t("top.newBranch")}
            aria-label={t("top.newBranch")}
            className={iconBtn}
          >
            <GitBranch className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onOpenMerge?.()}
            title={t("top.mergeBranch")}
            aria-label={t("top.mergeBranch")}
            className="h-[22px] px-1.5 rounded-[2px] flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink hover:bg-elevated transition cursor-pointer shrink-0"
          >
            <GitMerge className="w-3.5 h-3.5" />
            <span>{t("top.mergeBranch")}</span>
          </button>
          <button
            onClick={onOpenWorktreeAdd}
            title={t("top.newWorktree")}
            aria-label={t("top.newWorktree")}
            className={iconBtn}
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-3.5 bg-subtle mx-0.5" />
          <button
            onClick={() => void refreshRepo()}
            title={t("top.refreshTitle")}
            aria-label={t("top.refresh")}
            className={iconBtn}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenProjectSettings}
            title={t("top.projectSettings")}
            aria-label={t("top.projectSettings")}
            className={iconBtn}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <section className="border-b border-subtle pb-1">
          {renderSectionHeader(
            "worktrees",
            <Layers className="w-3.5 h-3.5 text-lane-2 shrink-0" />,
            t("sidebar.worktrees"),
            worktrees.length
          )}
          {!collapsed.worktrees && (
            <div className="space-y-0.5 px-1.5 mt-0.5">
              {worktrees.map((wt) => {
                const active = wt.path === activeWorktreePath;
                return (
                  <div
                    key={wt.path}
                    onClick={() => void setActiveWorktree(wt.path)}
                    title={wt.path}
                    className={`group flex items-center justify-between gap-2 px-2 py-1 rounded-[2px] cursor-pointer text-xs ${
                      active
                        ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]"
                        : "text-ink hover:bg-elevated"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            active ? "bg-lane-0" : "bg-ink-dim/60"
                          }`}
                        />
                        <span className="truncate text-[12px]">
                          {wt.branch ?? t("sidebar.detached")}
                        </span>
                        {wt.isMain && (
                          <span
                            className={`text-[10px] px-1 rounded-[2px] border shrink-0 ${
                              active
                                ? "border-[var(--sel-border)] text-[var(--sel-fg)] opacity-80"
                                : "border-subtle text-ink-dim"
                            }`}
                          >
                            {t("sidebar.mainTag")}
                          </span>
                        )}
                      </div>
                      <div
                        className={`pl-3 text-[10px] font-mono truncate ${
                          active ? "text-[var(--sel-fg)] opacity-70" : "text-ink-dim"
                        }`}
                      >
                        {abbreviatePath(wt.path)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {wt.isDirty && (
                        <span
                          title={t("sidebar.dirtyTitle", {
                            count: wt.dirtyCount,
                          })}
                          className="min-w-[16px] h-[16px] px-1 rounded-full bg-wip/20 text-wip text-[10px] flex items-center justify-center font-medium"
                        >
                          {wt.dirtyCount}
                        </span>
                      )}
                      {!wt.isMain && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            addOperation({
                              id: crypto.randomUUID(),
                              worktreePath: activeWorktreePath ?? wt.path,
                              kind: {
                                type: "worktreeRemove",
                                path: wt.path,
                                force: false,
                              },
                            });
                          }}
                          title={t("sidebar.removeWorktree")}
                          aria-label={t("sidebar.removeWorktreeAria", {
                            branch: wt.branch ?? wt.path,
                          })}
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded-[2px] text-ink-dim hover:text-danger hover:bg-surface cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="border-b border-subtle pb-1">
          {renderSectionHeader(
            "branches",
            <GitBranch className="w-3.5 h-3.5 text-lane-1 shrink-0" />,
            t("sidebar.branches"),
            branches.length
          )}
          {!collapsed.branches && (
            <div className="space-y-0.5 px-1.5 mt-0.5">
              {branches.map((b) => {
                const isCurrent = b.isCurrent || b.name === currentBranch;
                const checkedOutElsewhere = !!b.checkedOutIn && !isCurrent;
                const focused = focusedBranch === b.name;
                return (
                  <div
                    key={b.name}
                    onClick={() => setFocusedBranch(focused ? null : b.name)}
                    title={
                      focused
                        ? t("sidebar.focusActiveTitle", { branch: b.name })
                        : t("sidebar.focusTitle")
                    }
                    className={`group h-[24px] px-2 flex items-center justify-between gap-2 rounded-[2px] text-[12px] cursor-pointer ${
                      focused
                        ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]"
                        : isCurrent
                          ? "bg-elevated text-ink"
                          : "text-ink-muted hover:bg-elevated hover:text-ink"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isCurrent
                            ? "bg-lane-0"
                            : focused
                              ? "bg-[var(--sel-fg)]"
                              : "border border-ink-dim/70 bg-transparent"
                        }`}
                      />
                      <span className="truncate font-mono text-[11px]">
                        {b.name}
                      </span>
                    </div>
                    {!isCurrent && !checkedOutElsewhere && activeWorktreePath && (
                      <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMerge?.(b.name);
                          }}
                          title={t("top.mergeBranch")}
                          aria-label={`${t("top.mergeBranch")} ${b.name}`}
                          className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink cursor-pointer"
                        >
                          <GitMerge className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmBranch(b.name);
                          }}
                          title={t("sidebar.switchTitle")}
                          className="text-[10px] px-1.5 h-[18px] rounded-[2px] bg-elevated hover:bg-subtle text-ink cursor-pointer"
                        >
                          {t("sidebar.switch")}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            addOperation({
                              id: crypto.randomUUID(),
                              worktreePath: activeWorktreePath,
                              kind: {
                                type: "branchDelete",
                                branch: b.name,
                                force: false,
                              },
                            });
                          }}
                          title={t("sidebar.deleteBranch")}
                          aria-label={t("sidebar.deleteBranchAria", {
                            branch: b.name,
                          })}
                          className="p-0.5 rounded-[2px] text-ink-dim hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <ChangesSection />

        <section className="border-b border-subtle">
          <GitGraph />
        </section>

        <section className="p-1.5">
          {renderSectionHeader(
            "remote",
            <Cloud className="w-3.5 h-3.5 shrink-0" />,
            t("sidebar.remoteStash")
          )}
          {!collapsed.remote && (
            <div className="px-2 py-1.5 mt-0.5 rounded-[2px] border border-dashed border-subtle text-[11px] text-ink-dim space-y-1">
              <p>{t("sidebar.m3Placeholder")}</p>
              <p className="font-mono text-[10px]">{t("sidebar.m3Hint")}</p>
            </div>
          )}
        </section>
      </div>

      {confirmBranch && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("sidebar.switchConfirmTitle")}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("sidebar.switchConfirmBody", {
                worktree: baseName(activeWorktreePath),
                current: currentBranch ?? "HEAD",
                branch: confirmBranch,
              })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmBranch(null)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => void handleConfirmSwitch()}
                className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 text-white font-medium cursor-pointer"
              >
                {t("sidebar.switchConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
