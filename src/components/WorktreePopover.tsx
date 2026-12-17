import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  FolderPlus,
  Layers,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { baseName } from "../utils/paths";
import { filterWorktrees, sortWorktrees } from "../utils/sidebarOrder";
import { useI18n } from "../i18n/useI18n";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import { copyText } from "../utils/clipboard";

function abbreviatePath(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return cleaned;
  return `…/${parts.slice(-2).join("/")}`;
}

export interface WorktreePopoverProps {
  onOpenWorktreeAdd?: (branch?: string) => void;
  onOpenMerge?: (sourceBranch?: string, targetBranch?: string) => void;
  onOpenWorktreeMove?: (path: string) => void;
}

export function WorktreePopover({
  onOpenWorktreeAdd,
  onOpenMerge,
  onOpenWorktreeMove,
}: WorktreePopoverProps) {
  const { snapshot, activeWorktreePath, setActiveWorktree, executeNow } =
    useJustGitStore();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<{
    name: string;
    path: string;
    dirtyCount: number;
  } | null>(null);
  const [forceDelete, setForceDelete] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  const worktrees = snapshot?.worktrees ?? [];
  const activeWt = worktrees.find((w) => w.path === activeWorktreePath) ?? null;
  const searching = query.trim().length > 0;
  const shownWorktrees = filterWorktrees(sortWorktrees(worktrees), query);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(target)) {
        if (!contextMenu && !confirmDelete) setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !contextMenu && !confirmDelete) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, contextMenu, confirmDelete]);

  const openDeleteConfirm = (target: {
    name: string;
    path: string;
    dirtyCount: number;
  }) => {
    setForceDelete(false);
    setConfirmDelete(target);
  };

  const handleConfirmDelete = () => {
    if (!confirmDelete || !activeWorktreePath) return;
    const { path } = confirmDelete;
    setConfirmDelete(null);
    void executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "worktreeRemove", path, force: forceDelete },
    });
  };

  const triggerLabel = activeWt
    ? activeWt.isMain
      ? t("sidebar.mainTag")
      : baseName(activeWt.path)
    : t("sidebar.worktrees");

  return (
    <div ref={rootRef} className="relative flex items-center min-w-0">
      <button
        type="button"
        data-testid="context-worktree-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={activeWt?.path ?? t("sidebar.worktrees")}
        onClick={() => setOpen((v) => !v)}
        className={`h-[30px] max-w-[180px] px-2.5 rounded-[7px] flex items-center gap-1.5 text-[12.5px] font-medium transition cursor-pointer border ${
          open
            ? "bg-elevated border-strong text-ink"
            : "bg-elevated/75 border-subtle text-ink hover:bg-elevated hover:border-strong"
        }`}
      >
        <Layers className="w-3.5 h-3.5 shrink-0 text-lane-2" />
        <span className="truncate">{triggerLabel}</span>
        {activeWt?.isDirty && (
          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-wip/20 text-wip text-[10.5px] font-medium tabular-nums flex items-center justify-center shrink-0">
            {activeWt.dirtyCount}
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-ink-muted" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("sidebar.worktrees")}
          data-testid="worktree-popover"
          data-tauri-drag-region="false"
          className="linear-popover absolute left-0 top-[calc(100%+6px)] z-[90] w-[340px] max-h-[70vh] rounded-[10px] flex flex-col overflow-hidden select-none"
        >
          <div className="p-2.5 border-b border-subtle space-y-2">
            <div className="flex items-center justify-between text-[12px] font-medium text-ink px-0.5">
              <div className="flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-lane-2 shrink-0" />
                <span>{t("sidebar.worktrees")}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="worktree-prune"
                  title={t("worktree.prune")}
                  onClick={() => {
                    if (!activeWorktreePath) return;
                    // Prune only drops metadata for directories that are
                    // already gone, so it can go straight to the plan.
                    void executeNow({
                      id: crypto.randomUUID(),
                      worktreePath: activeWorktreePath,
                      kind: { type: "worktreePrune" },
                    });
                    setOpen(false);
                  }}
                  className="text-[11px] text-ink-dim hover:text-ink cursor-pointer"
                >
                  {t("worktree.prune")}
                </button>
                <span className="text-[11px] text-ink-dim tabular-nums">
                  {shownWorktrees.length}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 h-[30px] px-2.5 rounded-[7px] bg-canvas border border-subtle focus-within:border-accent/80 transition">
              <Search className="w-3.5 h-3.5 text-ink-dim shrink-0" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.stopPropagation();
                    setQuery("");
                  }
                }}
                placeholder={t("sidebar.searchPlaceholder")}
                aria-label={t("sidebar.searchAria")}
                data-testid="worktree-search"
                className="flex-1 min-w-0 bg-transparent text-[12px] text-ink placeholder:text-ink-dim outline-none"
              />
              {searching && (
                <button
                  onClick={() => setQuery("")}
                  title={t("sidebar.clearSearch")}
                  aria-label={t("sidebar.clearSearch")}
                  className="p-0.5 rounded text-ink-dim hover:text-ink cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div
            data-testid="worktree-list"
            className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1"
          >
            {searching && shownWorktrees.length === 0 && (
              <div className="px-2 py-2 text-[12px] text-ink-dim text-center">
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
                  onClick={() => {
                    void setActiveWorktree(wt.path);
                    setOpen(false);
                  }}
                  onContextMenu={(e) => {
                    const items: ContextMenuItem[] = [
                      {
                        id: "switch",
                        label: t("menu.worktree.switch"),
                        onSelect: () => {
                          void setActiveWorktree(wt.path);
                          setOpen(false);
                        },
                      },
                    ];
                    if (wt.branch) {
                      items.push({
                        id: "merge-into",
                        label: t("menu.worktree.mergeInto", {
                          branch: wt.branch,
                        }),
                        onSelect: () => {
                          setOpen(false);
                          onOpenMerge?.(undefined, wt.branch ?? undefined);
                        },
                      });
                    }
                    items.push(
                      {
                        id: "worktree-lock",
                        label: wt.locked
                          ? t("menu.worktree.unlock")
                          : t("menu.worktree.lock"),
                        disabled: !activeWorktreePath,
                        onSelect: () => {
                          if (!activeWorktreePath) return;
                          void executeNow({
                            id: crypto.randomUUID(),
                            worktreePath: activeWorktreePath,
                            kind: {
                              type: "worktreeLock",
                              path: wt.path,
                              locked: !wt.locked,
                            },
                          });
                          setOpen(false);
                        },
                      },
                      {
                        id: "worktree-move",
                        label: t("menu.worktree.move"),
                        disabled: !activeWorktreePath || wt.isMain,
                        onSelect: () => {
                          setOpen(false);
                          onOpenWorktreeMove?.(wt.path);
                        },
                      },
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
                            name: wt.branch ?? wt.path,
                            path: wt.path,
                            dirtyCount: wt.dirtyCount,
                          }),
                      }
                    );
                    openContextMenu(e, items);
                  }}
                  title={wt.path}
                  className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-[7px] cursor-pointer text-xs border transition ${
                    active
                      ? "bg-[var(--sel-bg)] border-[var(--sel-border)] text-[var(--sel-fg)]"
                      : "border-transparent text-ink hover:bg-canvas/75"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          active ? "bg-lane-2" : "bg-ink-dim/60"
                        }`}
                      />
                      <span className="truncate font-mono text-[12px] font-medium">
                        {wt.branch ?? t("sidebar.detached")}
                      </span>
                      {wt.isMain && (
                        <span className="text-[10px] px-1.5 py-px rounded-[4px] border border-subtle text-ink-dim shrink-0">
                          {t("sidebar.mainTag")}
                        </span>
                      )}
                    </div>
                    <div className="pl-3.5 text-[11px] font-mono text-ink-dim truncate">
                      {abbreviatePath(wt.path)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {wt.isDirty && (
                      <span
                        title={t("sidebar.dirtyTitle", {
                          count: wt.dirtyCount,
                        })}
                        className="min-w-[18px] h-[18px] px-1 rounded-full bg-wip/20 text-wip text-[10.5px] tabular-nums flex items-center justify-center font-medium"
                      >
                        {wt.dirtyCount}
                      </span>
                    )}
                    {!wt.isMain && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openDeleteConfirm({
                            name: wt.branch ?? wt.path,
                            path: wt.path,
                            dirtyCount: wt.dirtyCount,
                          });
                        }}
                        title={t("sidebar.removeWorktree")}
                        aria-label={t("sidebar.removeWorktreeAria", {
                          branch: wt.branch ?? wt.path,
                        })}
                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-[6px] text-ink-dim hover:text-danger hover:bg-canvas transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Dedicated footer action */}
          <div className="p-2 border-t border-subtle bg-surface/60">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenWorktreeAdd?.();
              }}
              className="w-full h-[32px] px-3 rounded-[7px] bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[12px] font-medium text-ink flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FolderPlus className="w-4 h-4 text-lane-2" />
              <span>{t("top.newWorktree")}</span>
            </button>
          </div>
        </div>
      )}

      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-[110] p-4">
          <div className="linear-popover rounded-[10px] max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-ink">
              {t("sidebar.removeWtConfirmTitle", { name: confirmDelete.name })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed break-all">
              {t("sidebar.removeWtConfirmBody", { path: confirmDelete.path })}
            </p>
            <label className="flex items-start gap-1.5 text-[12px] text-ink-muted select-none cursor-pointer">
              <input
                type="checkbox"
                checked={forceDelete}
                onChange={(e) => setForceDelete(e.target.checked)}
                data-testid="force-delete-check"
                className="accent-accent mt-0.5 cursor-pointer"
              />
              <span>
                {t("sidebar.removeWtForce", {
                  count: confirmDelete.dirtyCount,
                })}
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 h-8 rounded-[7px] text-xs bg-canvas hover:bg-elevated text-ink-muted hover:text-ink border border-subtle cursor-pointer transition"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleConfirmDelete}
                data-testid="confirm-delete"
                className="px-3.5 h-8 rounded-[7px] text-xs bg-danger hover:brightness-110 text-white font-medium cursor-pointer transition"
              >
                {t("sidebar.removeWtAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
