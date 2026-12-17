import { useState } from "react";
import {
  Cherry,
  ChevronDown,
  ChevronRight,
  Cloud,
  FolderPlus,
  GitBranch,
  GitMerge,
  Layers,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Github,
  X,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { baseName } from "../utils/paths";
import {
  filterBranches,
  filterWorktrees,
  sortBranches,
  sortWorktrees,
} from "../utils/sidebarOrder";
import { useI18n } from "../i18n/useI18n";
import { ProjectSwitcher } from "./ProjectSwitcher";
import {
  BRANCH_LIST_MAX_HEIGHT,
  WORKTREE_LIST_MAX_HEIGHT,
  sidebarListBounds,
} from "./sidebarListBounds";
import { ChangesSection } from "./ChangesSection";
import { PrListSection } from "./pr/PrListSection";
import { GitGraph } from "./GitGraph";
import { RemoteStashPanel } from "./RemoteStashPanel";
import { TagsSection } from "./TagsSection";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import { copyText } from "../utils/clipboard";

const COLLAPSE_KEY = "justgit:sidebar-collapsed";

type SectionKey = "worktrees" | "branches" | "prs" | "remote";
type CollapsedState = Record<SectionKey, boolean>;

const DEFAULT_COLLAPSED: CollapsedState = {
  worktrees: false,
  branches: false,
  prs: false,
  remote: false,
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

interface SidebarProps {
  onOpenBranchCreate?: (startPoint?: string) => void;
  onOpenMerge?: (sourceBranch?: string, targetBranch?: string) => void;
  onOpenCherryPick?: (commits?: string[], sourceBranch?: string) => void;
  onOpenWorktreeAdd?: (branch?: string) => void;
  onOpenReset?: (hash: string) => void;
  onOpenBranchRename?: (branch: string) => void;
  onOpenFileHistory?: (path: string) => void;
  onOpenCompare?: (base: string, head: string) => void;
  onOpenTagCreate?: () => void;
  onOpenSettings?: () => void;
  onOpenGithubSettings?: () => void;
}

export function Sidebar({
  onOpenBranchCreate,
  onOpenMerge,
  onOpenCherryPick,
  onOpenWorktreeAdd,
  onOpenReset,
  onOpenBranchRename,
  onOpenFileHistory,
  onOpenCompare,
  onOpenTagCreate,
  onOpenSettings,
  onOpenGithubSettings,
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
  const [query, setQuery] = useState("");
  // Branch deletion and worktree removal open this dialog first; the force
  // checkbox exposes what git would otherwise refuse.
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: "branch" | "worktree";
    name: string;
    path?: string;
    dirtyCount?: number;
  } | null>(null);
  const [forceDelete, setForceDelete] = useState(false);
  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  const worktrees = snapshot?.worktrees ?? [];
  const branches = snapshot?.branches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;

  const searching = query.trim().length > 0;
  const shownWorktrees = filterWorktrees(sortWorktrees(worktrees), query);
  const shownBranches = filterBranches(sortBranches(branches), query);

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
  ) => {
    // A search always shows its matches, even inside a collapsed section.
    const expanded = searching || !collapsed[key];
    return (
      <button
        onClick={() => toggleSection(key)}
        aria-expanded={expanded}
        aria-label={
          expanded
            ? t("sidebar.collapseSection", { name: label })
            : t("sidebar.expandSection", { name: label })
        }
        className="w-full h-[24px] px-2 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted hover:text-ink cursor-pointer"
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        )}
        {icon}
        <span className="truncate normal-case">{label}</span>
        {count !== undefined && (
          <span className="text-ink-dim font-normal normal-case">({count})</span>
        )}
      </button>
    );
  };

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

  const openDeleteConfirm = (target: {
    kind: "branch" | "worktree";
    name: string;
    path?: string;
    dirtyCount?: number;
  }) => {
    setForceDelete(false);
    setConfirmDelete(target);
  };

  const handleConfirmDelete = () => {
    if (!confirmDelete || !activeWorktreePath) return;
    const { kind, name, path } = confirmDelete;
    setConfirmDelete(null);
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind:
        kind === "branch"
          ? { type: "branchDelete", branch: name, force: forceDelete }
          : { type: "worktreeRemove", path: path as string, force: forceDelete },
    });
  };

  return (
    <aside
      data-testid="source-control-sidebar"
      className="border-r border-subtle bg-surface flex flex-col h-full min-w-0"
    >
      {/* First row of the window: on macOS the traffic lights occupy
          --titlebar-inset at its left, and its empty areas drag the window. */}
      <div
        data-tauri-drag-region="deep"
        className="h-[34px] pl-(--titlebar-inset) pr-2 flex items-center gap-1 border-b border-subtle shrink-0 select-none"
      >
        <ProjectSwitcher />
        <div className="ml-auto flex items-center gap-0.5 shrink-0">
          <button
            onClick={() => onOpenBranchCreate?.()}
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
            className={iconBtn}
          >
            <GitMerge className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onOpenCherryPick?.()}
            title={t("top.cherryPick")}
            aria-label={t("top.cherryPick")}
            className={iconBtn}
          >
            <Cherry className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onOpenWorktreeAdd?.()}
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
            onClick={onOpenSettings}
            title={t("top.settings")}
            aria-label={t("top.settings")}
            className={iconBtn}
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="px-1.5 py-1.5 border-b border-subtle shrink-0">
        <div className="flex items-center gap-1 h-[26px] px-1.5 rounded-[2px] bg-canvas border border-subtle focus-within:border-lane-0">
          <Search className="w-3.5 h-3.5 text-ink-dim shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder={t("sidebar.searchPlaceholder")}
            aria-label={t("sidebar.searchAria")}
            data-testid="sidebar-search"
            className="flex-1 min-w-0 bg-transparent text-[11px] text-ink placeholder:text-ink-dim outline-none"
          />
          {searching && (
            <button
              onClick={() => setQuery("")}
              title={t("sidebar.clearSearch")}
              aria-label={t("sidebar.clearSearch")}
              className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <section className="border-b border-subtle pb-1">
          {renderSectionHeader(
            "worktrees",
            <Layers className="w-3.5 h-3.5 text-lane-2 shrink-0" />,
            t("sidebar.worktrees"),
            shownWorktrees.length
          )}
          {(searching || !collapsed.worktrees) && (
            <div
              data-testid="worktree-list"
              className={`space-y-0.5 px-1.5 mt-0.5 ${sidebarListBounds(
                WORKTREE_LIST_MAX_HEIGHT,
                shownWorktrees.length
              )}`}
            >
              {searching && shownWorktrees.length === 0 && (
                <div className="px-2 py-1 text-[11px] text-ink-dim">
                  {t("sidebar.noWorktreeMatch")}
                </div>
              )}
              {shownWorktrees.map((wt) => {
                const active = wt.path === activeWorktreePath;
                return (
                  <div
                    key={wt.path}
                    data-testid="worktree-row"
                    data-path={wt.path}
                    onClick={() => void setActiveWorktree(wt.path)}
                    onContextMenu={(e) => {
                      const items: ContextMenuItem[] = [
                        {
                          id: "switch",
                          label: t("menu.worktree.switch"),
                          onSelect: () => void setActiveWorktree(wt.path),
                        },
                      ];
                      if (wt.branch) {
                        items.push({
                          id: "merge-into",
                          label: t("menu.worktree.mergeInto", {
                            branch: wt.branch,
                          }),
                          onSelect: () =>
                            onOpenMerge?.(undefined, wt.branch ?? undefined),
                        });
                      }
                      items.push(
                        {
                          id: "copy-path",
                          label: t("menu.copyPath"),
                          onSelect: () => copyText(wt.path),
                        },
                        {
                          id: "remove",
                          label: t("menu.worktree.remove"),
                          danger: true,
                          separatorBefore: true,
                          disabled: wt.isMain || !activeWorktreePath,
                          onSelect: () =>
                            openDeleteConfirm({
                              kind: "worktree",
                              name: wt.branch ?? wt.path,
                              path: wt.path,
                              dirtyCount: wt.dirtyCount,
                            }),
                        }
                      );
                      openContextMenu(e, items);
                    }}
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
                            openDeleteConfirm({
                              kind: "worktree",
                              name: wt.branch ?? wt.path,
                              path: wt.path,
                              dirtyCount: wt.dirtyCount,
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
            shownBranches.length
          )}
          {(searching || !collapsed.branches) && (
            <div
              data-testid="branch-list"
              className={`space-y-0.5 px-1.5 mt-0.5 ${sidebarListBounds(
                BRANCH_LIST_MAX_HEIGHT,
                shownBranches.length
              )}`}
            >
              {searching && shownBranches.length === 0 && (
                <div className="px-2 py-1 text-[11px] text-ink-dim">
                  {t("sidebar.noBranchMatch")}
                </div>
              )}
              {shownBranches.map((b) => {
                const isCurrent = b.isCurrent || b.name === currentBranch;
                const checkedOutElsewhere = !!b.checkedOutIn && !isCurrent;
                const focused = focusedBranch === b.name;
                return (
                  <div
                    key={b.name}
                    data-testid="branch-row"
                    data-branch={b.name}
                    onClick={() => setFocusedBranch(focused ? null : b.name)}
                    onContextMenu={(e) => {
                      const targets = Array.from(
                        new Set(
                          [currentBranch, "main"].filter(
                            (v): v is string => !!v
                          )
                        )
                      );
                      const items: ContextMenuItem[] = [
                        {
                          id: "focus",
                          label: focused
                            ? t("menu.branch.unfocus")
                            : t("menu.branch.focus"),
                          onSelect: () =>
                            setFocusedBranch(focused ? null : b.name),
                        },
                      ];
                      if (!isCurrent && !checkedOutElsewhere) {
                        items.push({
                          id: "switch",
                          label: t("menu.branch.switch"),
                          onSelect: () => setConfirmBranch(b.name),
                        });
                      }
                      for (const target of targets) {
                        if (target === b.name) {
                          items.push({
                            id: `merge-others-${target}`,
                            label: t("menu.branch.mergeOthersInto", {
                              target,
                            }),
                            onSelect: () => onOpenMerge?.(undefined, target),
                          });
                        } else {
                          items.push({
                            id: `merge-${target}`,
                            label: t("menu.branch.mergeInto", { target }),
                            onSelect: () => onOpenMerge?.(b.name, target),
                          });
                        }
                      }
                      items.push(
                        {
                          id: "cherry-pick",
                          label: t("menu.branch.cherryPick"),
                          onSelect: () => onOpenCherryPick?.(undefined, b.name),
                        },
                        {
                          id: "rename",
                          label: t("menu.branch.rename"),
                          onSelect: () => onOpenBranchRename?.(b.name),
                        },
                        {
                          id: "compare",
                          label: t("menu.branch.compare", {
                            current: currentBranch ?? "",
                          }),
                          disabled:
                            isCurrent ||
                            checkedOutElsewhere ||
                            !currentBranch,
                          onSelect: () => {
                            if (!currentBranch) return;
                            onOpenCompare?.(currentBranch, b.name);
                          },
                        },
                        {
                          id: "rebase",
                          label: t("menu.branch.rebase", {
                            current: currentBranch ?? "",
                          }),
                          disabled:
                            isCurrent ||
                            checkedOutElsewhere ||
                            !activeWorktreePath ||
                            !currentBranch,
                          onSelect: () => {
                            if (!activeWorktreePath || !currentBranch) return;
                            addOperation({
                              id: crypto.randomUUID(),
                              worktreePath: activeWorktreePath,
                              kind: { type: "rebase", upstream: b.name },
                            });
                          },
                        },
                        {
                          id: "new-worktree",
                          label: t("menu.branch.newWorktree"),
                          disabled: !!b.checkedOutIn || isCurrent,
                          onSelect: () => onOpenWorktreeAdd?.(b.name),
                        },
                        {
                          id: "new-from-branch",
                          label: t("menu.branch.newFrom"),
                          onSelect: () => onOpenBranchCreate?.(b.name),
                        },
                        {
                          id: "copy-name",
                          label: t("menu.copyBranchName"),
                          onSelect: () => copyText(b.name),
                        },
                        {
                          id: "delete",
                          label: t("menu.branch.delete"),
                          danger: true,
                          separatorBefore: true,
                          disabled:
                            isCurrent ||
                            checkedOutElsewhere ||
                            !activeWorktreePath,
                          onSelect: () =>
                            openDeleteConfirm({
                              kind: "branch",
                              name: b.name,
                            }),
                        }
                      );
                      openContextMenu(e, items);
                    }}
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
                            onOpenMerge?.(
                              b.name,
                              currentBranch ?? undefined
                            );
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
                            openDeleteConfirm({
                              kind: "branch",
                              name: b.name,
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

        <section className="border-b border-subtle pb-1">
          {renderSectionHeader(
            "prs",
            <Github className="w-3.5 h-3.5 text-lane-0 shrink-0" />,
            t("sidebar.prs")
          )}
          {!collapsed.prs && (
            <PrListSection
              worktreePath={activeWorktreePath ?? snapshot?.repoPath ?? ""}
              onOpenGithubSettings={onOpenGithubSettings}
            />
          )}
        </section>

        <ChangesSection onOpenFileHistory={onOpenFileHistory} />

        <section className="border-b border-subtle">
          <GitGraph
            onOpenBranchCreate={onOpenBranchCreate}
            onOpenCherryPick={onOpenCherryPick}
            onOpenReset={onOpenReset}
            onOpenCompare={onOpenCompare}
          />
        </section>

        <section className="p-1.5">
          {renderSectionHeader(
            "remote",
            <Cloud className="w-3.5 h-3.5 shrink-0" />,
            t("sidebar.remoteStash")
          )}
          {!collapsed.remote && <RemoteStashPanel onOpenBranchCreate={onOpenBranchCreate} />}
        </section>

        <section className="border-b border-subtle">
          <TagsSection onOpenTagCreate={onOpenTagCreate} />
        </section>
      </div>

      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {confirmDelete.kind === "branch"
                ? t("sidebar.deleteConfirmTitle", { name: confirmDelete.name })
                : t("sidebar.removeWtConfirmTitle", {
                    name: confirmDelete.name,
                  })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed break-all">
              {confirmDelete.kind === "branch"
                ? t("sidebar.deleteConfirmBody")
                : t("sidebar.removeWtConfirmBody", {
                    path: confirmDelete.path ?? "",
                  })}
            </p>
            <label className="flex items-start gap-1.5 text-[11px] text-ink-muted select-none cursor-pointer">
              <input
                type="checkbox"
                checked={forceDelete}
                onChange={(e) => setForceDelete(e.target.checked)}
                data-testid="force-delete-check"
                className="accent-accent mt-0.5 cursor-pointer"
              />
              <span>
                {confirmDelete.kind === "branch"
                  ? t("sidebar.deleteForce")
                  : t("sidebar.removeWtForce", {
                      count: confirmDelete.dirtyCount ?? 0,
                    })}
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleConfirmDelete}
                data-testid="confirm-delete"
                className="px-3 h-7 rounded-[2px] text-xs bg-danger hover:brightness-110 text-white font-medium cursor-pointer"
              >
                {confirmDelete.kind === "branch"
                  ? t("sidebar.deleteAction")
                  : t("sidebar.removeWtAction")}
              </button>
            </div>
          </div>
        </div>
      )}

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
