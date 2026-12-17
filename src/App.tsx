import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertOctagon, CheckCircle2, GitBranch } from "lucide-react";
import { usePrStore } from "./store/usePrStore";
import type { RepoChangedEvent } from "./types/git";
import { baseName } from "./utils/paths";
import { useI18n } from "./i18n/useI18n";
import { ProjectHub } from "./components/ProjectHub";
import { Sidebar } from "./components/Sidebar";
import { EditorTabs } from "./components/EditorTabs";
import { WorkspaceTabs } from "./components/WorkspaceTabs";
import { DiffViewer } from "./components/DiffViewer";
import { PlanSidebar } from "./components/PlanSidebar";
import { CliLogDrawer } from "./components/CliLogDrawer";
import { ConflictResolver } from "./components/ConflictResolver";
import { ResizableRail, usePaneWidth } from "./components/ResizableRail";
import { useJustGitStore } from "./store/useJustGitStore";
import { SettingsModal, type SettingsTab } from "./components/settings/SettingsModal";
import {
  BranchCreateModal,
  BranchRenameModal,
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

function StatusBar() {
  const { snapshot, activeWorktreePath, planQueue, settings, gitVersion } =
    useJustGitStore();
  const branchPr = usePrStore((s) => s.branchPr);
  const { t } = useI18n();
  const prChecks = branchPr?.checksSummary;
  const prChecksMark = !prChecks || prChecks.total === 0
    ? ""
    : prChecks.failing > 0
      ? ` · ✗${prChecks.failing}`
      : prChecks.pending > 0
        ? " · …"
        : " · ✓";
  return (
    <footer
      data-testid="status-bar"
      className="h-[22px] px-2 bg-tabbar border-t border-subtle text-[11px] text-ink-muted flex items-center justify-between gap-3 shrink-0 select-none"
    >
      <div className="flex items-center gap-3 min-w-0">
        <span className="flex items-center gap-1 truncate">
          <GitBranch className="w-3 h-3 shrink-0" />
          <span className="truncate">
            {snapshot?.activeStatus.branch ?? "HEAD"}
          </span>
        </span>
        {activeWorktreePath && (
          <span className="truncate text-ink-dim" title={activeWorktreePath}>
            {baseName(activeWorktreePath)}
          </span>
        )}
        {planQueue.length > 0 && (
          <span className="text-ink-dim">
            {t("top.planCount", { count: planQueue.length })}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3 shrink-0 text-ink-dim">
        {branchPr && (
          <span data-testid="status-pr" className="text-ink-muted">
            {`${t("github.statusPr", { number: branchPr.number })}${prChecksMark}`}
          </span>
        )}
        <span className="font-mono">
          {gitVersion
            ? `git ${gitVersion.major}.${gitVersion.minor}.${gitVersion.patch}`
            : t("status.checkingGit")}
        </span>
        <span>{settings.global.locale === "zh-CN" ? "中文" : "English"}</span>
        <span>{settings.global.theme}</span>
      </div>
    </footer>
  );
}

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

  const isConflict = execution?.state === "conflictPaused";
  const needsRecovery =
    execution?.state === "failed" ||
    execution?.state === "recovery" ||
    execution?.state === "executing";

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden">
      {gitVersionError && (
        <div className="px-3 py-1.5 bg-danger/10 border-b border-danger/40 text-xs text-danger flex items-center gap-2 shrink-0">
          <AlertOctagon className="w-4 h-4 shrink-0" />
          <span>{gitVersionError}</span>
        </div>
      )}

      {errorBanner && (
        <div className="px-3 py-1.5 bg-danger/10 border-b border-danger/40 text-xs text-danger flex items-center justify-between gap-3 shrink-0">
          <span className="leading-relaxed">{errorBanner}</span>
          <button
            onClick={clearError}
            className="underline text-danger hover:opacity-80 shrink-0 cursor-pointer"
          >
            {t("app.errorClose")}
          </button>
        </div>
      )}

      {activeView === "projects" ? (
        <ProjectHub onOpenSettings={() => setSettingsOpen(true)} />
      ) : (
        <>
          {needsRecovery && execution && (
            <div className="px-3 py-1.5 bg-wip/10 border-b border-wip/40 text-xs text-wip flex items-center justify-between gap-3 shrink-0">
              <span className="leading-relaxed">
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
              </span>
              <button
                onClick={() => void rollbackWholePlan()}
                className="px-2.5 h-6 rounded-[2px] bg-danger hover:brightness-110 text-white font-medium shrink-0 cursor-pointer"
              >
                {t("app.rollbackSafe")}
              </button>
            </div>
          )}

          <div className="flex-1 min-h-0 flex flex-col">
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
                    onOpenReset={(hash) => {
                      setResetTarget(hash);
                      setResetOpen(true);
                    }}
                    onOpenBranchRename={(branch) => {
                      setRenameFrom(branch);
                      setRenameOpen(true);
                    }}
                    onOpenTagCreate={() => setTagModalOpen(true)}
                    onOpenFileHistory={(path) => setFileHistoryPath(path)}
                    onOpenCompare={(base, head) =>
                      setCompareRefs({ base, head })
                    }
                    onOpenSettings={() => setSettingsOpen(true)}
                    onOpenGithubSettings={() => {
                      setSettingsTab("providers");
                      setSettingsOpen(true);
                    }}
                  />
                </ResizableRail>
              )}
              <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-canvas">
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
            <CliLogDrawer />
          </div>
          <StatusBar />
        </>
      )}

      {toast && (
        <div
          data-testid="toast"
          className="fixed bottom-8 right-4 z-40 px-3 py-2 rounded-[2px] bg-elevated border border-subtle shadow-lg text-xs text-ink flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-lane-2 shrink-0" />
          <span>{pick(toast)}</span>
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
