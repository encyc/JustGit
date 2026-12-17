import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertOctagon, AlertTriangle, CheckCircle2, X } from "lucide-react";
import { usePrStore } from "./store/usePrStore";
import type { RepoChangedEvent } from "./types/git";
import { useI18n } from "./i18n/useI18n";
import { ProjectHub } from "./components/ProjectHub";
import { Sidebar } from "./components/Sidebar";
import { EditorTabs } from "./components/EditorTabs";
import { WorkspaceTabs } from "./components/WorkspaceTabs";
import { DiffViewer } from "./components/DiffViewer";
import { PlanSidebar } from "./components/PlanSidebar";
import { TerminalPanel } from "./components/TerminalPanel";
import { TopContextBar } from "./components/TopContextBar";
import { ConflictResolver } from "./components/ConflictResolver";
import { ResizableRail, usePaneWidth } from "./components/ResizableRail";
import { useJustGitStore } from "./store/useJustGitStore";
import { SettingsModal, type SettingsTab } from "./components/settings/SettingsModal";
import {
  BranchCreateModal,
  BranchRenameModal,
  UpstreamModal,
  StashBranchModal,
  RemoteManageModal,
  WorktreeMoveModal,
  MergeModal,
  TagModal,
  WorktreeAddModal,
  ResetModal,
} from "./components/GuidedModals";
import {
  FileHistoryModal,
  CompareModal,
} from "./components/InspectorModals";
import { CherryPickModal } from "./components/CherryPickModal";
import { CherryPickResultDialog } from "./components/CherryPickResultDialog";

