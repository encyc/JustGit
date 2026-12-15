import { useState } from "react";
import { ChevronDown, ChevronUp, Search, Terminal } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";

export function CliLogDrawer() {
  const { simulation, cliLogs, loadCliLogs } = useJustGitStore();
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<"upcoming" | "history">("upcoming");
  const [search, setSearch] = useState("");

  const upcomingCommands =
    simulation?.steps.flatMap((s) => s.explanation.commands) ?? [];

  const latestLog = cliLogs[0] ?? null;
  const currentUpcoming = upcomingCommands[0] ?? null;
  const collapsedCommand = currentUpcoming?.display ?? latestLog?.command ?? null;
  const collapsedSummary = currentUpcoming?.summaryZh ?? latestLog?.summaryZh ?? "";

  const filteredLogs = cliLogs.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      l.command.toLowerCase().includes(q) ||
      l.summaryZh.toLowerCase().includes(q)
    );
  });

  const tabClass = (active: boolean) =>
    `px-2 py-0.5 rounded text-[11px] transition cursor-pointer ${
      active
        ? "bg-elevated text-ink font-medium"
        : "text-ink-muted hover:text-ink"
    }`;

  return (
    <section
      data-testid="cli-drawer"
      className="border-t border-subtle bg-surface shrink-0 flex flex-col overflow-hidden transition-[height] duration-150"
      style={{ height: expanded ? 220 : 34 }}
    >
      <div className="h-[34px] shrink-0 px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Terminal className="w-3.5 h-3.5 text-lane-2 shrink-0" />
          {collapsedCommand ? (
            <>
              <code className="font-mono text-[11px] text-lane-2 truncate shrink-0 max-w-[45%]">
                {collapsedCommand}
              </code>
              <span className="text-[11px] text-ink-muted truncate hidden sm:inline">
                {collapsedSummary}
              </span>
            </>
          ) : (
            <span className="text-[11px] text-ink-dim">
              暂无待执行或最近执行的 Git 命令
            </span>
          )}
        </div>
        <button
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink shrink-0 px-1.5 py-0.5 rounded hover:bg-elevated transition cursor-pointer"
        >
          <span>{expanded ? "收起日志" : "展开日志"}</span>
          {expanded ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronUp className="w-3 h-3" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="flex-1 min-h-0 flex flex-col border-t border-subtle">
          <div className="px-3 py-1.5 border-b border-subtle flex items-center justify-between shrink-0">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setTab("upcoming")}
                className={tabClass(tab === "upcoming")}
              >
                即将执行的命令 ({upcomingCommands.length})
              </button>
              <button
                onClick={() => {
                  setTab("history");
                  void loadCliLogs(search);
                }}
                className={tabClass(tab === "history")}
              >
                命令学习日志 ({cliLogs.length})
              </button>
            </div>

            {tab === "history" && (
              <div className="flex items-center gap-1 bg-canvas border border-subtle rounded px-2 py-0.5">
                <Search className="w-3 h-3 text-ink-dim" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索历史 Git 命令..."
                  className="bg-transparent text-[11px] text-ink outline-none w-44 placeholder:text-ink-dim"
                />
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
            {tab === "upcoming" ? (
              upcomingCommands.length === 0 ? (
                <div className="text-xs text-ink-dim">
                  向计划队列添加操作后，此处会展示对应的真实 git 命令与参数白话解释。
                </div>
              ) : (
                upcomingCommands.map((cmd, i) => (
                  <div
                    key={i}
                    className="p-2 rounded-md bg-canvas border border-subtle space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code className="font-mono text-lane-2">{cmd.display}</code>
                      <span className="text-[11px] text-ink-muted shrink-0">
                        {cmd.summaryZh}
                      </span>
                    </div>
                    {cmd.flags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {cmd.flags.map((f) => (
                          <span
                            key={f.flag}
                            className="text-[11px] px-1.5 py-0.5 rounded bg-surface border border-subtle text-ink-muted"
                          >
                            <strong className="font-mono text-lane-0">
                              {f.flag}
                            </strong>
                            : {f.meaningZh}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )
            ) : filteredLogs.length === 0 ? (
              <div className="text-xs text-ink-dim">暂无匹配的命令学习记录。</div>
            ) : (
              filteredLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-canvas border border-subtle text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <code className="font-mono text-lane-2 truncate">
                      {entry.command}
                    </code>
                    <span className="text-[11px] text-ink-muted shrink-0">
                      {entry.summaryZh}
                    </span>
                  </div>
                  <span className="text-[10px] text-ink-dim shrink-0 font-mono">
                    exit {entry.exitCode} · {entry.durationMs}ms
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
}
