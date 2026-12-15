import { useEffect, useMemo, useState } from "react";
import { FileDiff } from "lucide-react";
import { getCommitDiff, getFileDiff } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import {
  parseUnifiedDiff,
  sideBySideRows,
  type DiffLine,
} from "../utils/diff";

function lineClass(type: DiffLine["type"]): string {
  if (type === "add") return "diff-line-add";
  if (type === "del") return "diff-line-del";
  if (type === "meta") return "diff-line-meta";
  return "text-ink-muted";
}

function marker(type: DiffLine["type"]): string {
  if (type === "add") return "+";
  if (type === "del") return "-";
  if (type === "meta") return "\\";
  return " ";
}

export function DiffViewer() {
  const {
    selectedFile,
    repoPath,
    activeWorktreePath,
    snapshot,
    settings,
  } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [rawDiff, setRawDiff] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"inline" | "split">("inline");

  const selectedPath = selectedFile?.path ?? null;

  useEffect(() => {
    if (!selectedFile) {
      setRawDiff("");
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRawDiff("");

    let request: Promise<string>;
    if (selectedFile.source === "wip") {
      const entry = snapshot?.activeStatus.files.find(
        (f) => f.path === selectedFile.path
      );
      const stagedOnly =
        !!entry &&
        entry.indexStatus !== "." &&
        entry.indexStatus !== "?" &&
        entry.worktreeStatus === ".";
      request = getFileDiff(
        activeWorktreePath ?? repoPath ?? "",
        selectedFile.path,
        stagedOnly
      );
    } else {
      request = getCommitDiff(
        repoPath ?? "",
        selectedFile.hash,
        selectedFile.path
      );
    }

    void request
      .then((text) => {
        if (!cancelled) {
          setRawDiff(text ?? "");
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
  }, [
    selectedFile,
    repoPath,
    activeWorktreePath,
    snapshot?.activeStatus.headOid,
    settings.global.locale,
  ]);

  const parsed = useMemo(() => parseUnifiedDiff(rawDiff), [rawDiff]);

  return (
    <section
      data-testid="diff-viewer"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-canvas"
    >
      <div className="h-9 px-3 border-b border-subtle bg-surface flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileDiff className="w-3.5 h-3.5 text-lane-0 shrink-0" />
          <span className="text-xs font-medium text-ink shrink-0">
            {t("diff.title")}
          </span>
          {selectedPath && (
            <span
              className="font-mono text-[11px] text-ink-muted truncate"
              title={selectedPath}
            >
              {selectedFile?.source === "wip"
                ? selectedPath
                : `${selectedFile?.hash.slice(0, 7)} · ${selectedPath}`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 bg-canvas p-0.5 rounded-md border border-subtle text-[11px] shrink-0">
          <button
            onClick={() => setViewMode("inline")}
            className={`px-2 py-0.5 rounded transition cursor-pointer ${
              viewMode === "inline"
                ? "bg-elevated text-ink"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {t("diff.inline")}
          </button>
          <button
            onClick={() => setViewMode("split")}
            className={`px-2 py-0.5 rounded transition cursor-pointer ${
              viewMode === "split"
                ? "bg-elevated text-ink"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {t("diff.sideBySide")}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        {!selectedFile ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-ink-dim">
            <FileDiff className="w-7 h-7" />
            <span className="text-xs">{t("diff.selectFile")}</span>
          </div>
        ) : loading ? (
          <div className="p-4 text-xs text-ink-dim">{t("diff.loading")}</div>
        ) : error ? (
          <div className="p-4 text-xs text-danger">{error}</div>
        ) : parsed.isBinary ? (
          <div className="p-4 text-xs text-ink-dim">{t("diff.binary")}</div>
        ) : parsed.hunks.length === 0 ? (
          <div className="p-4 text-xs text-ink-dim">{t("diff.empty")}</div>
        ) : viewMode === "inline" ? (
          <div className="font-mono text-[11px] leading-[1.6]">
            {parsed.hunks.map((hunk, hi) => (
              <div key={hi}>
                <div className="diff-line-hunk px-3 py-0.5 border-y border-subtle/50 bg-surface/40 whitespace-pre">
                  {hunk.header}
                </div>
                {hunk.lines.map((line, li) => (
                  <div
                    key={li}
                    data-testid="diff-line"
                    className={`flex items-start ${lineClass(line.type)}`}
                  >
                    <span className="w-10 shrink-0 pr-2 text-right text-ink-dim select-none">
                      {line.oldLine ?? ""}
                    </span>
                    <span className="w-10 shrink-0 pr-2 text-right text-ink-dim select-none">
                      {line.newLine ?? ""}
                    </span>
                    <span className="w-4 shrink-0 text-center select-none">
                      {marker(line.type)}
                    </span>
                    <span className="flex-1 whitespace-pre-wrap break-all pr-3">
                      {line.type === "meta"
                        ? line.content.includes("No newline")
                          ? t("diff.noNewline")
                          : line.content
                        : line.content || " "}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="font-mono text-[11px] leading-[1.6]">
            {parsed.hunks.map((hunk, hi) => (
              <div key={hi}>
                <div className="diff-line-hunk px-3 py-0.5 border-y border-subtle/50 bg-surface/40 whitespace-pre">
                  {hunk.header}
                </div>
                {sideBySideRows(hunk).map((row, ri) => (
                  <div
                    key={ri}
                    data-testid="diff-split-row"
                    className="flex items-stretch border-b border-subtle/20"
                  >
                    {[row.left, row.right].map((cell, side) => (
                      <div
                        key={side}
                        className={`flex items-start w-1/2 min-w-0 ${
                          side === 1 ? "border-l border-subtle/50" : ""
                        } ${cell ? lineClass(cell.type) : "bg-surface/30"}`}
                      >
                        {cell ? (
                          <>
                            <span className="w-10 shrink-0 pr-2 text-right text-ink-dim select-none">
                              {cell.type === "add"
                                ? cell.newLine ?? ""
                                : cell.oldLine ?? ""}
                            </span>
                            <span className="w-4 shrink-0 text-center select-none">
                              {marker(cell.type)}
                            </span>
                            <span className="flex-1 whitespace-pre-wrap break-all pr-3">
                              {cell.type === "meta"
                                ? t("diff.noNewline")
                                : cell.content || " "}
                            </span>
                          </>
                        ) : (
                          <span className="px-2 text-ink-dim/50 select-none">
                            {" "}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
