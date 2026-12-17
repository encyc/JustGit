import { useEffect, useState } from "react";
import { Clock, Copy, GitBranch } from "lucide-react";
import {
  compareRefs,
  fetchCompareFileDiff,
  fetchFileHistory,
  fetchReflog,
} from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { parseUnifiedDiff } from "../utils/diff";
import { DiffContent } from "./DiffContent";
import { statusColor } from "./ChangesSection";
import { copyText } from "../utils/clipboard";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import type { CommitNode, CompareResult } from "../types/git";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function ModalShell({
  title,
  onClose,
  children,
  widthClass = "max-w-2xl",
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div
        className={`bg-surface border border-subtle rounded-xl w-full ${widthClass} p-5 flex flex-col gap-3 max-h-[calc(100vh-2rem)] shadow-2xl`}
      >
        <div className="flex items-center justify-between shrink-0">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="p-1 rounded hover:bg-elevated text-ink-dim hover:text-ink cursor-pointer"
          >
            <span aria-hidden>✕</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const shortDate = (iso: string) => (iso || "").slice(0, 10);

/** One file's per-commit history; a row opens that commit's view of it. */
export function FileHistoryModal({
  isOpen,
  onClose,
  path,
}: ModalProps & { path: string | null }) {
  const { repoPath, selectFile } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [commits, setCommits] = useState<CommitNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !repoPath || !path) return;
    let cancelled = false;
    setError(null);
    setCommits(null);
    fetchFileHistory(repoPath, path, 200)
      .then((nodes) => {
        if (!cancelled) setCommits(nodes);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath, path]);

  if (!isOpen) return null;

  return (
    <ModalShell title={t("history.title")} onClose={onClose}>
      <p
        className="text-xs text-ink-muted leading-relaxed break-all"
        data-testid="file-history-body"
      >
        {t("history.body", { path: path ?? "" })}
      </p>
      {error && <div className="text-xs text-danger px-1">{error}</div>}
      {commits !== null && commits.length === 0 && (
        <div className="text-xs text-ink-dim px-1">{t("history.empty")}</div>
      )}
      <div className="overflow-y-auto min-h-0 border border-subtle rounded-md divide-y divide-subtle/60">
        {(commits ?? []).map((c) => (
          <button
            key={c.hash}
            data-testid="file-history-row"
            onClick={() => {
              selectFile({ source: "commit", hash: c.hash, path: path ?? "" });
              onClose();
            }}
            title={t("history.openDiff")}
            className="w-full px-3 py-2 flex items-center gap-2 text-left text-[12px] hover:bg-elevated cursor-pointer"
          >
            <span className="font-mono text-[11px] text-ink-dim shrink-0">
              {c.shortHash}
            </span>
            <span className="truncate flex-1 text-ink">{c.message}</span>
            {c.refs.length > 0 && (
              <span className="text-[10px] text-wip truncate shrink-0 max-w-[140px]">
                {c.refs.join(" ")}
              </span>
            )}
            <span className="text-[10px] text-ink-dim shrink-0">
              {shortDate(c.date)}
            </span>
          </button>
        ))}
      </div>
    </ModalShell>
  );
}

/** Two refs side by side: the head-side commits and the changed files, each
 *  file expanding into its three-dot diff. */
export function CompareModal({
  isOpen,
  onClose,
  base,
  head,
}: ModalProps & { base: string | null; head: string | null }) {
  const { repoPath } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [result, setResult] = useState<CompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const [diffCache, setDiffCache] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen || !repoPath || !base || !head) return;
    let cancelled = false;
    setError(null);
    setResult(null);
    setExpandedPath(null);
    setDiffCache({});
    compareRefs(repoPath, base, head)
      .then((r) => {
        if (!cancelled) setResult(r);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath, base, head]);

  const toggleFile = async (filePath: string) => {
    if (expandedPath === filePath) {
      setExpandedPath(null);
      return;
    }
    setExpandedPath(filePath);
    if (!repoPath || !base || !head || diffCache[filePath] !== undefined) return;
    try {
      const raw = await fetchCompareFileDiff(repoPath, base, head, filePath);
      setDiffCache((prev) => ({ ...prev, [filePath]: raw }));
    } catch (e) {
      setDiffCache((prev) => ({ ...prev, [filePath]: "" }));
      setError(errorText(e));
    }
  };

  if (!isOpen) return null;

  const empty =
    result !== null &&
    result.commits.length === 0 &&
    result.files.length === 0;

  return (
    <ModalShell
      title={t("compare.title", { base: base ?? "", head: head ?? "" })}
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      {error && <div className="text-xs text-danger px-1">{error}</div>}
      {!result && !error && (
        <div className="text-xs text-ink-dim px-1">{t("compare.loading")}</div>
      )}
      {result && (
        <>
          <p className="text-[11px] text-ink-dim px-1">
            {t("compare.commits", { count: result.commits.length, head: head ?? "" })}
          </p>
          {empty && (
            <div className="text-xs text-ink-dim px-1">{t("compare.empty")}</div>
          )}
          <div className="overflow-y-auto min-h-0 border border-subtle rounded-md divide-y divide-subtle/60">
            {result.commits.map((c) => (
              <div
                key={c.hash}
                className="px-3 py-1.5 flex items-center gap-2 text-[12px]"
              >
                <span className="font-mono text-[11px] text-ink-dim shrink-0">
                  {c.shortHash}
                </span>
                <span className="truncate flex-1 text-ink">{c.message}</span>
                <span className="text-[10px] text-ink-dim shrink-0">
                  {c.author}
                </span>
              </div>
            ))}
          </div>
          {result.files.length > 0 && (
            <>
              <p className="text-[11px] text-ink-dim px-1">
                {t("compare.files")}
              </p>
              <div className="overflow-y-auto min-h-0 border border-subtle rounded-md divide-y divide-subtle/60">
                {result.files.map((f) => {
                  const expanded = expandedPath === f.path;
                  const parsed = expanded
                    ? parseUnifiedDiff(diffCache[f.path] ?? "")
                    : null;
                  return (
                    <div key={f.path}>
                      <button
                        data-testid="compare-file-row"
                        onClick={() => void toggleFile(f.path)}
                        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[12px] hover:bg-elevated cursor-pointer"
                      >
                        <span
                          className="font-mono text-[11px] shrink-0"
                          style={{ color: statusColor(f.status) }}
                        >
                          {f.status}
                        </span>
                        <span className="truncate flex-1 font-mono text-[11px] text-ink">
                          {f.path}
                        </span>
                        <span className="text-[10px] text-ink-dim shrink-0">
                          {expanded ? "▾" : "▸"}
                        </span>
                      </button>
                      {expanded && parsed && (
                        <div
                          data-testid="compare-diff"
                          className="max-h-[300px] overflow-auto border-t border-subtle/60 bg-canvas"
                        >
                          <DiffContent parsed={parsed} viewMode="inline" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </ModalShell>
  );
}

/** The branch's movement log; any entry can seed a new branch. */
export function ReflogModal({
  isOpen,
  onClose,
  onOpenBranchCreate,
}: ModalProps & {
  onOpenBranchCreate?: (startPoint?: string) => void;
}) {
  const { repoPath } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [entries, setEntries] = useState<Awaited<
    ReturnType<typeof fetchReflog>
  > | null>(null);
  const [error, setError] = useState<string | null>(null);
  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  useEffect(() => {
    if (!isOpen || !repoPath) return;
    let cancelled = false;
    setError(null);
    setEntries(null);
    fetchReflog(repoPath, 200)
      .then((nodes) => {
        if (!cancelled) setEntries(nodes);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath]);

  if (!isOpen) return null;

  return (
    <ModalShell
      title={t("reflog.title")}
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      {error && <div className="text-xs text-danger px-1">{error}</div>}
      {!entries && !error && (
        <div className="text-xs text-ink-dim px-1">{t("reflog.loading")}</div>
      )}
      {entries !== null && entries.length === 0 && (
        <div className="text-xs text-ink-dim px-1">{t("reflog.empty")}</div>
      )}
      <div className="overflow-y-auto min-h-0 border border-subtle rounded-md divide-y divide-subtle/60">
        {(entries ?? []).map((entry) => {
          const items: ContextMenuItem[] = [
            {
              id: "new-branch",
              label: t("reflog.newBranch"),
              onSelect: () => {
                onClose();
                onOpenBranchCreate?.(entry.oid);
              },
            },
            {
              id: "copy-hash",
              label: t("menu.copyCommitHash"),
              separatorBefore: true,
              onSelect: () => copyText(entry.oid),
            },
            {
              id: "copy-action",
              label: t("menu.copyCommitMessage"),
              onSelect: () => copyText(entry.action),
            },
          ];
          return (
            <div
              key={entry.selector}
              data-testid="reflog-row"
              onContextMenu={(e) => openContextMenu(e, items)}
              className="px-3 py-1.5 flex items-center gap-2 text-[12px] hover:bg-elevated"
            >
              <Clock className="w-3.5 h-3.5 text-lane-2 shrink-0" />
              <span className="font-mono text-[11px] text-ink-dim shrink-0 w-[76px]">
                {entry.selector}
              </span>
              <span className="truncate flex-1 text-ink" title={entry.action}>
                {entry.action}
              </span>
              <span className="font-mono text-[10px] text-ink-dim shrink-0">
                {entry.oid.slice(0, 7)}
              </span>
              <button
                onClick={() => {
                  onClose();
                  onOpenBranchCreate?.(entry.oid);
                }}
                title={t("reflog.newBranch")}
                aria-label={t("reflog.newBranch")}
                className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink hover:bg-surface cursor-pointer shrink-0"
              >
                <GitBranch className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => copyText(entry.oid)}
                title={t("menu.copyCommitHash")}
                aria-label={t("menu.copyCommitHash")}
                className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink hover:bg-surface cursor-pointer shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />
    </ModalShell>
  );
}
