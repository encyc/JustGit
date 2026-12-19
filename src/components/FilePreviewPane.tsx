import { useEffect, useMemo, useState, type RefObject } from "react";
import { X } from "lucide-react";
import { fetchFileContent } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { rootFor } from "../workspace/intent";
import { useI18n } from "../i18n/useI18n";
import { highlightLines, languageForPath } from "../utils/highlight";
import { baseName } from "../utils/paths";
import type { FileContentPreview, ImagePreview } from "../types/git";

export type PreviewKind = "markdown" | "json" | "jsonl" | "csv" | "tsv" | "text";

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
    [normalized, language],
  );
  return (
    <div className="font-mono leading-[1.55]">
      {lines.map((line, i) => (
        <div key={i} data-source-line={sourceLines ? i + 1 : undefined} className="flex">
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
            <span data-testid="source-line-text" className="whitespace-pre-wrap break-all flex-1">
              {line || " "}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** A raster preview fitted to the pane; zoom scales relative to that fit. */
function ImagePreviewView({
  image,
  alt,
  zoom,
}: {
  image: ImagePreview;
  alt: string;
  zoom: number;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [baseWidth, setBaseWidth] = useState<number | null>(null);

  if (failed) {
    return (
      <div role="alert" className="p-3 text-xs text-ink-dim">
        {t("preview.imageUnavailable")}
      </div>
    );
  }

  const style =
    baseWidth !== null && zoom !== 100
      ? {
          width: `${Math.max(1, Math.round((baseWidth * zoom) / 100))}px`,
          maxWidth: "none",
          height: "auto",
        }
      : { maxWidth: "100%", height: "auto" };

  return (
    <div className={`flex ${zoom > 100 ? "justify-start" : "justify-center"}`}>
      <img
        data-testid="preview-image"
        src={image.dataUrl}
        alt={alt}
        onLoad={(event) => {
          const rendered = event.currentTarget.getBoundingClientRect().width;
          setBaseWidth(rendered || event.currentTarget.naturalWidth || null);
        }}
        onError={() => setFailed(true)}
        style={style}
        className="rounded-[3px] border border-subtle/60"
      />
    </div>
  );
}

interface FilePreviewPaneProps {
  onClose: () => void;
  /** The pane's scroll box and the content inside it, for the scroll sync with the diff. */
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
}

export function FilePreviewPane({ onClose, scrollRef, contentRef }: FilePreviewPaneProps) {
  const { selectedFile, repoPath, activeWorktreePath, repoRevision, snapshot, settings } =
    useJustGitStore();
  const { t, errorText } = useI18n();
  const [preview, setPreview] = useState<FileContentPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);

  const selectedPath = selectedFile?.path ?? null;
  const kind = selectedPath ? previewKindForPath(selectedPath) : "text";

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
      rootFor(selectedFile, { repoPath, worktreePath: activeWorktreePath }),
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
      return <div className="p-3 text-xs text-ink-dim">{t("preview.loading")}</div>;
    }
    if (error) {
      return <div className="p-3 text-xs text-danger">{error}</div>;
    }
    if (!preview || !preview.exists) {
      return <div className="p-3 text-xs text-ink-dim">{t("preview.missing")}</div>;
    }
    if (preview.image) {
      return (
        <ImagePreviewView
          key={preview.image.dataUrl}
          image={preview.image}
          alt={baseName(selectedPath)}
          zoom={zoom}
        />
      );
    }
    if (preview.imageTooLarge) {
      return <div className="p-3 text-xs text-ink-dim">{t("preview.imageTooLarge")}</div>;
    }
    if (preview.binary) {
      return <div className="p-3 text-xs text-ink-dim">{t("preview.binary")}</div>;
    }
    if (content === null) {
      return <div className="p-3 text-xs text-ink-dim">{t("preview.unsupported")}</div>;
    }
    if (content === "") {
      return <div className="p-3 text-xs text-ink-dim">{t("preview.empty")}</div>;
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
        return <div className="p-3 text-xs text-ink-dim">{t("preview.empty")}</div>;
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

    return <SourceLines content={content} sourceLines language={languageForPath(selectedPath)} />;
  }, [selectedFile, selectedPath, loading, error, preview, content, kind, t, zoom]);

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
