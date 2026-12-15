import { useEffect, useState } from "react";
import { CheckCircle2, FileText, Play } from "lucide-react";
import { getCommitFiles } from "../api/tauri";
import type { CommitFileEntry, InspectorTarget } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

function isExternallyStaged(entry: {
  indexStatus: string;
  worktreeStatus: string;
}): boolean {
  return entry.indexStatus !== "." && entry.indexStatus !== "?";
}

function WipInlineDetails() {
  const {
    snapshot,
    activeWorktreePath,
    selectedFile,
    selectFile,
    addOperation,
    executeNow,
  } = useJustGitStore();
  const { t } = useI18n();
  const files = snapshot?.activeStatus.files ?? [];
  const filesKey = files
    .map((f) => `${f.path}:${f.indexStatus}:${f.worktreeStatus}`)
    .join("|");

  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setSelectedFiles(files.filter(isExternallyStaged).map((f) => f.path));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorktreePath, snapshot?.activeStatus.headOid, filesKey]);

  useEffect(() => {
    if (files.length === 0) setMessage("");
  }, [files.length]);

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
    <div className="border-t border-subtle bg-surface/70 px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-ink-muted">{t("inline.wipHint")}</span>
        <span className="text-[11px] text-wip font-medium shrink-0">
          {t("graph.wipSummary", { count: files.length })}
        </span>
      </div>

      {files.length === 0 ? (
        <div className="text-xs text-ink-dim py-2">{t("inline.clean")}</div>
      ) : (
        <div className="max-h-44 overflow-y-auto rounded-md border border-subtle bg-canvas divide-y divide-subtle/60">
          {files.map((f) => {
            const externallyStaged = isExternallyStaged(f);
            const checked = selectedFiles.includes(f.path);
            const active =
              selectedFile?.source === "wip" && selectedFile.path === f.path;
            return (
              <div
                key={f.path}
                onClick={() => selectFile({ source: "wip", path: f.path })}
                className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer ${
                  active ? "bg-elevated" : "hover:bg-elevated/50"
                }`}
              >
                <input
                  type="checkbox"
                  aria-label={t("inline.selectFileAria", { path: f.path })}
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
                    {t("inline.externalStaged")}
                  </span>
                )}
                <span className="font-mono text-[10px] text-ink-dim shrink-0">
                  {f.indexStatus}
                  {f.worktreeStatus}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <textarea
          rows={2}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t("inline.commitPlaceholder")}
          className="w-full bg-canvas border border-subtle rounded-md p-2 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0 resize-none"
        />
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleApplyNow()}
            disabled={!canCommit}
            className="h-7 px-3 rounded-md bg-lane-0 hover:bg-sky-300 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-canvas flex items-center gap-1.5 transition cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{t("common.applyNow")}</span>
          </button>
          <button
            onClick={handleQueue}
            disabled={!canCommit}
            className="h-7 px-3 rounded-md bg-elevated hover:bg-subtle disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-ink border border-subtle transition cursor-pointer"
          >
            {t("common.addToPlan")}
          </button>
          {selectedFile?.source === "wip" && (
            <span className="ml-auto text-[11px] font-mono text-ink-dim truncate flex items-center gap-1">
              <FileText className="w-3 h-3" />
              {selectedFile.path}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function CommitInlineDetails({ hash }: { hash: string }) {
  const { repoPath, snapshot, selectedFile, selectFile } = useJustGitStore();
  const { t, errorText } = useI18n();
  const commit = snapshot?.commits.find((c) => c.hash === hash) ?? null;
  const [files, setFiles] = useState<CommitFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoPath) return;
    let cancelled = false;
    setFiles([]);
    setLoading(true);
    setError(null);
    void getCommitFiles(repoPath, hash)
      .then((list) => {
        if (!cancelled) {
          setFiles(list ?? []);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(errorText(e));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoPath, hash]);

  return (
    <div className="border-t border-subtle bg-surface/70 px-3 py-2.5 space-y-2">
      <div className="text-xs font-medium text-ink break-words">
        {commit?.message ?? t("inline.unknownCommit")}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
        <div className="flex gap-2 min-w-0">
          <span className="text-ink-dim w-12 shrink-0">{t("inline.hash")}</span>
          <span className="font-mono text-ink-muted truncate" title={hash}>
            {hash}
          </span>
        </div>
        <div className="flex gap-2 min-w-0">
          <span className="text-ink-dim w-12 shrink-0">{t("inline.author")}</span>
          <span className="text-ink-muted truncate">{commit?.author ?? "—"}</span>
        </div>
        <div className="flex gap-2 min-w-0">
          <span className="text-ink-dim w-12 shrink-0">{t("inline.time")}</span>
          <span className="font-mono text-ink-muted truncate">
            {commit?.date ?? "—"}
          </span>
        </div>
        {commit && commit.parents.length > 0 && (
          <div className="flex gap-2 min-w-0">
            <span className="text-ink-dim w-12 shrink-0">{t("inline.parents")}</span>
            <span className="font-mono text-ink-muted truncate">
              {commit.parents.map((p) => p.slice(0, 7)).join("  ")}
            </span>
          </div>
        )}
      </div>

      <div className="text-[11px] text-ink-muted flex items-center gap-1.5">
        <CheckCircle2 className="w-3 h-3 text-lane-2" />
        <span>{t("inline.filesHeader", { count: files.length })}</span>
      </div>

      {loading ? (
        <div className="text-xs text-ink-dim">{t("inline.loadingCommit")}</div>
      ) : error ? (
        <div className="text-xs text-danger">{error}</div>
      ) : files.length === 0 ? (
        <div className="text-xs text-ink-dim">{t("inline.noCommitFiles")}</div>
      ) : (
        <div className="max-h-48 overflow-y-auto rounded-md border border-subtle bg-canvas divide-y divide-subtle/60">
          {files.map((f) => {
            const active =
              selectedFile?.source === "commit" &&
              selectedFile.hash === hash &&
              selectedFile.path === f.path;
            return (
              <div
                key={f.path}
                onClick={() =>
                  selectFile({ source: "commit", hash, path: f.path })
                }
                className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer ${
                  active ? "bg-elevated" : "hover:bg-elevated/50"
                }`}
              >
                <span className="font-mono text-[10px] text-ink-dim w-4 shrink-0">
                  {f.status}
                </span>
                <span className="flex-1 truncate font-mono text-[11px] text-ink">
                  {f.path}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function InlineDetailsPanel({ target }: { target: InspectorTarget }) {
  if (target.type === "wip") return <WipInlineDetails />;
  return <CommitInlineDetails hash={target.hash} />;
}
