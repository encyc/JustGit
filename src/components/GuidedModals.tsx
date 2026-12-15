import { useEffect, useState } from "react";
import type { MergeStrategy } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MERGE_CARDS: {
  strategy: MergeStrategy;
  title: string;
  flag: string;
  desc: string;
  undoHint: string;
}[] = [
  {
    strategy: "ffOnly",
    title: "Fast-Forward（快进合并）",
    flag: "--ff-only",
    desc: "历史完全线性时直接前移目标分支指针，不产生额外合并节点；若已分叉则阻止。",
    undoHint: "最干净，适合主干无新提交的场景。",
  },
  {
    strategy: "noFf",
    title: "No-FF（保留合并节点）",
    flag: "--no-ff",
    desc: "强制生成一个双父合并提交，完整保留来源分支的开发轨迹，方便日后整块回退。",
    undoHint: "推荐用于功能分支合入 main。",
  },
  {
    strategy: "squash",
    title: "Squash（压缩为单提交）",
    flag: "--squash",
    desc: "把来源分支上的多个零碎提交压缩为 1 个干净的 Commit 合入目标分支。",
    undoHint: "适合 AI Agent 多轮试错后的整洁合入。",
  },
];

export function MergeModal({ isOpen, onClose }: ModalProps) {
  const { snapshot, activeWorktreePath, addOperation, prependOperations } = useJustGitStore();
  const branches = snapshot?.branches ?? [];
  const defaultTarget =
    branches.find((b) => b.name === "main")?.name ?? branches[0]?.name ?? "main";
  const defaultSource =
    branches.find((b) => b.name !== defaultTarget)?.name ?? branches[0]?.name ?? "";

  const [sourceBranch, setSourceBranch] = useState(defaultSource);
  const [targetBranch, setTargetBranch] = useState(defaultTarget);
  const [strategy, setStrategy] = useState<MergeStrategy>("noFf");
  const [squashMessage, setSquashMessage] = useState("");

  useEffect(() => {
    if (isOpen) {
      setTargetBranch(defaultTarget);
      setSourceBranch(defaultSource);
      setSquashMessage("");
    }
  }, [isOpen, defaultTarget, defaultSource]);

  if (!isOpen) return null;

  const targetInfo = branches.find((b) => b.name === targetBranch);
  const targetNotCheckedOut = targetInfo && !targetInfo.checkedOutIn;

  const handleConfirm = () => {
    if (!activeWorktreePath || !sourceBranch || !targetBranch) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: targetInfo?.checkedOutIn ?? activeWorktreePath,
      kind: {
        type: "merge",
        sourceBranch,
        targetBranch,
        strategy,
        squashMessage: strategy === "squash" ? squashMessage.trim() : null,
      },
    });
    onClose();
  };

  const handleAutoPrependSwitch = () => {
    if (!activeWorktreePath || !targetBranch) return;
    prependOperations([
      {
        id: crypto.randomUUID(),
        worktreePath: activeWorktreePath,
        kind: { type: "branchSwitch", branch: targetBranch },
      },
    ]);
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-100">Merge 分支合并向导</h3>
          <button onClick={onClose} className="text-xs text-slate-400 hover:text-slate-200">
            关闭
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">来源分支（Source Branch）</span>
            <select
              value={sourceBranch}
              onChange={(e) => setSourceBranch(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-slate-100"
            >
              {branches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">目标分支（Target Branch）</span>
            <select
              value={targetBranch}
              onChange={(e) => setTargetBranch(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-slate-100"
            >
              {branches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {targetNotCheckedOut && (
          <div className="p-2.5 rounded bg-amber-500/10 border border-amber-500/40 text-xs text-amber-200 flex items-center justify-between">
            <span>
              目标分支 `{targetBranch}` 尚未在任何 Worktree 中检出，无法直接承载冲突解决。
            </span>
            <button
              onClick={handleAutoPrependSwitch}
              className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white shrink-0 ml-2"
            >
              前置切分支步骤
            </button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2.5">
          {MERGE_CARDS.map((card) => {
            const active = strategy === card.strategy;
            return (
              <button
                key={card.strategy}
                type="button"
                onClick={() => setStrategy(card.strategy)}
                className={`text-left p-3 rounded-lg border transition ${
                  active
                    ? "bg-purple-950/60 border-purple-500 text-slate-100"
                    : "bg-slate-950/60 border-slate-800 hover:border-slate-600 text-slate-300"
                }`}
              >
                <div className="text-xs font-semibold">{card.title}</div>
                <div className="text-[11px] font-mono text-purple-300 mt-0.5">{card.flag}</div>
                <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">{card.desc}</p>
                <p className="text-[10px] text-emerald-400 mt-1.5">{card.undoHint}</p>
              </button>
            );
          })}
        </div>

        {strategy === "squash" && (
          <div className="space-y-1">
            <label className="text-xs text-slate-300">Squash 提交说明（必填）</label>
            <input
              value={squashMessage}
              onChange={(e) => setSquashMessage(e.target.value)}
              placeholder="填写 Squash 合并后的单一提交说明..."
              className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            取消
          </button>
          <button
            onClick={handleConfirm}
            disabled={strategy === "squash" && !squashMessage.trim()}
            className="px-3 py-1.5 rounded text-xs bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-medium"
          >
            加入操作计划
          </button>
        </div>
      </div>
    </div>
  );
}

export function BranchCreateModal({ isOpen, onClose }: ModalProps) {
  const { snapshot, activeWorktreePath, addOperation } = useJustGitStore();
  const defaultStart =
    snapshot?.branches.find((b) => b.isCurrent)?.name ?? snapshot?.branches[0]?.name ?? "main";
  const [name, setName] = useState("");
  const [startPoint, setStartPoint] = useState(defaultStart);

  useEffect(() => {
    if (isOpen) {
      setName("");
      setStartPoint(defaultStart);
    }
  }, [isOpen, defaultStart]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 space-y-3">
        <h3 className="text-base font-semibold text-slate-100">新建 Branch</h3>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如: feat/login"
          className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
        />
        <input
          value={startPoint}
          onChange={(e) => setStartPoint(e.target.value)}
          placeholder="起点分支，例如: main"
          className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
        />
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded text-xs bg-slate-800 text-slate-200">
            取消
          </button>
          <button
            onClick={() => {
              if (!activeWorktreePath || !name.trim()) return;
              addOperation({
                id: crypto.randomUUID(),
                worktreePath: activeWorktreePath,
                kind: { type: "branchCreate", name: name.trim(), startPoint: startPoint.trim() },
              });
              onClose();
            }}
            className="px-3 py-1.5 rounded text-xs bg-blue-600 text-white"
          >
            加入操作计划
          </button>
        </div>
      </div>
    </div>
  );
}

export function WorktreeAddModal({ isOpen, onClose }: ModalProps) {
  const { repoPath, activeWorktreePath, addOperation } = useJustGitStore();
  const [path, setPath] = useState(repoPath ? `${repoPath}-wt` : "");
  const [branch, setBranch] = useState("");
  const [createBranch, setCreateBranch] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setPath(repoPath ? `${repoPath}-wt` : "");
      setBranch("");
    }
  }, [isOpen, repoPath]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 space-y-3">
        <h3 className="text-base font-semibold text-slate-100">新建 Worktree（平行工作区）</h3>
        <p className="text-xs text-slate-400">
          为并行开发或 AI Agent 创建独立工作目录，与当前目录互不干扰。
        </p>
        <input
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="Worktree 目录路径"
          className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
        />
        <input
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          placeholder="分支名称，例如: feat/agent-1"
          className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
        />
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={createBranch}
            onChange={(e) => setCreateBranch(e.target.checked)}
          />
          <span>同时新建该分支（-b）</span>
        </label>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded text-xs bg-slate-800 text-slate-200">
            取消
          </button>
          <button
            onClick={() => {
              if (!activeWorktreePath || !path.trim() || !branch.trim()) return;
              addOperation({
                id: crypto.randomUUID(),
                worktreePath: activeWorktreePath,
                kind: {
                  type: "worktreeAdd",
                  path: path.trim(),
                  branch: branch.trim(),
                  createBranch,
                  startPoint: createBranch ? "HEAD" : null,
                },
              });
              onClose();
            }}
            className="px-3 py-1.5 rounded text-xs bg-emerald-600 text-white"
          >
            加入操作计划
          </button>
        </div>
      </div>
    </div>
  );
}
