import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Loader2 } from "lucide-react";
import { fetchRebaseSteps } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import type { CommitNode, OperationKind, RebaseStep } from "../types/git";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function ModalShell({
  title,
  onClose,
  children,
  widthClass = "max-w-2xl",
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div
        className={`bg-surface border border-subtle rounded-xl w-full ${widthClass} p-5 flex flex-col gap-3 max-h-[calc(100vh-2rem)] shadow-2xl`}
      >
        <div className="flex items-center justify-between shrink-0">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="p-1 rounded hover:bg-elevated text-ink-dim hover:text-ink cursor-pointer"
          >
            <span aria-hidden>✕</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

type DraftAction = RebaseStep["action"];
interface DraftStep {
  hash: string;
  subject: string;
  action: DraftAction;
  message: string;
}

/** The interactive rebase editor: reorder, rewrite or drop the commits
 *  between an upstream and the current branch, then run the replay. */
export function InteractiveRebaseModal({
  isOpen,
  onClose,
}: ModalProps) {
  const { snapshot, repoPath, activeWorktreePath, executeNow } =
    useJustGitStore();
  const { t, errorText } = useI18n();
  const currentBranch = snapshot?.activeStatus.branch ?? null;
  const branches = (snapshot?.branches ?? []).filter(
    (b) => b.name !== currentBranch
  );
  const [upstream, setUpstream] = useState(branches[0]?.name ?? "");
  const [steps, setSteps] = useState<DraftStep[] | null>(null);
  const [mergeCount, setMergeCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const first = (snapshot?.branches ?? []).find(
      (b) => b.name !== currentBranch
    );
    setUpstream(first?.name ?? "");
    setSteps(null);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !repoPath || !upstream || !currentBranch) return;
    let cancelled = false;
    setError(null);
    setSteps(null);
    setMergeCount(0);
    fetchRebaseSteps(repoPath, upstream, currentBranch)
      .then((commits: CommitNode[]) => {
        if (cancelled) return;
        setMergeCount(commits.filter((c) => c.parents.length > 1).length);
        setSteps(
          commits
            .filter((c) => c.parents.length <= 1)
            .map((c) => ({
              hash: c.hash,
              subject: c.message,
              action: "pick" as DraftAction,
              message: c.message,
            }))
        );
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, repoPath, upstream, currentBranch]);

  if (!isOpen) return null;

  const move = (index: number, delta: number) => {
    setSteps((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const setAction = (index: number, action: DraftAction) => {
    setSteps((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      const keptSoFar = next
        .slice(0, index)
        .filter((s) => s.action !== "drop");
      if (action === "squash") {
        // Prefill the combined message: the previous kept subject plus ours.
        const prevSubject =
          keptSoFar[keptSoFar.length - 1]?.subject ?? next[index].subject;
        next[index].message = `${prevSubject}\n\n${next[index].subject}`;
      } else if (action === "reword" && !next[index].message) {
        next[index].message = next[index].subject;
      }
      next[index].action = action;
      return next;
    });
  };

  const setMessage = (index: number, message: string) => {
    setSteps((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      next[index].message = message;
      return next;
    });
  };

  const buildSteps = (): RebaseStep[] | null => {
    if (!steps) return null;
    let firstKeptSeen = false;
    const out: RebaseStep[] = [];
    for (const s of steps) {
      switch (s.action) {
        case "drop":
          out.push({ action: "drop", hash: s.hash });
          break;
        case "pick":
          out.push({ action: "pick", hash: s.hash });
          firstKeptSeen = true;
          break;
        case "reword":
          if (!s.message.trim()) return null;
          out.push({ action: "reword", hash: s.hash, message: s.message });
          firstKeptSeen = true;
          break;
        case "squash":
          if (!firstKeptSeen || !s.message.trim()) return null;
          out.push({ action: "squash", hash: s.hash, message: s.message });
          break;
        case "fixup":
          if (!firstKeptSeen) return null;
          out.push({ action: "fixup", hash: s.hash });
          firstKeptSeen = true;
          break;
      }
    }
    return out.some((s) => s.action !== "drop") ? out : null;
  };

  const ready = buildSteps() !== null && !!activeWorktreePath && !!upstream;

  const run = () => {
    const built = buildSteps();
    if (!ready || !built || !activeWorktreePath) return;
    const kind: OperationKind = {
      type: "rebaseInteractive",
      upstream,
      steps: built,
    };
    setBusy(true);
    void executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind,
    })
      .catch(() => {})
      .finally(() => {
        setBusy(false);
        onClose();
      });
  };

  const select =
    "h-[24px] rounded-[2px] bg-canvas border border-subtle px-1 text-[11px] text-ink outline-none focus:border-lane-0 cursor-pointer";

  return (
    <ModalShell
      title={t("modal.rebaseI.title")}
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      <p className="text-xs text-ink-muted leading-relaxed">
        {t("modal.rebaseI.body")}
      </p>
      <label className="flex items-center gap-2">
        <span className="text-[11px] text-ink-muted shrink-0">
          {t("modal.rebaseI.upstreamLabel")}
        </span>
        <select
          value={upstream}
          onChange={(e) => setUpstream(e.target.value)}
          data-testid="rebaseI-upstream"
          className="h-[26px] rounded-[2px] bg-canvas border border-subtle px-1.5 text-xs text-ink font-mono outline-none focus:border-lane-0 cursor-pointer"
        >
          {branches.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {error && <div className="text-xs text-danger px-1">{error}</div>}
      {steps !== null && steps.length === 0 && (
        <div className="text-xs text-ink-dim px-1">
          {t("modal.rebaseI.empty", {
            upstream,
            branch: currentBranch ?? "",
          })}
        </div>
      )}
      {mergeCount > 0 && (
        <div className="text-[11px] text-ink-dim px-1">
          {t("modal.rebaseI.mergeWarning", { count: mergeCount })}
        </div>
      )}
      <div className="overflow-y-auto min-h-0 max-h-[46vh] border border-subtle rounded-md divide-y divide-subtle/60">
        {(steps ?? []).map((s, i) => (
          <div key={s.hash} data-testid="rebaseI-row" className="px-2.5 py-1.5 space-y-1">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-ink-dim w-[62px] shrink-0">
                {s.hash.slice(0, 7)}
              </span>
              <span className="truncate flex-1 text-[12px] text-ink" title={s.subject}>
                {s.subject}
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={t("modal.rebaseI.moveUp")}
                  title={t("modal.rebaseI.moveUp")}
                  className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={steps !== null && i === steps.length - 1}
                  aria-label={t("modal.rebaseI.moveDown")}
                  title={t("modal.rebaseI.moveDown")}
                  className="p-0.5 rounded-[2px] text-ink-dim hover:text-ink disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
              </div>
              <select
                value={s.action}
                onChange={(e) => setAction(i, e.target.value as DraftAction)}
                data-testid={`rebaseI-action-${i}`}
                className={select}
              >
                {(
                  ["pick", "squash", "fixup", "reword", "drop"] as const
                ).map((a) => (
                  <option key={a} value={a}>
                    {t(`modal.rebaseI.action.${a}`)}
                  </option>
                ))}
              </select>
            </div>
            {(s.action === "reword" || s.action === "squash") && (
              <textarea
                value={s.message}
                onChange={(e) => setMessage(i, e.target.value)}
                rows={2}
                placeholder={t("modal.rebaseI.messageLabel")}
                data-testid={`rebaseI-message-${i}`}
                className="w-full bg-canvas border border-subtle focus:border-accent rounded-[2px] px-2 py-1 text-[11px] text-ink outline-none resize-y"
              />
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <button
          onClick={onClose}
          className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          onClick={run}
          disabled={!ready || busy}
          data-testid="rebaseI-submit"
          className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer flex items-center gap-1.5"
        >
          {busy && <Loader2 className="w-3 h-3 animate-spin" />}
          {t("common.applyNow")}
        </button>
      </div>
    </ModalShell>
  );
}
