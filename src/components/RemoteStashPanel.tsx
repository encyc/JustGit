import { useEffect, useState } from "react";
import { Archive, Download, RefreshCw, Trash2, Upload } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { copyText } from "../utils/clipboard";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import type { OperationKind } from "../types/git";

export function RemoteStashPanel({
  onOpenBranchCreate,
}: {
  onOpenBranchCreate?: (startPoint?: string) => void;
} = {}) {
  const { snapshot, activeWorktreePath, executeNow, settings } =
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
  const [stashMessage, setStashMessage] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(
    settings.global.stashIncludeUntracked
  );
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

  const run = async (kind: OperationKind) => {
    if (!worktreePath) return;
    await executeNow({
      id: crypto.randomUUID(),
      worktreePath,
      kind,
    });
  };

  const btn =
    "h-[22px] px-2 rounded-[2px] border border-subtle bg-elevated hover:bg-subtle disabled:opacity-40 disabled:cursor-not-allowed text-[11px] text-ink flex items-center gap-1 cursor-pointer transition";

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
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canSync}
                title={t("sidebar.fetchTitle")}
                onClick={() =>
                  void run({ type: "fetch", remote, prune })
                }
                className={btn}
              >
                <RefreshCw className="w-3 h-3" />
                {t("sidebar.fetch")}
              </button>
              <button
                type="button"
                disabled={!canSync}
                title={t("sidebar.pullTitle")}
                onClick={() => void run({ type: "pull", remote })}
                className={btn}
              >
                <Download className="w-3 h-3" />
                {t("sidebar.pull")}
              </button>
              <button
                type="button"
                disabled={!canSync || !currentBranch}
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
                className={btn}
              >
                <Upload className="w-3 h-3" />
                {t("sidebar.push")}
              </button>
            </div>
          </>
        )}
      </div>

      <div className="space-y-1">
        <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
          {t("sidebar.remoteBranches")}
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
                      id: "copy-name",
                      label: t("menu.copyRemoteBranchName"),
                      separatorBefore: true,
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
        <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
          {t("sidebar.stashes")}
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
              <div
                key={entry.refname}
                onContextMenu={(e) => {
                  const items: ContextMenuItem[] = [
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
            ))}
          </div>
        )}
      </div>
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />
    </div>
  );
}
