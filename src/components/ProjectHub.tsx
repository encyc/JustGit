import { useState } from "react";
import { ArrowRight, Clock, FolderGit2, FolderOpen, Trash2 } from "lucide-react";
import { pickRepositoryFolder } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";

export function ProjectHub() {
  const { recentProjects, openRepo, removeRecentProject } = useJustGitStore();
  const [manualPath, setManualPath] = useState("");

  const handleBrowse = async () => {
    try {
      const picked = await pickRepositoryFolder();
      if (picked) {
        await openRepo(picked);
      }
    } catch (e) {
      useJustGitStore.setState({
        errorBanner: `无法打开系统文件夹选择器（请确认已通过 pnpm tauri dev 启动桌面端）：${String(e)}`,
      });
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-canvas flex flex-col items-center px-8 py-14">
      <div className="w-full max-w-3xl space-y-10">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            选择你的 Git 项目
          </h1>
          <p className="text-sm text-ink-muted max-w-xl leading-relaxed">
            不必记忆 Git 命令。打开本地仓库后，所有分支、Worktree 与合并策略都会以彩色拓扑图与白话说明呈现，支持先预览再 Apply。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => void handleBrowse()}
            className="h-10 px-4 rounded-lg bg-lane-0 hover:bg-sky-300 text-canvas font-semibold text-xs flex items-center gap-2 transition cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            <span>打开本地仓库文件夹</span>
          </button>

          <div className="flex-1 min-w-[260px] flex items-center bg-surface border border-subtle rounded-lg overflow-hidden focus-within:border-lane-0">
            <input
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && manualPath.trim()) {
                  void openRepo(manualPath.trim());
                }
              }}
              placeholder="或者直接粘贴本地路径，如 /Users/mac/JustGit"
              className="flex-1 bg-transparent px-3 h-10 text-xs text-ink placeholder:text-ink-dim outline-none font-mono"
            />
            <button
              onClick={() => manualPath.trim() && void openRepo(manualPath.trim())}
              disabled={!manualPath.trim()}
              className="h-10 px-3 text-xs text-ink hover:bg-elevated disabled:opacity-30 flex items-center gap-1 border-l border-subtle cursor-pointer"
            >
              <span>进入</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-subtle pb-2">
            <h2 className="text-xs font-medium text-ink-muted flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>最近打开的项目 ({recentProjects.length})</span>
            </h2>
          </div>

          {recentProjects.length === 0 ? (
            <div className="py-12 border border-dashed border-subtle rounded-lg text-center space-y-2">
              <FolderGit2 className="w-7 h-7 text-ink-dim mx-auto" />
              <p className="text-xs text-ink-muted">
                还没有打开过项目。点击上方「打开本地仓库文件夹」开始。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {recentProjects.map((proj) => (
                <div
                  key={proj.path}
                  onClick={() => void openRepo(proj.path)}
                  className="group p-4 rounded-lg bg-surface border border-subtle hover:border-lane-0/60 hover:bg-elevated/60 cursor-pointer transition flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <FolderGit2 className="w-4 h-4 text-lane-0 shrink-0" />
                      <span className="font-medium text-sm text-ink truncate">
                        {proj.name}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-ink-dim truncate">
                      {proj.path}
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeRecentProject(proj.path);
                    }}
                    title="从最近列表移除"
                    aria-label={`移除 ${proj.name}`}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-subtle text-ink-muted hover:text-danger cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
