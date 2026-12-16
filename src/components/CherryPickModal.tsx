import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Loader2,
  Search,
} from "lucide-react";
import {
  analyzeCherryPick,
  fetchCommitFiles,
  findCherryPickEquivalents,
  simulatePlan,
} from "../api/tauri";
import { ModalFooter, ModalShell } from "./GuidedModals";
import { useI18n } from "../i18n/useI18n";
import { useJustGitStore } from "../store/useJustGitStore";
import { copyText } from "../utils/clipboard";
import type {
  CherryPickAnalysis,
  CherryPickCommitInfo,
  CherryPickSource,
  CommitFileEntry,
  GitOperation,
  SimulationResult,
} from "../types/git";

const GRAPH_SOURCE = "__graph__";

interface CherryPickModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Commits picked in the graph, newest first. */
  initialCommits?: string[] | null;
  /** Source branch the entry was opened from (branch context menu). */
  initialSourceBranch?: string | null;
  /** Target branch override; defaults to the currently checked out branch. */
  initialTargetBranch?: string | null;
}

const STATUS_BADGE: Record<string, string> = {
  ready: "bg-lane-2/15 text-lane-2 border-lane-2/30",
  warning: "bg-wip/15 text-wip border-wip/30",
  conflictPredicted: "bg-orange-500/15 text-orange-300 border-orange-400/30",
  blockedByPrevious: "bg-elevated text-ink-muted border-subtle",
  invalid: "bg-danger/15 text-danger border-danger/30",
};

