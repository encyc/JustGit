import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Download,
  Eye,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { fetchStashDiff } from "../api/tauri";
import { copyText } from "../utils/clipboard";
import { parseUnifiedDiff } from "../utils/diff";
import { DiffContent } from "./DiffContent";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import type { OperationKind, PullMode, StashEntry } from "../types/git";

export function RemoteStashPanel({
  onOpenBranchCreate,
  onOpenStashBranch,
  onOpenRemoteManage,
}: {
  onOpenBranchCreate?: (startPoint?: string) => void;
  onOpenStashBranch?: (index: number) => void;
  onOpenRemoteManage?: () => void;
} = {}) {
  const { snapshot, repoPath, activeWorktreePath, executeNow, settings } =
    useJustGitStore();
  const { t } = useI18n();
  const remotes = snapshot?.remotes ?? [];
  const remoteBranches = snapshot?.remoteBranches ?? [];
  const stashes = snapshot?.stashes ?? [];
  const currentBranch = snapshot?.activeStatus.branch ?? null;
  const worktreePath =
    activeWorktreePath ?? snapshot?.repoPath ?? null;

  const [remote, setRemote] = useState(
    () => remotes[0] ?? ""
  );
  const [prune, setPrune] = useState(settings.global.fetchPrune);
  const [fetchTags, setFetchTags] = useState(false);
  const [pullMode, setPullMode] = useState<PullMode>(
    settings.global.pullMode
  );
  /** The remote branch queued for deletion, confirmed first. */
  const [confirmRemoteDelete, setConfirmRemoteDelete] = useState<{
    remote: string;
    branch: string;
  } | null>(null);
  const [stashMessage, setStashMessage] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(
    settings.global.stashIncludeUntracked
  );
  /** The stash whose diff is expanded below its row. */
  const [openStashDiff, setOpenStashDiff] = useState<number | null>(null);
  const [stashDiffRaw, setStashDiffRaw] = useState("");
  const [stashDiffStatus, setStashDiffStatus] = useState<
    "loading" | "ready" | "empty" | "error"
  >("ready");
  /** The clear-all confirm. "Branch from stash" is routed through a modal. */
  const [confirmStashClear, setConfirmStashClear] = useState(false);
  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  useEffect(() => {
    if (remotes.length === 0) {
      setRemote("");
    } else if (!remotes.includes(remote)) {
      setRemote(remotes[0]);
    }
  }, [remotes, remote]);

  useEffect(() => {
    setPullMode(settings.global.pullMode);
  }, [settings.global.pullMode]);

  const [busyOp, setBusyOp] = useState<string | null>(null);

  const run = async (kind: OperationKind) => {
    if (!worktreePath || busyOp) return;
    setBusyOp(kind.type);
    try {
      await executeNow({
        id: crypto.randomUUID(),
        worktreePath,
        kind,
      });
    } finally {
      setBusyOp(null);
    }
  };

  const toggleStashDiff = async (entry: StashEntry) => {
    if (openStashDiff === entry.index) {
      setOpenStashDiff(null);
      return;
    }
    setOpenStashDiff(entry.index);
    setStashDiffStatus("loading");
    if (!repoPath) {
      setStashDiffStatus("error");
      return;
    }
    try {
      const raw = await fetchStashDiff(repoPath, entry.index);
      setStashDiffRaw(raw);
      setStashDiffStatus(raw.trim() === "" ? "empty" : "ready");
    } catch {
      setStashDiffStatus("error");
    }
  };

  const stashParsed = useMemo(() => parseUnifiedDiff(stashDiffRaw), [stashDiffRaw]);

  const btn =
    "h-[28px] px-2.5 rounded-[6px] border border-subtle bg-canvas hover:bg-elevated hover:border-strong disabled:opacity-40 disabled:cursor-not-allowed text-[11.5px] font-medium text-ink flex items-center gap-1.5 cursor-pointer transition";

  const canSync = !!worktreePath && !!remote;

  return (
    <div className="px-1.5 pb-1 pt-0.5 space-y-2 text-[11px]">
      <div className="space-y-1.5">
        {remotes.length === 0 ? (
          <p className="text-ink-dim">{t("sidebar.noRemote")}</p>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-1 min-w-0 flex-1">
                <span className="text-ink-dim shrink-0">
                  {t("sidebar.remoteSelect")}
                </span>
                <select
                  value={remote}
                  onChange={(e) => setRemote(e.target.value)}
                  className="flex-1 min-w-0 h-[22px] bg-canvas border border-subtle rounded-[2px] px-1 text-ink text-[11px] outline-none focus:border-lane-0"
                >
                  {remotes.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1 text-ink-dim shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prune}
                  onChange={(e) => setPrune(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span title={t("sidebar.prune")}>{t("sidebar.prune")}</span>
              </label>
              <label className="flex items-center gap-1 text-ink-dim shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fetchTags}
                  onChange={(e) => setFetchTags(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>{t("remote.fetchTags")}</span>
              </label>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canSync || busyOp !== null}
                aria-busy={busyOp === "fetch"}
                title={t("sidebar.fetchTitle")}
                onClick={() =>
                  void run({ type: "fetch", remote, prune, tags: fetchTags })
                }
                className={`${btn} flex-1 justify-center`}
              >
                {busyOp === "fetch" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {t("sidebar.fetch")}
              </button>
              <button
                type="button"
                disabled={busyOp !== null}
                aria-busy={busyOp === "fetch"}
                title={t("remote.fetchAll")}
                data-testid="fetch-all"
                onClick={() =>
                  void run({ type: "fetch", remote: null, prune, tags: fetchTags })
                }
                className={`${btn} flex-1 justify-center`}
              >
                {busyOp === "fetch" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {t("remote.fetchAllShort")}
              </button>
              <button
                type="button"
                disabled={!canSync || !currentBranch || busyOp !== null}
                aria-busy={busyOp === "push"}
                title={t("sidebar.pushTitle")}
                onClick={() =>
                  currentBranch &&
                  void run({
                    type: "push",
                    remote,
                    branch: currentBranch,
                    setUpstream: settings.global.pushSetUpstream,
                  })
                }
                className={`${btn} flex-1 justify-center`}
              >
                {busyOp === "push" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {t("sidebar.push")}
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canSync || busyOp !== null}
                aria-busy={busyOp === "pull"}
                title={t("sidebar.pullTitle")}
                onClick={() => void run({ type: "pull", remote, mode: pullMode })}
                className={btn}
              >
                {busyOp === "pull" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {t("sidebar.pull")}
              </button>
              <select
                value={pullMode}
                onChange={(e) => setPullMode(e.target.value as PullMode)}
                title={t("settings.git.pullModeHint")}
                data-testid="pull-mode-select"
                aria-label={t("settings.git.pullMode")}
                className="flex-1 min-w-0 h-[28px] rounded-[6px] bg-canvas border border-subtle px-1 text-[11px] text-ink outline-none focus:border-lane-0 cursor-pointer"
              >
                {(["merge", "ffOnly", "rebase"] as const).map((m) => (
                  <option key={m} value={m}>
                    {t(`settings.git.pullMode.${m}`)}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
            {t("sidebar.remoteBranches")}
          </div>
          <button
            type="button"
            data-testid="remote-manage"
            onClick={() => onOpenRemoteManage?.()}
            className="text-[10px] text-ink-dim hover:text-ink cursor-pointer"
          >
            {t("remote.manage")}
          </button>
        </div>
        {remoteBranches.length === 0 ? (
          <p className="text-ink-dim">{t("sidebar.noRemoteBranches")}</p>
        ) : (
          <div className="space-y-0.5">
            {remoteBranches.map((rb) => (
              <div
                key={rb.name}
                title={`${rb.name} · ${rb.headOid.slice(0, 7)}`}
                onContextMenu={(e) => {
                  const items: ContextMenuItem[] = [
                    {
                      id: "create-local",
                      label: t("menu.remoteBranch.createLocal"),
                      onSelect: () => onOpenBranchCreate?.(rb.name),
                    },
                    {
                      id: "delete-remote",
                      label: t("menu.remoteBranch.deleteRemote"),
                      danger: true,
                      disabled: !worktreePath,
                      onSelect: () =>
                        setConfirmRemoteDelete({
                          remote: rb.remote,
                          branch: rb.branch,
                        }),
                      separatorBefore: true,
                    },
                    {
                      id: "copy-name",
                      label: t("menu.copyRemoteBranchName"),
                      onSelect: () => copyText(rb.name),
                    },
                    {
                      id: "copy-hash",
                      label: t("menu.copyHash"),
                      onSelect: () => copyText(rb.headOid),
                    },
                  ];
                  openContextMenu(e, items);
                }}
                className="flex items-center justify-between gap-2 px-1.5 h-[20px] rounded-[2px] hover:bg-elevated"
              >
                <span className="truncate font-mono text-[11px] text-ink-muted">
                  {rb.name}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-dim">
                  {rb.headOid.slice(0, 7)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
            {t("sidebar.stashes")}
          </div>
          {stashes.length > 0 && (
            <button
              type="button"
              data-testid="stash-clear"
              onClick={() => setConfirmStashClear(true)}
              className="text-[10px] text-ink-dim hover:text-danger cursor-pointer"
            >
              {t("stash.clear")}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <input
            value={stashMessage}
            onChange={(e) => setStashMessage(e.target.value)}
            placeholder={t("sidebar.stashMessagePlaceholder")}
            className="flex-1 min-w-0 h-[22px] bg-canvas border border-subtle rounded-[2px] px-1.5 text-ink placeholder:text-ink-dim text-[11px] outline-none focus:border-lane-0"
          />
          <button
            type="button"
            disabled={!worktreePath}
            title={t("sidebar.stashPush")}
            onClick={() =>
              void run({
                type: "stashPush",
                message: stashMessage.trim() || null,
                includeUntracked,
              })
            }
            className={btn}
          >
            <Archive className="w-3 h-3" />
            {t("sidebar.stashPush")}
          </button>
        </div>
        <label className="flex items-center gap-1 text-ink-dim cursor-pointer">
          <input
            type="checkbox"
            checked={includeUntracked}
            onChange={(e) => setIncludeUntracked(e.target.checked)}
            className="accent-[var(--accent)]"
          />
          <span>{t("sidebar.stashIncludeUntracked")}</span>
        </label>

        {stashes.length === 0 ? (
          <p className="text-ink-dim">{t("sidebar.stashEmpty")}</p>
        ) : (
          <div className="space-y-0.5">
            {stashes.map((entry) => (
              <div key={entry.refname}>
                <div
                  onContextMenu={(e) => {
                    const items: ContextMenuItem[] = [
                      {
                        id: "view-diff",
                        label:
                          openStashDiff === entry.index
                            ? t("sidebar.stashDiffHide")
                            : t("sidebar.stashDiff"),
                        onSelect: () => void toggleStashDiff(entry),
                      },
                      {
                        id: "stash-branch",
                        label: t("stash.branchFrom"),
                        disabled: !worktreePath,
                        onSelect: () => {
                          setOpenStashDiff(null);
                          onOpenStashBranch?.(entry.index);
                        },
                      },
                      {
                        id: "apply",
                        label: t("menu.stash.apply", { index: entry.index }),
                        disabled: !worktreePath,
                        onSelect: () =>
                          void run({ type: "stashApply", index: entry.index }),
                      },
                      {
                        id: "pop",
                        label: t("menu.stash.pop", { index: entry.index }),
                        disabled: !worktreePath,
                        onSelect: () =>
                          void run({ type: "stashPop", index: entry.index }),
                      },
                      {
                        id: "copy-message",
                        label: t("menu.copyStashMessage"),
                        onSelect: () => copyText(entry.message),
                      },
                      {
                        id: "drop",
                        label: t("menu.stash.drop", { index: entry.index }),
                        danger: true,
                        separatorBefore: true,
                        disabled: !worktreePath,
                        onSelect: () =>
                          void run({ type: "stashDrop", index: entry.index }),
                      },
                    ];
                    openContextMenu(e, items);
                  }}
                  className="group flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded-[2px] hover:bg-elevated"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] text-ink" title={entry.message}>
                      {entry.refname}: {entry.message}
                    </div>
                    <div className="truncate text-[10px] text-ink-dim">
                      {entry.date}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      title={t("sidebar.stashDiff")}
                      aria-label={
                        openStashDiff === entry.index
                          ? t("sidebar.stashDiffHideAria", { index: entry.index })
                          : t("sidebar.stashDiffAria", { index: entry.index })
                      }
                      onClick={() => void toggleStashDiff(entry)}
                      className={`p-0.5 rounded-[2px] cursor-pointer ${
                        openStashDiff === entry.index
                          ? "text-lane-0 bg-elevated"
                          : "text-ink-dim hover:text-ink hover:bg-surface"
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title={t("sidebar.stashApply")}
                      aria-label={t("sidebar.stashApplyAria", { index: entry.index })}
                      onClick={() => void run({ type: "stashApply", index: entry.index })}
                      className="px-1 h-[18px] rounded-[2px] bg-elevated hover:bg-subtle text-[10px] text-ink cursor-pointer"
                    >
                      {t("sidebar.stashApply")}
                    </button>
                    <button
                      type="button"
                      title={t("sidebar.stashPop")}
                      aria-label={t("sidebar.stashPopAria", { index: entry.index })}
                      onClick={() => void run({ type: "stashPop", index: entry.index })}
                      className="px-1 h-[18px] rounded-[2px] bg-elevated hover:bg-subtle text-[10px] text-ink cursor-pointer"
                    >
                      {t("sidebar.stashPop")}
                    </button>
                    <button
                      type="button"
                      title={t("sidebar.stashDrop")}
                      aria-label={t("sidebar.stashDropAria", { index: entry.index })}
                      onClick={() => void run({ type: "stashDrop", index: entry.index })}
                      className="p-0.5 rounded-[2px] text-ink-dim hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                {openStashDiff === entry.index && (
                  <div
                    data-testid="stash-diff-panel"
                    className="mx-1 mb-1 border border-subtle rounded-[2px] bg-canvas max-h-[240px] overflow-auto"
                  >
                    {stashDiffStatus === "loading" && (
                      <div className="px-2 py-1.5 text-[11px] text-ink-dim">
                        {t("sidebar.stashDiffLoading")}
                      </div>
                    )}
                    {stashDiffStatus === "empty" && (
                      <div className="px-2 py-1.5 text-[11px] text-ink-dim">
                        {t("sidebar.stashDiffEmpty")}
                      </div>
                    )}
                    {stashDiffStatus === "error" && (
                      <div className="px-2 py-1.5 text-[11px] text-danger">
                        {t("sidebar.stashDiffFailed")}
                      </div>
                    )}
                    {stashDiffStatus === "ready" && (
                      // A stash diff spans several files, so no single
                      // language applies: render it plain.
                      <DiffContent parsed={stashParsed} viewMode="inline" />
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />

      {confirmRemoteDelete && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("sidebar.remoteBranchDeleteConfirmTitle", {
                branch: confirmRemoteDelete.branch,
              })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed break-all">
              {t("sidebar.remoteBranchDeleteConfirmBody", {
                remote: confirmRemoteDelete.remote,
                branch: confirmRemoteDelete.branch,
              })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmRemoteDelete(null)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => {
                  const target = confirmRemoteDelete;
                  setConfirmRemoteDelete(null);
                  if (!worktreePath) return;
                  // A remote write joins the plan queue for preview first,
                  // like every other remote mutation.
                  void executeNow({
                    id: crypto.randomUUID(),
                    worktreePath,
                    kind: {
                      type: "remoteBranchDelete",
                      remote: target.remote,
                      branch: target.branch,
                    },
                  });
                }}
                data-testid="confirm-remote-delete"
                className="px-3 h-7 rounded-[2px] text-xs bg-danger hover:brightness-110 text-white font-medium cursor-pointer"
              >
                {t("sidebar.remoteBranchDeleteConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmStashClear && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("stash.clearConfirmTitle")}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("stash.clearConfirmBody", { count: stashes.length })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmStashClear(false)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => {
                  setConfirmStashClear(false);
                  if (!worktreePath) return;
                  // Clearing cannot be undone, so it joins the plan queue
                  // like every other destructive step.
                  void executeNow({
                    id: crypto.randomUUID(),
                    worktreePath,
                    kind: { type: "stashClear" },
                  });
                }}
                data-testid="confirm-stash-clear"
                className="px-3 h-7 rounded-[2px] text-xs bg-danger hover:brightness-110 text-white font-medium cursor-pointer"
              >
                {t("stash.clearConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
