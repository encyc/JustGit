import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  FileText,
  Folder,
  FolderOpen,
  History,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import {
  buildFileTree,
  flattenTree,
  type TreeNode,
} from "../utils/fileTree";
import { isStaged, preSelectedFiles } from "../workspace/intent";
import { copyText } from "../utils/clipboard";
import {
  addIgnoreEntry,
  fetchCommitMessage,
  fetchRecentCommitMessages,
} from "../api/tauri";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import type { FileStatusEntry, OperationKind } from "../types/git";

export function wipStatusLetter(entry: {
  indexStatus: string;
  worktreeStatus: string;
  untracked?: boolean;
  unmerged?: boolean;
}): string {
  if (entry.unmerged) return "!";
  if (entry.worktreeStatus === "?" || entry.indexStatus === "?") return "U";
  const status =
    entry.worktreeStatus !== "." ? entry.worktreeStatus : entry.indexStatus;
  return status === "." ? "M" : status;
}

export function statusColor(letter: string): string {
  if (letter === "D") return "#f14c4c";
  if (letter === "A" || letter === "U") return "#73c991";
  if (letter === "R" || letter === "C") return "#4fc1ff";
  if (letter === "!") return "#f14c4c";
  return "#e2c08d";
}

type TreeRows = { node: TreeNode<FileStatusEntry>; depth: number }[];

