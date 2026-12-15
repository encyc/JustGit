import { useState } from "react";
import { ArrowDown, ArrowUp, Play, Trash2 } from "lucide-react";
import type { StepStatus } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";

const STATUS_BADGE: Record<StepStatus, { label: string; cls: string }> = {
  ready: { label: "预计成功", cls: "bg-emerald-500/20 text-emerald-300" },
  warning: { label: "有风险提示", cls: "bg-amber-500/20 text-amber-300" },
  conflictPredicted: { label: "预计冲突", cls: "bg-orange-500/20 text-orange-300" },
  blockedByPrevious: { label: "等待前置", cls: "bg-slate-700 text-slate-300" },
  invalid: { label: "不可执行", cls: "bg-rose-500/20 text-rose-300" },
};

export function PlanQueuePanel() {
  const {
    planQueue,
    simulation,
    simulating,
    staleWarning,
    removeOperation,
    reorderOperation,
    clearPlan,
    applyPlan,
  } = useJustGitStore();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const canApply =
    planQueue.length > 0 && !simulating && (simulation?.canApply ?? false);

  return (
    <aside className="w-80 border-l border-slate-800 bg-slate-900/70 flex flex-col h-full">
      <div className="p-3 border-b border-slate-800 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">操作计划队列</h2>
          <p className="text-[11px] text-slate-400">
            先点选组合并预览，确认符合预期再 Apply
          </p>
        </div>
        {planQueue.length > 0 && (
          <button
            onClick={clearPlan}
            className="text-[11px] text-slate-400 hover:text-slate-200"
          >
            清空
          </button>
        )}
      </div>

      {staleWarning && (
        <div className="m-2 p-2 rounded bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-200">
          {staleWarning}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {planQueue.length === 0 && (
          <div className="text-xs text-slate-500 p-4 text-center">
            队列为空。可从左侧或 Changes 面板点选 Commit、Branch、Merge、Worktree 操作加入计划。
          </div>
        )}
        {planQueue.map((op, idx) => {
          const stepSim = simulation?.steps.find((s) => s.opId === op.id);
          const badge = stepSim ? STATUS_BADGE[stepSim.status] : null;
          return (
            <div
              key={op.id}
              className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-100 truncate">
                  {idx + 1}. {stepSim?.explanation.titleZh ?? op.kind.type}
                </span>
                {badge && (
                  <span className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${badge.cls}`}>
                    {badge.label}
                  </span>
                )}
              </div>
              {stepSim && (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {stepSim.messageZh}
                </p>
              )}
              {stepSim && stepSim.predictedConflicts.length > 0 && (
                <div className="text-[11px] text-orange-300 font-mono">
                  冲突文件: {stepSim.predictedConflicts.join(", ")}
                </div>
              )}
              <div className="flex items-center justify-end gap-1 pt-1">
                <button
                  onClick={() => reorderOperation(idx, -1)}
                  disabled={idx === 0}
                  className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 text-slate-400"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  onClick={() => reorderOperation(idx, 1)}
                  disabled={idx === planQueue.length - 1}
                  className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 text-slate-400"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  onClick={() => removeOperation(op.id)}
                  className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-3 border-t border-slate-800 bg-slate-900/90 space-y-2">
        <button
          onClick={() => setConfirmOpen(true)}
          disabled={!canApply}
          className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
        >
          <Play className="w-3.5 h-3.5" />
          <span>Apply Plan ({planQueue.length})</span>
        </button>
      </div>

      {confirmOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">确认执行操作计划？</h3>
            <p className="text-xs text-slate-300">
              即将按顺序在本地仓库执行 {planQueue.length} 个操作。若中途遇到冲突，将自动暂停并打开三方冲突解决器。
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmOpen(false)}
                className="px-3 py-1.5 rounded text-xs bg-slate-800 text-slate-200"
              >
                取消
              </button>
              <button
                onClick={() => {
                  setConfirmOpen(false);
                  void applyPlan();
                }}
                className="px-3 py-1.5 rounded text-xs bg-blue-600 text-white font-medium"
              >
                确认执行 Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
