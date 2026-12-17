import { useEffect, useRef, useState } from "react";
import {
  Cherry,
  Cloud,
  Download,
  GitMerge,
  GitPullRequest,
  ListChecks,
  Loader2,
  RefreshCw,
  Settings,
  Terminal,
  Upload,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { usePrStore } from "../store/usePrStore";
import { useI18n } from "../i18n/useI18n";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { SidebarToggle } from "./SidebarToggle";
import { WorktreePopover } from "./WorktreePopover";
import { BranchPopover, type BranchPopoverProps } from "./BranchPopover";
import { PrListSection } from "./pr/PrListSection";
import { RemoteStashPanel } from "./RemoteStashPanel";
import { TagsSection } from "./TagsSection";

export interface TopContextBarProps extends BranchPopoverProps {
  onOpenTagCreate?: () => void;
  onOpenSettings?: () => void;
  onOpenGithubSettings?: () => void;
  onOpenStashBranch?: (index: number) => void;
  onOpenRemoteManage?: () => void;
  onOpenWorktreeMove?: (path: string) => void;
}

export function TopContextBar({
  onOpenBranchCreate,
  onOpenMerge,
  onOpenCherryPick,
  onOpenWorktreeAdd,
  onOpenBranchRename,
  onOpenCompare,
  onOpenSetUpstream,
  onOpenTagCreate,
  onOpenSettings,
  onOpenGithubSettings,
  onOpenStashBranch,
  onOpenRemoteManage,
  onOpenWorktreeMove,
}: TopContextBarProps) {
  const {
    snapshot,
    activeWorktreePath,
    planSidebarOpen,
    planQueue,
    terminalOpen,
    settings,
    setPlanSidebarOpen,
    setTerminalOpen,
    refreshRepo,
    executeNow,
  } = useJustGitStore();
  const { branchPr, branchPrBranch, loadBranchPr, openPr } = usePrStore();
  const { t } = useI18n();

  const [openPanel, setOpenPanel] = useState<"pr" | "remote" | null>(null);
  const [syncingOp, setSyncingOp] = useState<"pull" | "push" | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const prRef = useRef<HTMLDivElement>(null);
  const remoteRef = useRef<HTMLDivElement>(null);

  const worktreePath = activeWorktreePath ?? snapshot?.repoPath ?? "";
  const branch = snapshot?.activeStatus.branch ?? null;
  const ahead = snapshot?.activeStatus.ahead ?? 0;
  const behind = snapshot?.activeStatus.behind ?? 0;
  const remotes = snapshot?.remotes ?? [];
  const defaultRemote = remotes[0] ?? "";
  const stashCount = snapshot?.stashes?.length ?? 0;

  // Keep current-branch PR status fresh for the top bar badge even when the PR popover is closed.
  useEffect(() => {
    if (!worktreePath) return;
    void loadBranchPr(worktreePath, branch);
  }, [worktreePath, branch, loadBranchPr]);

  useEffect(() => {
    if (!openPanel) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        openPanel === "pr" &&
        prRef.current &&
        !prRef.current.contains(target)
      ) {
        setOpenPanel(null);
      }
      if (
        openPanel === "remote" &&
        remoteRef.current &&
        !remoteRef.current.contains(target)
      ) {
        setOpenPanel(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPanel(null);
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openPanel]);

  const quickSync = async (type: "pull" | "push") => {
    if (!worktreePath || !defaultRemote || syncingOp) return;
    setSyncingOp(type);
    try {
      await executeNow({
        id: crypto.randomUUID(),
        worktreePath,
        kind:
          type === "pull"
            ? {
                type: "pull",
                remote: defaultRemote,
                mode: settings.global.pullMode,
              }
            : {
                type: "push",
                remote: defaultRemote,
                branch: branch ?? "",
                setUpstream: settings.global.pushSetUpstream,
              },
      });
    } finally {
      setSyncingOp(null);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshRepo();
    } finally {
      setRefreshing(false);
    }
  };

  const actionBtn =
    "h-[30px] px-2.5 rounded-[7px] text-[12px] font-medium flex items-center gap-1.5 border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
  const surfaceBtn =
    `${actionBtn} bg-elevated/75 border-subtle text-ink hover:bg-elevated hover:border-strong`;
  const iconBtn =
    "h-[30px] w-[30px] rounded-[7px] flex items-center justify-center bg-elevated/60 border border-subtle text-ink-muted hover:text-ink hover:bg-elevated hover:border-strong transition cursor-pointer";

  const hasBranchPr = !!branchPr && branchPrBranch === branch;

  return (
    <header
      data-testid="top-context-bar"
      data-tauri-drag-region="deep"
      className="h-[46px] pl-(--titlebar-inset) pr-3 bg-app flex items-center justify-between gap-2 shrink-0 select-none"
    >
      {/* Left: sidebar toggle + Project / Worktree / Branch breadcrumb */}
      <div className="flex items-center gap-1.5 min-w-0">
        <SidebarToggle />
        <ProjectSwitcher />
        <span className="text-ink-dim/60 text-[13px] select-none">/</span>
        <WorktreePopover
          onOpenWorktreeAdd={onOpenWorktreeAdd}
          onOpenMerge={onOpenMerge}
          onOpenWorktreeMove={onOpenWorktreeMove}
        />
        <span className="text-ink-dim/60 text-[13px] select-none">/</span>
        <BranchPopover
          onOpenBranchCreate={onOpenBranchCreate}
          onOpenMerge={onOpenMerge}
          onOpenCherryPick={onOpenCherryPick}
          onOpenWorktreeAdd={onOpenWorktreeAdd}
          onOpenBranchRename={onOpenBranchRename}
          onOpenCompare={onOpenCompare}
          onOpenSetUpstream={onOpenSetUpstream}
        />
      </div>

      {/* Right: Merge & Cherry-pick / Sync / Remote·Stash / PR / Refresh / Plan / Settings */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Primary cross-branch actions */}
        <button
          type="button"
          onClick={() => onOpenMerge?.()}
          title={t("top.mergeBranch")}
          aria-label={t("top.mergeBranch")}
          className={surfaceBtn}
        >
          <GitMerge className="w-3.5 h-3.5 text-lane-1 shrink-0" />
          <span className="hidden xl:inline">{t("top.mergeBranch")}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenCherryPick?.()}
          title={t("top.cherryPick")}
          aria-label={t("top.cherryPick")}
          className={surfaceBtn}
        >
          <Cherry className="w-3.5 h-3.5 text-lane-4 shrink-0" />
          <span className="hidden 2xl:inline">{t("top.cherryPick")}</span>
        </button>

        <div className="w-px h-4 bg-subtle mx-0.5" />

        {defaultRemote && (
          <div className="flex items-center rounded-[7px] bg-elevated/75 border border-subtle overflow-hidden">
            <button
              type="button"
              disabled={syncingOp !== null}
              aria-busy={syncingOp === "pull"}
              onClick={() => void quickSync("pull")}
              title={t("sidebar.pullTitle")}
              className="h-[28px] px-2.5 text-[12px] font-medium text-ink hover:bg-elevated disabled:opacity-60 disabled:cursor-wait flex items-center gap-1.5 transition cursor-pointer"
            >
              {syncingOp === "pull" ? (
                <Loader2 className="w-3.5 h-3.5 text-accent animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5 text-ink-muted" />
              )}
              <span>{t("sidebar.pull")}</span>
              {behind > 0 && (
                <span className="text-[10.5px] font-mono tabular-nums text-wip">
                  {behind}
                </span>
              )}
            </button>
            <div className="w-px h-4 bg-subtle" />
            <button
              type="button"
              disabled={syncingOp !== null}
              aria-busy={syncingOp === "push"}
              onClick={() => void quickSync("push")}
              title={t("sidebar.pushTitle")}
              className="h-[28px] px-2.5 text-[12px] font-medium text-ink hover:bg-elevated disabled:opacity-60 disabled:cursor-wait flex items-center gap-1.5 transition cursor-pointer"
            >
              {syncingOp === "push" ? (
                <Loader2 className="w-3.5 h-3.5 text-accent animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-ink-muted" />
              )}
              <span>{t("sidebar.push")}</span>
              {ahead > 0 && (
                <span className="text-[10.5px] font-mono tabular-nums text-lane-2">
                  {ahead}
                </span>
              )}
            </button>
          </div>
        )}

        {/* Remote & Stash Popover */}
        <div ref={remoteRef} className="relative">
          <button
            type="button"
            data-testid="remote-popover-trigger"
            aria-haspopup="dialog"
            aria-expanded={openPanel === "remote"}
            onClick={() =>
              setOpenPanel((cur) => (cur === "remote" ? null : "remote"))
            }
            title={t("sidebar.remoteStash")}
            className={`${actionBtn} ${
              openPanel === "remote"
                ? "bg-elevated border-strong text-ink"
                : "bg-elevated/60 border-subtle text-ink hover:bg-elevated hover:border-strong"
            }`}
          >
            <Cloud className="w-4 h-4 text-lane-5" />
            {stashCount > 0 && (
              <span className="text-[10.5px] px-1.5 rounded-full bg-canvas border border-subtle text-ink-muted tabular-nums">
                {stashCount}
              </span>
            )}
          </button>

          {openPanel === "remote" && (
            <div
              role="dialog"
              aria-label={t("sidebar.remoteStash")}
              data-testid="remote-popover"
              data-tauri-drag-region="false"
              className="linear-popover absolute right-0 top-[calc(100%+6px)] z-[90] w-[350px] max-h-[70vh] overflow-y-auto rounded-[10px] p-2.5 select-none"
            >
              <div className="px-1.5 pb-2 mb-1.5 border-b border-subtle flex items-center gap-1.5 text-[12px] font-medium text-ink">
                <Cloud className="w-4 h-4 text-lane-5" />
                <span>{t("sidebar.remoteStash")}</span>
              </div>
              <RemoteStashPanel
                onOpenBranchCreate={(sp) => {
                  setOpenPanel(null);
                  onOpenBranchCreate?.(sp);
                }}
                onOpenStashBranch={(index) => {
                  setOpenPanel(null);
                  onOpenStashBranch?.(index);
                }}
                onOpenRemoteManage={() => {
                  setOpenPanel(null);
                  onOpenRemoteManage?.();
                }}
              />
              <div className="my-2 border-t border-subtle" />
              <TagsSection
                onOpenTagCreate={() => {
                  setOpenPanel(null);
                  onOpenTagCreate?.();
                }}
              />
            </div>
          )}
        </div>

        {/* PR Popover */}
        <div ref={prRef} className="relative">
          <button
            type="button"
            data-testid="pr-popover-trigger"
            aria-haspopup="dialog"
            aria-expanded={openPanel === "pr"}
            onClick={() => setOpenPanel((cur) => (cur === "pr" ? null : "pr"))}
            title={t("sidebar.prs")}
            className={`${actionBtn} ${
              openPanel === "pr"
                ? "bg-elevated border-strong text-ink"
                : hasBranchPr
                  ? "bg-accent/18 border-accent/45 text-ink hover:bg-accent/28"
                  : "bg-elevated/60 border-subtle text-ink hover:bg-elevated hover:border-strong"
            }`}
          >
            <GitPullRequest className="w-4 h-4 text-lane-0" />
            <span>PR</span>
            {hasBranchPr && branchPr && (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenPanel(null);
                  void openPr(worktreePath, branchPr.number);
                }}
                className="font-mono text-[11px] text-accent hover:underline"
              >
                #{branchPr.number}
              </span>
            )}
          </button>

          {openPanel === "pr" && (
            <div
              role="dialog"
              aria-label={t("sidebar.prs")}
              data-testid="pr-popover"
              data-tauri-drag-region="false"
              className="linear-popover absolute right-0 top-[calc(100%+6px)] z-[90] w-[360px] max-h-[72vh] overflow-y-auto rounded-[10px] p-2.5 select-none"
            >
              <div className="px-1.5 pb-2 mb-1.5 border-b border-subtle flex items-center gap-1.5 text-[12px] font-medium text-ink">
                <GitPullRequest className="w-4 h-4 text-lane-0" />
                <span>{t("sidebar.prs")}</span>
              </div>
              <PrListSection
                worktreePath={worktreePath}
                onOpenGithubSettings={() => {
                  setOpenPanel(null);
                  onOpenGithubSettings?.();
                }}
              />
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={refreshing}
          aria-busy={refreshing}
          onClick={() => void handleRefresh()}
          title={t("top.refreshTitle")}
          aria-label={t("top.refresh")}
          className={`${iconBtn} disabled:opacity-60 disabled:cursor-wait`}
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin text-accent" : ""}`} />
        </button>

        <button
          type="button"
          data-testid="terminal-toggle"
          onClick={() => setTerminalOpen(!terminalOpen)}
          aria-pressed={terminalOpen}
          title={t("top.terminal")}
          className={`${actionBtn} ${
            terminalOpen
              ? "bg-elevated border-strong text-ink"
              : "bg-elevated/60 border-subtle text-ink hover:bg-elevated hover:border-strong"
          }`}
        >
          <Terminal className="w-4 h-4 text-accent" />
          <span>{t("top.terminal")}</span>
        </button>

        <button
          type="button"
          onClick={() => setPlanSidebarOpen(!planSidebarOpen)}
          aria-pressed={planSidebarOpen}
          title={planSidebarOpen ? t("plan.collapse") : t("plan.expand")}
          className={`${actionBtn} ${
            planQueue.length > 0
              ? "linear-btn-primary border-transparent"
              : planSidebarOpen
                ? "bg-elevated border-strong text-ink"
                : "bg-elevated/60 border-subtle text-ink hover:bg-elevated hover:border-strong"
          }`}
        >
          <ListChecks className="w-4 h-4" />
          <span className="tabular-nums">
            {t("top.planCount", { count: planQueue.length })}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={t("top.settings")}
          aria-label={t("top.settings")}
          className={iconBtn}
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