function CommitDetails({
  commit,
  repoPath,
  equivalent,
  alreadyIncluded,
}: {
  commit: CherryPickCommitInfo;
  repoPath: string;
  equivalent: boolean;
  alreadyIncluded: boolean;
}) {
  const { t } = useI18n();
  const [files, setFiles] = useState<CommitFileEntry[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchCommitFiles(repoPath, commit.hash)
      .then((list) => {
        if (!cancelled) setFiles(list ?? []);
      })
      .catch(() => {
        if (!cancelled) setFiles([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, commit.hash]);

  return (
    <div
      data-testid="cherry-pick-details"
      className="mt-1 ml-5 p-2 rounded-md border border-subtle bg-canvas/70 space-y-2 text-[11px]"
    >
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-muted">
        <span className="font-mono">{commit.hash}</span>
        <span>{t("modal.cherryPick.details.author", { author: commit.author })}</span>
        <span>
          {t("modal.cherryPick.details.date", {
            date: commit.date.slice(0, 16).replace("T", " "),
          })}
        </span>
        <button
          onClick={() => void copyText(commit.hash)}
          className="underline hover:text-ink cursor-pointer"
        >
          {t("menu.copyCommitHash")}
        </button>
      </div>

      {alreadyIncluded && (
        <p className="text-wip leading-relaxed">
          {t("modal.cherryPick.includedHint")}
        </p>
      )}
      {equivalent && !alreadyIncluded && (
        <p className="text-wip leading-relaxed">
          {t("modal.cherryPick.equivalentHint")}
        </p>
      )}

      {commit.parents.length > 0 && (
        <div className="space-y-1">
          <div className="text-ink-dim">
            {t("modal.cherryPick.details.parents")}
          </div>
          {commit.parents.map((parent, index) => (
            <div
              key={`${parent.hash}-${index}`}
              className="flex items-center gap-2 min-w-0"
            >
              <span className="shrink-0 text-ink-dim">
                {t("modal.cherryPick.details.parent", { n: index + 1 })}
              </span>
              {parent.name && (
                <span className="shrink-0 px-1 rounded-[2px] border border-subtle font-mono text-[10px] text-lane-0">
                  {parent.name}
                </span>
              )}
              <span className="truncate text-ink-muted">{parent.subject}</span>
              <span className="ml-auto shrink-0 font-mono text-ink-dim">
                {parent.shortHash || parent.hash.slice(0, 7)}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-1">
        <div className="text-ink-dim">
          {t("inline.filesHeader", { count: files.length })}
        </div>
        {loading ? (
          <div className="text-ink-dim">{t("inline.loadingCommit")}</div>
        ) : files.length === 0 ? (
          <div className="text-ink-dim">{t("inline.noCommitFiles")}</div>
        ) : (
          <div className="max-h-[140px] overflow-y-auto space-y-0.5">
            {files.map((file) => (
              <div key={file.path} className="flex items-center gap-2 font-mono">
                <span className="truncate">{file.path}</span>
                <span className="ml-auto shrink-0 text-ink-dim">
                  {file.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CherryPickModal({
  isOpen,
  onClose,
  initialCommits,
  initialSourceBranch,
  initialTargetBranch,
}: CherryPickModalProps) {
  const {
    repoPath,
    snapshot,
    activeWorktreePath,
    addOperation,
    prependOperations,
    executeNow,
  } = useJustGitStore();
  const { t, pick, errorText } = useI18n();

  const branches = snapshot?.branches ?? [];
  const remoteBranches = snapshot?.remoteBranches ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;
  const graphCommits = useMemo(
    () => (initialCommits ?? []).filter((h) => h.length > 0),
    [initialCommits]
  );

  const defaultTarget =
    branches.find((b) => b.name === currentBranch)?.name ??
    branches.find((b) => b.name === "main")?.name ??
    branches[0]?.name ??
    "";
  const resolvedTarget =
    initialTargetBranch && branches.some((b) => b.name === initialTargetBranch)
      ? initialTargetBranch
      : defaultTarget;
  const defaultSource =
    graphCommits.length > 0
      ? GRAPH_SOURCE
      : initialSourceBranch && initialSourceBranch !== resolvedTarget
        ? initialSourceBranch
        : branches.find((b) => b.name !== resolvedTarget)?.name ??
          remoteBranches.find((b) => b.name !== resolvedTarget)?.name ??
          branches[0]?.name ??
          "";

  const [source, setSource] = useState(defaultSource);
  const [targetBranch, setTargetBranch] = useState(resolvedTarget);
  const [query, setQuery] = useState("");
  const [analysis, setAnalysis] = useState<CherryPickAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [equivalent, setEquivalent] = useState<Set<string>>(new Set());
  const [mainlineParent, setMainlineParent] = useState<number | null>(null);
  const [noCommit, setNoCommit] = useState(false);
  const [keepEmpty, setKeepEmpty] = useState(false);
  const [editMessage, setEditMessage] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [preview, setPreview] = useState<SimulationResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const anchorRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSource(defaultSource);
    setTargetBranch(resolvedTarget);
    setQuery("");
    setSelected(new Set());
    setExpanded(null);
    setEquivalent(new Set());
    setMainlineParent(null);
    setNoCommit(false);
    setKeepEmpty(false);
    setEditMessage(false);
    setMessageText("");
    anchorRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, resolvedTarget, defaultSource, graphCommits.length]);

  const sourceSpec: CherryPickSource | null = useMemo(() => {
    if (!source) return null;
    if (source === GRAPH_SOURCE) {
      return graphCommits.length > 0
        ? { mode: "commits", hashes: graphCommits }
        : null;
    }
    return { mode: "branch", reference: source };
  }, [source, graphCommits]);

  const sourceKey = sourceSpec ? JSON.stringify(sourceSpec) : "";

  useEffect(() => {
    if (!isOpen || !repoPath || !sourceSpec || !targetBranch) {
      setAnalysis(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setExpanded(null);
    setEquivalent(new Set());
    setMainlineParent(null);
    setSelected(
      sourceSpec.mode === "commits" ? new Set(sourceSpec.hashes) : new Set()
    );
    anchorRef.current = null;
    void analyzeCherryPick(repoPath, sourceSpec, targetBranch)
      .then((result) => {
        if (cancelled) return;
        setAnalysis(result ?? { commits: [], applyOrder: [] });
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setAnalysis(null);
        setLoadError(errorText(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath, sourceKey, targetBranch]);

  // Patch-id equivalence is a slower pass: show the list first, then mark
  // the commits whose change already appears in the target.
  useEffect(() => {
    if (!isOpen || !repoPath || !analysis || !targetBranch) return;
    const candidates = analysis.commits
      .filter((c) => c.inclusion !== "alreadyIncluded")
      .map((c) => c.hash);
    if (candidates.length === 0) return;
    let cancelled = false;
    void findCherryPickEquivalents(repoPath, targetBranch, candidates)
      .then((hashes) => {
        if (!cancelled) setEquivalent(new Set(hashes ?? []));
      })
      .catch(() => {
        // equivalence is a hint; failing to compute it must not block picking
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, repoPath, analysis, targetBranch]);

  const commits = analysis?.commits ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commits;
    return commits.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.hash.toLowerCase().includes(q) ||
        c.shortHash.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q)
    );
  }, [commits, query]);

  const selectedOrdered = useMemo(() => {
    if (!analysis) return [];
    const known = analysis.applyOrder.filter((h) => selected.has(h));
    const extra = [...selected].filter((h) => !known.includes(h));
    return [...known, ...extra];
  }, [analysis, selected]);

  const selectedCommits = useMemo(
    () => commits.filter((c) => selected.has(c.hash)),
    [commits, selected]
  );
  const mergeCommits = selectedCommits.filter((c) => c.parents.length > 1);
  const mainlineSource = mergeCommits[0] ?? null;

  const gaps = useMemo(() => {
    if (commits.length === 0 || selected.size < 2) return 0;
    const indexes = commits
      .map((c, i) => (selected.has(c.hash) ? i : -1))
      .filter((i) => i >= 0);
    if (indexes.length < 2) return 0;
    const span = Math.max(...indexes) - Math.min(...indexes) + 1;
    return Math.max(0, span - indexes.length);
  }, [commits, selected]);

  const editEnabled = selected.size === 1 && !noCommit;
  const effectiveEdit = editMessage && editEnabled;
  const messageMissing = effectiveEdit && messageText.trim().length === 0;
  const singleHash =
    selected.size === 1 ? ([...selected][0] ?? null) : null;
  const singleSubject = singleHash
    ? (commits.find((c) => c.hash === singleHash)?.subject ?? "")
    : "";

  useEffect(() => {
    if (!editEnabled && editMessage) setEditMessage(false);
  }, [editEnabled, editMessage]);

  // Picking a different single commit starts its message from that commit's
  // own subject again; typing in the field leaves `singleHash` unchanged.
  useEffect(() => {
    if (singleHash) setMessageText(singleSubject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [singleHash]);

  useEffect(() => {
    if (mergeCommits.length === 0) setMainlineParent(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mergeCommits.length]);

  const targetInfo = branches.find((b) => b.name === targetBranch);
  const targetNotCheckedOut = !!targetInfo && !targetInfo.checkedOutIn;

  const buildOp = (): GitOperation | null => {
    if (!activeWorktreePath || !targetBranch) return null;
    if (!sourceSpec || selectedOrdered.length === 0) return null;
    return {
      id: crypto.randomUUID(),
      worktreePath: targetInfo?.checkedOutIn ?? activeWorktreePath,
      kind: {
        type: "cherryPick",
        commits: selectedOrdered,
        targetBranch,
        mainlineParent: mainlineSource ? mainlineParent : null,
        noCommit,
        message: effectiveEdit ? messageText.trim() : null,
        keepEmpty: !noCommit && keepEmpty,
      },
    };
  };

  const localReady =
    !!buildOp() &&
    !messageMissing &&
    (mergeCommits.length === 0 || mainlineParent !== null);

  const simKey = useMemo(() => {
    if (!localReady) return null;
    return JSON.stringify({
      selectedOrdered,
      targetBranch,
      mainlineParent: mainlineSource ? mainlineParent : null,
      noCommit,
      message: effectiveEdit ? messageText.trim() : null,
      keepEmpty: !noCommit && keepEmpty,
      worktree: targetInfo?.checkedOutIn ?? activeWorktreePath,
    });
  }, [
    localReady,
    selectedOrdered,
    targetBranch,
    mainlineSource,
    mainlineParent,
    noCommit,
    effectiveEdit,
    messageText,
    keepEmpty,
    targetInfo?.checkedOutIn,
    activeWorktreePath,
  ]);

  useEffect(() => {
    if (!isOpen || !repoPath || !simKey) {
      setPreview(null);
      setPreviewError(null);
      setPreviewing(false);
      return;
    }
    let cancelled = false;
    setPreviewing(true);
    const timer = setTimeout(() => {
      const op = buildOp();
      if (!op) {
        setPreviewing(false);
        return;
      }
      void simulatePlan(repoPath, [op])
        .then((result) => {
          if (cancelled) return;
          setPreview(result);
          setPreviewError(null);
          setPreviewing(false);
        })
        .catch((e) => {
          if (cancelled) return;
          setPreview(null);
          setPreviewError(errorText(e));
          setPreviewing(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath, simKey]);

  if (!isOpen) return null;

  const toggleCommit = (hash: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(hash);
      else next.delete(hash);
      return next;
    });
  };

  const handleCheckbox = (
    hash: string,
    checked: boolean,
    index: number,
    shift: boolean
  ) => {
    if (shift && anchorRef.current) {
      const anchorIndex = filtered.findIndex((c) => c.hash === anchorRef.current);
      if (anchorIndex >= 0) {
        const [from, to] =
          anchorIndex <= index ? [anchorIndex, index] : [index, anchorIndex];
        setSelected((prev) => {
          const next = new Set(prev);
          for (let i = from; i <= to; i++) {
            if (checked) next.add(filtered[i].hash);
            else next.delete(filtered[i].hash);
          }
          return next;
        });
        return;
      }
    }
    anchorRef.current = hash;
    toggleCommit(hash, checked);
  };

  const selectAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const commit of filtered) {
        if (commit.inclusion !== "alreadyIncluded") next.add(commit.hash);
      }
      return next;
    });
  };

  const step = preview?.steps[0] ?? null;
  const canRun =
    localReady && !!preview && preview.canApply && step?.status !== "invalid";

  const handleQueue = () => {
    const op = buildOp();
    if (!op) return;
    addOperation(op);
    onClose();
  };

  const handleApplyNow = async () => {
    const op = buildOp();
    if (!op) return;
    await executeNow(op);
    onClose();
  };

  const handlePrependSwitch = () => {
    if (!activeWorktreePath || !targetBranch) return;
    const cp = buildOp();
    const ops: GitOperation[] = [
      {
        id: crypto.randomUUID(),
        worktreePath: activeWorktreePath,
        kind: { type: "branchSwitch", branch: targetBranch },
      },
    ];
    if (cp) ops.push({ ...cp, worktreePath: activeWorktreePath });
    prependOperations(ops);
    onClose();
  };

  const sourceOptions = (
    <>
      {graphCommits.length > 0 && (
        <option value={GRAPH_SOURCE}>
          {t("modal.cherryPick.graphSelection", { count: graphCommits.length })}
        </option>
      )}
      <optgroup label={t("modal.cherryPick.localGroup")}>
        {branches.map((b) => (
          <option key={`local-${b.name}`} value={b.name}>
            {b.name}
          </option>
        ))}
      </optgroup>
      {remoteBranches.length > 0 && (
        <optgroup label={t("modal.cherryPick.remoteGroup")}>
          {remoteBranches.map((b) => (
            <option key={`remote-${b.name}`} value={b.name}>
              {b.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );

  return (
    <ModalShell
      title={t("modal.cherryPick.title")}
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      <div data-testid="cherry-pick-modal" className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1 min-w-0">
            <span className="text-[11px] text-ink-muted">
              {t("modal.cherryPick.source")}
            </span>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label={t("modal.cherryPick.source")}
              className="w-full bg-canvas border border-subtle rounded-md px-2 py-1.5 text-ink outline-none focus:border-lane-0"
            >
              {source && source !== GRAPH_SOURCE && !branches.some((b) => b.name === source) && !remoteBranches.some((b) => b.name === source) && (
                <option value={source}>{source}</option>
              )}
              {sourceOptions}
            </select>
          </label>
          <label className="space-y-1 min-w-0">
            <span className="text-[11px] text-ink-muted">
              {t("modal.cherryPick.target")}
            </span>
            <select
              value={targetBranch}
              onChange={(e) => setTargetBranch(e.target.value)}
              aria-label={t("modal.cherryPick.target")}
              className="w-full bg-canvas border border-subtle rounded-md px-2 py-1.5 text-ink outline-none focus:border-lane-0"
            >
              {branches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {targetNotCheckedOut && (
          <div className="p-2.5 rounded-md bg-wip/10 border border-wip/40 text-xs text-wip flex items-center justify-between gap-2">
            <span className="leading-relaxed">
              {t("modal.cherryPick.targetNotCheckedOut", {
                branch: targetBranch,
              })}
            </span>
            <button
              onClick={handlePrependSwitch}
              disabled={!localReady}
              className="px-2 py-1 rounded-md bg-wip/20 hover:bg-wip/30 disabled:opacity-40 border border-wip/40 text-wip shrink-0 cursor-pointer"
            >
              {t("modal.cherryPick.prependSwitch")}
            </button>
          </div>
        )}

        <div className="border border-subtle rounded-lg overflow-hidden">
          <div className="p-2 border-b border-subtle bg-canvas/60 flex items-center gap-2">
            <div className="flex-1 flex items-center gap-1 h-[26px] px-2 rounded-[2px] bg-canvas border border-subtle focus-within:border-lane-0 min-w-0">
              <Search className="w-3.5 h-3.5 text-ink-dim shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("modal.cherryPick.searchPlaceholder")}
                aria-label={t("modal.cherryPick.searchAria")}
                className="flex-1 min-w-0 bg-transparent text-[11px] text-ink placeholder:text-ink-dim outline-none"
              />
            </div>
            <button
              onClick={selectAllVisible}
              disabled={filtered.length === 0}
              className="px-2 h-[24px] rounded-md text-[11px] bg-elevated hover:bg-subtle disabled:opacity-40 text-ink border border-subtle cursor-pointer shrink-0"
            >
              {t("modal.cherryPick.selectAll")}
            </button>
            <button
              onClick={() => setSelected(new Set())}
              disabled={selected.size === 0}
              className="px-2 h-[24px] rounded-md text-[11px] bg-elevated hover:bg-subtle disabled:opacity-40 text-ink border border-subtle cursor-pointer shrink-0"
            >
              {t("modal.cherryPick.clearSelection")}
            </button>
          </div>

          <div className="max-h-[280px] overflow-y-auto divide-y divide-subtle/60">
            {loading ? (
              <div className="p-4 text-xs text-ink-dim flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{t("modal.cherryPick.loading")}</span>
              </div>
            ) : loadError ? (
              <div className="p-4 text-xs text-danger">
                {t("modal.cherryPick.loadError", { detail: loadError })}
              </div>
            ) : commits.length === 0 ? (
              <div className="p-4 text-xs text-ink-dim">
                {t("modal.cherryPick.empty")}
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-4 text-xs text-ink-dim">
                {t("modal.cherryPick.noMatch")}
              </div>
            ) : (
              filtered.map((commit, index) => {
                const checked = selected.has(commit.hash);
                const isExpanded = expanded === commit.hash;
                const isMerge = commit.parents.length > 1;
                const isIncluded = commit.inclusion === "alreadyIncluded";
                const isEquivalent = equivalent.has(commit.hash);
                return (
                  <div
                    key={commit.hash}
                    data-testid="cherry-pick-row"
                    className={`px-2 py-1.5 text-xs ${
                      checked ? "bg-lane-0/[0.07]" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          handleCheckbox(
                            commit.hash,
                            e.target.checked,
                            index,
                            (e.nativeEvent as MouseEvent).shiftKey === true
                          )
                        }
                        aria-label={t("modal.cherryPick.selectAria", {
                          subject: commit.subject,
                        })}
                        data-testid="cherry-pick-checkbox"
                        className="accent-lane-0 shrink-0 cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setExpanded(isExpanded ? null : commit.hash)
                        }
                        aria-label={t("modal.cherryPick.expandAria", {
                          subject: commit.subject,
                        })}
                        aria-expanded={isExpanded}
                        className="p-0.5 rounded text-ink-dim hover:text-ink hover:bg-elevated shrink-0 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpanded(isExpanded ? null : commit.hash)
                        }
                        className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                      >
                        <span
                          className={`truncate ${
                            isIncluded ? "text-ink-muted" : "text-ink"
                          }`}
                        >
                          {commit.subject}
                        </span>
                        {isMerge && (
                          <span className="shrink-0 px-1 rounded-[2px] text-[10px] border border-lane-1/50 text-lane-1 flex items-center gap-0.5">
                            <GitMerge className="w-2.5 h-2.5" />
                            {t("modal.cherryPick.badge.merge")}
                          </span>
                        )}
                        {isIncluded && (
                          <span className="shrink-0 px-1 rounded-[2px] text-[10px] border border-subtle text-ink-muted">
                            {t("modal.cherryPick.badge.included")}
                          </span>
                        )}
                        {isEquivalent && !isIncluded && (
                          <span className="shrink-0 px-1 rounded-[2px] text-[10px] border border-wip/50 text-wip">
                            {t("modal.cherryPick.badge.equivalent")}
                          </span>
                        )}
                      </button>
                      <span className="shrink-0 font-mono text-[10px] text-ink-dim">
                        {commit.shortHash}
                      </span>
                      <span className="shrink-0 w-[76px] truncate text-[10px] text-ink-dim">
                        {commit.date.slice(0, 10)}
                      </span>
                    </div>
                    {isExpanded && (
                      <CommitDetails
                        commit={commit}
                        repoPath={repoPath ?? ""}
                        equivalent={isEquivalent}
                        alreadyIncluded={isIncluded}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {selected.size > 0 && (
          <div
            data-testid="cherry-pick-order"
            className="p-2.5 rounded-md border border-subtle bg-canvas/60 space-y-1 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-muted">
                {t("modal.cherryPick.selectedCount", { count: selected.size })}
              </span>
            </div>
            <div className="text-ink-muted">
              {t("modal.cherryPick.orderTitle")}
            </div>
            <div className="flex flex-wrap gap-1">
              {selectedOrdered.map((hash, index) => {
                const info = commits.find((c) => c.hash === hash);
                return (
                  <span
                    key={hash}
                    className="px-1.5 py-0.5 rounded-[2px] border border-subtle bg-surface font-mono text-[10px] text-ink"
                    title={info?.subject}
                  >
                    {index + 1}. {hash.slice(0, 7)}
                  </span>
                );
              })}
            </div>
            {gaps > 0 && (
              <div className="text-wip flex items-start gap-1 leading-relaxed">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{t("modal.cherryPick.orderWithGaps", { count: gaps })}</span>
              </div>
            )}
          </div>
        )}

        {mergeCommits.length > 0 && mainlineSource && (
          <div
            data-testid="cherry-pick-mainline"
            className="p-2.5 rounded-md border border-lane-1/40 bg-lane-1/5 space-y-2 text-xs"
          >
            <div className="font-medium text-ink">
              {t("modal.cherryPick.mainline.title")}
            </div>
            <p className="text-[11px] text-ink-muted leading-relaxed">
              {t("modal.cherryPick.mainline.desc")}
              {mergeCommits.length > 1 && (
                <> {t("modal.cherryPick.mainline.multiHint")}</>
              )}
            </p>
            <div className="space-y-1">
              {mainlineSource.parents.map((parent, index) => {
                const n = index + 1;
                return (
                  <label
                    key={`${parent.hash}-${n}`}
                    className="flex items-center gap-2 p-1.5 rounded-md border border-subtle bg-canvas/60 cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="cherry-pick-mainline"
                      checked={mainlineParent === n}
                      onChange={() => setMainlineParent(n)}
                      className="accent-lane-0 shrink-0"
                    />
                    <span className="shrink-0 text-ink">
                      {t("modal.cherryPick.mainline.parent", { n })}
                    </span>
                    {parent.name && (
                      <span className="shrink-0 px-1 rounded-[2px] border border-subtle font-mono text-[10px] text-lane-0">
                        {parent.name}
                      </span>
                    )}
                    <span className="truncate text-ink-muted">
                      {parent.subject}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-dim">
                      {parent.shortHash || parent.hash.slice(0, 7)}
                    </span>
                  </label>
                );
              })}
            </div>
            {mainlineParent === null && (
              <div className="text-wip text-[11px]">
                {t("modal.cherryPick.mainline.required")}
              </div>
            )}
          </div>
        )}

        <div className="p-2.5 rounded-md border border-subtle space-y-2 text-xs">
          <div className="text-[11px] font-medium text-ink-muted uppercase tracking-[0.04em]">
            {t("modal.cherryPick.options.title")}
          </div>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={noCommit}
              onChange={(e) => setNoCommit(e.target.checked)}
              className="accent-lane-0 mt-0.5 shrink-0"
            />
            <span className="space-y-1">
              <span className="block text-ink">
                {t("modal.cherryPick.options.noCommit")}
              </span>
              <span className="block text-[11px] text-ink-muted leading-relaxed">
                {t("modal.cherryPick.options.noCommitHint")}
              </span>
            </span>
          </label>

          <div className="space-y-1">
            <div className="text-ink-muted text-[11px]">
              {t("modal.cherryPick.options.emptyPolicy")}
            </div>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="cherry-pick-empty"
                  checked={!keepEmpty}
                  disabled={noCommit}
                  onChange={() => setKeepEmpty(false)}
                  className="accent-lane-0"
                />
                <span className={noCommit ? "text-ink-dim" : "text-ink"}>
                  {t("modal.cherryPick.options.emptySkip")}
                </span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="cherry-pick-empty"
                  checked={keepEmpty}
                  disabled={noCommit}
                  onChange={() => setKeepEmpty(true)}
                  className="accent-lane-0"
                />
                <span className={noCommit ? "text-ink-dim" : "text-ink"}>
                  {t("modal.cherryPick.options.emptyKeep")}
                </span>
              </label>
            </div>
            {noCommit && (
              <div className="text-[11px] text-ink-dim">
                {t("modal.cherryPick.options.noCommitEmptyHint")}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={effectiveEdit}
                disabled={!editEnabled}
                onChange={(e) => {
                  setEditMessage(e.target.checked);
                  if (e.target.checked) {
                    setMessageText(singleSubject);
                  }
                }}
                className="accent-lane-0 shrink-0 disabled:opacity-40"
              />
              <span className={editEnabled ? "text-ink" : "text-ink-dim"}>
                {t("modal.cherryPick.options.editMessage")}
              </span>
            </label>
            {!editEnabled && (
              <div className="text-[11px] text-ink-dim">
                {t("modal.cherryPick.options.editMessageHint")}
              </div>
            )}
            {effectiveEdit && (
              <input
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder={t("modal.cherryPick.options.messagePlaceholder")}
                aria-label={t("modal.cherryPick.options.editMessage")}
                className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none focus:border-lane-0"
              />
            )}
            {messageMissing && (
              <div className="text-[11px] text-danger">
                {t("modal.cherryPick.options.messageRequired")}
              </div>
            )}
          </div>
        </div>

        <div
          data-testid="cherry-pick-preview"
          className="p-2.5 rounded-md border border-subtle bg-canvas/60 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink-muted uppercase tracking-[0.04em]">
              {t("modal.cherryPick.preview.title")}
            </span>
            {step && (
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${
                  STATUS_BADGE[step.status] ?? STATUS_BADGE.blockedByPrevious
                }`}
              >
                {t(`plan.badge.${step.status}`)}
              </span>
            )}
          </div>
          {!localReady ? (
            <div className="text-[11px] text-ink-dim">
              {t("modal.cherryPick.preview.pending")}
            </div>
          ) : previewing && !step ? (
            <div className="text-[11px] text-ink-dim flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{t("modal.cherryPick.preview.simulating")}</span>
            </div>
          ) : previewError ? (
            <div className="text-[11px] text-danger">
              {t("modal.cherryPick.preview.failed", { detail: previewError })}
            </div>
          ) : step ? (
            <>
              <p className="text-[11px] text-ink-muted leading-relaxed">
                {pick(step.message)}
              </p>
              {(step.warnings ?? []).length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-ink-dim">
                    {t("modal.cherryPick.preview.warnings")}
                  </div>
                  {step.warnings!.map((warning, i) => (
                    <div
                      key={`${warning.code}-${i}`}
                      className="text-[11px] text-wip leading-relaxed"
                    >
                      {pick(warning)}
                    </div>
                  ))}
                </div>
              )}
              {step.predictedConflicts.length > 0 && (
                <div className="text-[11px] text-orange-300 font-mono break-all">
                  {t("modal.cherryPick.preview.conflicts", {
                    files: step.predictedConflicts.join(", "),
                  })}
                </div>
              )}
              {step.explanation.commands.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-ink-dim">
                    {t("modal.cherryPick.preview.commands")}
                  </div>
                  {step.explanation.commands.map((command, i) => (
                    <div key={`${command.program}-${i}`} className="space-y-0.5">
                      <div className="font-mono text-[11px] text-preview break-all">
                        {command.display}
                      </div>
                      {command.flags.length > 0 && (
                        <ul className="text-[10px] text-ink-dim space-y-0.5 pl-2">
                          {command.flags.map((f) => (
                            <li key={f.flag}>
                              <span className="font-mono text-ink-muted">
                                {f.flag}
                              </span>{" "}
                              — {pick(f.meaning)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>

        <ModalFooter
          onCancel={onClose}
          onQueue={handleQueue}
          onApply={() => void handleApplyNow()}
          disabled={!canRun}
          applyDisabled={!canRun}
        />
      </div>
    </ModalShell>
  );
}