export function ChangesSection({
  onOpenFileHistory,
}: {
  onOpenFileHistory?: (path: string) => void;
} = {}) {
  const {
    snapshot,
    repoPath,
    activeWorktreePath,
    selectedFile,
    selectFile,
    executeNow,
    refreshRepo,
  } = useJustGitStore();
  const { t } = useI18n();
  const files: FileStatusEntry[] = snapshot?.activeStatus.files ?? [];
  const branch = snapshot?.activeStatus.branch ?? "HEAD";
  const filesKey = files
    .map((f) => `${f.path}:${f.indexStatus}:${f.worktreeStatus}`)
    .join("|");

  const [open, setOpen] = useState(true);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [amend, setAmend] = useState(false);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [sign, setSign] = useState(false);
  /** What amend prefilled, so switching it off only clears untouched text. */
  const [amendPrefill, setAmendPrefill] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [stagedOpen, setStagedOpen] = useState(true);
  const [unstagedOpen, setUnstagedOpen] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState<{
    paths: string[];
    all: boolean;
  } | null>(null);
  /** Recent full commit messages, offered for reuse in the message box. */
  const [recentMessages, setRecentMessages] = useState<string[]>([]);
  const [reuseOpen, setReuseOpen] = useState(false);
  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  const headOid = snapshot?.activeStatus.headOid ?? null;
  const headCommit = useMemo(
    () =>
      headOid
        ? snapshot?.commits.find((c) => c.hash === headOid)
        : undefined,
    [headOid, snapshot?.commits]
  );

  useEffect(() => {
    setSelectedFiles(preSelectedFiles(files));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorktreePath, snapshot?.activeStatus.headOid, filesKey]);

  useEffect(() => {
    setAmend(false);
    setAmendPrefill(null);
    setAllowEmpty(false);
  }, [activeWorktreePath, headOid]);

  useEffect(() => {
    if (!repoPath) return;
    let cancelled = false;
    fetchRecentCommitMessages(repoPath, 10)
      .then((rows) => {
        if (!cancelled) setRecentMessages(rows);
      })
      .catch(() => {
        // reuse is a nicety; a failed read just empties the list
        if (!cancelled) setRecentMessages([]);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoPath, headOid]);

  useEffect(() => {
    if (files.length === 0) setMessage("");
  }, [files.length]);

  /** An app-side ignore entry: writes the file, then re-reads the status. */
  const handleIgnore = async (path: string, localOnly: boolean) => {
    if (!repoPath) return;
    try {
      await addIgnoreEntry(repoPath, path, localOnly);
      await refreshRepo([path]);
    } catch (e) {
      console.error("add_ignore_entry failed", e);
    }
  };

  const stagedFiles = useMemo(() => files.filter((f) => isStaged(f)), [files]);
  const unstagedFiles = useMemo(
    () => files.filter((f) => !isStaged(f)),
    [files]
  );
  // Bulk actions leave conflicted files alone: those are settled in the
  // conflict resolver, where each side is chosen on purpose.
  const bulkFiles = useMemo(() => files.filter((f) => !f.unmerged), [files]);
  // Untracked files count as unstaged here (their status is `?`), as does the
  // remaining worktree change of a partly staged file.
  const needsStage = useMemo(
    () => bulkFiles.filter((f) => f.worktreeStatus !== "."),
    [bulkFiles]
  );
  const needsUnstage = useMemo(
    () => bulkFiles.filter((f) => isStaged(f)),
    [bulkFiles]
  );
  const stagedRows = useMemo(
    () => flattenTree(buildFileTree(stagedFiles), collapsedDirs),
    [stagedFiles, collapsedDirs]
  );
  const unstagedRows = useMemo(
    () => flattenTree(buildFileTree(unstagedFiles), collapsedDirs),
    [unstagedFiles, collapsedDirs]
  );

  const canCommit =
    !!activeWorktreePath &&
    message.trim().length > 0 &&
    (selectedFiles.length > 0 ||
      (amend && !!headOid) ||
      (allowEmpty && selectedFiles.length === 0));

  const handleToggleAmend = async (next: boolean) => {
    setAmend(next);
    if (!next) {
      if (
        amendPrefill !== null &&
        (message === amendPrefill || message.trim() === "")
      ) {
        setMessage("");
      }
      setAmendPrefill(null);
      return;
    }
    if (message.trim() !== "" || !headOid) return;
    let full = "";
    if (repoPath) {
      try {
        full = (await fetchCommitMessage(repoPath, headOid)) || "";
      } catch {
        full = "";
      }
    }
    const text = full || headCommit?.message || "";
    // The fetch may resolve after the user started typing; keep their text,
    // and only remember the prefill when it was actually applied.
    setMessage((current) => (current.trim() !== "" ? current : text));
    setAmendPrefill((current) => (current !== null ? current : text));
  };

  const runFileOperation = async (kind: OperationKind) => {
    if (!activeWorktreePath) return;
    await executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind,
    });
  };

  const clearSelectedIfMatches = (path: string) => {
    if (selectedFile?.source === "wip" && selectedFile.path === path) {
      selectFile(null);
    }
  };

  const handleStageFile = async (path: string, staged: boolean) => {
    await runFileOperation(
      staged ? { type: "unstage", files: [path] } : { type: "stage", files: [path] }
    );
  };

  const handleStashFile = async (path: string) => {
    await runFileOperation({
      type: "stashPush",
      message: null,
      includeUntracked: true,
      files: [path],
    });
    clearSelectedIfMatches(path);
  };

  const handleDiscard = async (paths: string[]) => {
    setPendingDiscard(null);
    await runFileOperation({ type: "discard", files: paths });
    paths.forEach(clearSelectedIfMatches);
  };

  const toggleFile = (path: string) => {
    setSelectedFiles((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const buildOp = () => ({
    id: crypto.randomUUID(),
    worktreePath: activeWorktreePath ?? "",
    kind: {
      type: "commit" as const,
      files: [...selectedFiles],
      message: message.trim(),
      ...(amend ? { amend: true } : {}),
      ...(allowEmpty ? { allowEmpty: true } : {}),
      ...(sign ? { sign: true } : {}),
    },
  });

  const handleCommit = async () => {
    if (!canCommit || committing) return;
    setCommitting(true);
    try {
      await executeNow(buildOp());
      if (useJustGitStore.getState().execution?.state === "completed") {
        setMessage("");
        setAmend(false);
      }
    } finally {
      setCommitting(false);
    }
  };

  const renderGroupHeader = (
    label: string,
    count: number,
    groupOpen: boolean,
    onToggle: () => void
  ) => (
    <button
      onClick={onToggle}
      aria-expanded={groupOpen}
      className="w-full h-[22px] px-2 flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink cursor-pointer"
    >
      {groupOpen ? (
        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
      ) : (
        <ChevronRight className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
      )}
      <span className="truncate">{label}</span>
      <span className="text-[10px] font-normal text-ink-dim">{count}</span>
    </button>
  );

  const renderRows = (rows: TreeRows, group: string) =>
    rows.map(({ node, depth }) => {
      if (node.type === "dir") {
        const collapsed = collapsedDirs.has(node.path);
        return (
          <div
            key={`${group}-dir-${node.path}`}
            onClick={() => toggleDir(node.path)}
            style={{ paddingLeft: 8 + depth * 12 }}
            className="h-[22px] pr-2 flex items-center gap-1 text-[12px] text-ink-muted hover:bg-elevated cursor-pointer select-none"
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
      const file = node.file as FileStatusEntry;
      const letter = wipStatusLetter(file);
      const active =
        selectedFile?.source === "wip" && selectedFile.path === file.path;
      const checked = selectedFiles.includes(file.path);
      const staged = isStaged(file);
      return (
        <div
          key={`${group}-file-${node.path}`}
          data-testid="changes-file-row"
          onClick={() => selectFile({ source: "wip", path: file.path })}
          onContextMenu={(e) => {
            const items: ContextMenuItem[] = [
              {
                id: "view-diff",
                label: t("menu.file.viewDiff"),
                onSelect: () => selectFile({ source: "wip", path: file.path }),
              },
              {
                id: "toggle-select",
                label: checked ? t("menu.file.unselect") : t("menu.file.select"),
                onSelect: () => toggleFile(file.path),
              },
              {
                id: "stage-toggle",
                label: staged ? t("menu.file.unstage") : t("menu.file.stage"),
                disabled: !activeWorktreePath,
                onSelect: () => void handleStageFile(file.path, staged),
              },
              {
                id: "stash-file",
                label: t("menu.file.stash"),
                disabled: !activeWorktreePath,
                onSelect: () => void handleStashFile(file.path),
              },
              {
                id: "file-history",
                label: t("menu.file.history"),
                disabled: !activeWorktreePath,
                onSelect: () => onOpenFileHistory?.(file.path),
              },
              ...(file.untracked
                ? [
                    {
                      id: "ignore-file",
                      label: t("changes.ignore"),
                      disabled: !repoPath,
                      onSelect: () => void handleIgnore(file.path, false),
                    },
                    {
                      id: "ignore-file-local",
                      label: t("changes.ignoreLocal"),
                      disabled: !repoPath,
                      onSelect: () => void handleIgnore(file.path, true),
                    },
                  ]
                : []),
              {
                id: "copy-path",
                label: t("menu.copyFilePath"),
                onSelect: () => copyText(file.path),
              },
              {
                id: "discard-file",
                label: t("menu.file.discard"),
                danger: true,
                separatorBefore: true,
                disabled: !activeWorktreePath,
                onSelect: () =>
                  setPendingDiscard({ paths: [file.path], all: false }),
              },
            ];
            openContextMenu(e, items);
          }}
          style={{ paddingLeft: 8 + depth * 12 }}
          className={`group mx-1 h-[24px] pr-2 rounded-[6px] flex items-center gap-1.5 text-[12px] cursor-pointer select-none transition ${
            active
              ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]"
              : "text-ink hover:bg-elevated/70"
          }`}
        >
          <input
            type="checkbox"
            aria-label={t("inline.selectFileAria", {
              path: file.path,
            })}
            checked={checked}
            onChange={() => toggleFile(file.path)}
            onClick={(e) => e.stopPropagation()}
            className="w-3 h-3 accent-lane-0 shrink-0 cursor-pointer"
          />
          <FileText
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: statusColor(letter) }}
          />
          <span className="truncate flex-1">{node.name}</span>
          <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              title={staged ? t("menu.file.unstage") : t("menu.file.stage")}
              aria-label={
                staged ? t("menu.file.unstage") : t("menu.file.stage")
              }
              disabled={!activeWorktreePath}
              onClick={(e) => {
                e.stopPropagation();
                void handleStageFile(file.path, staged);
              }}
              className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink hover:bg-surface disabled:opacity-30 cursor-pointer"
            >
              {staged ? (
                <Minus className="w-3 h-3" />
              ) : (
                <Plus className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              title={t("menu.file.stash")}
              aria-label={t("menu.file.stash")}
              disabled={!activeWorktreePath}
              onClick={(e) => {
                e.stopPropagation();
                void handleStashFile(file.path);
              }}
              className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink hover:bg-surface disabled:opacity-30 cursor-pointer"
            >
              <Archive className="w-3 h-3" />
            </button>
            <button
              type="button"
              title={t("menu.file.discard")}
              aria-label={t("menu.file.discard")}
              disabled={!activeWorktreePath}
              onClick={(e) => {
                e.stopPropagation();
                setPendingDiscard({ paths: [file.path], all: false });
              }}
              className="p-0.5 rounded-[2px] text-ink-dim hover:text-danger hover:bg-surface disabled:opacity-30 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
          <span
            className="font-mono text-[11px] shrink-0"
            style={{ color: statusColor(letter) }}
            title={file.path}
          >
            {letter}
          </span>
        </div>
      );
    });

  const hasStagedGroup = stagedFiles.length > 0;

  const bulkBtn =
    "h-[26px] w-[26px] rounded-[6px] flex items-center justify-center bg-elevated/60 border border-subtle text-ink-muted hover:bg-elevated hover:border-strong disabled:opacity-30 disabled:hover:bg-elevated/60 disabled:cursor-not-allowed cursor-pointer transition";

  return (
    <section
      data-testid="changes-section"
      className="pb-1"
    >
      <div className="flex items-center px-1 pt-1">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={
            open
              ? t("sidebar.collapseSection", {
                  name: t("changes.title", { count: files.length }),
                })
              : t("sidebar.expandSection", {
                  name: t("changes.title", { count: files.length }),
                })
          }
          className="flex-1 min-w-0 h-[28px] px-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-ink-muted hover:text-ink cursor-pointer"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate normal-case">
            {t("changes.title", { count: files.length })}
          </span>
          {files.length > 0 && (
            <span className="ml-auto text-[10px] font-normal text-ink-dim normal-case">
              {t("changes.selected", {
                selected: selectedFiles.length,
                total: files.length,
              })}
            </span>
          )}
        </button>
        {open && files.length > 0 && (
          <div className="flex items-center gap-1 pr-1.5 shrink-0">
            <button
              type="button"
              title={t("changes.stageAllTitle", { count: needsStage.length })}
              aria-label={t("changes.stageAll")}
              disabled={!activeWorktreePath || needsStage.length === 0}
              onClick={() =>
                void runFileOperation({
                  type: "stage",
                  files: needsStage.map((f) => f.path),
                })
              }
              className={`${bulkBtn} hover:text-ink`}
            >
              <ChevronsUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              title={t("changes.unstageAllTitle", { count: needsUnstage.length })}
              aria-label={t("changes.unstageAll")}
              disabled={!activeWorktreePath || needsUnstage.length === 0}
              onClick={() =>
                void runFileOperation({
                  type: "unstage",
                  files: needsUnstage.map((f) => f.path),
                })
              }
              className={`${bulkBtn} hover:text-ink`}
            >
              <ChevronsDown className="w-4 h-4" />
            </button>
            <button
              type="button"
              title={t("changes.discardAllTitle", { count: bulkFiles.length })}
              aria-label={t("changes.discardAll")}
              disabled={!activeWorktreePath || bulkFiles.length === 0}
              onClick={() =>
                setPendingDiscard({
                  paths: bulkFiles.map((f) => f.path),
                  all: true,
                })
              }
              className={`${bulkBtn} hover:text-danger`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="pb-1">
          {files.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-ink-dim">
              {t("changes.clean")}
            </div>
          ) : (
            <>
              <div className="px-2 pb-1.5 space-y-1.5">
                <div className="relative">
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleCommit();
                      }
                    }}
                    rows={2}
                    placeholder={t("changes.messagePlaceholder", { branch })}
                    data-testid="commit-message"
                    className="w-full min-h-[44px] bg-canvas border border-subtle focus:border-accent/80 rounded-[7px] px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim outline-none resize-y transition"
                  />
                  <button
                    type="button"
                    title={t("commit.reuseTitle")}
                    aria-label={t("commit.reuseTitle")}
                    data-testid="commit-reuse"
                    disabled={recentMessages.length === 0}
                    onClick={() => setReuseOpen((v) => !v)}
                    className="absolute right-1.5 top-1.5 p-1 rounded-[5px] text-ink-dim hover:text-ink hover:bg-elevated disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                  </button>
                  {reuseOpen && recentMessages.length > 0 && (
                    <div
                      data-testid="commit-reuse-list"
                      className="absolute left-0 right-0 top-full mt-1 z-20 max-h-[180px] overflow-y-auto bg-surface border border-subtle rounded-[7px] shadow-lg divide-y divide-subtle/60"
                    >
                      {recentMessages.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setMessage(m);
                            setReuseOpen(false);
                          }}
                          title={m}
                          className="w-full px-2.5 py-1.5 text-left text-[11px] text-ink hover:bg-elevated cursor-pointer whitespace-pre-wrap break-all line-clamp-2"
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-muted select-none cursor-pointer">
                  <input
                    type="checkbox"
                    checked={amend}
                    disabled={!headOid}
                    onChange={(e) => handleToggleAmend(e.target.checked)}
                    className="accent-accent rounded-[2px] cursor-pointer disabled:opacity-40"
                  />
                  <span className={!headOid ? "opacity-40" : ""}>
                    {t("changes.amend")}
                  </span>
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-muted select-none cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowEmpty}
                    disabled={selectedFiles.length > 0}
                    onChange={(e) => setAllowEmpty(e.target.checked)}
                    data-testid="commit-allow-empty"
                    className="accent-accent rounded-[2px] cursor-pointer disabled:opacity-40"
                  />
                  <span
                    className={
                      selectedFiles.length > 0 ? "opacity-40" : ""
                    }
                  >
                    {t("commit.allowEmpty")}
                  </span>
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-muted select-none cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sign}
                    onChange={(e) => setSign(e.target.checked)}
                    data-testid="commit-sign"
                    className="accent-accent rounded-[2px] cursor-pointer"
                  />
                  <span>{t("commit.sign")}</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => void handleCommit()}
                    disabled={!canCommit || committing}
                    aria-busy={committing}
                    className="linear-btn-primary flex-1 h-[34px] rounded-[7px] disabled:opacity-40 disabled:cursor-not-allowed text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    {committing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span className="truncate">
                      {amend
                        ? t("changes.amendCommit", { branch })
                        : t("changes.commit", { branch })}
                    </span>
                  </button>
                </div>
              </div>

              <div className="border-t border-subtle/60">
                {hasStagedGroup && (
                  <>
                    {renderGroupHeader(
                      t("changes.stagedTitle", { count: stagedFiles.length }),
                      stagedFiles.length,
                      stagedOpen,
                      () => setStagedOpen((v) => !v)
                    )}
                    {stagedOpen && renderRows(stagedRows, "staged")}
                    {unstagedFiles.length > 0 &&
                      renderGroupHeader(
                        t("changes.unstagedTitle", {
                          count: unstagedFiles.length,
                        }),
                        unstagedFiles.length,
                        unstagedOpen,
                        () => setUnstagedOpen((v) => !v)
                      )}
                    {unstagedFiles.length > 0 &&
                      unstagedOpen &&
                      renderRows(unstagedRows, "unstaged")}
                  </>
                )}
                {!hasStagedGroup && renderRows(unstagedRows, "unstaged")}
              </div>
            </>
          )}
        </div>
      )}
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />

      {pendingDiscard && (
        <div
          data-testid="discard-confirm"
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {pendingDiscard.all
                ? t("changes.discardAllConfirmTitle")
                : t("changes.discardTitle")}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed break-all">
              {pendingDiscard.all
                ? t("changes.discardAllBody", {
                    count: pendingDiscard.paths.length,
                  })
                : t("changes.discardBody", { path: pendingDiscard.paths[0] })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setPendingDiscard(null)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => void handleDiscard(pendingDiscard.paths)}
                className="px-3 h-7 rounded-[2px] text-xs bg-danger hover:brightness-110 text-white font-medium cursor-pointer"
              >
                {t("changes.discardConfirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
