import {
  ChevronRight,
  Cloud,
  GitBranch,
  Layers,
  Trash2,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";

function abbreviatePath(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return cleaned;
  return `…/${parts.slice(-2).join("/")}`;
}

export function Sidebar() {
  const {
    snapshot,
    activeWorktreePath,
    setActiveWorktree,
    addOperation,
  } = useJustGitStore();

  const worktrees = snapshot?.worktrees ?? [];
  const branches = snapshot?.branches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;

  return (
    <aside className="w-[232px] shrink-0 border-r border-subtle bg-surface flex flex-col h-full overflow-y-auto">
      <section className="p-2.5 border-b border-subtle">
        <div className="flex items-center gap-1.5 px-1 pb-1.5 text-[11px] font-medium text-ink-muted">
          <Layers className="w-3.5 h-3.5 text-lane-2" />
          <span>工作区（Worktrees）</span>
          <span className="text-ink-dim">({worktrees.length})</span>
        </div>
        <div className="space-y-0.5">
          {worktrees.map((wt) => {
            const active = wt.path === activeWorktreePath;
            return (
              <div
                key={wt.path}
                onClick={() => void setActiveWorktree(wt.path)}
                title={wt.path}
                className={`group flex items-center justify-between gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs border ${
                  active
                    ? "bg-elevated border-subtle text-ink"
                    : "border-transparent text-ink-muted hover:bg-elevated/60 hover:text-ink"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        active ? "bg-lane-0" : "bg-ink-dim/60"
                      }`}
                    />
                    <span className="truncate font-medium">
                      {wt.branch ?? "(detached)"}
                    </span>
                    {wt.isMain && (
                      <span className="text-[10px] px-1 rounded bg-elevated border border-subtle text-ink-dim shrink-0">
                        主
                      </span>
                    )}
                  </div>
                  <div className="pl-3 text-[10px] font-mono text-ink-dim truncate">
                    {abbreviatePath(wt.path)}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {wt.isDirty && (
                    <span
                      title={`${wt.dirtyCount} 个未提交改动`}
                      className="min-w-[18px] h-[18px] px-1 rounded-full bg-wip/20 text-wip text-[10px] flex items-center justify-center font-medium"
                    >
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
                      aria-label={`移除 Worktree ${wt.branch ?? wt.path}`}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded text-ink-dim hover:text-danger hover:bg-surface"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="p-2.5 border-b border-subtle">
        <div className="flex items-center gap-1.5 px-1 pb-1.5 text-[11px] font-medium text-ink-muted">
          <GitBranch className="w-3.5 h-3.5 text-lane-1" />
          <span>本地分支</span>
          <span className="text-ink-dim">({branches.length})</span>
        </div>
        <div className="space-y-0.5">
          {branches.map((b) => {
            const isCurrent = b.isCurrent || b.name === currentBranch;
            const checkedOutElsewhere = !!b.checkedOutIn && !isCurrent;
            return (
              <div
                key={b.name}
                className={`group flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs ${
                  isCurrent
                    ? "bg-elevated/70 text-ink"
                    : "text-ink-muted hover:bg-elevated/60 hover:text-ink"
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isCurrent
                        ? "bg-lane-0"
                        : "border border-ink-dim/70 bg-transparent"
                    }`}
                  />
                  <span className="truncate font-mono text-[11px]">{b.name}</span>
                </div>
                {!isCurrent && !checkedOutElsewhere && activeWorktreePath && (
                  <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100">
                    <button
                      onClick={() =>
                        addOperation({
                          id: crypto.randomUUID(),
                          worktreePath: activeWorktreePath,
                          kind: { type: "branchSwitch", branch: b.name },
                        })
                      }
                      className="text-[10px] px-1.5 py-0.5 rounded bg-elevated hover:bg-subtle text-ink"
                    >
                      切换
                    </button>
                    <button
                      onClick={() =>
                        addOperation({
                          id: crypto.randomUUID(),
                          worktreePath: activeWorktreePath,
                          kind: { type: "branchDelete", branch: b.name, force: false },
                        })
                      }
                      title="加入删除分支计划"
                      aria-label={`删除分支 ${b.name}`}
                      className="p-0.5 rounded text-ink-dim hover:text-danger"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="p-2.5 flex-1">
        <div className="flex items-center gap-1.5 px-1 pb-1.5 text-[11px] font-medium text-ink-dim">
          <Cloud className="w-3.5 h-3.5" />
          <span>远端 / Stash</span>
          <ChevronRight className="w-3 h-3" />
        </div>
        <div className="px-2 py-2 rounded-md border border-dashed border-subtle text-[11px] text-ink-dim space-y-1.5">
          <p>远端分支与 Stash 将在 M3 接入，此处为结构预留。</p>
          <p className="font-mono text-[10px]">remote sync · stash (coming in M3)</p>
        </div>
      </section>
    </aside>
  );
}
