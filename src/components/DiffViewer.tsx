import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  FileDiff,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  applyHunkPatch,
  fetchBlame,
  fetchDiff,
  fetchFileContent,
  type HunkPatchMode,
} from "../api/tauri";
import { useI18n } from "../i18n/useI18n";
import { useJustGitStore } from "../store/useJustGitStore";
import type { BlameLine, FileContentPreview } from "../types/git";
import { blameAuthorColors, blameByLine, isUncommittedBlame } from "../utils/blame";
import {
  buildChangeBlockPatch,
  countChangeBlocks,
  type DiffLine,
  parseUnifiedDiff,
} from "../utils/diff";
import { languageForPath } from "../utils/highlight";
import { activeHunkAt, centeredScrollTop } from "../utils/hunks";
import { baseName, isImagePreviewPath } from "../utils/paths";
import { isStagedOnly, rootFor } from "../workspace/intent";
import { ActionConfirmDialog } from "./ActionConfirmDialog";
import { DiffContent } from "./DiffContent";
import { DiffOverviewBar } from "./DiffOverviewBar";
import { FilePreviewPane } from "./FilePreviewPane";
import { ImagePreviewView } from "./ImagePreviewView";
import { ResizableRail, usePaneWidth } from "./ResizableRail";
import { useDiffOverview } from "./useDiffOverview";
import { useScrollSync } from "./useScrollSync";

