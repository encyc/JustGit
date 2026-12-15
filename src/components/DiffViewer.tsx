import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Eye, FileDiff } from "lucide-react";
import { fetchDiff } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { baseName } from "../utils/paths";
import { isStagedOnly, rootFor } from "../workspace/intent";
import { useI18n } from "../i18n/useI18n";
import {
  parseUnifiedDiff,
  sideBySideRows,
  type DiffLine,
} from "../utils/diff";
import { FilePreviewPane } from "./FilePreviewPane";
import { DiffOverviewBar } from "./DiffOverviewBar";
import {
  buildOverviewBands,
  visibleLineRange,
  type OverviewBand,
  type OverviewRowMeasure,
} from "../utils/overview";

function lineClass(type: DiffLine["type"]): string {
  if (type === "add") return "diff-line-add";
  if (type === "del") return "diff-line-del";
  if (type === "meta") return "diff-line-meta";
  return "text-ink";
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
  const [viewMode, setViewMode] = useState<"inline" | "split">(
    settings.global.diffViewMode
  );
  const [fullFile, setFullFile] = useState(
    settings.global.diffScope === "full"
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [scrollMetrics, setScrollMetrics] = useState({
    scrollTop: 0,
    clientHeight: 0,
    scrollHeight: 0,
  });
  const [overviewBands, setOverviewBands] = useState<OverviewBand[]>([]);
  const [visibleLines, setVisibleLines] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<OverviewRowMeasure[]>([]);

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

    const request = fetchDiff(
      selectedFile,
      rootFor(selectedFile, { repoPath, worktreePath: activeWorktreePath }),
      {
        staged:
          selectedFile.source === "wip"
            ? isStagedOnly(snapshot, selectedFile.path)
            : false,
        fullContext: fullFile,
      }
    );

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
    fullFile,
  ]);

  const parsed = useMemo(() => parseUnifiedDiff(rawDiff), [rawDiff]);

  const updateScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollMetrics({
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    });
    setVisibleLines(
      visibleLineRange(rowsRef.current, el.scrollTop, el.clientHeight)
    );
  }, []);

  /** Measure the rendered diff rows so markers, thumb and line range share pixels. */
  const measureOverview = useCallback(() => {
    const wrapper = contentRef.current;
    if (!wrapper) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    const nodes = wrapper.querySelectorAll<HTMLElement>(
      '[data-testid="diff-line"], [data-testid="diff-split-row"], .diff-line-hunk'
    );
    rowsRef.current = Array.from(nodes).map((el) => {
      const rect = el.getBoundingClientRect();
      const kind = el.dataset.kind;
      const line = el.dataset.line ? Number(el.dataset.line) : NaN;
      return {
        top: rect.top - wrapperRect.top,
        height: rect.height,
        kind:
          kind === "add" || kind === "del" || kind === "change" ? kind : null,
        newLine: Number.isFinite(line) ? line : null,
      };
    });
    setOverviewBands(buildOverviewBands(rowsRef.current, wrapperRect.height));
  }, []);

  useEffect(() => {
    measureOverview();
    updateScrollMetrics();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measureOverview();
      updateScrollMetrics();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    measureOverview,
    updateScrollMetrics,
    rawDiff,
    viewMode,
    fullFile,
    loading,
    previewOpen,
  ]);

  const handleOverviewJump = useCallback(
    (ratio: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const target = Math.max(
        0,
        Math.min(maxScroll, ratio * el.scrollHeight - el.clientHeight / 2)
      );
      el.scrollTop = target;
      updateScrollMetrics();
    },
    [updateScrollMetrics]
  );

  const pathSegments = selectedPath
    ? selectedPath.replace(/\\/g, "/").split("/").filter(Boolean)
    : [];

  return (
    <section
      data-testid="diff-viewer"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-canvas"
    >
      <div className="h-[24px] px-3 border-b border-subtle/60 bg-canvas flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-0.5 text-[11px] text-ink-muted min-w-0">
          {selectedFile ? (
            <>
              <span className="truncate max-w-[180px]">
                {baseName(repoPath)}
              </span>
              {selectedFile.source === "commit" && (
                <>
                  <ChevronRight className="w-3 h-3 shrink-0 text-ink-dim" />
                  <span className="font-mono text-ink-dim shrink-0">
                    {selectedFile.hash.slice(0, 7)}
                  </span>
                </>
              )}
              {pathSegments.map((segment, i) => (
                <span key={i} className="flex items-center min-w-0">
                  <ChevronRight className="w-3 h-3 shrink-0 text-ink-dim" />
                  <span
                    className={`truncate ${
                      i === pathSegments.length - 1
                        ? "text-ink"
                        : "text-ink-muted"
                    }`}
                  >
                    {segment}
                  </span>
                </span>
              ))}
            </>
          ) : (
            <span className="text-ink-dim">{t("diff.title")}</span>
          )}
        </div>
        {selectedFile && (
          <div className="flex items-center gap-1 shrink-0 text-[11px]">
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => setFullFile(false)}
                aria-pressed={!fullFile}
                title={t("diff.scopeDiffTitle")}
                className={`h-[18px] px-2 rounded-[2px] transition cursor-pointer ${
                  !fullFile
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:text-ink hover:bg-elevated"
                }`}
              >
                {t("diff.scopeDiff")}
              </button>
              <button
                onClick={() => setFullFile(true)}
                aria-pressed={fullFile}
                title={t("diff.scopeFullTitle")}
                className={`h-[18px] px-2 rounded-[2px] transition cursor-pointer ${
                  fullFile
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:text-ink hover:bg-elevated"
                }`}
              >
                {t("diff.scopeFull")}
              </button>
            </div>
            <div className="w-px h-3 bg-subtle mx-0.5" />
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => setViewMode("inline")}
                aria-pressed={viewMode === "inline"}
                className={`h-[18px] px-2 rounded-[2px] transition cursor-pointer ${
                  viewMode === "inline"
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:text-ink hover:bg-elevated"
                }`}
              >
                {t("diff.inline")}
              </button>
              <button
                onClick={() => setViewMode("split")}
                aria-pressed={viewMode === "split"}
                className={`h-[18px] px-2 rounded-[2px] transition cursor-pointer ${
                  viewMode === "split"
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:text-ink hover:bg-elevated"
                }`}
              >
                {t("diff.sideBySide")}
              </button>
            </div>
            <div className="w-px h-3 bg-subtle mx-0.5" />
            <button
              onClick={() => setPreviewOpen((v) => !v)}
              aria-pressed={previewOpen}
              title={t("diff.previewToggleTitle")}
              className={`h-[18px] px-2 rounded-[2px] flex items-center gap-1 transition cursor-pointer ${
                previewOpen
                  ? "bg-accent text-white"
                  : "text-ink-muted hover:text-ink hover:bg-elevated"
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>{t("diff.previewToggle")}</span>
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 min-w-0 flex">
        <div className="flex-1 min-w-0 min-h-0 flex">
        <div
          ref={scrollRef}
          onScroll={updateScrollMetrics}
          data-testid="diff-scroll-container"
          className="flex-1 min-w-0 min-h-0 overflow-auto bg-canvas"
        >
        {!selectedFile ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-ink-dim">
            <FileDiff className="w-9 h-9 opacity-50" />
            <span className="text-[13px]">{t("diff.selectFile")}</span>
            <span className="text-[11px]">{t("editor.welcome")}</span>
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
          <div
            ref={contentRef}
            data-testid="diff-overview-content"
            className="font-mono text-[12px] leading-[19px]"
          >
            {parsed.hunks.map((hunk, hi) => (
              <div key={hi}>
                <div className="diff-line-hunk px-3 py-0.5 border-y border-subtle/60 bg-surface/50 whitespace-pre text-[11px]">
                  {hunk.header}
                </div>
                {hunk.lines.map((line, li) => (
                  <div
                    key={li}
                    data-testid="diff-line"
                    data-kind={
                      line.type === "add" || line.type === "del"
                        ? line.type
                        : undefined
                    }
                    data-line={line.newLine ?? undefined}
                    className={`flex items-start ${lineClass(line.type)}`}
                  >
                    <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                      {line.oldLine ?? ""}
                    </span>
                    <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                      {line.newLine ?? ""}
                    </span>
                    <span className="w-[18px] shrink-0 text-center select-none text-ink-dim">
                      {marker(line.type)}
                    </span>
                    <span className="flex-1 whitespace-pre-wrap break-all pr-4">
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
          <div
            ref={contentRef}
            data-testid="diff-overview-content"
            className="font-mono text-[12px] leading-[19px]"
          >
            {parsed.hunks.map((hunk, hi) => (
              <div key={hi}>
                <div className="diff-line-hunk px-3 py-0.5 border-y border-subtle/60 bg-surface/50 whitespace-pre text-[11px]">
                  {hunk.header}
                </div>
                {sideBySideRows(hunk).map((row, ri) => {
                  const rowKind =
                    row.left?.type === "del" && row.right?.type === "add"
                      ? "change"
                      : row.right?.type === "add"
                        ? "add"
                        : row.left?.type === "del"
                          ? "del"
                          : undefined;
                  return (
                  <div
                    key={ri}
                    data-testid="diff-split-row"
                    data-kind={rowKind}
                    data-line={row.right?.newLine ?? row.left?.newLine ?? undefined}
                    className="flex items-stretch border-b border-subtle/20"
                  >
                    {[row.left, row.right].map((cell, side) => (
                      <div
                        key={side}
                        className={`flex items-start w-1/2 min-w-0 ${
                          side === 1 ? "border-l border-subtle/60" : ""
                        } ${cell ? lineClass(cell.type) : "bg-surface/30"}`}
                      >
                        {cell ? (
                          <>
                            <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                              {cell.type === "add"
                                ? cell.newLine ?? ""
                                : cell.oldLine ?? ""}
                            </span>
                            <span className="w-[18px] shrink-0 text-center select-none text-ink-dim">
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
                  );
                })}
              </div>
            ))}
          </div>
        )}
        </div>
        {selectedFile &&
          !loading &&
          !error &&
          !parsed.isBinary &&
          parsed.hunks.length > 0 && (
            <DiffOverviewBar
              markers={overviewBands}
              scrollTop={scrollMetrics.scrollTop}
              clientHeight={scrollMetrics.clientHeight}
              scrollHeight={scrollMetrics.scrollHeight}
              visibleLines={visibleLines}
              onJumpRatio={handleOverviewJump}
              title={t("diff.overviewTitle")}
            />
          )}
        </div>
        {previewOpen && selectedFile && (
          <FilePreviewPane onClose={() => setPreviewOpen(false)} />
        )}
      </div>
    </section>
  );
}
