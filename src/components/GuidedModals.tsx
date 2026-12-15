import { useEffect, useState, type ReactNode } from "react";
import type { GitOperation, MergeStrategy } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MERGE_CARDS: {
  strategy: MergeStrategy;
  title: string;
  flag: string;
  scenario: string;
  graphImpact: string;
  reversibility: string;
}[] = [
  {
    strategy: "ffOnly",
    title: "Fast-Forward（快进合并）",
    flag: "--ff-only",
    scenario: "目标分支没有新提交，可以直接线性推进；若已分叉会直接阻止。",
    graphImpact: "不产生合并节点，只前移分支指针，历史保持一条直线。",
    reversibility: "最干净也最安全，提交仍在原分支上，可用 reflog 找回指针。",
  },
  {
    strategy: "noFf",
    title: "No-FF（保留合并节点）",
    flag: "--no-ff",
    scenario: "功能分支合入 main，希望完整保留来源分支的开发轨迹。",
    graphImpact: "生成双父合并节点，拓扑图出现分叉后再汇合。",
    reversibility: "安全，合并节点可用 reset 回退到第一父提交。",
  },
  {
    strategy: "squash",
    title: "Squash（压缩为单提交）",
    flag: "--squash",
    scenario: "多个零碎提交（例如 AI Agent 多轮试错）想压成 1 个干净提交。",
    graphImpact: "目标分支只多出 1 个单父提交，来源分支的中间提交不进入历史。",
    reversibility: "原分支提交不受影响，但合入历史不可单独回退。",
  },
];

function ModalShell({
  title,
  onClose,
  children,
  widthClass = "max-w-lg",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  widthClass?: string;
}) {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div
        className={`bg-surface border border-subtle rounded-xl w-full ${widthClass} p-5 space-y-4 shadow-2xl`}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <button
            onClick={onClose}
            className="text-xs text-ink-muted hover:text-ink cursor-pointer"
          >
            关闭
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ModalFooter({
  onCancel,
  onQueue,
  onApply,
  disabled,
}: {
  onCancel: () => void;
  onQueue: () => void;
  onApply: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
      <button
        onClick={onCancel}
        className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
      >
        取消
      </button>
      <button
        onClick={onQueue}
        disabled={disabled}
        className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle disabled:opacity-40 text-ink border border-subtle transition cursor-pointer"
      >
        加入计划队列
      </button>
      <button
        onClick={onApply}
        disabled={disabled}
        className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 disabled:opacity-40 text-canvas font-semibold transition cursor-pointer"
      >
        立即 Apply
      </button>
    </div>
  );
}

export function MergeModal({ isOpen, onClose }: ModalProps) {
  const {
    snapshot,
    activeWorktreePath,
    addOperation,
    prependOperations,
    executeNow,
  } = useJustGitStore();
  const branches = snapshot?.branches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;
  const defaultTarget =
    branches.find((b) => b.name === currentBranch)?.name ??
    branches.find((b) => b.name === "main")?.name ??
    branches[0]?.name ??
    "";
  const defaultSource =
    branches.find((b) => b.name !== defaultTarget)?.name ?? "";

  const [sourceBranch, setSourceBranch] = useState(defaultSource);
  const [targetBranch, setTargetBranch] = useState(defaultTarget);
  const [strategy, setStrategy] = useState<MergeStrategy>("noFf");
  const [squashMessage, setSquashMessage] = useState("");

  useEffect(() => {
    if (isOpen) {
      setTargetBranch(defaultTarget);
      setSourceBranch(defaultSource);
      setStrategy("noFf");
      setSquashMessage("");
    }
  }, [isOpen, defaultTarget, defaultSource]);

  if (!isOpen) return null;

  const targetInfo = branches.find((b) => b.name === targetBranch);
  const targetNotCheckedOut = !!targetInfo && !targetInfo.checkedOutIn;
  const valid =
    !!activeWorktreePath &&
    !!sourceBranch &&
    !!targetBranch &&
    sourceBranch !== targetBranch &&
    (strategy !== "squash" || squashMessage.trim().length > 0);

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: targetInfo?.checkedOutIn ?? activeWorktreePath,
      kind: {
        type: "merge",
        sourceBranch,
        targetBranch,
        strategy,
        squashMessage: strategy === "squash" ? squashMessage.trim() : null,
      },
    };
  };

  const handleQueue = () => {
    const op = buildOp();
    if (!op) return;
    addOperation(op);
    onClose();
  };

  const handleApplyNow = async () => {
    const op = buildOp();
    if (!op) return;
    await executeNow(op);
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
    <ModalShell
      title="合并分支（Merge 策略对比向导）"
      onClose={onClose}
      widthClass="max-w-2xl"
    >
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[11px] text-ink-muted">来源分支</span>
          <select
            value={sourceBranch}
            onChange={(e) => setSourceBranch(e.target.value)}
            className="w-full bg-canvas border border-subtle rounded-md px-2 py-1.5 text-ink outline-none focus:border-lane-0"
          >
            {branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-ink-muted">目标分支</span>
          <select
            value={targetBranch}
            onChange={(e) => setTargetBranch(e.target.value)}
            className="w-full bg-canvas border border-subtle rounded-md px-2 py-1.5 text-ink outline-none focus:border-lane-0"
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
        <div className="p-2.5 rounded-md bg-wip/10 border border-wip/40 text-xs text-wip flex items-center justify-between gap-2">
          <span className="leading-relaxed">
            目标分支 <code className="font-mono">{targetBranch}</code>{" "}
            尚未在任何 Worktree 中检出，真实冲突时将没有工作区可承载解决过程。
          </span>
          <button
            onClick={handleAutoPrependSwitch}
            className="px-2 py-1 rounded-md bg-wip/20 hover:bg-wip/30 border border-wip/40 text-wip shrink-0 cursor-pointer"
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
              className={`text-left p-3 rounded-lg border transition cursor-pointer space-y-2 ${
                active
                  ? "bg-preview/10 border-preview text-ink"
                  : "bg-canvas/60 border-subtle hover:border-ink-dim text-ink-muted"
              }`}
            >
              <div>
                <div className="text-xs font-semibold text-ink">{card.title}</div>
                <div className="text-[11px] font-mono text-preview mt-0.5">
                  {card.flag}
                </div>
              </div>
              <div className="space-y-1.5 text-[11px] leading-relaxed">
                <div>
                  <span className="text-ink-dim">适用场景：</span>
                  <span>{card.scenario}</span>
                </div>
                <div>
                  <span className="text-ink-dim">历史图影响：</span>
                  <span>{card.graphImpact}</span>
                </div>
                <div>
                  <span className="text-ink-dim">可逆性提示：</span>
                  <span>{card.reversibility}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {strategy === "squash" && (
        <div className="space-y-1">
          <label className="text-xs text-ink-muted">
            Squash 提交说明（必填）
          </label>
          <input
            value={squashMessage}
            onChange={(e) => setSquashMessage(e.target.value)}
            placeholder="填写 Squash 合并后的单一提交说明..."
            className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0"
          />
        </div>
      )}

      <ModalFooter
        onCancel={onClose}
        onQueue={handleQueue}
        onApply={() => void handleApplyNow()}
        disabled={!valid}
      />
    </ModalShell>
  );
}

