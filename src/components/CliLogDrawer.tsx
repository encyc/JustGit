import { useState } from "react";
import { ChevronDown, ChevronUp, Search, Terminal } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

export function CliLogDrawer() {
  const {
    cliLogs,
    loadCliLogs,
    cliLogExpanded: expanded,
    setCliLogExpanded,
  } = useJustGitStore();
  const { t, pick } = useI18n();
  const [search, setSearch] = useState("");

  const latestLog = cliLogs[0] ?? null;
  const collapsedCommand = latestLog?.command ?? null;
  const collapsedSummary = latestLog ? pick(latestLog.summary) : "";

  const filteredLogs = cliLogs.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const summary = pick(l.summary).toLowerCase();
    return (
      l.command.toLowerCase().includes(q) ||
      summary.includes(q) ||
      l.summary.code.toLowerCase().includes(q) ||
      Object.values(l.summary.params ?? {}).some((v) =>
        v.toLowerCase().includes(q)
      )
    );
  });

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
              {t("cli.noCommand")}
            </span>
          )}
        </div>
        <button
          onClick={() => {
            const next = !expanded;
            setCliLogExpanded(next);
            if (next) void loadCliLogs(search);
          }}
          className="flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink shrink-0 px-1.5 py-0.5 rounded hover:bg-elevated transition cursor-pointer"
        >
          <span>{expanded ? t("cli.collapse") : t("cli.expand")}</span>
          {expanded ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronUp className="w-3 h-3" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="flex-1 min-h-0 flex flex-col border-t border-subtle">
          <div className="px-3 py-1.5 border-b border-subtle flex items-center justify-between shrink-0 gap-2">
            <span className="text-[11px] text-ink-muted">
              {t("cli.historyTab", { count: cliLogs.length })}
            </span>
            <div className="flex items-center gap-1 bg-canvas border border-subtle rounded px-2 py-0.5">
              <Search className="w-3 h-3 text-ink-dim" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("cli.searchPlaceholder")}
                className="bg-transparent text-[11px] text-ink outline-none w-44 placeholder:text-ink-dim"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
            {filteredLogs.length === 0 ? (
              <div className="text-xs text-ink-dim">
                {t("cli.historyEmpty")}
              </div>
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
                      {pick(entry.summary)}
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
