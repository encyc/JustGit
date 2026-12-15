import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { GitCommitHorizontal, FileDiff, AlertOctagon } from "lucide-react";
import { useJustGitStore } from "./store/useJustGitStore";
import { Sidebar } from "./components/Sidebar";
import { GitGraph } from "./components/GitGraph";
import { ChangesView } from "./components/ChangesView";
import { PlanQueuePanel } from "./components/PlanQueuePanel";
import { CliLogDrawer } from "./components/CliLogDrawer";
import { ConflictResolver } from "./components/ConflictResolver";
import {
  BranchCreateModal,
  MergeModal,
  WorktreeAddModal,
} from "./components/GuidedModals";

export default function App() {
  const {
    gitVersion,
    gitVersionError,
    centerTab,
    setCenterTab,
    execution,
    errorBanner,
    clearError,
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
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const isConflict = execution?.state === "conflictPaused";
  const needsRecovery =
    execution?.state === "failed" ||
    execution?.state === "recovery" ||
    execution?.state === "executing";

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <header className="h-11 px-4 border-b border-slate-800 bg-slate-900 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-bold tracking-tight text-sm text-blue-400">JustGit</span>
          <div className="flex items-center gap-1 bg-slate-950 p-0.5 rounded border border-slate-800 text-xs">
            <button
              onClick={() => setCenterTab("graph")}
              className={`px-2.5 py-1 rounded flex items-center gap-1.5 ${
                centerTab === "graph" && !isConflict
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <GitCommitHorizontal className="w-3.5 h-3.5" />
              <span>Git Graph</span>
            </button>
            <button
              onClick={() => setCenterTab("changes")}
              className={`px-2.5 py-1 rounded flex items-center gap-1.5 ${
                centerTab === "changes" && !isConflict
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <FileDiff className="w-3.5 h-3.5" />
              <span>Changes</span>
            </button>
          </div>
        </div>
        <div className="text-[11px] text-slate-400 font-mono">
          {gitVersion ? `Git ${gitVersion.major}.${gitVersion.minor}.${gitVersion.patch}` : "Checking Git..."}
        </div>
      </header>

      {gitVersionError && (
        <div className="px-4 py-2 bg-rose-950/70 border-b border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
          <AlertOctagon className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{gitVersionError}</span>
        </div>
      )}

      {errorBanner && (
        <div className="px-4 py-2 bg-rose-950/60 border-b border-rose-500/40 text-xs text-rose-200 flex items-center justify-between">
          <span>{errorBanner}</span>
          <button onClick={clearError} className="underline text-rose-300">
            关闭
          </button>
        </div>
      )}

      {needsRecovery && execution && (
        <div className="px-4 py-2 bg-amber-950/70 border-b border-amber-500/40 text-xs text-amber-200 flex items-center justify-between">
          <span>
            检测到中断或异常的计划会话（状态: {execution.state}
            {execution.errorMessage ? ` — ${execution.errorMessage}` : ""}）。建议先安全回滚后再继续操作。
          </span>
          <button
            onClick={() => void rollbackWholePlan()}
            className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium shrink-0 ml-2"
          >
            安全回滚计划
          </button>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        <Sidebar
          onOpenMerge={() => setMergeOpen(true)}
          onOpenBranchCreate={() => setBranchOpen(true)}
          onOpenWorktreeAdd={() => setWorktreeOpen(true)}
        />

        <main className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 min-h-0">
            {isConflict ? (
              <ConflictResolver />
            ) : centerTab === "graph" ? (
              <GitGraph />
            ) : (
              <ChangesView />
            )}
          </div>
          <CliLogDrawer />
        </main>

        <PlanQueuePanel />
      </div>

      <MergeModal isOpen={mergeOpen} onClose={() => setMergeOpen(false)} />
      <BranchCreateModal isOpen={branchOpen} onClose={() => setBranchOpen(false)} />
      <WorktreeAddModal isOpen={worktreeOpen} onClose={() => setWorktreeOpen(false)} />
    </div>
  );
}
