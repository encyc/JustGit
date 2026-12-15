import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import {
  getConflicts,
  getConflictStages,
  resolveConflictFile,
} from "../api/tauri";
import type { ConflictFileSummary, ConflictStages } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";

export function ConflictResolver() {
  const {
    execution,
    activeWorktreePath,
    continueAfterConflict,
    abortCurrentStep,
    rollbackWholePlan,
  } = useJustGitStore();

  const worktreePath = execution?.activeWorktree ?? activeWorktreePath ?? "";
  const [files, setFiles] = useState<ConflictFileSummary[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [stages, setStages] = useState<ConflictStages | null>(null);
  const [resultText, setResultText] = useState("");
  const [rollbackConfirm, setRollbackConfirm] = useState(false);

  const loadConflicts = async () => {
    if (!worktreePath) return;
    const list = await getConflicts(worktreePath);
    setFiles(list);
    setSelectedFile((prev) =>
      prev && list.some((f) => f.path === prev) ? prev : (list[0]?.path ?? null)
    );
  };

  useEffect(() => {
    void loadConflicts();
  }, [worktreePath, execution?.currentIndex, execution?.sessionId]);

  useEffect(() => {
    if (!worktreePath || !selectedFile) {
      setStages(null);
      setResultText("");
      return;
    }
    void getConflictStages(worktreePath, selectedFile).then((st) => {
      setStages(st);
      setResultText(st.working ?? st.current ?? st.incoming ?? "");
    });
  }, [worktreePath, selectedFile]);

  const handleMarkResolved = async () => {
    if (!worktreePath || !selectedFile) return;
    await resolveConflictFile(worktreePath, selectedFile, {
      type: "keepContent",
      content: resultText,
    });
    await loadConflicts();
  };

  const handleDeleteResolved = async () => {
    if (!worktreePath || !selectedFile) return;
    await resolveConflictFile(worktreePath, selectedFile, { type: "deleteFile" });
    await loadConflicts();
  };

  const allResolved = files.length === 0;

  return (
    <div className="flex flex-col h-full bg-slate-950">
      <div className="px-4 py-2.5 border-b border-orange-500/40 bg-orange-950/30 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-orange-200">
          <AlertTriangle className="w-4 h-4 text-orange-400" />
          <span className="font-semibold">三方冲突解决（Conflict Resolution）</span>
          <span className="text-orange-300/80">
            步骤 {(execution?.currentIndex ?? 0) + 1} / {execution?.totalSteps ?? 1} · 剩余{" "}
            {files.length} 个冲突文件
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void abortCurrentStep()}
            className="px-2.5 py-1 rounded text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>中止当前步骤</span>
          </button>
          <button
            onClick={() => setRollbackConfirm(true)}
            className="px-2.5 py-1 rounded text-xs bg-rose-600/20 hover:bg-rose-600/40 text-rose-200 border border-rose-500/40 flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>回滚整个计划</span>
          </button>
          <button
            onClick={() => void continueAfterConflict()}
            disabled={!allResolved}
            className="px-3 py-1 rounded text-xs bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold flex items-center gap-1"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Continue 继续执行</span>
          </button>
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        <div className="w-56 border-r border-slate-800 p-2 space-y-1 overflow-y-auto">
          <div className="text-[11px] font-semibold text-slate-400 px-2 py-1">冲突文件列表</div>
          {files.length === 0 && (
            <div className="text-xs text-emerald-400 p-2">
              所有冲突已解决！点击右上角 Continue 继续执行剩余计划。
            </div>
          )}
          {files.map((f) => (
            <button
              key={f.path}
              onClick={() => setSelectedFile(f.path)}
              className={`w-full text-left px-2 py-1.5 rounded text-xs font-mono truncate ${
                selectedFile === f.path
                  ? "bg-orange-500/20 text-orange-200 border border-orange-500/40"
                  : "text-slate-300 hover:bg-slate-900"
              }`}
            >
              {f.path}
            </button>
          ))}
        </div>

        {stages && (
          <div className="flex-1 flex flex-col min-w-0 p-3 gap-3 overflow-hidden">
            <div className="grid grid-cols-3 gap-2 h-1/2 min-h-0">
              <div className="border border-slate-800 rounded bg-slate-900/50 flex flex-col overflow-hidden">
                <div className="px-2 py-1 text-[11px] font-semibold bg-slate-900 text-slate-400 border-b border-slate-800">
                  Base（共同祖先）
                </div>
                <pre className="p-2 text-xs font-mono text-slate-300 overflow-auto flex-1">
                  {stages.base ?? "(此阶段文件不存在)"}
                </pre>
              </div>
              <div className="border border-blue-500/40 rounded bg-slate-900/50 flex flex-col overflow-hidden">
                <div className="px-2 py-1 text-[11px] font-semibold bg-blue-950/40 text-blue-300 border-b border-slate-800 flex justify-between">
                  <span>Current（当前目标分支）</span>
                  <button
                    onClick={() => setResultText(stages.current ?? "")}
                    className="underline hover:text-white"
                  >
                    Accept Current
                  </button>
                </div>
                <pre className="p-2 text-xs font-mono text-slate-200 overflow-auto flex-1">
                  {stages.current ?? "(当前分支已删除或不存在)"}
                </pre>
              </div>
              <div className="border border-purple-500/40 rounded bg-slate-900/50 flex flex-col overflow-hidden">
                <div className="px-2 py-1 text-[11px] font-semibold bg-purple-950/40 text-purple-300 border-b border-slate-800 flex justify-between">
                  <span>Incoming（待合入变更）</span>
                  <button
                    onClick={() => setResultText(stages.incoming ?? "")}
                    className="underline hover:text-white"
                  >
                    Accept Incoming
                  </button>
                </div>
                <pre className="p-2 text-xs font-mono text-slate-200 overflow-auto flex-1">
                  {stages.incoming ?? "(来源分支已删除或不存在)"}
                </pre>
              </div>
            </div>

            <div className="flex-1 flex flex-col border border-emerald-500/40 rounded bg-slate-900/40 overflow-hidden">
              <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-300">
                  Result（最终合并结果 — 可直接手动编辑）
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setResultText(`${stages.current ?? ""}\n${stages.incoming ?? ""}`.trim())
                    }
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px]"
                  >
                    Accept Both
                  </button>
                  {stages.isDeleteConflict && (
                    <button
                      onClick={() => void handleDeleteResolved()}
                      className="px-2 py-0.5 rounded bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 text-[11px]"
                    >
                      删除该文件并标记已解决
                    </button>
                  )}
                  <button
                    onClick={() => void handleMarkResolved()}
                    className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[11px]"
                  >
                    Mark as Resolved
                  </button>
                </div>
              </div>
              <textarea
                value={resultText}
                onChange={(e) => setResultText(e.target.value)}
                className="flex-1 w-full bg-slate-950 p-3 font-mono text-xs text-slate-100 outline-none resize-none"
              />
            </div>
          </div>
        )}
      </div>

      {rollbackConfirm && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-rose-300">确认回滚整个本次 Apply 计划？</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              系统将中止当前冲突，并按逆序安全回退本次计划中已完成的步骤（已 Commit 的本地文件会通过 reset --mixed 保留在工作区，不会丢失代码）。
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRollbackConfirm(false)}
                className="px-3 py-1.5 rounded text-xs bg-slate-800 text-slate-200"
              >
                取消
              </button>
              <button
                onClick={() => {
                  setRollbackConfirm(false);
                  void rollbackWholePlan();
                }}
                className="px-3 py-1.5 rounded text-xs bg-rose-600 hover:bg-rose-500 text-white font-medium"
              >
                确认回滚
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
