import { useState } from "react";
import { GitCommitHorizontal } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";

export function GitGraph() {
  const { snapshot, simulation } = useJustGitStore();
  const [showPreview, setShowPreview] = useState(true);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);

  const realCommits = snapshot?.commits ?? [];
  const virtualCommits = showPreview ? (simulation?.virtualCommits ?? []) : [];

  const allNodes = [
    ...virtualCommits.map((v) => ({
      hash: v.hash,
      shortHash: v.shortHash,
      message: v.message,
      author: "计划预览",
      date: "Apply 后生成",
      refs: [`预览 -> ${v.branch}`],
      isVirtual: true,
    })),
    ...realCommits.map((c) => ({
      ...c,
      isVirtual: false,
    })),
  ];

  const selected = allNodes.find((n) => n.hash === selectedHash) ?? null;

  return (
    <div className="flex flex-col h-full bg-slate-950">
      <div className="px-4 py-2 border-b border-slate-800 flex items-center justify-between bg-slate-900/40">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <GitCommitHorizontal className="w-4 h-4 text-blue-400" />
          <span className="font-medium">Git Graph 提交历史</span>
          {virtualCommits.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-[11px] border border-purple-500/40">
              +{virtualCommits.length} 个模拟新节点
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 bg-slate-900 p-0.5 rounded border border-slate-800 text-[11px]">
          <button
            onClick={() => setShowPreview(false)}
            className={`px-2 py-0.5 rounded ${
              !showPreview ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            仅看当前（对比前）
          </button>
          <button
            onClick={() => setShowPreview(true)}
            className={`px-2 py-0.5 rounded ${
              showPreview ? "bg-purple-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            叠加预览（对比后）
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
        {allNodes.length === 0 && (
          <div className="text-xs text-slate-500 text-center py-12">
            打开一个本地 Git 仓库即可查看提交图谱与实时操作预览。
          </div>
        )}
        {allNodes.map((node) => (
          <div
            key={node.hash}
            data-testid={node.isVirtual ? "virtual-commit-node" : "real-commit-node"}
            onClick={() => setSelectedHash(node.hash)}
            className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer text-xs transition ${
              node.isVirtual
                ? "border border-dashed border-purple-500/70 bg-purple-950/25 hover:bg-purple-950/40"
                : "border border-transparent hover:bg-slate-900"
            } ${selectedHash === node.hash ? "ring-1 ring-blue-500" : ""}`}
          >
            <svg width="20" height="20" className="shrink-0">
              <circle
                cx="10"
                cy="10"
                r="5"
                fill={node.isVirtual ? "none" : "#3b82f6"}
                stroke={node.isVirtual ? "#a855f7" : "#93c5fd"}
                strokeWidth="2"
                strokeDasharray={node.isVirtual ? "3 2" : undefined}
              />
            </svg>
            <span className="font-mono text-[11px] text-slate-400 w-16 shrink-0">
              {node.shortHash}
            </span>
            <div className="flex-1 min-w-0 flex items-center gap-2">
              {node.refs.map((r) => (
                <span
                  key={r}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 ${
                    node.isVirtual
                      ? "bg-purple-500/20 text-purple-300 border border-purple-500/40"
                      : "bg-blue-500/20 text-blue-300"
                  }`}
                >
                  {r}
                </span>
              ))}
              <span className="truncate text-slate-100">{node.message}</span>
            </div>
            <span className="text-[11px] text-slate-500 shrink-0">{node.author}</span>
          </div>
        ))}
      </div>

      {selected && (
        <div className="p-3 border-t border-slate-800 bg-slate-900/70 text-xs flex items-center justify-between">
          <div>
            <span className="font-mono text-blue-300">{selected.hash}</span>
            <span className="mx-2 text-slate-500">|</span>
            <span className="text-slate-200">{selected.message}</span>
          </div>
          <span className="text-slate-400">{selected.date}</span>
        </div>
      )}
    </div>
  );
}
