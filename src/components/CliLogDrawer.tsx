import { useState } from "react";
import { Terminal, Search } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";

export function CliLogDrawer() {
  const { simulation, cliLogs, loadCliLogs } = useJustGitStore();
  const [tab, setTab] = useState<"upcoming" | "history">("upcoming");
  const [search, setSearch] = useState("");

  const upcomingCommands =
    simulation?.steps.flatMap((s) => s.explanation.commands) ?? [];

  const filteredLogs = cliLogs.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      l.command.toLowerCase().includes(q) ||
      l.summaryZh.toLowerCase().includes(q)
    );
  });

  return (
    <section className="h-48 border-t border-slate-800 bg-slate-900/90 flex flex-col">
      <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5 text-emerald-400" />
          <button
            onClick={() => setTab("upcoming")}
            className={`px-2 py-0.5 rounded text-xs ${
              tab === "upcoming"
                ? "bg-slate-800 text-white font-medium"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            即将执行的命令 ({upcomingCommands.length})
          </button>
          <button
            onClick={() => {
              setTab("history");
              void loadCliLogs(search);
            }}
            className={`px-2 py-0.5 rounded text-xs ${
              tab === "history"
                ? "bg-slate-800 text-white font-medium"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            命令学习日志 ({cliLogs.length})
          </button>
        </div>

        {tab === "history" && (
          <div className="flex items-center gap-1 bg-slate-950 border border-slate-700 rounded px-2 py-0.5">
            <Search className="w-3 h-3 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索历史 Git 命令..."
              className="bg-transparent text-xs text-slate-200 outline-none w-44"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {tab === "upcoming" ? (
          upcomingCommands.length === 0 ? (
            <div className="text-xs text-slate-500">
              向右侧计划队列添加操作后，此处会实时展示对应的真实 git CLI 命令与参数白话解释。
            </div>
          ) : (
            upcomingCommands.map((cmd, i) => (
              <div
                key={i}
                className="p-2 rounded bg-slate-950 border border-slate-800 space-y-1 text-xs"
              >
                <div className="flex items-center justify-between">
                  <code className="font-mono text-emerald-300">{cmd.display}</code>
                  <span className="text-[11px] text-slate-400">{cmd.summaryZh}</span>
                </div>
                {cmd.flags.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {cmd.flags.map((f) => (
                      <span
                        key={f.flag}
                        className="text-[11px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300"
                      >
                        <strong className="font-mono text-blue-300">{f.flag}</strong>: {f.meaningZh}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )
        ) : filteredLogs.length === 0 ? (
          <div className="text-xs text-slate-500">暂无匹配的命令学习记录。</div>
        ) : (
          filteredLogs.map((entry) => (
            <div
              key={entry.id}
              className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <code className="font-mono text-emerald-300 truncate">{entry.command}</code>
                <span className="text-[11px] text-slate-400 shrink-0">{entry.summaryZh}</span>
              </div>
              <span className="text-[10px] text-slate-500 shrink-0">
                exit {entry.exitCode} · {entry.durationMs}ms
              </span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
