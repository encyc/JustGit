import {
  ChevronDown,
  ChevronRight,
  Clock,
  FileInput,
  FileText,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  KeyRound,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  exportPatch,
  fetchCommitFiles,
  pickPatchFiles,
  pickRepositoryFolder,
  restoreFileFromCommit,
  revealInFinder,
  revertFileInCommit,
  searchCommits,
} from "../api/tauri";
import { useI18n } from "../i18n/useI18n";
import { useJustGitStore } from "../store/useJustGitStore";
import type { CommitFileEntry, CommitNode } from "../types/git";
import { copyText } from "../utils/clipboard";
import { buildFileTree, flattenTree } from "../utils/fileTree";
import { ActionConfirmDialog } from "./ActionConfirmDialog";
import { ContextMenuHost, type ContextMenuItem, useContextMenu } from "./ContextMenu";
import { ModalShell } from "./GuidedModals";
import { ReflogModal } from "./InspectorModals";

export const LANE_COLORS = ["#60a5fa", "#a78bfa", "#34d399", "#fbbf24", "#fb7185", "#38bdf8"];

export const ROW_HEIGHT = 26;
export const LANE_SPACING = 13;
const GRAPH_COLLAPSE_KEY = "justgit:graph-collapsed";

function loadGraphCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(GRAPH_COLLAPSE_KEY) === "true";
  } catch {
    return false;
  }
}

function saveGraphCollapsed(collapsed: boolean) {
  try {
    globalThis.localStorage?.setItem(GRAPH_COLLAPSE_KEY, String(collapsed));
  } catch {
    // ignore storage errors in test environments
  }
}

export interface LayoutInput {
  hash: string;
  parents: string[];
}

export interface GraphLayout {
  nodeLanes: number[];
  edges: {
    fromRow: number;
    fromLane: number;
    toLane: number;
  }[];
  passThroughs: {
    row: number;
    lane: number;
  }[];
  maxLanes: number;
}

/**
 * 多泳道布局：按父母关系动态维护活跃泳道数组。
 * 第一父提交延续当前泳道；额外父提交分配空闲泳道。
 */
export function computeGraphLayout(rows: LayoutInput[]): GraphLayout {
  let lanes: (string | null)[] = [];
  const nodeLanes: number[] = [];
  const edges: GraphLayout["edges"] = [];
  const passThroughs: GraphLayout["passThroughs"] = [];
  let maxLanes = 0;

  rows.forEach((row, rowIndex) => {
    const lanesBefore = [...lanes];
    let lane = lanesBefore.indexOf(row.hash);
    if (lane === -1) {
      const free = lanesBefore.findIndex((l) => l === null);
      if (free === -1) {
        lane = lanesBefore.length;
        lanesBefore.push(row.hash);
      } else {
        lane = free;
        lanesBefore[free] = row.hash;
      }
    }
    nodeLanes.push(lane);

    const nextLanes = [...lanesBefore];
    nextLanes[lane] = null;

    row.parents.forEach((parent, parentIndex) => {
      let target = nextLanes.indexOf(parent);
      if (target === -1) {
        if (parentIndex === 0 && nextLanes[lane] === null) {
          nextLanes[lane] = parent;
          target = lane;
        } else {
          target = nextLanes.findIndex((l) => l === null);
          if (target === -1) {
            target = nextLanes.length;
            nextLanes.push(parent);
          } else {
            nextLanes[target] = parent;
          }
        }
      }
      edges.push({ fromRow: rowIndex, fromLane: lane, toLane: target });
    });

    const width = Math.max(lanesBefore.length, nextLanes.length);
    for (let j = 0; j < width; j++) {
      if (j === lane) continue;
      const before = lanesBefore[j] ?? null;
      if (before !== null && nextLanes[j] === before) {
        passThroughs.push({ row: rowIndex, lane: j });
      }
    }

    lanes = nextLanes;
    maxLanes = Math.max(maxLanes, nextLanes.length, lane + 1);
  });

  return { nodeLanes, edges, passThroughs, maxLanes };
}

function laneColor(lane: number): string {
  return LANE_COLORS[((lane % LANE_COLORS.length) + LANE_COLORS.length) % LANE_COLORS.length];
}

function commitFileStatusColor(status: string): string {
  const s = status.toUpperCase();
  if (s.startsWith("D")) return "#f14c4c";
  if (s.startsWith("A")) return "#73c991";
  if (s.startsWith("R") || s.startsWith("C")) return "#4fc1ff";
  return "#e2c08d";
}

type PendingCommitFileAction = {
  mode: "restore" | "revert";
  hash: string;
  path: string;
};

