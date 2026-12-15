import { useEffect, useState } from "react";
import { getFileDiff } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";

export function ChangesView() {
  const { snapshot, activeWorktreePath, addOperation } = useJustGitStore();
  const files = snapshot?.activeStatus.files ?? [];

  const [selected, setSelected] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string>("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const externallyStaged = files
      .filter((f) => f.indexStatus !== "." && f.indexStatus !== "?")
      .map((f) => f.path);
    setSelected(externallyStaged);
    setActiveFile(files[0]?.path ?? null);
  }, [snapshot?.activeStatus.headOid, files.length]);

  useEffect(() => {
    if (!activeWorktreePath || !activeFile) {
      setDiffText("");
      return;
    }
    const entry = files.find((f) => f.path === activeFile);
    const isStagedOnly =
      !!entry &&
      entry.indexStatus !== "." &&
      entry.indexStatus !== "?" &&
      entry.worktreeStatus === ".";
    void getFileDiff(activeWorktreePath, activeFile, isStagedOnly)
      .then(setDiffText)
      .catch(() => setDiffText(""));
  }, [activeWorktreePath, activeFile, files]);

  const toggleFile = (path: string) => {
    setSelected((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleQueueCommit = () => {
    if (!activeWorktreePath || selected.length === 0 || !message.trim()) return;
    addOperation({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "commit", files: selected, message: message.trim() },
    });
    setMessage("");
  };

  return (
    <div className="flex h-full bg-slate-950">
      <div className="w-80 border-r border-slate-800 flex flex-col">
        <div className="p-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">工作区变更（虚拟暂存）</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            勾选文件不会提前修改真实 .git/index，将在点击 Apply 时统一提交。
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {files.length === 0 && (
            <div className="text-xs text-slate-500 p-3">当前工作区干净，没有未提交改动。</div>
          )}
          {files.map((f) => {
            const isExternallyStaged = f.indexStatus !== "." && f.indexStatus !== "?";
            const checked = selected.includes(f.path);
            return (
              <div
                key={f.path}
                onClick={() => setActiveFile(f.path)}
                className={`flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer ${
                  activeFile === f.path ? "bg-slate-800" : "hover:bg-slate-900"
                }`}
              >
                <input
                  type="checkbox"
                  aria-label={`选择 ${f.path}`}
                  checked={checked}
                  onChange={() => toggleFile(f.path)}
                  onClick={(e) => e.stopPropagation()}
                />
                <span className="flex-1 truncate font-mono text-slate-200">{f.path}</span>
                {isExternallyStaged && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                    外部已暂存
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="p-3 border-t border-slate-800 space-y-2 bg-slate-900/60">
          <textarea
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="输入 Commit 提交说明..."
            className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-xs text-slate-100"
          />
          <button
            onClick={handleQueueCommit}
            disabled={selected.length === 0 || !message.trim()}
            className="w-full py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white"
          >
            加入操作计划
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 font-mono text-xs text-slate-300 whitespace-pre-wrap">
        {diffText || "选择左侧文件查看 Diff 变更内容。"}
      </div>
    </div>
  );
}