export function BranchCreateModal({ isOpen, onClose }: ModalProps) {
  const { snapshot, activeWorktreePath, addOperation, executeNow } =
    useJustGitStore();
  const defaultStart =
    snapshot?.branches.find((b) => b.isCurrent)?.name ??
    snapshot?.activeStatus.branch ??
    snapshot?.branches[0]?.name ??
    "main";
  const [name, setName] = useState("");
  const [startPoint, setStartPoint] = useState(defaultStart);

  useEffect(() => {
    if (isOpen) {
      setName("");
      setStartPoint(defaultStart);
    }
  }, [isOpen, defaultStart]);

  if (!isOpen) return null;

  const valid =
    !!activeWorktreePath && name.trim().length > 0 && startPoint.trim().length > 0;

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: {
        type: "branchCreate",
        name: name.trim(),
        startPoint: startPoint.trim(),
      },
    };
  };

  return (
    <ModalShell title="新建 Branch" onClose={onClose}>
      <div className="space-y-2.5">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如: feat/login"
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0"
        />
        <input
          value={startPoint}
          onChange={(e) => setStartPoint(e.target.value)}
          placeholder="起点分支，例如: main"
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 font-mono"
        />
        <p className="text-[11px] text-ink-muted leading-relaxed">
          新分支会从起点提交处创建，不会自动切换当前分支。
        </p>
      </div>
      <ModalFooter
        onCancel={onClose}
        onQueue={() => {
          const op = buildOp();
          if (!op) return;
          addOperation(op);
          onClose();
        }}
        onApply={() => {
          const op = buildOp();
          if (!op) return;
          void executeNow(op).then(onClose);
        }}
        disabled={!valid}
      />
    </ModalShell>
  );
}

export function WorktreeAddModal({ isOpen, onClose }: ModalProps) {
  const { repoPath, activeWorktreePath, addOperation, executeNow } =
    useJustGitStore();
  const [path, setPath] = useState(repoPath ? `${repoPath}-wt` : "");
  const [branch, setBranch] = useState("");
  const [createBranch, setCreateBranch] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setPath(repoPath ? `${repoPath}-wt` : "");
      setBranch("");
      setCreateBranch(true);
    }
  }, [isOpen, repoPath]);

  if (!isOpen) return null;

  const valid =
    !!activeWorktreePath && path.trim().length > 0 && branch.trim().length > 0;

  const buildOp = (): GitOperation | null => {
    if (!valid || !activeWorktreePath) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: {
        type: "worktreeAdd",
        path: path.trim(),
        branch: branch.trim(),
        createBranch,
        startPoint: createBranch ? "HEAD" : null,
      },
    };
  };

  return (
    <ModalShell title="新建 Worktree（平行工作区）" onClose={onClose}>
      <p className="text-xs text-ink-muted leading-relaxed">
        为并行开发或 AI Agent 创建独立工作目录，与当前目录互不干扰。
      </p>
      <div className="space-y-2.5">
        <input
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="Worktree 目录路径"
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 font-mono"
        />
        <input
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          placeholder="分支名称，例如: feat/agent-1"
          className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 font-mono"
        />
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <input
            type="checkbox"
            checked={createBranch}
            onChange={(e) => setCreateBranch(e.target.checked)}
            className="accent-lane-0"
          />
          <span>同时新建该分支（git worktree add -b）</span>
        </label>
      </div>
      <ModalFooter
        onCancel={onClose}
        onQueue={() => {
          const op = buildOp();
          if (!op) return;
          addOperation(op);
          onClose();
        }}
        onApply={() => {
          const op = buildOp();
          if (!op) return;
          void executeNow(op).then(onClose);
        }}
        disabled={!valid}
      />
    </ModalShell>
  );
}