export function DiffViewer() {
  const {
    selectedFile,
    repoPath,
    activeWorktreePath,
    repoRevision,
    snapshot,
    settings,
    refreshRepo,
  } = useJustGitStore();
  const { t, errorText, locale } = useI18n();
  const previewPane = usePaneWidth("preview");
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const previewContentRef = useRef<HTMLDivElement>(null);
  const [rawDiff, setRawDiff] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"inline" | "split">(settings.global.diffViewMode);
  const [fullFile, setFullFile] = useState(settings.global.diffScope === "full");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [wipSide, setWipSide] = useState<"unstaged" | "staged">("unstaged");
  const [diffRevision, setDiffRevision] = useState(0);
  const [busyHunk, setBusyHunk] = useState<{
    index: number;
    mode: HunkPatchMode;
  } | null>(null);
  const [pendingHunkDiscard, setPendingHunkDiscard] = useState<number | null>(null);
  const [blameLoad, setBlameLoad] = useState<{
    key: string;
    lines: BlameLine[];
    failed: boolean;
  } | null>(null);
  const [blameRevision, setBlameRevision] = useState(0);
  const [imageLoad, setImageLoad] = useState<{
    key: string;
    preview: FileContentPreview | null;
    error: string | null;
  } | null>(null);
  const [imageZoom, setImageZoom] = useState(100);
  const [activeHunk, setActiveHunk] = useState(0);
  const activeHunkRef = useRef(0);
  const centeredFor = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const selectedPath = selectedFile?.path ?? null;
  const imageCandidate = isImagePreviewPath(selectedPath);
  const imageRoot = selectedFile
    ? rootFor(selectedFile, { repoPath, worktreePath: activeWorktreePath })
    : "";
  const imageKey =
    selectedFile && imageCandidate
      ? [
          selectedFile.source,
          selectedFile.path,
          selectedFile.source === "wip" ? "" : selectedFile.hash,
          imageRoot,
          repoRevision,
        ].join("\u0000")
      : "";

  useEffect(() => {
    if (!selectedFile || !imageCandidate || !imageRoot || !imageKey) return;
    let cancelled = false;
    fetchFileContent(selectedFile, imageRoot)
      .then((preview) => {
        if (!cancelled) setImageLoad({ key: imageKey, preview, error: null });
      })
      .catch((e) => {
        if (!cancelled) setImageLoad({ key: imageKey, preview: null, error: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey, selectedFile, imageCandidate, imageRoot]);

  const activeImage = imageLoad?.key === imageKey ? imageLoad : null;
  const imagePreview = activeImage?.preview ?? null;
  const imageMode = imageCandidate || !!imagePreview?.image;

  const blameRoot = selectedFile
    ? rootFor(selectedFile, { repoPath, worktreePath: activeWorktreePath })
    : "";
  const blameHash = selectedFile?.source === "commit" ? selectedFile.hash : null;
  const blameKey = selectedFile
    ? [
        selectedFile.source,
        selectedFile.path,
        selectedFile.source === "wip" ? "" : selectedFile.hash,
        blameRoot,
        repoRevision,
        blameRevision,
      ].join("\u0000")
    : "";

  useEffect(() => {
    if (!selectedFile || !blameRoot || !blameKey || imageCandidate) return;
    let cancelled = false;
    fetchBlame(blameRoot, selectedFile.path, blameHash)
      .then((lines) => {
        if (!cancelled) setBlameLoad({ key: blameKey, lines, failed: false });
      })
      .catch(() => {
        if (!cancelled) setBlameLoad({ key: blameKey, lines: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blameKey, selectedFile, blameRoot, blameHash]);

  const activeBlame = blameLoad?.key === blameKey ? blameLoad : null;
  const blameLines = activeBlame?.lines ?? null;
  const blameRows = useMemo(() => blameByLine(blameLines ?? []), [blameLines]);
  const blameColors = useMemo(() => blameAuthorColors(blameLines ?? []), [blameLines]);
  const blameFailed = activeBlame?.failed === true;

  const renderBlame = useCallback(
    (line: DiffLine | null): ReactNode => {
      if (!line || line.newLine === null) return null;
      const row = blameRows.get(line.newLine);
      if (!row) return null;
      if (isUncommittedBlame(row)) {
        return (
          <span
            data-testid={`blame-for-line-${row.lineNo}`}
            className="text-[10px] text-wip"
            title={row.summary}
          >
            {t("blame.uncommitted")}
          </span>
        );
      }
      const date = row.time
        ? new Date(row.time * 1000).toLocaleDateString(locale === "zh-CN" ? "zh-CN" : "en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : "";
      return (
        <span
          data-testid={`blame-for-line-${row.lineNo}`}
          className="min-w-0 flex items-baseline gap-1.5"
          title={[row.author, row.commitHash.slice(0, 7), date, row.summary]
            .filter(Boolean)
            .join(" · ")}
        >
          <span
            className="min-w-0 truncate text-[10.5px] font-medium"
            style={{ color: blameColors.get(row.author) ?? "var(--ink-dim)" }}
          >
            {row.author}
          </span>
          <span className="shrink-0 font-mono text-[10px] text-ink-dim">
            {row.commitHash.slice(0, 7)}
          </span>
        </span>
      );
    },
    [blameColors, blameRows, locale, t],
  );

  const wipEntry =
    selectedFile?.source === "wip"
      ? (snapshot?.activeStatus.files.find((f) => f.path === selectedFile.path) ?? null)
      : null;
  const hasStaged = !!wipEntry && wipEntry.indexStatus !== "." && wipEntry.indexStatus !== "?";
  const hasUnstaged =
    !!wipEntry && wipEntry.worktreeStatus !== "." && wipEntry.worktreeStatus !== "?";
  const isUntracked = !!wipEntry && (wipEntry.untracked || wipEntry.worktreeStatus === "?");
  const showingStaged =
    selectedFile?.source === "wip" &&
    (hasStaged && hasUnstaged ? wipSide === "staged" : isStagedOnly(snapshot, selectedFile.path));
  const canHunkAction = selectedFile?.source === "wip" && !isUntracked && !!wipEntry;

  useEffect(() => {
    setWipSide(
      selectedFile?.source === "wip" && isStagedOnly(snapshot, selectedFile.path)
        ? "staged"
        : "unstaged",
    );
    setImageZoom(100);
    if (imageCandidate) setPreviewOpen(false);
    // Reset side preference when switching to another file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPath, selectedFile?.source]);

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
        staged: showingStaged,
        fullContext: fullFile,
      },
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
    repoRevision,
    snapshot?.activeStatus.headOid,
    settings.global.locale,
    fullFile,
    showingStaged,
    diffRevision,
  ]);

  const parsed = useMemo(() => parseUnifiedDiff(rawDiff), [rawDiff]);
  const changeCount = useMemo(() => countChangeBlocks(parsed), [parsed]);

  const {
    metrics: scrollMetrics,
    bands: overviewBands,
    visibleLines,
    updateScrollMetrics,
    jumpToRatio: handleOverviewJump,
  } = useDiffOverview(scrollRef, contentRef, [rawDiff, viewMode, fullFile, loading, previewOpen]);

  // The diff and its preview scroll together: whichever moves brings the other
  // to the same source line.
  useScrollSync(
    { scroll: scrollRef, content: contentRef },
    { scroll: previewScrollRef, content: previewContentRef },
    [previewOpen, selectedPath, rawDiff, viewMode, fullFile],
  );

  /** Content-space top (px from the start of the scrolled content) of each hunk. */
  const measureHunkTops = useCallback((): number[] => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (!scroll || !content) return [];
    const scrollRect = scroll.getBoundingClientRect();
    return Array.from(
      content.querySelectorAll<HTMLElement>("[data-diff-hunk]"),
      (el) => el.getBoundingClientRect().top - scrollRect.top + scroll.scrollTop,
    );
  }, []);

  const centerHunk = useCallback(
    (index: number) => {
      const scroll = scrollRef.current;
      const content = contentRef.current;
      const el = content?.querySelector<HTMLElement>(`[data-diff-hunk="${index}"]`);
      if (!scroll || !content || !el) return;
      const scrollRect = scroll.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      scroll.scrollTop = centeredScrollTop(
        rect.top - scrollRect.top + scroll.scrollTop,
        rect.height,
        scroll.clientHeight,
        scroll.scrollHeight,
      );
      updateScrollMetrics();
    },
    [updateScrollMetrics],
  );

  const syncActiveHunk = useCallback(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const tops = measureHunkTops();
    if (tops.length === 0) return;
    const index = activeHunkAt(tops, scroll.scrollTop, scroll.clientHeight, scroll.scrollHeight);
    if (index !== activeHunkRef.current) {
      activeHunkRef.current = index;
      setActiveHunk(index);
    }
  }, [measureHunkTops]);

  const goToHunk = useCallback(
    (index: number) => {
      const total = changeCount;
      const target = Math.min(Math.max(0, index), Math.max(0, total - 1));
      activeHunkRef.current = target;
      setActiveHunk(target);
      centerHunk(target);
    },
    [centerHunk, changeCount],
  );

  // A newly opened diff starts with its first change in the middle of the
  // viewport; a re-layout (inline/split, whole-file, preview) keeps the change
  // the reader was on centred.
  useLayoutEffect(() => {
    if (loading || error || changeCount === 0) return;
    const hash = selectedFile?.source === "commit" ? selectedFile.hash : "";
    const key = `${selectedFile?.source ?? ""}\u0000${hash}\u0000${
      selectedPath ?? ""
    }\u0000${fullFile ? "full" : "diff"}\u0000${rawDiff}`;
    const fresh = centeredFor.current !== key;
    centeredFor.current = key;
    const target = fresh ? 0 : Math.min(activeHunkRef.current, changeCount - 1);
    activeHunkRef.current = target;
    setActiveHunk(target);
    centerHunk(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    rawDiff,
    viewMode,
    fullFile,
    previewOpen,
    loading,
    error,
    parsed,
    selectedFile,
    selectedPath,
  ]);

  const handleScroll = () => {
    updateScrollMetrics();
    syncActiveHunk();
  };

  const handleHunkPatch = useCallback(
    async (changeIndex: number, mode: HunkPatchMode) => {
      if (!selectedFile || selectedFile.source !== "wip" || busyHunk) return;
      const root = rootFor(selectedFile, {
        repoPath,
        worktreePath: activeWorktreePath,
      });
      if (!root) return;
      const patch = buildChangeBlockPatch(selectedFile.path, parsed, changeIndex);
      if (!patch) return;

      setBusyHunk({ index: changeIndex, mode });
      try {
        await applyHunkPatch(root, patch, mode);
        await refreshRepo();
        setDiffRevision((r) => r + 1);
      } catch (e) {
        useJustGitStore.setState({ errorBanner: errorText(e) });
      } finally {
        setBusyHunk(null);
      }
    },
    [selectedFile, busyHunk, repoPath, activeWorktreePath, parsed, refreshRepo, errorText],
  );

  const renderChangeActions = useCallback(
    (changeIndex: number) => {
      if (!canHunkAction) return null;
      const isBusy = busyHunk !== null;
      const isThis = (mode: HunkPatchMode) =>
        busyHunk?.index === changeIndex && busyHunk?.mode === mode;
      return (
        <div
          data-testid={`hunk-actions-${changeIndex}`}
          className="px-3 py-1 bg-surface/75 border-y border-subtle/70 flex items-center justify-between gap-2 select-none font-sans"
        >
          <span className="text-[10.5px] font-mono text-ink-dim tabular-nums">
            #{changeIndex + 1}
          </span>
          <div className="flex items-center gap-1.5">
            {showingStaged ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleHunkPatch(changeIndex, "unstage")}
                className="h-[22px] px-2 rounded-[5px] bg-elevated hover:bg-elevated/80 border border-subtle hover:border-strong text-[11px] font-medium text-ink disabled:opacity-45 flex items-center gap-1 transition cursor-pointer"
              >
                {isThis("unstage") ? (
                  <Loader2 className="w-3 h-3 animate-spin text-accent" />
                ) : (
                  <Minus className="w-3 h-3 text-wip" />
                )}
                <span>{t("diff.hunkUnstage")}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleHunkPatch(changeIndex, "stage")}
                  className="h-[22px] px-2 rounded-[5px] bg-lane-2/15 hover:bg-lane-2/25 border border-lane-2/35 text-[11px] font-medium text-lane-2 disabled:opacity-45 flex items-center gap-1 transition cursor-pointer"
                >
                  {isThis("stage") ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  <span>{t("diff.hunkStage")}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setPendingHunkDiscard(changeIndex)}
                  className="h-[22px] px-2 rounded-[5px] bg-danger/10 hover:bg-danger/20 border border-danger/30 text-[11px] font-medium text-danger disabled:opacity-45 flex items-center gap-1 transition cursor-pointer"
                >
                  {isThis("discard") ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3 h-3" />
                  )}
                  <span>{t("diff.hunkDiscard")}</span>
                </button>
              </>
            )}
          </div>
        </div>
      );
    },
    [canHunkAction, busyHunk, showingStaged, handleHunkPatch, t],
  );

  const pathSegments = selectedPath
    ? selectedPath.replace(/\\/g, "/").split("/").filter(Boolean)
    : [];

  return (
    <section data-testid="diff-viewer" className="flex-1 min-w-0 min-h-0 flex flex-col bg-canvas">
      <div className="h-[38px] px-3 border-b border-subtle/70 bg-canvas flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-0.5 text-[11px] text-ink-muted min-w-0">
          {selectedFile ? (
            <>
              <span className="truncate max-w-[180px]">{baseName(repoPath)}</span>
              {selectedFile.source === "commit" && (
                <>
                  <ChevronRight className="w-3 h-3 shrink-0 text-ink-dim" />
                  <span className="font-mono text-ink-dim shrink-0">
                    {selectedFile.hash.slice(0, 7)}
                  </span>
                </>
              )}
              {selectedFile.source === "commitToWip" && (
                <>
                  <ChevronRight className="w-3 h-3 shrink-0 text-ink-dim" />
                  <span className="font-mono text-accent shrink-0">
                    {selectedFile.hash.slice(0, 7)} ↔ WIP
                  </span>
                </>
              )}
              {pathSegments.map((segment, i) => (
                <span key={i} className="flex items-center min-w-0">
                  <ChevronRight className="w-3 h-3 shrink-0 text-ink-dim" />
                  <span
                    className={`truncate ${
                      i === pathSegments.length - 1 ? "text-ink" : "text-ink-muted"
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
          <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
            {imageMode ? (
              <div className="flex items-center gap-0.5" data-testid="image-zoom-controls">
                <button
                  type="button"
                  aria-label={t("preview.zoomOut")}
                  title={t("preview.zoomOut")}
                  onClick={() => setImageZoom((zoom) => Math.max(70, zoom - 10))}
                  className="h-[24px] w-[24px] rounded-[6px] flex items-center justify-center bg-elevated/60 border border-subtle text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label={t("preview.zoomReset")}
                  title={t("preview.zoomReset")}
                  onClick={() => setImageZoom(100)}
                  className="h-[24px] min-w-[44px] px-1.5 rounded-[6px] text-[10px] font-mono text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                >
                  {imageZoom}%
                </button>
                <button
                  type="button"
                  aria-label={t("preview.zoomIn")}
                  title={t("preview.zoomIn")}
                  onClick={() => setImageZoom((zoom) => Math.min(180, zoom + 10))}
                  className="h-[24px] w-[24px] rounded-[6px] flex items-center justify-center bg-elevated/60 border border-subtle text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                >
                  +
                </button>
              </div>
            ) : (
              <>
                {selectedFile.source === "wip" && hasStaged && hasUnstaged && (
                  <div className="flex items-center p-0.5 rounded-[7px] bg-elevated/85 border border-subtle">
                    <button
                      type="button"
                      onClick={() => setWipSide("unstaged")}
                      aria-pressed={!showingStaged}
                      className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] transition cursor-pointer ${
                        !showingStaged
                          ? "bg-canvas text-ink shadow-xs font-medium"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      {t("diff.sideUnstaged")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setWipSide("staged")}
                      aria-pressed={showingStaged}
                      className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] transition cursor-pointer ${
                        showingStaged
                          ? "bg-canvas text-ink shadow-xs font-medium"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      {t("diff.sideStaged")}
                    </button>
                  </div>
                )}
                {changeCount > 0 && !loading && !error && (
                  <>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => goToHunk(activeHunk - 1)}
                        disabled={activeHunk <= 0}
                        aria-label={t("diff.prevHunk")}
                        title={t("diff.prevHunk")}
                        className="h-[24px] w-[24px] rounded-[6px] flex items-center justify-center bg-elevated/60 border border-subtle text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-30 disabled:hover:bg-elevated/60 cursor-pointer disabled:cursor-default transition"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <span
                        data-testid="hunk-position"
                        title={t("diff.hunkPosition", {
                          index: activeHunk + 1,
                          total: changeCount,
                        })}
                        className="min-w-[26px] text-center font-mono text-[10px] text-ink-muted select-none"
                      >
                        {`${activeHunk + 1}/${changeCount}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => goToHunk(activeHunk + 1)}
                        disabled={activeHunk >= changeCount - 1}
                        aria-label={t("diff.nextHunk")}
                        title={t("diff.nextHunk")}
                        className="h-[24px] w-[24px] rounded-[6px] flex items-center justify-center bg-elevated/60 border border-subtle text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-30 disabled:hover:bg-elevated/60 cursor-pointer disabled:cursor-default transition"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="w-px h-3 bg-subtle mx-0.5" />
                  </>
                )}
                <div className="flex items-center p-0.5 rounded-[7px] bg-elevated/85 border border-subtle">
                  <button
                    onClick={() => setFullFile(false)}
                    aria-pressed={!fullFile}
                    title={t("diff.scopeDiffTitle")}
                    className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] transition cursor-pointer ${
                      !fullFile
                        ? "bg-canvas text-ink shadow-xs font-medium"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {t("diff.scopeDiff")}
                  </button>
                  <button
                    onClick={() => setFullFile(true)}
                    aria-pressed={fullFile}
                    title={t("diff.scopeFullTitle")}
                    className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] transition cursor-pointer ${
                      fullFile
                        ? "bg-canvas text-ink shadow-xs font-medium"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {t("diff.scopeFull")}
                  </button>
                </div>
                <div className="flex items-center p-0.5 rounded-[7px] bg-elevated/85 border border-subtle">
                  <button
                    onClick={() => setViewMode("inline")}
                    aria-pressed={viewMode === "inline"}
                    className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] transition cursor-pointer ${
                      viewMode === "inline"
                        ? "bg-canvas text-ink shadow-xs font-medium"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {t("diff.inline")}
                  </button>
                  <button
                    onClick={() => setViewMode("split")}
                    aria-pressed={viewMode === "split"}
                    className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] transition cursor-pointer ${
                      viewMode === "split"
                        ? "bg-canvas text-ink shadow-xs font-medium"
                        : "text-ink-muted hover:text-ink"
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
              </>
            )}
          </div>
        )}
      </div>

      {selectedFile && !imageMode && blameFailed && !loading && !error && !parsed.isBinary && (
        <div
          data-testid="blame-error"
          role="status"
          className="px-3 py-1.5 border-b border-subtle/60 bg-surface/50 flex items-center gap-2 text-[11px] text-ink-muted shrink-0"
        >
          <span className="truncate">{t("blame.loadError")}</span>
          <button
            type="button"
            onClick={() => setBlameRevision((revision) => revision + 1)}
            className="shrink-0 text-accent hover:text-accent-hover underline underline-offset-2 cursor-pointer"
          >
            {t("blame.retry")}
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 min-w-0 flex">
        <div className="flex-1 min-w-0 min-h-0 flex">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            data-testid="diff-scroll-container"
            className="flex-1 min-w-0 min-h-0 overflow-auto bg-canvas"
          >
            {!selectedFile ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-ink-dim">
                <FileDiff className="w-9 h-9 opacity-50" />
                <span className="text-[13px]">{t("diff.selectFile")}</span>
                <span className="text-[11px]">{t("editor.welcome")}</span>
              </div>
            ) : imageCandidate && !activeImage ? (
              <div className="p-4 text-xs text-ink-dim">{t("preview.loading")}</div>
            ) : activeImage?.error ? (
              <div data-testid="image-preview-error" className="p-4 text-xs text-danger">
                {activeImage.error}
              </div>
            ) : imagePreview?.image ? (
              <div
                data-testid="diff-image-preview"
                className="min-h-full p-6 flex items-center justify-center"
              >
                <ImagePreviewView
                  key={imagePreview.image.dataUrl}
                  image={imagePreview.image}
                  alt={baseName(selectedPath)}
                  zoom={imageZoom}
                />
              </div>
            ) : imagePreview?.imageTooLarge ? (
              <div className="p-4 text-xs text-ink-dim">{t("preview.imageTooLarge")}</div>
            ) : imagePreview && !imagePreview.exists ? (
              <div className="p-4 text-xs text-ink-dim">{t("preview.missing")}</div>
            ) : loading ? (
              <div className="p-4 text-xs text-ink-dim">{t("diff.loading")}</div>
            ) : error ? (
              <div className="p-4 text-xs text-danger">{error}</div>
            ) : parsed.isBinary ? (
              <div className="p-4 text-xs text-ink-dim">{t("diff.binary")}</div>
            ) : parsed.hunks.length === 0 ? (
              <div className="p-4 text-xs text-ink-dim">{t("diff.empty")}</div>
            ) : (
              <DiffContent
                parsed={parsed}
                viewMode={viewMode}
                contentRef={contentRef}
                language={languageForPath(selectedPath)}
                renderChangeActions={canHunkAction ? renderChangeActions : undefined}
                renderBlame={renderBlame}
              />
            )}
          </div>
          {selectedFile && !loading && !error && !parsed.isBinary && parsed.hunks.length > 0 && (
            <DiffOverviewBar
              markers={overviewBands}
              scrollTop={scrollMetrics.scrollTop}
              clientHeight={scrollMetrics.clientHeight}
              scrollHeight={scrollMetrics.scrollHeight}
              visibleLines={visibleLines}
              onJumpRatio={(ratio) => {
                handleOverviewJump(ratio);
                syncActiveHunk();
              }}
              title={t("diff.overviewTitle")}
            />
          )}
        </div>
        {previewOpen && selectedFile && !imageCandidate && (
          <ResizableRail
            id="preview"
            side="right"
            className="relative"
            label={t("preview.resize")}
            {...previewPane}
          >
            <FilePreviewPane
              onClose={() => setPreviewOpen(false)}
              scrollRef={previewScrollRef}
              contentRef={previewContentRef}
            />
          </ResizableRail>
        )}
      </div>
      {pendingHunkDiscard !== null && (
        <ActionConfirmDialog
          title={t("confirm.hunkDiscard.title")}
          detail={t("confirm.hunkDiscard.body", { path: selectedFile?.path ?? "" })}
          confirmLabel={t("confirm.action.discardHunk")}
          danger
          onCancel={() => setPendingHunkDiscard(null)}
          onConfirm={() => {
            const index = pendingHunkDiscard;
            setPendingHunkDiscard(null);
            void handleHunkPatch(index, "discard");
          }}
        />
      )}
    </section>
  );
}
