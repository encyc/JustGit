import { useEffect, useState } from "react";
import { FolderGit2, FolderOpen, GitBranch, Layers, Plus, Trash2 } from "lucide-react";
import { pickRepositoryFolder } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";

interface SidebarProps {
  onOpenMerge: () => void;
  onOpenBranchCreate: () => void;
  onOpenWorktreeAdd: () => void;
}

export function Sidebar({ onOpenMerge, onOpenBranchCreate, onOpenWorktreeAdd }: SidebarProps) {
  const {
    repoPath,
    snapshot,
    activeWorktreePath,
    openRepo,
    setActiveWorktree,
    addOperation,
  } = useJustGitStore();
  const [inputPath, setInputPath] = useState(repoPath ?? "");

  useEffect(() => {
    if (repoPath) setInputPath(repoPath);
  }, [repoPath]);

  const handleOpenOrPick = async () => {
    const trimmed = inputPath.trim();
    if (trimmed) {
      await openRepo(trimmed);
      return;
    }
    try {
      const picked = await pickRepositoryFolder();
      if (picked) {
        setInputPath(picked);
        await openRepo(picked);
      }
    } catch (e) {
      useJustGitStore.setState({ errorBanner: `打开文件夹选择器失败（请确认通过 pnpm tauri dev 启动桌面端）: ${String(e)}` });
    }
  };

  return (
    <aside className="w-64 border-r border-slate-800 bg-slate-900/70 flex flex-col h-full overflow-y-auto">
      <div className="p-3 border-b border-slate-800 space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <FolderGit2 className="w-4 h-4 text-blue-400" />
          <span>仓库路径</span>
        </div>
        <div className="flex gap-1">
          <input
            value={inputPath}
            onChange={(e) => setInputPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleOpenOrPick();
            }}
            placeholder="输入路径或留空点打开"
            className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
          />
          <button
            onClick={async () => {
              try {
                const picked = await pickRepositoryFolder();
                if (picked) {
                  setInputPath(picked);
                  await openRepo(picked);
                }
              } catch (e) {
                useJustGitStore.setState({ errorBanner: `打开文件夹选择器失败（请确认通过 pnpm tauri dev 启动桌面端）: ${String(e)}` });
              }
            }}
            title="浏览本地文件夹"
            className="px-1.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 rounded text-slate-200"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void handleOpenOrPick()}
            className="px-2 py-1 text-xs bg-blue-600 hover:bg-blue-500 rounded text-white font-medium shrink-0"
          >
            打开
          </button>
        </div>
      </div>

      <div className="p-3 border-b border-slate-800 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <Layers className="w-3.5 h-3.5 text-emerald-400" />
            <span>Worktrees ({snapshot?.worktrees.length ?? 0})</span>
          </div>
          <button
            onClick={onOpenWorktreeAdd}
            title="新建 Worktree（平行工作区）"
            className="p-1 rounded hover:bg-slate-800 text-slate-300"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="space-y-1">
          {snapshot?.worktrees.map((wt) => {
            const active = wt.path === activeWorktreePath;
            return (
              <div
                key={wt.path}
                onClick={() => void setActiveWorktree(wt.path)}
                className={`group flex items-center justify-between p-2 rounded cursor-pointer text-xs border ${
                  active
                    ? "bg-blue-950/60 border-blue-600/60 text-blue-100"
                    : "bg-slate-950/40 border-transparent hover:border-slate-700 text-slate-300"
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    {wt.branch ?? "(detached)"}{" "}
                    {wt.isMain && <span className="text-[10px] text-slate-400">[主]</span>}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">{wt.path}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {wt.isDirty && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                      {wt.dirtyCount}
                    </span>
                  )}
                  {!wt.isMain && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        addOperation({
                          id: crypto.randomUUID(),
                          worktreePath: activeWorktreePath ?? wt.path,
                          kind: { type: "worktreeRemove", path: wt.path, force: false },
                        });
                      }}
                      title="加入移除 Worktree 计划"
                      className="opacity-0 group-hover:opacity-100 p-1 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="p-3 space-y-2 flex-1">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <GitBranch className="w-3.5 h-3.5 text-purple-400" />
            <span>Branches ({snapshot?.branches.length ?? 0})</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={onOpenMerge}
              className="px-1.5 py-0.5 text-[11px] bg-purple-600/20 text-purple-300 hover:bg-purple-600/40 rounded border border-purple-500/40"
            >
              Merge 向导
            </button>
            <button
              onClick={onOpenBranchCreate}
              title="新建 Branch"
              className="p-1 rounded hover:bg-slate-800 text-slate-300"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="space-y-1">
          {snapshot?.branches.map((b) => (
            <div
              key={b.name}
              className="group flex items-center justify-between px-2 py-1.5 rounded text-xs hover:bg-slate-800/70 text-slate-300"
            >
              <span className="truncate font-mono text-[11px]">
                {b.isCurrent ? "* " : ""}
                {b.name}
              </span>
              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100">
                {!b.checkedOutIn && activeWorktreePath && (
                  <button
                    onClick={() =>
                      addOperation({
                        id: crypto.randomUUID(),
                        worktreePath: activeWorktreePath,
                        kind: { type: "branchSwitch", branch: b.name },
                      })
                    }
                    className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-slate-100"
                  >
                    切换
                  </button>
                )}
                {!b.checkedOutIn && activeWorktreePath && (
                  <button
                    onClick={() =>
                      addOperation({
                        id: crypto.randomUUID(),
                        worktreePath: activeWorktreePath,
                        kind: { type: "branchDelete", branch: b.name, force: false },
                      })
                    }
                    title="加入删除分支计划"
                    className="p-0.5 hover:text-rose-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