export default function App() {
  const {
    activeView,
    gitVersionError,
    settings,
    execution,
    errorBanner,
    toast,
    sidebarOpen,
    planSidebarOpen,
    terminalOpen,
    clearError,
    clearToast,
    checkVersion,
    loadSettings,
    refreshRepo,
    rollbackWholePlan,
    setPlanSidebarOpen,
  } = useJustGitStore();
  const { t, pick } = useI18n();
  const sidebarPane = usePaneWidth("sidebar");
  const planPane = usePaneWidth("plan");

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSource, setMergeSource] = useState<string | null>(null);
  const [mergeTarget, setMergeTarget] = useState<string | null>(null);
  const [branchOpen, setBranchOpen] = useState(false);
  const [branchStartPoint, setBranchStartPoint] = useState<string | null>(null);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameFrom, setRenameFrom] = useState<string | null>(null);
  const [upstreamOpen, setUpstreamOpen] = useState(false);
  const [upstreamBranch, setUpstreamBranch] = useState<string | null>(null);
  const [stashBranchOpen, setStashBranchOpen] = useState(false);
  const [stashBranchIndex, setStashBranchIndex] = useState<number | null>(null);
  const [remoteManageOpen, setRemoteManageOpen] = useState(false);
  const [worktreeMoveOpen, setWorktreeMoveOpen] = useState(false);
  const [worktreeMoveFrom, setWorktreeMoveFrom] = useState<string | null>(null);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [fileHistoryPath, setFileHistoryPath] = useState<string | null>(null);
  const [compareRefs, setCompareRefs] = useState<{
    base: string;
    head: string;
  } | null>(null);
  const [cherryPickOpen, setCherryPickOpen] = useState(false);
  const [cherryPickCommits, setCherryPickCommits] = useState<string[] | null>(null);
  const [cherryPickSource, setCherryPickSource] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 1200
  );

  useEffect(() => {
    void checkVersion();
    void loadSettings();
    void useJustGitStore.getState().checkForUpdate(true);
    let unlisten: (() => void) | undefined;
    void listen<RepoChangedEvent>("repo-changed", (event) => {
      const paths = Array.isArray(event?.payload?.paths)
        ? event.payload.paths
        : undefined;
      void refreshRepo(paths);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {
        // 非 Tauri 环境（如浏览器测试）下无事件通道
      });
    return () => {
      if (unlisten) unlisten();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (narrow) setPlanSidebarOpen(false);
  }, [narrow, setPlanSidebarOpen]);

  useEffect(() => {
    const handleResize = () => setNarrow(window.innerWidth < 1200);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const repoPathForPr = useJustGitStore((s) => s.repoPath);
  const worktreePathForPr = useJustGitStore((s) => s.activeWorktreePath);
  const branchForPr = useJustGitStore((s) => s.snapshot?.activeStatus.branch ?? null);
  const headForPr = useJustGitStore((s) => s.snapshot?.activeStatus.headOid ?? null);
  useEffect(() => {
    const worktreePath = worktreePathForPr ?? repoPathForPr;
    if (worktreePath) {
      usePrStore.getState().syncWorktree(worktreePath);
    }
    if (!worktreePath || activeView !== "workspace") {
      void usePrStore.getState().loadBranchPr("", null);
      return;
    }
    void usePrStore.getState().loadBranchPr(worktreePath, branchForPr);
  }, [worktreePathForPr, repoPathForPr, activeView, branchForPr, headForPr]);

  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const theme = settings.global.theme;
      const resolved =
        theme === "system" ? (mq.matches ? "dark" : "light") : theme;
      root.dataset.theme = resolved;
    };
    apply();
    if (settings.global.theme === "system") {
      mq.addEventListener?.("change", apply);
      return () => mq.removeEventListener?.("change", apply);
    }
  }, [settings.global.theme]);

  useEffect(() => {
    document.documentElement.lang = settings.global.locale;
  }, [settings.global.locale]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => clearToast(), 3000);
    return () => clearTimeout(timer);
  }, [toast, clearToast]);

  useEffect(() => {
    if (!errorBanner) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearError();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [errorBanner, clearError]);

  const isConflict = execution?.state === "conflictPaused";
  const needsRecovery =
    execution?.state === "failed" ||
    execution?.state === "recovery" ||
    execution?.state === "executing";

  return (
    <div className="h-screen w-screen flex flex-col bg-app text-ink overflow-hidden">
      {activeView === "projects" ? (
        <ProjectHub onOpenSettings={() => setSettingsOpen(true)} />
      ) : (
        <>
          <TopContextBar
            onOpenBranchCreate={(startPoint) => {
              setBranchStartPoint(startPoint ?? null);
              setBranchOpen(true);
            }}
            onOpenMerge={(sourceBranch, targetBranch) => {
              setMergeSource(sourceBranch ?? null);
              setMergeTarget(targetBranch ?? null);
              setMergeOpen(true);
            }}
            onOpenCherryPick={(commits, sourceBranch) => {
              setCherryPickCommits(commits ?? null);
              setCherryPickSource(sourceBranch ?? null);
              setCherryPickOpen(true);
            }}
            onOpenWorktreeAdd={(branch) => {
              setWorktreeBranch(branch ?? null);
              setWorktreeOpen(true);
            }}
            onOpenBranchRename={(branch) => {
              setRenameFrom(branch);
              setRenameOpen(true);
            }}
            onOpenSetUpstream={(branch) => {
              setUpstreamBranch(branch);
              setUpstreamOpen(true);
            }}
            onOpenStashBranch={(index) => {
              setStashBranchIndex(index);
              setStashBranchOpen(true);
            }}
            onOpenRemoteManage={() => setRemoteManageOpen(true)}
            onOpenWorktreeMove={(path) => {
              setWorktreeMoveFrom(path);
              setWorktreeMoveOpen(true);
            }}
            onOpenCompare={(base, head) =>
              setCompareRefs({ base, head })
            }
            onOpenTagCreate={() => setTagModalOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenGithubSettings={() => {
              setSettingsTab("providers");
              setSettingsOpen(true);
            }}
          />

          <div className="flex-1 min-h-0 flex flex-col bg-app">
            <div className="flex-1 min-h-0 flex relative">
              {sidebarOpen && (
                <ResizableRail
                  id="sidebar"
                  side="left"
                  className="relative"
                  reserved={planSidebarOpen ? planPane.width : 0}
                  label={t("sidebar.resize")}
                  {...sidebarPane}
                >
                  <Sidebar
                    onOpenBranchCreate={(startPoint) => {
                      setBranchStartPoint(startPoint ?? null);
                      setBranchOpen(true);
                    }}
                    onOpenCherryPick={(commits, sourceBranch) => {
                      setCherryPickCommits(commits ?? null);
                      setCherryPickSource(sourceBranch ?? null);
                      setCherryPickOpen(true);
                    }}
                    onOpenReset={(hash) => {
                      setResetTarget(hash);
                      setResetOpen(true);
                    }}
                    onOpenFileHistory={(path) => setFileHistoryPath(path)}
                    onOpenCompare={(base, head) =>
                      setCompareRefs({ base, head })
                    }
                  />
                </ResizableRail>
              )}
              {/* Right area: Workspace + Plan Queue above, optional Terminal raised underneath */}
              <div
                className={`flex-1 min-w-0 min-h-0 flex flex-col pb-1.5 ${
                  sidebarOpen ? "pl-0.5" : "pl-1.5"
                } pr-1.5`}
              >
                <div className="flex-1 min-w-0 min-h-0 flex relative">
                  <main
                    className={`flex-1 min-w-0 min-h-0 flex flex-col ${
                      planSidebarOpen && !narrow ? "pr-0.5" : ""
                    }`}
                  >
                    <div className="linear-island flex-1 min-w-0 min-h-0 flex flex-col rounded-[10px] overflow-hidden">
                      {isConflict ? (
                        <div className="flex-1 min-h-0 min-w-0">
                          <ConflictResolver />
                        </div>
                      ) : (
                        <WorkspaceTabs worktreePath={worktreePathForPr ?? repoPathForPr ?? ""}>
                          <EditorTabs />
                          <div className="flex-1 min-h-0 min-w-0 flex flex-col">
                            <DiffViewer />
                          </div>
                        </WorkspaceTabs>
                      )}
                    </div>
                  </main>

                  {planSidebarOpen && (
                    <ResizableRail
                      id="plan"
                      side="right"
                      className={
                        narrow
                          ? "absolute inset-y-0 right-0 z-30 shadow-2xl"
                          : "relative z-10"
                      }
                      reserved={sidebarOpen ? sidebarPane.width : 0}
                      label={t("plan.resize")}
                      {...planPane}
                    >
                      <PlanSidebar />
                    </ResizableRail>
                  )}
                </div>

                <TerminalPanel hidden={!terminalOpen} />
              </div>
            </div>
          </div>
        </>
      )}

      {toast && (
        <div
          data-testid="toast"
          className="linear-popover fixed bottom-4 right-4 z-40 px-3 py-2 rounded-[8px] text-xs text-ink flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-lane-2 shrink-0" />
          <span>{pick(toast)}</span>
        </div>
      )}

      {gitVersionError && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="git-version-error-modal"
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="linear-popover rounded-[12px] max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-danger/15 border border-danger/30 flex items-center justify-center shrink-0">
                <AlertOctagon className="w-5 h-5 text-danger" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-[14px] font-semibold text-ink">Git</h3>
                <p className="text-[12.5px] text-ink-muted leading-relaxed break-words">
                  {gitVersionError}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {errorBanner && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="error-modal"
          onClick={clearError}
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="linear-popover rounded-[12px] max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-danger/15 border border-danger/30 flex items-center justify-center shrink-0">
                <AlertOctagon className="w-5 h-5 text-danger" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[14px] font-semibold text-ink">Error</h3>
                  <button
                    type="button"
                    onClick={clearError}
                    aria-label={t("app.errorClose")}
                    className="p-1 rounded-[6px] text-ink-dim hover:text-ink hover:bg-canvas transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-[12.5px] text-ink-muted leading-relaxed break-words whitespace-pre-wrap">
                  {errorBanner}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={clearError}
                className="h-[32px] px-4 rounded-[7px] bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[12.5px] font-medium text-ink transition cursor-pointer"
              >
                {t("app.errorClose")}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeView !== "projects" && needsRecovery && execution && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="recovery-modal"
          className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="linear-popover rounded-[12px] max-w-lg w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-wip/15 border border-wip/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-wip" />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <h3 className="text-[14px] font-semibold text-ink">
                  {t(`app.state.${execution.state}`)}
                </h3>
                <p className="text-[12.5px] text-ink-muted leading-relaxed break-words">
                  {t("app.recoveryBanner", {
                    state: t(`app.state.${execution.state}`),
                    error: execution.errorMessage
                      ? ` — ${pick(execution.errorMessage)}${
                          execution.errorDetail
                            ? ` (${execution.errorDetail})`
                            : ""
                        }`
                      : "",
                  })}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void rollbackWholePlan()}
                className="h-[34px] px-4 rounded-[7px] bg-danger hover:brightness-110 text-white text-[12.5px] font-medium transition cursor-pointer"
              >
                {t("app.rollbackSafe")}
              </button>
            </div>
          </div>
        </div>
      )}

      <MergeModal
        isOpen={mergeOpen}
        onClose={() => {
          setMergeOpen(false);
          setMergeSource(null);
          setMergeTarget(null);
        }}
        initialSourceBranch={mergeSource}
        initialTargetBranch={mergeTarget}
      />
      <BranchCreateModal
        isOpen={branchOpen}
        onClose={() => {
          setBranchOpen(false);
          setBranchStartPoint(null);
        }}
        initialStartPoint={branchStartPoint}
      />
      <WorktreeAddModal
        isOpen={worktreeOpen}
        onClose={() => {
          setWorktreeOpen(false);
          setWorktreeBranch(null);
        }}
        initialBranch={worktreeBranch}
      />
      <TagModal
        isOpen={tagModalOpen}
        onClose={() => setTagModalOpen(false)}
      />
      <FileHistoryModal
        isOpen={fileHistoryPath !== null}
        onClose={() => setFileHistoryPath(null)}
        path={fileHistoryPath}
      />
      <CompareModal
        isOpen={compareRefs !== null}
        onClose={() => setCompareRefs(null)}
        base={compareRefs?.base ?? null}
        head={compareRefs?.head ?? null}
      />
      <BranchRenameModal
        isOpen={renameOpen}
        onClose={() => {
          setRenameOpen(false);
          setRenameFrom(null);
        }}
        initialFrom={renameFrom}
      />
      <UpstreamModal
        isOpen={upstreamOpen}
        onClose={() => {
          setUpstreamOpen(false);
          setUpstreamBranch(null);
        }}
        branch={upstreamBranch}
      />
      <StashBranchModal
        isOpen={stashBranchOpen}
        onClose={() => {
          setStashBranchOpen(false);
          setStashBranchIndex(null);
        }}
        index={stashBranchIndex}
      />
      <RemoteManageModal
        isOpen={remoteManageOpen}
        onClose={() => setRemoteManageOpen(false)}
      />
      <WorktreeMoveModal
        isOpen={worktreeMoveOpen}
        onClose={() => {
          setWorktreeMoveOpen(false);
          setWorktreeMoveFrom(null);
        }}
        from={worktreeMoveFrom}
      />
      <ResetModal
        isOpen={resetOpen}
        onClose={() => {
          setResetOpen(false);
          setResetTarget(null);
        }}
        initialTarget={resetTarget}
      />
      <CherryPickModal
        isOpen={cherryPickOpen}
        onClose={() => {
          setCherryPickOpen(false);
          setCherryPickCommits(null);
          setCherryPickSource(null);
        }}
        initialCommits={cherryPickCommits}
        initialSourceBranch={cherryPickSource}
      />
      <CherryPickResultDialog />
      <SettingsModal
        isOpen={settingsOpen}
        tab={settingsTab}
        onTabChange={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
