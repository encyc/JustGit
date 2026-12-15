import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertOctagon, CheckCircle2 } from "lucide-react";
import { useJustGitStore } from "./store/useJustGitStore";
import { ProjectTabBar } from "./components/ProjectTabBar";
import { ProjectHub } from "./components/ProjectHub";
import { TopActionBar } from "./components/TopActionBar";
import { Sidebar } from "./components/Sidebar";
import { GitGraph } from "./components/GitGraph";
import { InspectorPanel } from "./components/InspectorPanel";
import { CliLogDrawer } from "./components/CliLogDrawer";
import { ConflictResolver } from "./components/ConflictResolver";
import {
  BranchCreateModal,
  MergeModal,
  WorktreeAddModal,
} from "./components/GuidedModals";

export default function App() {
  const {
    activeView,
    gitVersionError,
    execution,
    errorBanner,
    toastMessage,
    clearError,
    clearToast,
    checkVersion,
    refreshRepo,
    rollbackWholePlan,
  } = useJustGitStore();

  const [mergeOpen, setMergeOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [worktreeOpen, setWorktreeOpen] = useState(false);

  useEffect(() => {
    void checkVersion();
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
    if (!toastMessage) return;
    const timer = setTimeout(() => clearToast(), 3000);
    return () => clearTimeout(timer);
  }, [toastMessage, clearToast]);

  const isConflict = execution?.state === "conflictPaused";
  const needsRecovery =
    execution?.state === "failed" ||
    execution?.state === "recovery" ||
    execution?.state === "executing";

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden">
      <ProjectTabBar />

      {gitVersionError && (
        <div className="px-3 py-2 bg-danger/10 border-b border-danger/40 text-xs text-red-200 flex items-center gap-2 shrink-0">
          <AlertOctagon className="w-4 h-4 text-danger shrink-0" />
          <span>{gitVersionError}</span>
        </div>
      )}

      {errorBanner && (
        <div className="px-3 py-2 bg-danger/10 border-b border-danger/40 text-xs text-red-200 flex items-center justify-between gap-3 shrink-0">
          <span className="leading-relaxed">{errorBanner}</span>
          <button
            onClick={clearError}
            className="underline text-red-300 hover:text-white shrink-0 cursor-pointer"
          >
            关闭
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
          />

          {needsRecovery && execution && (
            <div className="px-3 py-2 bg-wip/10 border-b border-wip/40 text-xs text-wip flex items-center justify-between gap-3 shrink-0">
              <span className="leading-relaxed">
                检测到中断或异常的计划会话（状态: {execution.state}
                {execution.errorMessage ? ` — ${execution.errorMessage}` : ""}
                ）。建议先安全回滚后再继续操作。
              </span>
              <button
                onClick={() => void rollbackWholePlan()}
                className="px-2.5 py-1 rounded-md bg-danger hover:bg-red-400 text-canvas font-medium shrink-0 cursor-pointer"
              >
                安全回滚计划
              </button>
            </div>
          )}

          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 flex">
              <Sidebar />
              <main className="flex-1 min-w-0 min-h-0 flex flex-col">
                {isConflict ? (
                  <div className="flex-1 min-h-0 min-w-0">
                    <ConflictResolver />
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 min-w-0 flex">
                    <div className="flex-1 min-w-0 min-h-0">
                      <GitGraph />
                    </div>
                    <InspectorPanel />
                  </div>
                )}
              </main>
            </div>
            <CliLogDrawer />
          </div>
        </>
      )}

      {toastMessage && (
        <div
          data-testid="toast"
          className="fixed bottom-12 right-4 z-40 px-3 py-2 rounded-md bg-elevated border border-subtle shadow-lg text-xs text-ink flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-lane-2 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <MergeModal isOpen={mergeOpen} onClose={() => setMergeOpen(false)} />
      <BranchCreateModal isOpen={branchOpen} onClose={() => setBranchOpen(false)} />
      <WorktreeAddModal isOpen={worktreeOpen} onClose={() => setWorktreeOpen(false)} />
    </div>
  );
}
