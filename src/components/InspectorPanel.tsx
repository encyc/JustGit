import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Play,
  Trash2,
} from "lucide-react";
import {
  getCommitDiff,
  getCommitFiles,
  getFileDiff,
} from "../api/tauri";
import type { CommitFileEntry, FileStatusEntry, StepStatus } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";

const STATUS_BADGE: Record<StepStatus, { label: string; cls: string }> = {
  ready: { label: "预计成功", cls: "bg-lane-2/15 text-lane-2 border-lane-2/30" },
  warning: { label: "有风险", cls: "bg-wip/15 text-wip border-wip/30" },
  conflictPredicted: {
    label: "预计冲突",
    cls: "bg-orange-500/15 text-orange-300 border-orange-400/30",
  },
  blockedByPrevious: {
    label: "等待前置",
    cls: "bg-elevated text-ink-muted border-subtle",
  },
  invalid: { label: "不可执行", cls: "bg-danger/15 text-danger border-danger/30" },
};

function isExternallyStaged(f: FileStatusEntry): boolean {
  return f.indexStatus !== "." && f.indexStatus !== "?";
}

export function DiffLines({ text }: { text: string }) {
  if (!text) {
    return (
      <div className="px-3 py-2 text-[11px] text-ink-dim">暂无可显示的 Diff 内容。</div>
    );
  }
  return (
    <pre className="font-mono text-[11px] leading-[1.55] overflow-x-auto whitespace-pre-wrap break-all">
      {text.split("\n").map((line, i) => {
        let cls = "text-ink-muted";
        if (
          line.startsWith("+++") ||
          line.startsWith("---") ||
          line.startsWith("diff ") ||
          line.startsWith("index ") ||
          line.startsWith("new file") ||
          line.startsWith("deleted file")
        ) {
          cls = "diff-line-meta";
        } else if (line.startsWith("@@")) {
          cls = "diff-line-hunk";
        } else if (line.startsWith("+")) {
          cls = "diff-line-add";
        } else if (line.startsWith("-")) {
          cls = "diff-line-del";
        }
        return (
          <div key={i} className={`px-3 ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

function WipDetails() {
  const {
    snapshot,
    activeWorktreePath,
    addOperation,
    executeNow,
  } = useJustGitStore();
  const files = snapshot?.activeStatus.files ?? [];
  const filesKey = files
    .map((f) => `${f.path}:${f.indexStatus}:${f.worktreeStatus}`)
    .join("|");

  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    setSelectedFiles(files.filter(isExternallyStaged).map((f) => f.path));
    setActiveFile(files[0]?.path ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorktreePath, snapshot?.activeStatus.headOid, filesKey]);

  useEffect(() => {
    if (!activeWorktreePath || !activeFile) {
      setDiffText("");
      return;
    }
    const entry = files.find((f) => f.path === activeFile);
    const stagedOnly =
      !!entry &&
      isExternallyStaged(entry) &&
      entry.worktreeStatus === ".";
    let cancelled = false;
    void getFileDiff(activeWorktreePath, activeFile, stagedOnly)
      .then((text) => {
        if (!cancelled) setDiffText(text);
      })
      .catch(() => {
        if (!cancelled) setDiffText("");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorktreePath, activeFile, filesKey]);

  const toggleFile = (path: string) => {
    setSelectedFiles((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const canCommit =
    !!activeWorktreePath && selectedFiles.length > 0 && message.trim().length > 0;

  const buildOp = () => ({
    id: crypto.randomUUID(),
    worktreePath: activeWorktreePath ?? "",
    kind: {
      type: "commit" as const,
      files: [...selectedFiles],
      message: message.trim(),
    },
  });

  const handleQueue = () => {
    if (!canCommit) return;
    addOperation(buildOp());
    setMessage("");
  };

  const handleApplyNow = async () => {
    if (!canCommit) return;
    await executeNow(buildOp());
    if (useJustGitStore.getState().execution?.state === "completed") {
      setMessage("");
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-subtle">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-wip">// WIP</span>
          <span className="text-xs text-ink">{files.length} 个文件有改动</span>
        </div>
        <p className="text-[11px] text-ink-muted mt-0.5 leading-relaxed">
          虚拟勾选不会提前改写 .git/index，Apply 时才真正提交。
        </p>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {files.length === 0 ? (
          <div className="px-3 py-6 text-xs text-ink-dim">
            当前工作区干净，没有未提交改动。
          </div>
        ) : (
          files.map((f) => {
            const externallyStaged = isExternallyStaged(f);
            const checked = selectedFiles.includes(f.path);
            const expanded = activeFile === f.path;
            return (
              <div key={f.path} className="border-b border-subtle/60">
                <div
                  onClick={() => setActiveFile(expanded ? null : f.path)}
                  className={`flex items-center gap-2 px-3 py-1.5 text-xs cursor-pointer ${
                    expanded ? "bg-elevated" : "hover:bg-elevated/60"
                  }`}
                >
                  <input
                    type="checkbox"
                    aria-label={`选择 ${f.path}`}
                    checked={checked}
                    onChange={() => toggleFile(f.path)}
                    onClick={(e) => e.stopPropagation()}
                    className="accent-lane-0"
                  />
                  <span className="flex-1 truncate font-mono text-[11px] text-ink">
                    {f.path}
                  </span>
                  {externallyStaged && (
                    <span className="px-1.5 py-0.5 rounded bg-lane-2/15 text-lane-2 text-[10px] shrink-0">
                      外部已暂存
                    </span>
                  )}
                  <span className="font-mono text-[10px] text-ink-dim shrink-0">
                    {f.indexStatus}
                    {f.worktreeStatus}
                  </span>
                </div>
                {expanded && (
                  <div className="bg-canvas border-t border-subtle/60 max-h-64 overflow-auto">
                    <DiffLines text={diffText} />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-subtle bg-surface space-y-2 shrink-0">
        <textarea
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="输入 Commit 提交说明..."
          className="w-full bg-canvas border border-subtle rounded-md p-2 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 resize-none"
        />
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleApplyNow()}
            disabled={!canCommit}
            className="flex-1 py-1.5 rounded-md bg-lane-0 hover:bg-sky-300 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-canvas transition cursor-pointer"
          >
            立即 Apply
          </button>
          <button
            onClick={handleQueue}
            disabled={!canCommit}
            className="flex-1 py-1.5 rounded-md bg-elevated hover:bg-subtle disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-ink border border-subtle transition cursor-pointer"
          >
            加入计划
          </button>
        </div>
      </div>
    </div>
  );
}

function CommitDetails({ hash }: { hash: string }) {
  const { repoPath, snapshot } = useJustGitStore();
  const commit = snapshot?.commits.find((c) => c.hash === hash) ?? null;
  const [files, setFiles] = useState<CommitFileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");

  useEffect(() => {
    if (!repoPath) return;
    let cancelled = false;
    setFiles([]);
    setSelectedFile(null);
    setDiffText("");
    void getCommitFiles(repoPath, hash)
      .then((list) => {
        if (cancelled) return;
        setFiles(list);
        setSelectedFile(list[0]?.path ?? null);
      })
      .catch(() => {
        if (!cancelled) setFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, hash]);

  useEffect(() => {
    if (!repoPath || !selectedFile) {
      setDiffText("");
      return;
    }
    let cancelled = false;
    void getCommitDiff(repoPath, hash, selectedFile)
      .then((text) => {
        if (!cancelled) setDiffText(text);
      })
      .catch(() => {
        if (!cancelled) setDiffText("");
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, hash, selectedFile]);

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2.5 border-b border-subtle space-y-1.5">
        <div className="text-xs font-medium text-ink leading-relaxed break-words">
          {commit?.message ?? "未知提交"}
        </div>
        <div className="space-y-0.5 text-[11px]">
          <div className="flex gap-2">
            <span className="text-ink-dim w-12 shrink-0">Hash</span>
            <span className="font-mono text-ink-muted break-all">{hash}</span>
          </div>
          <div className="flex gap-2">
            <span className="text-ink-dim w-12 shrink-0">作者</span>
            <span className="text-ink-muted truncate">{commit?.author ?? "—"}</span>
          </div>
          <div className="flex gap-2">
            <span className="text-ink-dim w-12 shrink-0">时间</span>
            <span className="text-ink-muted font-mono">{commit?.date ?? "—"}</span>
          </div>
          {commit && commit.parents.length > 0 && (
            <div className="flex gap-2">
              <span className="text-ink-dim w-12 shrink-0">父节点</span>
              <span className="font-mono text-ink-muted truncate">
                {commit.parents.map((p) => p.slice(0, 7)).join("  ")}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="px-3 py-1.5 text-[11px] text-ink-muted border-b border-subtle/60 bg-surface/60">
          修改文件（{files.length}）
        </div>
        {files.length === 0 ? (
          <div className="px-3 py-3 text-xs text-ink-dim">该提交没有文件变更。</div>
        ) : (
          files.map((f) => {
            const expanded = selectedFile === f.path;
            return (
              <div key={f.path} className="border-b border-subtle/60">
                <div
                  onClick={() => setSelectedFile(f.path)}
                  className={`flex items-center gap-2 px-3 py-1.5 text-xs cursor-pointer ${
                    expanded ? "bg-elevated" : "hover:bg-elevated/60"
                  }`}
                >
                  <span className="font-mono text-[10px] text-ink-dim w-4 shrink-0">
                    {f.status}
                  </span>
                  <span className="flex-1 truncate font-mono text-[11px] text-ink">
                    {f.path}
                  </span>
                </div>
                {expanded && (
                  <div className="bg-canvas border-t border-subtle/60 max-h-72 overflow-auto">
                    <DiffLines text={diffText} />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function PlanDetails() {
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

  const canApply =
    planQueue.length > 0 && !simulating && (simulation?.canApply ?? false);

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {staleWarning && (
        <div className="mx-2 mt-2 p-2 rounded-md bg-wip/10 border border-wip/40 text-[11px] text-wip">
          {staleWarning}
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
        {planQueue.length === 0 && (
          <div className="text-xs text-ink-dim p-4 text-center leading-relaxed">
            计划队列为空。可从 `// WIP` 提交、分支或合并向导中加入操作，先预览再 Apply。
          </div>
        )}
        {planQueue.map((op, idx) => {
          const stepSim = simulation?.steps.find((s) => s.opId === op.id);
          const badge = stepSim ? STATUS_BADGE[stepSim.status] : null;
          return (
            <div
              key={op.id}
              className="p-2.5 rounded-md border border-subtle bg-canvas/60 space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink truncate">
                  {idx + 1}. {stepSim?.explanation.titleZh ?? op.kind.type}
                </span>
                {badge && (
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                )}
              </div>
              {stepSim && (
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  {stepSim.messageZh}
                </p>
              )}
              {stepSim && stepSim.predictedConflicts.length > 0 && (
                <div className="text-[11px] text-orange-300 font-mono break-all">
                  预测冲突文件: {stepSim.predictedConflicts.join(", ")}
                </div>
              )}
              <div className="flex items-center justify-end gap-1 pt-0.5">
                <button
                  onClick={() => reorderOperation(idx, -1)}
                  disabled={idx === 0}
                  aria-label={`上移第 ${idx + 1} 步`}
                  className="p-1 rounded hover:bg-elevated disabled:opacity-30 text-ink-muted hover:text-ink"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  onClick={() => reorderOperation(idx, 1)}
                  disabled={idx === planQueue.length - 1}
                  aria-label={`下移第 ${idx + 1} 步`}
                  className="p-1 rounded hover:bg-elevated disabled:opacity-30 text-ink-muted hover:text-ink"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  onClick={() => removeOperation(op.id)}
                  aria-label={`删除第 ${idx + 1} 步`}
                  className="p-1 rounded hover:bg-elevated text-ink-muted hover:text-danger"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-3 border-t border-subtle bg-surface space-y-2 shrink-0">
        <button
          onClick={() => void applyPlan()}
          disabled={!canApply}
          className="w-full py-2 rounded-md bg-lane-0 hover:bg-sky-300 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-canvas flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          <span>Apply Plan ({planQueue.length})</span>
        </button>
        <button
          onClick={clearPlan}
          disabled={planQueue.length === 0}
          className="w-full py-1.5 rounded-md bg-elevated hover:bg-subtle disabled:opacity-40 text-xs text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
        >
          清空计划
        </button>
      </div>
    </div>
  );
}

export function InspectorPanel() {
  const {
    selectedTarget,
    inspectorTab,
    setInspectorTab,
    planQueue,
  } = useJustGitStore();

  const tabBtn = (active: boolean) =>
    `px-3 h-full text-xs font-medium border-b-2 transition cursor-pointer ${
      active
        ? "border-lane-0 text-ink"
        : "border-transparent text-ink-muted hover:text-ink"
    }`;

  const headerTitle = useMemo(() => {
    if (selectedTarget.type === "wip") return "// WIP";
    return selectedTarget.hash.slice(0, 7);
  }, [selectedTarget]);

  return (
    <aside className="w-[340px] shrink-0 border-l border-subtle bg-surface flex flex-col h-full min-h-0">
      <div className="h-9 border-b border-subtle flex items-center shrink-0">
        <button
          onClick={() => setInspectorTab("details")}
          className={tabBtn(inspectorTab === "details")}
        >
          详情 {inspectorTab === "details" && headerTitle ? `· ${headerTitle}` : ""}
        </button>
        <button
          onClick={() => setInspectorTab("plan")}
          className={tabBtn(inspectorTab === "plan")}
        >
          计划 ({planQueue.length})
        </button>
      </div>

      {inspectorTab === "plan" ? (
        <PlanDetails />
      ) : selectedTarget.type === "wip" ? (
        <WipDetails />
      ) : (
        <CommitDetails hash={selectedTarget.hash} />
      )}
    </aside>
  );
}
