import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  GitBranch,
  Layers,
  Trash2,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

const COLLAPSE_KEY = "justgit:sidebar-collapsed";

type SectionKey = "worktrees" | "branches" | "remote";
type CollapsedState = Record<SectionKey, boolean>;

const DEFAULT_COLLAPSED: CollapsedState = {
  worktrees: false,
  branches: false,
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

function baseName(path: string | null): string {
  if (!path) return "";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function Sidebar() {
  const {
    snapshot,
    activeWorktreePath,
    focusedBranch,
    setActiveWorktree,
    setFocusedBranch,
    addOperation,
    executeNow,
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
      className="w-full flex items-center gap-1.5 px-1 py-1 text-[11px] font-medium text-ink-muted hover:text-ink cursor-pointer"
    >
      {collapsed[key] ? (
        <ChevronRight className="w-3 h-3 shrink-0" />
      ) : (
        <ChevronDown className="w-3 h-3 shrink-0" />
      )}
      {icon}
      <span className="truncate">{label}</span>
      {count !== undefined && <span className="text-ink-dim">({count})</span>}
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
    <aside className="w-[232px] shrink-0 border-r border-subtle bg-surface flex flex-col h-full overflow-y-auto">
      <section className="p-2.5 border-b border-subtle">
        {renderSectionHeader(
          "worktrees",
          <Layers className="w-3.5 h-3.5 text-lane-2 shrink-0" />,
          t("sidebar.worktrees"),
          worktrees.length
        )}
        {!collapsed.worktrees && (
          <div className="space-y-0.5 mt-1">
            {worktrees.map((wt) => {
              const active = wt.path === activeWorktreePath;
              return (
                <div
                  key={wt.path}
                  onClick={() => void setActiveWorktree(wt.path)}
                  title={wt.path}
                  className={`group flex items-center justify-between gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs border ${
                    active
                      ? "bg-elevated border-subtle text-ink"
                      : "border-transparent text-ink-muted hover:bg-elevated/60 hover:text-ink"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          active ? "bg-lane-0" : "bg-ink-dim/60"
                        }`}
                      />
                      <span className="truncate font-medium">
                        {wt.branch ?? t("sidebar.detached")}
                      </span>
                      {wt.isMain && (
                        <span className="text-[10px] px-1 rounded bg-elevated border border-subtle text-ink-dim shrink-0">
                          {t("sidebar.mainTag")}
                        </span>
                      )}
                    </div>
                    <div className="pl-3 text-[10px] font-mono text-ink-dim truncate">
                      {abbreviatePath(wt.path)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {wt.isDirty && (
                      <span
                        title={t("sidebar.dirtyTitle", { count: wt.dirtyCount })}
                        className="min-w-[18px] h-[18px] px-1 rounded-full bg-wip/20 text-wip text-[10px] flex items-center justify-center font-medium"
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
                        className="opacity-0 group-hover:opacity-100 p-1 rounded text-ink-dim hover:text-danger hover:bg-surface"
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

      <section className="p-2.5 border-b border-subtle">
        {renderSectionHeader(
          "branches",
          <GitBranch className="w-3.5 h-3.5 text-lane-1 shrink-0" />,
          t("sidebar.branches"),
          branches.length
        )}
        {!collapsed.branches && (
          <div className="space-y-0.5 mt-1">
            {branches.map((b) => {
              const isCurrent = b.isCurrent || b.name === currentBranch;
              const checkedOutElsewhere = !!b.checkedOutIn && !isCurrent;
              const focused = focusedBranch === b.name;
              return (
                <div
                  key={b.name}
                  onClick={() =>
                    setFocusedBranch(focused ? null : b.name)
                  }
                  title={
                    focused
                      ? t("sidebar.focusActiveTitle", { branch: b.name })
                      : t("sidebar.focusTitle")
                  }
                  className={`group flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs cursor-pointer ${
                    focused
                      ? "bg-elevated text-ink ring-1 ring-wip/40"
                      : isCurrent
                        ? "bg-elevated/70 text-ink"
                        : "text-ink-muted hover:bg-elevated/60 hover:text-ink"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isCurrent
                          ? "bg-lane-0"
                          : focused
                            ? "bg-wip"
                            : "border border-ink-dim/70 bg-transparent"
                      }`}
                    />
                    <span className="truncate font-mono text-[11px]">{b.name}</span>
                  </div>
                  {!isCurrent && !checkedOutElsewhere && activeWorktreePath && (
                    <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmBranch(b.name);
                        }}
                        title={t("sidebar.switchTitle")}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-elevated hover:bg-subtle text-ink cursor-pointer"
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
                        className="p-0.5 rounded text-ink-dim hover:text-danger cursor-pointer"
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

      <section className="p-2.5 flex-1">
        {renderSectionHeader(
          "remote",
          <Cloud className="w-3.5 h-3.5 shrink-0" />,
          t("sidebar.remoteStash")
        )}
        {!collapsed.remote && (
          <div className="px-2 py-2 mt-1 rounded-md border border-dashed border-subtle text-[11px] text-ink-dim space-y-1.5">
            <p>{t("sidebar.m3Placeholder")}</p>
            <p className="font-mono text-[10px]">{t("sidebar.m3Hint")}</p>
          </div>
        )}
      </section>

      {confirmBranch && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-xl max-w-md w-full p-5 space-y-3 shadow-2xl">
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
                className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => void handleConfirmSwitch()}
                className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold cursor-pointer"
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
