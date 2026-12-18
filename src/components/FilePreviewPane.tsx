import {
  useEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import { X } from "lucide-react";
import { fetchBlame, fetchFileContent } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { rootFor } from "../workspace/intent";
import { useI18n } from "../i18n/useI18n";
import { highlightLines, languageForPath } from "../utils/highlight";
import type { BlameLine, FileContentPreview } from "../types/git";

export type PreviewKind =
  | "markdown"
  | "json"
  | "jsonl"
  | "csv"
  | "tsv"
  | "text";

export function previewKindForPath(path: string): PreviewKind {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  if (ext === "json") return "json";
  if (ext === "jsonl" || ext === "ndjson") return "jsonl";
  if (ext === "csv") return "csv";
  if (ext === "tsv" || ext === "tab") return "tsv";
  return "text";
}

import { MarkdownView, parseDelimited } from "./MarkdownView";

export { parseDelimited };

/** `sourceLines` marks each row with its line in the file, for the scroll sync
 *  with the diff; a pretty-printed JSON has no such lines to point at. */
function SourceLines({
  content,
  sourceLines = false,
  language = null,
}: {
  content: string;
  sourceLines?: boolean;
  language?: string | null;
}) {
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const highlighted = useMemo(
    () => (language ? highlightLines(normalized, language) : null),
    [normalized, language]
  );
  return (
    <div className="font-mono leading-[1.55]">
      {lines.map((line, i) => (
        <div
          key={i}
          data-source-line={sourceLines ? i + 1 : undefined}
          className="flex"
        >
          <span className="w-[42px] pr-3 shrink-0 text-right text-ink-dim select-none">
            {i + 1}
          </span>
          {highlighted ? (
            <span
              data-testid="source-line-text"
              className="whitespace-pre-wrap break-all flex-1"
              dangerouslySetInnerHTML={{ __html: highlighted[i] || " " }}
            />
          ) : (
            <span
              data-testid="source-line-text"
              className="whitespace-pre-wrap break-all flex-1"
            >
              {line || " "}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** Blame view: each line carries its introducing commit, author and date. */
function BlameLines({ lines }: { lines: BlameLine[] }) {
  const { t } = useI18n();
  const isZero = (hash: string) => /^0+$/.test(hash);
  return (
    <div className="font-mono leading-[1.55]" data-testid="blame-view">
      {lines.map((line) => (
        <div key={line.lineNo} className="flex">
          <span
            className="w-[92px] shrink-0 pr-2 truncate text-right select-none text-[0.9em]"
            style={{ color: isZero(line.commitHash) ? "#888" : "#4fc1ff" }}
            title={`${line.summary} · ${line.author}`}
          >
            {isZero(line.commitHash)
              ? t("blame.uncommitted")
              : line.commitHash.slice(0, 7)}
          </span>
          <span className="w-[110px] shrink-0 pr-2 truncate select-none text-[0.9em] text-ink-dim">
            {isZero(line.commitHash) ? "" : line.author}
          </span>
          <span className="w-[34px] pr-3 shrink-0 text-right text-ink-dim select-none">
            {line.lineNo}
          </span>
          <span
            data-testid="blame-line-text"
            className="whitespace-pre-wrap break-all flex-1"
          >
            {line.content || " "}
          </span>
        </div>
      ))}
    </div>
  );
}

interface FilePreviewPaneProps {
  onClose: () => void;
  /** The pane's scroll box and the content inside it, for the scroll sync with the diff. */
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
}

export function FilePreviewPane({
  onClose,
  scrollRef,
  contentRef,
}: FilePreviewPaneProps) {
  const {
    selectedFile,
    repoPath,
    activeWorktreePath,
    repoRevision,
    snapshot,
    settings,
  } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [preview, setPreview] = useState<FileContentPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [blameOn, setBlameOn] = useState(false);
  const [blame, setBlame] = useState<BlameLine[] | null>(null);
  const [blameLoading, setBlameLoading] = useState(false);

  const selectedPath = selectedFile?.path ?? null;
  const kind = selectedPath ? previewKindForPath(selectedPath) : "text";

  // blame reads the viewed version: the worktree for wip targets, the commit
  // for historical ones. A new selection closes the blame.
  const blameHash =
    selectedFile?.source === "commit" ? selectedFile.hash : null;

  useEffect(() => {
    setBlameOn(false);
    setBlame(null);
  }, [selectedFile]);

  useEffect(() => {
    if (!blameOn || !repoPath || !selectedPath) return;
    let cancelled = false;
    setBlameLoading(true);
    fetchBlame(repoPath, selectedPath, blameHash)
      .then((lines) => {
        if (!cancelled) {
          setBlame(lines);
          setBlameLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBlame(null);
          setBlameLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blameOn, repoPath, selectedPath, blameHash]);

  useEffect(() => {
    if (!selectedFile) {
      setPreview(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPreview(null);

    const request = fetchFileContent(
      selectedFile,
      rootFor(selectedFile, { repoPath, worktreePath: activeWorktreePath })
    );

    void request
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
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
    repoRevision,
    snapshot?.activeStatus.headOid,
    settings.global.locale,
  ]);

  const content = preview?.content ?? null;

  const body = useMemo(() => {
    if (!selectedFile) return null;
    if (loading) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.loading")}
        </div>
      );
    }
    if (error) {
      return <div className="p-3 text-xs text-danger">{error}</div>;
    }
    if (!preview || !preview.exists) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.missing")}
        </div>
      );
    }
    if (preview.binary) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.binary")}
        </div>
      );
    }
    if (content === null) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.unsupported")}
        </div>
      );
    }
    if (content === "") {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.empty")}
        </div>
      );
    }

    if (kind === "markdown") {
      return <MarkdownView content={content} />;
    }

    if (kind === "json") {
      let pretty = content;
      try {
        pretty = JSON.stringify(JSON.parse(content), null, 2);
      } catch {
        // keep raw content when invalid JSON
      }
      return <SourceLines content={pretty} language="json" />;
    }

    if (kind === "jsonl") {
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const pretty = lines
        .map((line) => {
          try {
            return JSON.stringify(JSON.parse(line), null, 2);
          } catch {
            return line;
          }
        })
        .join("\n\n");
      return <SourceLines content={pretty} language="json" />;
    }

    if (kind === "csv" || kind === "tsv") {
      const rows = parseDelimited(content, kind === "csv" ? "," : "\t");
      if (rows.length === 0) {
        return (
          <div className="p-3 text-xs text-ink-dim">
            {t("preview.empty")}
          </div>
        );
      }
      const [header, ...bodyRows] = rows;
      return (
        <div className="overflow-x-auto">
          <table className="border-collapse text-[0.92em]">
            <thead>
              <tr>
                {header.map((cell, ci) => (
                  <th
                    key={ci}
                    className="border border-subtle px-2 py-1 text-left font-semibold bg-canvas whitespace-nowrap"
                  >
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, ci) => (
                    <td
                      key={ci}
                      className="border border-subtle px-2 py-1 align-top whitespace-pre-wrap"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (blameOn && blameLoading) {
      return (
        <div className="text-xs text-ink-dim">{t("reflog.loading")}</div>
      );
    }
    if (blameOn && blame !== null && blame.length > 0) {
      return <BlameLines lines={blame} />;
    }
    return (
      <SourceLines
        content={content}
        sourceLines
        language={languageForPath(selectedPath)}
      />
    );
  }, [
    selectedFile,
    loading,
    error,
    preview,
    content,
    kind,
    t,
    blameOn,
    blame,
  ]);

  const zoomBtn =
    "h-[18px] w-[20px] rounded-[2px] text-[11px] leading-none text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer";

  return (
    <aside
      data-testid="file-preview-pane"
      className="h-full border-l border-subtle bg-surface flex flex-col min-h-0 min-w-0"
    >
      <div className="h-[26px] px-2 border-b border-subtle/60 flex items-center justify-between gap-2 shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted truncate">
          {t("preview.title")}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          {kind === "text" && preview !== null && preview.exists && !preview.binary && (
            <button
              type="button"
              aria-label={blameOn ? t("blame.hide") : t("blame.show")}
              title={blameOn ? t("blame.hide") : t("blame.show")}
              data-testid="blame-toggle"
              onClick={() => setBlameOn((v) => !v)}
              className={`h-[18px] px-1.5 rounded-[2px] text-[10px] font-medium cursor-pointer ${
                blameOn
                  ? "bg-accent text-white"
                  : "text-ink-muted hover:text-ink hover:bg-elevated"
              }`}
            >
              blame
            </button>
          )}
          <button
            type="button"
            aria-label={t("preview.zoomOut")}
            title={t("preview.zoomOut")}
            onClick={() => setZoom((z) => Math.max(70, z - 10))}
            className={zoomBtn}
          >
            −
          </button>
          <button
            type="button"
            aria-label={t("preview.zoomReset")}
            title={t("preview.zoomReset")}
            onClick={() => setZoom(100)}
            className="h-[18px] px-1 rounded-[2px] text-[10px] font-mono text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
          >
            {zoom}%
          </button>
          <button
            type="button"
            aria-label={t("preview.zoomIn")}
            title={t("preview.zoomIn")}
            onClick={() => setZoom((z) => Math.min(180, z + 10))}
            className={zoomBtn}
          >
            +
          </button>
          <button
            type="button"
            aria-label={t("preview.close")}
            title={t("preview.close")}
            onClick={onClose}
            className="p-0.5 rounded-[2px] text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div
        ref={scrollRef}
        data-testid="preview-scroll-container"
        className="flex-1 min-h-0 overflow-auto p-3"
      >
        <div ref={contentRef} style={{ fontSize: `${(12 * zoom) / 100}px` }}>
          {body}
        </div>
      </div>
    </aside>
  );
}