type PendingCommitConfirm =
  | { kind: "revert"; hash: string; shortHash: string; subject: string }
  | { kind: "checkout"; hash: string; shortHash: string; subject: string };

function CommitInlineDetails({
  hash,
  onFileContextMenu,
}: {
  hash: string;
  onFileContextMenu: (e: React.MouseEvent, hash: string, file: CommitFileEntry) => void;
}) {
  const { repoPath, snapshot, selectedFile, selectFile } = useJustGitStore();
  const { t, errorText } = useI18n();
  const commit = snapshot?.commits.find((c) => c.hash === hash) ?? null;
  const [files, setFiles] = useState<CommitFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!repoPath) return;
    let cancelled = false;
    setFiles([]);
    setLoading(true);
    setError(null);
    void fetchCommitFiles(repoPath, hash)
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

  const tree = useMemo(() => buildFileTree(files), [files]);
  const rows = useMemo(() => flattenTree(tree, collapsedDirs), [tree, collapsedDirs]);

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div data-testid="commit-inline-details" className="border-t border-subtle/60 bg-surface">
      <div className="px-2 py-1 flex items-center gap-2 text-[10px] text-ink-dim border-b border-subtle/40">
        <span className="font-mono">{hash.slice(0, 7)}</span>
        {commit && (
          <>
            <span className="truncate">{commit.author}</span>
            <span className="truncate">{commit.date.slice(0, 16).replace("T", " ")}</span>
          </>
        )}
        <span className="ml-auto shrink-0">{t("inline.filesHeader", { count: files.length })}</span>
      </div>

      {loading ? (
        <div className="text-[11px] text-ink-dim px-3 py-1.5">{t("inline.loadingCommit")}</div>
      ) : error ? (
        <div className="text-[11px] text-danger px-3 py-1.5">{error}</div>
      ) : files.length === 0 ? (
        <div className="text-[11px] text-ink-dim px-3 py-1.5">{t("inline.noCommitFiles")}</div>
      ) : (
        <div className="py-0.5">
          {rows.map(({ node, depth }) => {
            if (node.type === "dir") {
              const collapsed = collapsedDirs.has(node.path);
              return (
                <div
                  key={`dir-${node.path}`}
                  onClick={() => toggleDir(node.path)}
                  style={{ paddingLeft: 8 + depth * 12 }}
                  className="h-[22px] pr-2 flex items-center gap-1 text-[12px] text-ink-muted hover:bg-elevated cursor-pointer"
                >
                  {collapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                  )}
                  {collapsed ? (
                    <Folder className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                  )}
                  <span className="truncate">{node.name}</span>
                </div>
              );
            }
            const file = node.file as CommitFileEntry;
            const letter = file.status || "M";
            const active =
              selectedFile?.source === "commit" &&
              selectedFile.hash === hash &&
              selectedFile.path === file.path;
            return (
              <div
                key={`file-${node.path}`}
                data-testid="commit-file-row"
                onClick={() => selectFile({ source: "commit", hash, path: file.path })}
                onContextMenu={(e) => {
                  e.stopPropagation();
                  onFileContextMenu(e, hash, file);
                }}
                style={{ paddingLeft: 8 + depth * 12 }}
                className={`h-[22px] pr-2 flex items-center gap-1.5 text-[12px] cursor-pointer ${
                  active ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]" : "text-ink hover:bg-elevated"
                }`}
              >
                <FileText
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: commitFileStatusColor(letter) }}
                />
                <span className="truncate flex-1">{node.name}</span>
                <span
                  className="font-mono text-[11px] shrink-0"
                  style={{ color: commitFileStatusColor(letter) }}
                >
                  {letter}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface DisplayRow {
  key: string;
  kind: "virtual" | "commit";
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  date: string;
  refs: string[];
  parents: string[];
  /** `%G?` signature state, present when the commit is signed. */
  signature?: string;
  layoutIndex?: number;
}

export function GitGraph({
  onOpenBranchCreate,
  onOpenCherryPick,
  onOpenReset,
  onOpenFileHistory,
  onOpenCompare,
}: {
  onOpenBranchCreate?: (startPoint?: string) => void;
  onOpenCherryPick?: (commits?: string[], sourceBranch?: string) => void;
  onOpenReset?: (hash: string) => void;
  onOpenFileHistory?: (path: string) => void;
  onOpenCompare?: (base: string, head: string) => void;
} = {}) {
  const {
    snapshot,
    repoPath,
    selectedTarget,
    selectTarget,
    selectFile,
    focusedBranch,
    activeWorktreePath,
    executeNow,
    refreshRepo,
  } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [pendingFileAction, setPendingFileAction] = useState<PendingCommitFileAction | null>(null);
  const [pendingCommitConfirm, setPendingCommitConfirm] = useState<PendingCommitConfirm | null>(
    null,
  );
  const [runningFileAction, setRunningFileAction] = useState(false);
  const [collapsed, setCollapsed] = useState(loadGraphCollapsed);
  const [expandedKey, setExpandedKey] = useState<string | null>(
    selectedTarget.type === "commit" ? selectedTarget.hash : null,
  );
  const { menu: contextMenu, open: openContextMenu, close: closeContextMenu } = useContextMenu();

  // Graph multi-selection: Cmd/Ctrl-click toggles, Shift-click extends from
  // the last anchor. It only feeds "Cherry-pick selected commits".
  const [selectedCommits, setSelectedCommits] = useState<string[]>([]);
  const selectionAnchor = useRef<string | null>(null);

  // History-wide commit search. While a query is active the flat result list
  // takes the graph's place; paging appends on demand.
  const SEARCH_PAGE = 50;
  /** Pick patch files and run them through the pipeline immediately. */
  const handleImportPatches = async () => {
    if (!repoPath || !activeWorktreePath) return;
    const files = await pickPatchFiles();
    if (files.length === 0) return;
    try {
      await executeNow({
        id: crypto.randomUUID(),
        worktreePath: activeWorktreePath,
        kind: { type: "patchApply", files },
      });
    } catch (e) {
      useJustGitStore.setState({
        errorBanner: e instanceof Error ? e.message : String(e),
      });
    }
  };

  /** Export the selected commits (or one) as mail patches. */
  const handleExportPatch = async (hashes: string[]) => {
    if (!repoPath || hashes.length === 0) return;
    const dir = await pickRepositoryFolder(null);
    if (!dir) return;
    try {
      const files = await exportPatch(repoPath, hashes, dir);
      useJustGitStore.setState({
        toast: {
          code: "patch.exportSuccess",
          params: { count: String(files.length) },
        },
      });
    } catch (e) {
      useJustGitStore.setState({
        errorBanner: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const [reflogOpen, setReflogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [searchResults, setSearchResults] = useState<CommitNode[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const searchActive = searchTerm.trim().length > 0;

  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(searchQuery), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const q = searchTerm.trim();
    if (!repoPath || q === "") {
      setSearchResults([]);
      setHasMore(false);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    searchCommits(repoPath, q, SEARCH_PAGE, 0)
      .then((nodes) => {
        if (cancelled) return;
        setSearchResults(nodes);
        setHasMore(nodes.length === SEARCH_PAGE);
        setSearching(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSearchResults([]);
        setHasMore(false);
        setSearching(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm, repoPath]);

  const loadMoreResults = async () => {
    const q = searchTerm.trim();
    if (!repoPath || q === "" || searching) return;
    setSearching(true);
    try {
      const next = await searchCommits(repoPath, q, SEARCH_PAGE, searchResults.length);
      setSearchResults((prev) => [
        ...prev,
        ...next.filter((n) => !prev.some((p) => p.hash === n.hash)),
      ]);
      setHasMore(next.length === SEARCH_PAGE);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    setExpandedKey(selectedTarget.type === "commit" ? selectedTarget.hash : null);
  }, [selectedTarget]);

  useEffect(() => {
    const known = new Set(realCommits.map((c) => c.hash));
    setSelectedCommits((prev) => {
      const next = prev.filter((h) => known.has(h));
      return next.length === prev.length ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.commits]);

  const realCommits = snapshot?.commits ?? [];
  const headOid = snapshot?.activeStatus.headOid ?? null;

  const layoutInputs: LayoutInput[] = useMemo(
    () => realCommits.map((c) => ({ hash: c.hash, parents: c.parents })),
    [realCommits],
  );

  const layout = useMemo(() => computeGraphLayout(layoutInputs), [layoutInputs]);

  const rows: DisplayRow[] = useMemo(
    () =>
      realCommits.map((c, idx) => ({
        key: c.hash,
        kind: "commit",
        hash: c.hash,
        shortHash: c.shortHash,
        message: c.message,
        author: c.author,
        date: c.date,
        refs: c.refs,
        parents: c.parents,
        signature: c.signature,
        layoutIndex: idx,
      })),
    [realCommits],
  );

  const reachable = useMemo(() => {
    if (!focusedBranch) return null;
    const branch = snapshot?.branches.find((b) => b.name === focusedBranch);
    if (!branch) return null;
    const parentMap = new Map(realCommits.map((c) => [c.hash, c.parents]));
    const visited = new Set<string>();
    const stack = [branch.headOid];
    while (stack.length > 0) {
      const current = stack.pop() as string;
      if (visited.has(current)) continue;
      visited.add(current);
      const parents = parentMap.get(current) ?? [];
      for (const parent of parents) {
        if (!visited.has(parent)) stack.push(parent);
      }
    }
    return visited;
  }, [focusedBranch, snapshot?.branches, realCommits]);

  const laneCount = Math.max(layout.maxLanes, 1);
  const graphWidth = Math.max(36, 10 + laneCount * LANE_SPACING + 8);
  const laneX = (lane: number) => 10 + lane * LANE_SPACING;
  const centerY = ROW_HEIGHT / 2;

  const handleRowClick = (
    row: DisplayRow,
    modifiers: { meta?: boolean; ctrl?: boolean; shift?: boolean } = {},
  ) => {
    if (row.kind === "virtual") return;
    if (modifiers.meta || modifiers.ctrl || modifiers.shift) {
      const anchor = selectionAnchor.current ?? row.hash;
      if (modifiers.shift) {
        const anchorIndex = rows.findIndex((r) => r.kind === "commit" && r.hash === anchor);
        const targetIndex = rows.findIndex((r) => r.kind === "commit" && r.hash === row.hash);
        if (anchorIndex >= 0 && targetIndex >= 0) {
          const [from, to] =
            anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
          const range: string[] = [];
          for (let i = from; i <= to; i++) {
            const r = rows[i];
            if (r.kind === "commit") range.push(r.hash);
          }
          selectionAnchor.current = anchor;
          setSelectedCommits((prev) => {
            const next = new Set(prev);
            for (const hash of range) next.add(hash);
            return rows.filter((r) => r.kind === "commit" && next.has(r.hash)).map((r) => r.hash);
          });
        }
        return;
      }
      selectionAnchor.current = row.hash;
      setSelectedCommits((prev) =>
        prev.includes(row.hash) ? prev.filter((h) => h !== row.hash) : [...prev, row.hash],
      );
      return;
    }
    selectionAnchor.current = null;
    if (selectedCommits.length > 0) setSelectedCommits([]);
    if (expandedKey === row.key) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(row.key);
    selectTarget({ type: "commit", hash: row.hash });
  };

  const handleCommitFileContextMenu = (
    e: React.MouseEvent,
    hash: string,
    file: CommitFileEntry,
  ) => {
    const worktreeRoot = activeWorktreePath ?? repoPath;
    const items: ContextMenuItem[] = [
      {
        id: "view-diff",
        label: t("menu.commitFile.viewDiff"),
        onSelect: () => selectFile({ source: "commit", hash, path: file.path }),
      },
      ...(onOpenFileHistory
        ? [
            {
              id: "file-history",
              label: t("menu.file.history"),
              onSelect: () => onOpenFileHistory(file.path),
            },
          ]
        : []),
      {
        id: "compare-worktree",
        label: t("menu.commitFile.compareWithWorktree"),
        disabled: !worktreeRoot,
        onSelect: () => selectFile({ source: "commitToWip", hash, path: file.path }),
      },
      {
        id: "restore-version",
        label: t("menu.commitFile.restoreVersion"),
        separatorBefore: true,
        disabled: !worktreeRoot,
        onSelect: () => setPendingFileAction({ mode: "restore", hash, path: file.path }),
      },
      {
        id: "revert-changes",
        label: t("menu.commitFile.revertChanges"),
        disabled: !worktreeRoot,
        onSelect: () => setPendingFileAction({ mode: "revert", hash, path: file.path }),
      },
      {
        id: "copy-path",
        label: t("menu.copyFilePath"),
        separatorBefore: true,
        onSelect: () => copyText(file.path),
      },
      {
        id: "reveal-in-finder",
        label: t("menu.commitFile.revealInFinder"),
        disabled: !worktreeRoot,
        onSelect: () => {
          if (!worktreeRoot) return;
          const absPath = `${worktreeRoot.replace(/[\\/]+$/, "")}/${file.path}`;
          void revealInFinder(absPath).catch((err) => {
            useJustGitStore.setState({ errorBanner: errorText(err) });
          });
        },
      },
    ];
    openContextMenu(e, items);
  };

  const confirmCommitFileAction = async () => {
    if (!pendingFileAction || runningFileAction) return;
    const worktreeRoot = activeWorktreePath ?? repoPath;
    if (!worktreeRoot) return;
    setRunningFileAction(true);
    try {
      if (pendingFileAction.mode === "restore") {
        await restoreFileFromCommit(worktreeRoot, pendingFileAction.hash, pendingFileAction.path);
      } else {
        await revertFileInCommit(worktreeRoot, pendingFileAction.hash, pendingFileAction.path);
      }
      setPendingFileAction(null);
      await refreshRepo();
      useJustGitStore.setState({ toast: { code: "app.toast.completed" } });
    } catch (err) {
      setPendingFileAction(null);
      useJustGitStore.setState({ errorBanner: errorText(err) });
    } finally {
      setRunningFileAction(false);
    }
  };

  const toggleCommitSelection = (hash: string) => {
    selectionAnchor.current = hash;
    setSelectedCommits((prev) =>
      prev.includes(hash) ? prev.filter((h) => h !== hash) : [...prev, hash],
    );
  };

  const orderedSelected = useMemo(
    () =>
      rows
        .filter((r) => r.kind === "commit" && selectedCommits.includes(r.hash))
        .map((r) => r.hash),
    [rows, selectedCommits],
  );

  return (
    <div data-testid="graph-section" className="bg-transparent">
      <div className="h-[30px] px-2 pt-0.5 flex items-center justify-between gap-2 text-[11.5px] font-medium text-ink-muted">
        <button
          onClick={() => {
            setCollapsed((prev) => {
              const next = !prev;
              saveGraphCollapsed(next);
              return next;
            });
          }}
          aria-expanded={!collapsed}
          aria-label={
            collapsed
              ? t("sidebar.expandSection", { name: t("graph.title") })
              : t("sidebar.collapseSection", { name: t("graph.title") })
          }
          className="flex items-center gap-1 min-w-0 cursor-pointer text-inherit"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          )}
          <GitCommitHorizontal className="w-3.5 h-3.5 text-lane-0 shrink-0" />
          <span className="truncate normal-case">
            {t("graph.title")} ({rows.length})
          </span>
          {!collapsed && focusedBranch && (
            <span className="px-1 py-0.5 rounded-[2px] bg-wip/15 text-wip text-[10px] border border-wip/40 normal-case font-normal truncate">
              {t("graph.focusChip", { branch: focusedBranch })}
            </span>
          )}
        </button>
        {!collapsed && (
          <div className="flex items-center gap-1 min-w-0 shrink-0 normal-case font-normal">
            <button
              onClick={() => void handleImportPatches()}
              title={t("menu.importPatch")}
              aria-label={t("menu.importPatch")}
              data-testid="graph-import-patch"
              className="h-[22px] w-[22px] rounded-[6px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated transition cursor-pointer shrink-0"
            >
              <FileInput className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setReflogOpen(true)}
              title={t("reflog.title")}
              aria-label={t("reflog.title")}
              data-testid="graph-reflog-button"
              className="h-[22px] w-[22px] rounded-[6px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated transition cursor-pointer shrink-0"
            >
              <Clock className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center gap-1 h-[22px] px-2 rounded-[6px] bg-canvas border border-subtle focus-within:border-accent/70 min-w-0 w-[168px] transition">
              <Search className="w-3 h-3 text-ink-dim shrink-0" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearchQuery("");
                }}
                placeholder={t("graph.searchPlaceholder")}
                aria-label={t("graph.searchAria")}
                data-testid="graph-search"
                className="min-w-0 flex-1 bg-transparent text-[10px] text-ink placeholder:text-ink-dim outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  aria-label={t("sidebar.clearSearch")}
                  className="p-0.5 text-ink-dim hover:text-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {!collapsed && !searchActive && orderedSelected.length > 0 && (
        <div
          data-testid="graph-selection-bar"
          className="px-2 py-1.5 border-t border-subtle bg-lane-0/[0.08] flex flex-wrap items-center gap-2 text-[11px]"
        >
          <span className="text-ink">
            {t("graph.selectedCount", { count: orderedSelected.length })}
          </span>
          <span className="text-ink-dim">{t("graph.selectionHint")}</span>
          {orderedSelected.length === 2 && (
            <button
              data-testid="graph-compare-button"
              onClick={() => onOpenCompare?.(orderedSelected[1], orderedSelected[0])}
              className="ml-auto px-2 h-[22px] rounded-[2px] bg-elevated hover:bg-subtle border border-subtle text-ink font-medium cursor-pointer"
            >
              {t("graph.compareSelected")}
            </button>
          )}
          <button
            onClick={() => onOpenCherryPick?.(orderedSelected)}
            className={`px-2 h-[22px] rounded-[2px] bg-lane-0 hover:bg-sky-300 text-canvas font-medium cursor-pointer ${
              orderedSelected.length === 2 ? "" : "ml-auto"
            }`}
          >
            {t("graph.cherryPickSelected")}
          </button>
          <button
            onClick={() => {
              selectionAnchor.current = null;
              setSelectedCommits([]);
            }}
            className="px-2 h-[22px] rounded-[2px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
          >
            {t("graph.clearSelection")}
          </button>
        </div>
      )}

      {!collapsed && searchActive ? (
        <div data-testid="graph-search-results" className="border-t border-subtle">
          {searching && searchResults.length === 0 && (
            <div className="text-[11px] text-ink-dim px-3 py-2">{t("graph.searching")}</div>
          )}
          {!searching && searchResults.length === 0 && (
            <div className="text-[11px] text-ink-dim px-3 py-2">{t("graph.searchEmpty")}</div>
          )}
          {searchResults.map((node) => {
            const active = selectedTarget.type === "commit" && selectedTarget.hash === node.hash;
            return (
              <div
                key={node.hash}
                onClick={() => selectTarget({ type: "commit", hash: node.hash })}
                onContextMenu={(e) => {
                  openContextMenu(e, [
                    {
                      id: "copy-hash",
                      label: t("menu.copyCommitHash"),
                      onSelect: () => copyText(node.hash),
                    },
                    {
                      id: "copy-message",
                      label: t("menu.copyCommitMessage"),
                      onSelect: () => copyText(node.message),
                    },
                  ]);
                }}
                title={`${node.message}\n${node.shortHash} · ${node.author} · ${node.date}`}
                className={`group h-[26px] px-2 flex items-center gap-1.5 text-[12px] cursor-pointer select-none ${
                  active ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]" : "text-ink hover:bg-elevated"
                }`}
              >
                <GitCommitHorizontal className="w-3.5 h-3.5 text-lane-0 shrink-0" />
                <span className="truncate flex-1">{node.message}</span>
                {node.refs.length > 0 && (
                  <span className="text-[10px] text-wip shrink-0 truncate max-w-[120px]">
                    {node.refs.join(" ")}
                  </span>
                )}
                <span className="font-mono text-[10px] text-ink-dim shrink-0">
                  {node.shortHash}
                </span>
              </div>
            );
          })}
          {hasMore && (
            <button
              onClick={() => void loadMoreResults()}
              disabled={searching}
              className="w-full h-[26px] text-[11px] text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer disabled:opacity-40"
            >
              {searching ? t("graph.searching") : t("graph.searchMore")}
            </button>
          )}
        </div>
      ) : collapsed ? null : rows.length === 0 ? (
        <div className="text-[11px] text-ink-dim px-3 py-3">{t("graph.empty")}</div>
      ) : (
        <div>
          {rows.map((row, rowIndex) => {
            const selected =
              (selectedTarget.type === "commit" && selectedTarget.hash === row.hash) ||
              selectedCommits.includes(row.hash);
            const expanded = expandedKey === row.key;
            const dimmed = row.kind === "commit" && reachable !== null && !reachable.has(row.hash);
            const lane = layout.nodeLanes[rowIndex] ?? 0;
            const color = row.kind === "virtual" ? "#c586c0" : laneColor(lane);
            const passThroughs = layout.passThroughs.filter((pt) => pt.row === rowIndex);
            const edges = layout.edges.filter((e) => e.fromRow === rowIndex);

            return (
              <div key={row.key} className="relative">
                <div
                  data-testid={row.kind === "virtual" ? "virtual-commit-node" : "real-commit-node"}
                  title={`${row.message}\n${row.shortHash} · ${row.author} · ${row.date}`}
                  onClick={(e) =>
                    handleRowClick(row, {
                      meta: e.metaKey,
                      ctrl: e.ctrlKey,
                      shift: e.shiftKey,
                    })
                  }
                  onContextMenu={(e) => {
                    if (row.kind !== "commit") return;
                    const inSelection = orderedSelected.includes(row.hash);
                    const cherryPickItem: ContextMenuItem =
                      orderedSelected.length > 1 && inSelection
                        ? {
                            id: "cherry-pick-selected",
                            label: t("menu.commit.cherryPickSelected", {
                              count: orderedSelected.length,
                            }),
                            onSelect: () => onOpenCherryPick?.(orderedSelected),
                          }
                        : {
                            id: "cherry-pick",
                            label: t("menu.commit.cherryPick"),
                            onSelect: () => onOpenCherryPick?.([row.hash]),
                          };
                    const items: ContextMenuItem[] = [
                      {
                        id: "toggle",
                        label: expanded ? t("menu.commit.collapse") : t("menu.commit.view"),
                        onSelect: () => handleRowClick(row),
                      },
                      cherryPickItem,
                      {
                        id: "revert",
                        label: t("menu.commit.revert"),
                        disabled: !activeWorktreePath,
                        onSelect: () => {
                          if (!activeWorktreePath) return;
                          setPendingCommitConfirm({
                            kind: "revert",
                            hash: row.hash,
                            shortHash: row.shortHash,
                            subject: row.message,
                          });
                        },
                      },
                      {
                        id: "reset",
                        label: t("menu.commit.reset"),
                        onSelect: () => onOpenReset?.(row.hash),
                      },
                      {
                        id: "export-patch",
                        label: t("menu.commit.exportPatch"),
                        disabled: !repoPath,
                        onSelect: () => void handleExportPatch([row.hash]),
                      },
                      {
                        id: "checkout-commit",
                        label: t("menu.checkoutCommit"),
                        disabled: !activeWorktreePath,
                        onSelect: () => {
                          if (!activeWorktreePath) return;
                          setPendingCommitConfirm({
                            kind: "checkout",
                            hash: row.hash,
                            shortHash: row.shortHash,
                            subject: row.message,
                          });
                        },
                      },
                      {
                        id: "select",
                        label: t("menu.commit.select"),
                        onSelect: () => toggleCommitSelection(row.hash),
                      },
                      {
                        id: "new-branch",
                        label: t("menu.commit.newBranch"),
                        onSelect: () => onOpenBranchCreate?.(row.hash),
                      },
                      {
                        id: "copy-hash",
                        label: t("menu.copyCommitHash"),
                        separatorBefore: true,
                        onSelect: () => copyText(row.hash),
                      },
                      {
                        id: "copy-message",
                        label: t("menu.copyCommitMessage"),
                        onSelect: () => copyText(row.message),
                      },
                    ];
                    openContextMenu(e, items);
                  }}
                  className={`flex items-center h-[26px] overflow-hidden select-none ${
                    row.kind === "virtual" ? "cursor-default" : "cursor-pointer"
                  } ${dimmed ? "opacity-35" : ""} ${
                    selected
                      ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]"
                      : row.kind === "virtual"
                        ? "bg-preview/[0.04] text-preview"
                        : "text-ink hover:bg-elevated"
                  }`}
                >
                  <div className="shrink-0 h-full" style={{ width: graphWidth }} />
                  <div className="flex-1 min-w-0 flex items-center gap-1.5 pr-2">
                    <span
                      className={`truncate text-[12px] ${
                        row.kind === "virtual"
                          ? "text-preview"
                          : selected
                            ? "text-[var(--sel-fg)]"
                            : "text-ink"
                      }`}
                    >
                      {row.message}
                    </span>
                    {row.refs.slice(0, 2).map((ref) => {
                      const label = row.kind === "commit" ? ref.replace(/^HEAD -> /, "") : ref;
                      return (
                        <span
                          key={ref}
                          title={ref}
                          className="shrink-0 max-w-[88px] truncate px-1 rounded-[2px] text-[10px] font-mono border"
                          style={{
                            color,
                            borderColor: `${color}66`,
                            backgroundColor: `${color}1a`,
                            borderStyle: row.kind === "virtual" ? "dashed" : "solid",
                          }}
                        >
                          {label}
                        </span>
                      );
                    })}
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-dim">
                      {row.shortHash}
                      {row.signature && (
                        <KeyRound
                          className={`w-3 h-3 shrink-0 ${
                            row.signature === "G" || row.signature === "Y"
                              ? "text-lane-2"
                              : "text-danger"
                          }`}
                        />
                      )}
                    </span>
                  </div>
                </div>

                {expanded && (
                  <div
                    data-testid="commit-inline-panel"
                    style={{ marginLeft: graphWidth }}
                    className="border-l border-subtle/60 bg-surface"
                  >
                    <CommitInlineDetails
                      hash={row.hash}
                      onFileContextMenu={handleCommitFileContextMenu}
                    />
                  </div>
                )}

                <svg
                  data-testid="graph-svg"
                  className="absolute left-0 top-0 pointer-events-none"
                  width={graphWidth}
                  height="100%"
                  aria-hidden="true"
                >
                  {passThroughs.map((pt, i) => (
                    <line
                      key={`pass-${i}`}
                      x1={laneX(pt.lane)}
                      y1={0}
                      x2={laneX(pt.lane)}
                      y2="100%"
                      stroke={laneColor(pt.lane)}
                      strokeWidth={1.5}
                      strokeLinecap="round"
                    />
                  ))}

                  {rowIndex > 0 && (
                    <line
                      x1={laneX(lane)}
                      y1={0}
                      x2={laneX(lane)}
                      y2={centerY}
                      stroke={color}
                      strokeWidth={1.5}
                      strokeLinecap="round"
                    />
                  )}

                  {edges.map((edge, i) => {
                    const x1 = laneX(edge.fromLane);
                    const x2 = laneX(edge.toLane);
                    const isVirtualEdge = row.kind === "virtual";
                    const stroke = isVirtualEdge ? "#c586c0" : laneColor(edge.fromLane);
                    const dash = isVirtualEdge ? "4 3" : undefined;
                    if (x1 === x2) {
                      return (
                        <line
                          key={`edge-${i}`}
                          data-testid="graph-edge"
                          x1={x1}
                          y1={centerY}
                          x2={x2}
                          y2="100%"
                          stroke={stroke}
                          strokeWidth={1.5}
                          strokeDasharray={dash}
                          strokeLinecap="round"
                        />
                      );
                    }
                    const mid = (centerY + ROW_HEIGHT) / 2;
                    return (
                      <g key={`edge-${i}`}>
                        <path
                          data-testid="graph-curve"
                          d={`M ${x1} ${centerY} C ${x1} ${mid} ${x2} ${mid} ${x2} ${ROW_HEIGHT}`}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={1.5}
                          strokeDasharray={dash}
                          strokeLinecap="round"
                        />
                        <line
                          data-testid="graph-edge"
                          x1={x2}
                          y1={ROW_HEIGHT}
                          x2={x2}
                          y2="100%"
                          stroke={stroke}
                          strokeWidth={1.5}
                          strokeDasharray={dash}
                          strokeLinecap="round"
                        />
                      </g>
                    );
                  })}

                  {row.kind === "virtual" ? (
                    <circle
                      cx={laneX(lane)}
                      cy={centerY}
                      r={3.5}
                      fill="var(--bg-surface)"
                      stroke="#c586c0"
                      strokeWidth={1.5}
                      strokeDasharray="2 2"
                    />
                  ) : (
                    <g>
                      {row.hash === headOid && (
                        <circle
                          cx={laneX(lane)}
                          cy={centerY}
                          r={5.5}
                          fill="none"
                          stroke={color}
                          strokeWidth={1}
                          opacity={0.6}
                        />
                      )}
                      <circle cx={laneX(lane)} cy={centerY} r={3.5} fill={color} />
                    </g>
                  )}
                </svg>
              </div>
            );
          })}
        </div>
      )}
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />
      {pendingCommitConfirm && (
        <ActionConfirmDialog
          title={t(
            pendingCommitConfirm.kind === "revert"
              ? "confirm.revert.title"
              : "confirm.checkout.title",
            { hash: pendingCommitConfirm.shortHash },
          )}
          detail={t(
            pendingCommitConfirm.kind === "revert"
              ? "confirm.revert.body"
              : "confirm.checkout.body",
            { subject: pendingCommitConfirm.subject, hash: pendingCommitConfirm.shortHash },
          )}
          confirmLabel={t(
            pendingCommitConfirm.kind === "revert"
              ? "confirm.action.revert"
              : "confirm.action.checkout",
          )}
          danger={false}
          onCancel={() => setPendingCommitConfirm(null)}
          onConfirm={() => {
            const pending = pendingCommitConfirm;
            setPendingCommitConfirm(null);
            if (!pending || !activeWorktreePath) return;
            void executeNow({
              id: crypto.randomUUID(),
              worktreePath: activeWorktreePath,
              kind:
                pending.kind === "revert"
                  ? { type: "revert", commits: [pending.hash] }
                  : { type: "checkoutCommit", hash: pending.hash },
            });
          }}
        />
      )}
      <ReflogModal
        isOpen={reflogOpen}
        onClose={() => setReflogOpen(false)}
        onOpenBranchCreate={onOpenBranchCreate}
      />
      {pendingFileAction && (
        <ModalShell
          title={
            pendingFileAction.mode === "restore"
              ? t("modal.commitFile.restoreTitle", {
                  hash: pendingFileAction.hash.slice(0, 7),
                })
              : t("modal.commitFile.revertTitle", {
                  hash: pendingFileAction.hash.slice(0, 7),
                })
          }
          onClose={() => {
            if (!runningFileAction) setPendingFileAction(null);
          }}
        >
          <p className="text-xs text-ink-muted leading-relaxed">
            {pendingFileAction.mode === "restore"
              ? t("modal.commitFile.restoreBody", {
                  path: pendingFileAction.path,
                  hash: pendingFileAction.hash.slice(0, 7),
                })
              : t("modal.commitFile.revertBody", {
                  path: pendingFileAction.path,
                  hash: pendingFileAction.hash.slice(0, 7),
                })}
          </p>
          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <button
              type="button"
              onClick={() => setPendingFileAction(null)}
              disabled={runningFileAction}
              className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer disabled:opacity-40"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              data-testid="confirm-commit-file-action"
              onClick={() => void confirmCommitFileAction()}
              disabled={runningFileAction}
              className="px-3 py-1.5 rounded-md text-xs bg-danger hover:brightness-110 text-white font-semibold transition cursor-pointer disabled:opacity-40"
            >
              {pendingFileAction.mode === "restore"
                ? t("modal.commitFile.restoreConfirm")
                : t("modal.commitFile.revertConfirm")}
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
