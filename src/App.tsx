import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertOctagon, CheckCircle2 } from "lucide-react";
import { useJustGitStore } from "./store/useJustGitStore";
import { useI18n } from "./i18n/useI18n";
import { ProjectTabBar } from "./components/ProjectTabBar";
import { ProjectHub } from "./components/ProjectHub";
import { TopActionBar } from "./components/TopActionBar";
import { Sidebar } from "./components/Sidebar";
import { GitGraph } from "./components/GitGraph";
import { DiffViewer } from "./components/DiffViewer";
import { PlanSidebar } from "./components/PlanSidebar";
import { CliLogDrawer } from "./components/CliLogDrawer";
import { ConflictResolver } from "./components/ConflictResolver";
import { ProjectSettingsModal } from "./components/ProjectSettingsModal";
import {
  BranchCreateModal,
  MergeModal,
  WorktreeAddModal,
} from "./components/GuidedModals";

export default function App() {
  const {
    activeView,
    gitVersionError,
    settings,
    execution,
    errorBanner,
    toast,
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

  const [mergeOpen, setMergeOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false);
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 1200
  );
  const [graphPercent, setGraphPercent] = useState(46);
  const splitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void checkVersion();
    void loadSettings();
    let unlisten: (() => void) | undefined;
    void listen("repo-changed", () => {
      void refreshRepo();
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

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitRef.current;
    if (!container) return;
    const move = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setGraphPercent(Math.min(75, Math.max(22, pct)));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const isConflict = execution?.state === "conflictPaused";
  const needsRecovery =
    execution?.state === "failed" ||
    execution?.state === "recovery" ||
    execution?.state === "executing";

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden">
      <ProjectTabBar />

      {gitVersionError && (
        <div className="px-3 py-2 bg-danger/10 border-b border-danger/40 text-xs text-danger flex items-center gap-2 shrink-0">
          <AlertOctagon className="w-4 h-4 shrink-0" />
          <span>{gitVersionError}</span>
        </div>
      )}

      {errorBanner && (
        <div className="px-3 py-2 bg-danger/10 border-b border-danger/40 text-xs text-danger flex items-center justify-between gap-3 shrink-0">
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
        <ProjectHub />
      ) : (
        <>
          <TopActionBar
            onOpenBranchCreate={() => setBranchOpen(true)}
            onOpenMerge={() => setMergeOpen(true)}
            onOpenWorktreeAdd={() => setWorktreeOpen(true)}
            onOpenProjectSettings={() => setProjectSettingsOpen(true)}
          />

          {needsRecovery && execution && (
            <div className="px-3 py-2 bg-wip/10 border-b border-wip/40 text-xs text-wip flex items-center justify-between gap-3 shrink-0">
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
                className="px-2.5 py-1 rounded-md bg-danger hover:bg-red-400 text-canvas font-medium shrink-0 cursor-pointer"
              >
                {t("app.rollbackSafe")}
              </button>
            </div>
          )}

          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 flex relative">
              <Sidebar />
              <main className="flex-1 min-w-0 min-h-0 flex flex-col">
                {isConflict ? (
                  <div className="flex-1 min-h-0 min-w-0">
                    <ConflictResolver />
                  </div>
                ) : (
                  <div
                    ref={splitRef}
                    className="flex-1 min-h-0 min-w-0 flex"
                  >
                    <div
                      className="min-w-[280px] min-h-0 flex flex-col"
                      style={{ flexBasis: `${graphPercent}%`, flexGrow: 0, flexShrink: 1 }}
                    >
                      <GitGraph />
                    </div>
                    <div
                      onMouseDown={startDrag}
                      role="separator"
                      aria-orientation="vertical"
                      className="w-1 shrink-0 cursor-col-resize bg-subtle/40 hover:bg-lane-0/60 transition-colors"
                    />
                    <div className="flex-1 min-w-[260px] min-h-0 flex flex-col">
                      <DiffViewer />
                    </div>
                  </div>
                )}
              </main>

              {planSidebarOpen && (
                <div
                  className={
                    narrow
                      ? "absolute right-0 top-0 bottom-0 z-30 shadow-2xl"
                      : "relative z-10"
                  }
                >
                  <PlanSidebar />
                </div>
              )}
            </div>
            <CliLogDrawer />
          </div>
        </>
      )}

      {toast && (
        <div
          data-testid="toast"
          className="fixed bottom-12 right-4 z-40 px-3 py-2 rounded-md bg-elevated border border-subtle shadow-lg text-xs text-ink flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-lane-2 shrink-0" />
          <span>{pick(toast)}</span>
        </div>
      )}

      <MergeModal isOpen={mergeOpen} onClose={() => setMergeOpen(false)} />
      <BranchCreateModal isOpen={branchOpen} onClose={() => setBranchOpen(false)} />
      <WorktreeAddModal isOpen={worktreeOpen} onClose={() => setWorktreeOpen(false)} />
      <ProjectSettingsModal
        isOpen={projectSettingsOpen}
        onClose={() => setProjectSettingsOpen(false)}
      />
    </div>
  );
}
