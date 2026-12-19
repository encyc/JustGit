import { ChevronDown, GitBranch, GitMerge, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { useJustGitStore } from "../store/useJustGitStore";
import { copyText } from "../utils/clipboard";
import { baseName } from "../utils/paths";
import { filterBranches, sortBranches } from "../utils/sidebarOrder";
import { ActionConfirmDialog } from "./ActionConfirmDialog";
import { ContextMenuHost, type ContextMenuItem, useContextMenu } from "./ContextMenu";

export interface BranchPopoverProps {
  onOpenBranchCreate?: (startPoint?: string) => void;
  onOpenMerge?: (sourceBranch?: string, targetBranch?: string) => void;
  onOpenCherryPick?: (commits?: string[], sourceBranch?: string) => void;
  onOpenWorktreeAdd?: (branch?: string) => void;
  onOpenBranchRename?: (branch: string) => void;
  onOpenCompare?: (base: string, head: string) => void;
  onOpenSetUpstream?: (branch: string) => void;
  onOpenRebaseInteractive?: (branch: string) => void;
}

export function BranchPopover({
  onOpenBranchCreate,
  onOpenMerge,
  onOpenCherryPick,
  onOpenWorktreeAdd,
  onOpenBranchRename,
  onOpenCompare,
  onOpenSetUpstream,
  onOpenRebaseInteractive,
}: BranchPopoverProps) {
  const { snapshot, activeWorktreePath, focusedBranch, setFocusedBranch, executeNow } =
    useJustGitStore();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmBranch, setConfirmBranch] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [pendingRebase, setPendingRebase] = useState<string | null>(null);
  const [forceDelete, setForceDelete] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const { menu: contextMenu, open: openContextMenu, close: closeContextMenu } = useContextMenu();

  const branches = snapshot?.branches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;
  const searching = query.trim().length > 0;
  const shownBranches = filterBranches(sortBranches(branches), query);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(target)) {
        if (!contextMenu && !confirmDelete && !confirmBranch && !pendingRebase) {
          setOpen(false);
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !contextMenu &&
        !confirmDelete &&
        !confirmBranch &&
        !pendingRebase
      ) {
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
  }, [open, contextMenu, confirmDelete, confirmBranch, pendingRebase]);

  const handleConfirmSwitch = async () => {
    if (!confirmBranch || !activeWorktreePath) return;
    const branch = confirmBranch;
    setConfirmBranch(null);
    setOpen(false);
    await executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "branchSwitch", branch },
    });
  };

  const openDeleteConfirm = (branchName: string) => {
    setForceDelete(false);
    setConfirmDelete(branchName);
  };

  const handleConfirmDelete = () => {
    if (!confirmDelete || !activeWorktreePath) return;
    const branch = confirmDelete;
    setConfirmDelete(null);
    void executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "branchDelete", branch, force: forceDelete },
    });
  };

  return (
    <div ref={rootRef} className="relative flex items-center gap-1.5 min-w-0">
      <button
        type="button"
        data-testid="context-branch-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={currentBranch ?? t("sidebar.detached")}
        onClick={() => setOpen((v) => !v)}
        className={`h-[30px] max-w-[220px] px-2.5 rounded-[7px] flex items-center gap-1.5 text-[12.5px] font-medium transition cursor-pointer border ${
          open
            ? "bg-elevated border-strong text-ink"
            : "bg-elevated/75 border-subtle text-ink hover:bg-elevated hover:border-strong"
        }`}
      >
        <GitBranch className="w-3.5 h-3.5 shrink-0 text-accent" />
        <span className="truncate font-mono text-[12px]">
          {currentBranch ?? t("sidebar.detached")}
        </span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-ink-muted" />
      </button>

      {focusedBranch && (
        <button
          type="button"
          onClick={() => setFocusedBranch(null)}
          title={t("sidebar.focusActiveTitle", { branch: focusedBranch })}
          className="h-[28px] px-2.5 rounded-[7px] bg-accent/18 border border-accent/40 text-[11.5px] text-ink flex items-center gap-1 hover:bg-accent/28 transition cursor-pointer max-w-[140px]"
        >
          <span className="truncate font-mono">{focusedBranch}</span>
          <X className="w-3.5 h-3.5 shrink-0 text-ink-muted" />
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={t("sidebar.branches")}
          data-testid="branch-popover"
          data-tauri-drag-region="false"
          className="linear-popover absolute left-0 top-[calc(100%+6px)] z-[90] w-[380px] max-h-[70vh] rounded-[10px] flex flex-col overflow-hidden select-none"
        >
          <div className="p-2.5 border-b border-subtle space-y-2">
            <div className="flex items-center justify-between text-[12px] font-medium text-ink px-0.5">
              <div className="flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-lane-1 shrink-0" />
                <span>{t("sidebar.branches")}</span>
              </div>
              <span className="text-[11px] text-ink-dim tabular-nums">{shownBranches.length}</span>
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
                data-testid="sidebar-search"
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

          <div data-testid="branch-list" className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
            {searching && shownBranches.length === 0 && (
              <div className="px-2 py-2 text-[12px] text-ink-dim text-center">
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
                      new Set([currentBranch, "main"].filter((v): v is string => !!v)),
                    );
                    const items: ContextMenuItem[] = [
                      {
                        id: "focus",
                        label: focused ? t("menu.branch.unfocus") : t("menu.branch.focus"),
                        onSelect: () => setFocusedBranch(focused ? null : b.name),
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
                          label: t("menu.branch.mergeOthersInto", { target }),
                          onSelect: () => {
                            setOpen(false);
                            onOpenMerge?.(undefined, target);
                          },
                        });
                      } else {
                        items.push({
                          id: `merge-${target}`,
                          label: t("menu.branch.mergeInto", { target }),
                          onSelect: () => {
                            setOpen(false);
                            onOpenMerge?.(b.name, target);
                          },
                        });
                      }
                    }
                    items.push(
                      {
                        id: "cherry-pick",
                        label: t("menu.branch.cherryPick"),
                        onSelect: () => {
                          setOpen(false);
                          onOpenCherryPick?.(undefined, b.name);
                        },
                      },
                      {
                        id: "rename",
                        label: t("menu.branch.rename"),
                        onSelect: () => {
                          setOpen(false);
                          onOpenBranchRename?.(b.name);
                        },
                      },
                      {
                        id: "upstream",
                        label: t("menu.setUpstream"),
                        onSelect: () => {
                          setOpen(false);
                          onOpenSetUpstream?.(b.name);
                        },
                      },
                      {
                        id: "compare",
                        label: t("menu.branch.compare", {
                          current: currentBranch ?? "",
                        }),
                        disabled: isCurrent || checkedOutElsewhere || !currentBranch,
                        onSelect: () => {
                          if (!currentBranch) return;
                          setOpen(false);
                          onOpenCompare?.(currentBranch, b.name);
                        },
                      },
                      {
                        id: "rebase-interactive",
                        label: t("menu.branch.rebaseInteractive"),
                        disabled: isCurrent || checkedOutElsewhere,
                        onSelect: () => {
                          setOpen(false);
                          onOpenRebaseInteractive?.(b.name);
                        },
                      },
                      {
                        id: "rebase",
                        label: t("menu.branch.rebase", {
                          current: currentBranch ?? "",
                        }),
                        disabled:
                          isCurrent || checkedOutElsewhere || !activeWorktreePath || !currentBranch,
                        onSelect: () => {
                          if (!activeWorktreePath || !currentBranch) return;
                          setPendingRebase(b.name);
                          setOpen(false);
                        },
                      },
                      {
                        id: "new-worktree",
                        label: t("menu.branch.newWorktree"),
                        disabled: !!b.checkedOutIn || isCurrent,
                        onSelect: () => {
                          setOpen(false);
                          onOpenWorktreeAdd?.(b.name);
                        },
                      },
                      {
                        id: "new-from-branch",
                        label: t("menu.branch.newFrom"),
                        onSelect: () => {
                          setOpen(false);
                          onOpenBranchCreate?.(b.name);
                        },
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
                        disabled: isCurrent || checkedOutElsewhere || !activeWorktreePath,
                        onSelect: () => openDeleteConfirm(b.name),
                      },
                    );
                    openContextMenu(e, items);
                  }}
                  title={
                    focused
                      ? t("sidebar.focusActiveTitle", { branch: b.name })
                      : t("sidebar.focusTitle")
                  }
                  className={`group h-[32px] px-2.5 flex items-center justify-between gap-2 rounded-[7px] text-[12px] cursor-pointer border transition ${
                    focused
                      ? "bg-[var(--sel-bg)] border-[var(--sel-border)] text-[var(--sel-fg)]"
                      : isCurrent
                        ? "bg-canvas/85 border-subtle text-ink"
                        : "border-transparent text-ink-muted hover:bg-canvas/75 hover:text-ink"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isCurrent
                          ? "bg-lane-0"
                          : focused
                            ? "bg-accent"
                            : "border border-ink-dim/70 bg-transparent"
                      }`}
                    />
                    <span className="truncate font-mono text-[12px]">{b.name}</span>
                  </div>
                  {!isCurrent && !checkedOutElsewhere && activeWorktreePath && (
                    <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(false);
                          onOpenMerge?.(b.name, currentBranch ?? undefined);
                        }}
                        title={t("top.mergeBranch")}
                        aria-label={`${t("top.mergeBranch")} ${b.name}`}
                        className="p-1.5 rounded-[6px] text-ink-dim hover:text-ink hover:bg-canvas cursor-pointer"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmBranch(b.name);
                        }}
                        title={t("sidebar.switchTitle")}
                        className="text-[11px] px-2 h-[22px] rounded-[6px] bg-canvas border border-subtle hover:border-strong text-ink font-medium cursor-pointer"
                      >
                        {t("sidebar.switch")}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openDeleteConfirm(b.name);
                        }}
                        title={t("sidebar.deleteBranch")}
                        aria-label={t("sidebar.deleteBranchAria", {
                          branch: b.name,
                        })}
                        className="p-1.5 rounded-[6px] text-ink-dim hover:text-danger hover:bg-canvas cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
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
                onOpenBranchCreate?.();
              }}
              className="w-full h-[32px] px-3 rounded-[7px] bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[12px] font-medium text-ink flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="w-4 h-4 text-accent" />
              <span>{t("top.newBranch")}</span>
            </button>
          </div>
        </div>
      )}

      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-[110] p-4">
          <div className="linear-popover rounded-[10px] max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-ink">
              {t("sidebar.deleteConfirmTitle", { name: confirmDelete })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed break-all">
              {t("sidebar.deleteConfirmBody")}
            </p>
            <label className="flex items-start gap-1.5 text-[12px] text-ink-muted select-none cursor-pointer">
              <input
                type="checkbox"
                checked={forceDelete}
                onChange={(e) => setForceDelete(e.target.checked)}
                data-testid="force-delete-check"
                className="accent-accent mt-0.5 cursor-pointer"
              />
              <span>{t("sidebar.deleteForce")}</span>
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
                {t("sidebar.deleteAction")}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmBranch && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-[110] p-4">
          <div className="linear-popover rounded-[10px] max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-ink">{t("sidebar.switchConfirmTitle")}</h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("sidebar.switchConfirmBody", {
                worktree: baseName(activeWorktreePath),
                current: currentBranch ?? "HEAD",
                branch: confirmBranch,
              })}
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmBranch(null)}
                className="px-3.5 h-8 rounded-[7px] text-xs bg-canvas hover:bg-elevated text-ink-muted hover:text-ink border border-subtle cursor-pointer transition"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => void handleConfirmSwitch()}
                className="linear-btn-primary px-3.5 h-8 rounded-[7px] text-xs font-medium cursor-pointer transition"
              >
                {t("sidebar.switchConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingRebase && currentBranch && (
        <ActionConfirmDialog
          title={t("confirm.rebase.title", {
            current: currentBranch,
            branch: pendingRebase,
          })}
          detail={t("confirm.rebase.body", { branch: pendingRebase })}
          confirmLabel={t("confirm.action.startRebase")}
          danger
          onCancel={() => setPendingRebase(null)}
          onConfirm={() => {
            const upstream = pendingRebase;
            setPendingRebase(null);
            if (!upstream || !activeWorktreePath) return;
            void executeNow({
              id: crypto.randomUUID(),
              worktreePath: activeWorktreePath,
              kind: { type: "rebase", upstream },
            });
          }}
        />
      )}
    </div>
  );
}
