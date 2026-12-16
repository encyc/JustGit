import { useState } from "react";
import { reloadCliLogs, usePrStore } from "../../store/usePrStore";
import * as prApi from "../../api/provider";
import { useI18n } from "../../i18n/useI18n";
import type { MergeMethod } from "../../types/provider";

const BLOCKING_STATUSES = new Set([
  "BEHIND",
  "BLOCKED",
  "DIRTY",
  "UNSTABLE",
  "DRAFT",
  "UNKNOWN",
]);

const METHODS: MergeMethod[] = ["merge", "squash", "rebase"];

const smallBtn =
  "px-2.5 py-1 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

const primaryBtn =
  "px-3 py-1 rounded-[3px] text-[11px] bg-lane-0 hover:bg-sky-300 text-canvas font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

export function PrMergeBox({ worktreePath }: { worktreePath: string }) {
  const { t, errorText } = useI18n();
  const { detail, repoInfo, refreshActivePr, loadPrs } = usePrStore();
  const [method, setMethod] = useState<MergeMethod>("squash");
  const capabilities = repoInfo?.capabilities;
  const availableMethods = capabilities?.mergeMethods
    ? METHODS.filter((m) => capabilities.mergeMethods.includes(m))
    : METHODS;
  const activeMethod = availableMethods.includes(method)
    ? method
    : (availableMethods[0] ?? "merge");
  const canDeleteBranch = capabilities?.deleteBranch ?? true;
  const canReadyForReview = capabilities?.readyForReview ?? true;
  const [mergeDeleteBranch, setMergeDeleteBranch] = useState(false);
  const [closeDeleteBranch, setCloseDeleteBranch] = useState(false);
  const [confirm, setConfirm] = useState<"merge" | "close" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!detail) return null;

  const blockedStatus =
    detail.mergeStateStatus && BLOCKING_STATUSES.has(detail.mergeStateStatus)
      ? detail.mergeStateStatus
      : detail.mergeable === "CONFLICTING" || detail.mergeable === "UNKNOWN"
        ? detail.mergeable
        : null;

  const afterWrite = async () => {
    await refreshActivePr(worktreePath);
    void loadPrs(worktreePath);
    reloadCliLogs();
  };

  const handleMerge = async () => {
    setError(null);
    setBusy(true);
    try {
      await prApi.prMerge(
        worktreePath,
        detail.number,
        activeMethod,
        canDeleteBranch && mergeDeleteBranch,
        detail.headRefName
      );
      setConfirm(null);
      await afterWrite();
    } catch (e) {
      setConfirm(null);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async () => {
    setError(null);
    setBusy(true);
    try {
      await prApi.prClose(
        worktreePath,
        detail.number,
        canDeleteBranch && closeDeleteBranch,
        detail.headRefName
      );
      setConfirm(null);
      await afterWrite();
    } catch (e) {
      setConfirm(null);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const runSimple = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
      await afterWrite();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="pr-merge-box"
      className="shrink-0 border-t border-subtle bg-surface/40 px-3 py-2 space-y-2"
    >
      {detail.state === "MERGED" ? (
        <p className="text-[11px] text-ink-dim">{t("github.merge.merged")}</p>
      ) : detail.state === "CLOSED" ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={smallBtn}
            disabled={busy}
            onClick={() =>
              void runSimple(() => prApi.prReopen(worktreePath, detail.number))
            }
          >
            {t("github.reopen")}
          </button>
        </div>
      ) : detail.isDraft ? (
        canReadyForReview ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={smallBtn}
              disabled={busy}
              onClick={() =>
                void runSimple(() => prApi.prReady(worktreePath, detail.number))
              }
            >
              {t("github.ready")}
            </button>
          </div>
        ) : (
          <p className="text-[11px] text-ink-dim">{t("github.draft")}</p>
        )
      ) : (
        <>
          <div className="flex items-center gap-1.5 flex-wrap">
            {availableMethods.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={activeMethod === option}
                onClick={() => setMethod(option)}
                className={`px-2 py-1 rounded-[3px] text-[11px] transition cursor-pointer ${
                  activeMethod === option
                    ? "bg-accent text-white"
                    : "bg-elevated text-ink-muted hover:text-ink"
                }`}
              >
                {t(`github.merge.method.${option}`)}
              </button>
            ))}
            {canDeleteBranch && !detail.isCrossRepository && (
              <label className="flex items-center gap-1 text-[11px] text-ink-muted">
                <input
                  type="checkbox"
                  checked={mergeDeleteBranch}
                  onChange={(e) => setMergeDeleteBranch(e.target.checked)}
                />
                <span>{t("github.merge.deleteBranch")}</span>
              </label>
            )}
            <button
              type="button"
              className={`${primaryBtn} ml-auto`}
              disabled={busy || blockedStatus !== null}
              onClick={() => setConfirm("merge")}
            >
              {t("github.merge.submit")}
            </button>
            <button
              type="button"
              className={smallBtn}
              disabled={busy}
              onClick={() => setConfirm("close")}
            >
              {t("github.close.submit")}
            </button>
          </div>
          {blockedStatus && (
            <p className="text-[11px] text-warn">
              {t("github.merge.blockedReason", { status: blockedStatus })}
            </p>
          )}
        </>
      )}

      {error && (
        <p data-testid="pr-merge-error" className="text-[11px] text-danger">
          {error}
        </p>
      )}

      {confirm === "merge" && (
        <div
          data-testid="pr-merge-confirm"
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("github.merge.confirmTitle", { number: detail.number })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("github.merge.confirmBody", {
                method: t(`github.merge.method.${activeMethod}`),
                branch: `${detail.headRefName} → ${detail.baseRefName}`,
              })}
            </p>
            {canDeleteBranch && mergeDeleteBranch && (
              <p className="text-[11px] text-ink-dim">
                {t("github.merge.deleteBranch")}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={smallBtn}
                onClick={() => setConfirm(null)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className={primaryBtn}
                disabled={busy}
                onClick={() => void handleMerge()}
              >
                {t("github.merge.confirmSubmit")}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirm === "close" && (
        <div
          data-testid="pr-close-confirm"
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("github.close.confirmTitle", { number: detail.number })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("github.close.confirmBody")}
            </p>
            {canDeleteBranch && !detail.isCrossRepository && (
              <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                <input
                  type="checkbox"
                  checked={closeDeleteBranch}
                  onChange={(e) => setCloseDeleteBranch(e.target.checked)}
                />
                <span>{t("github.close.deleteBranch")}</span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={smallBtn}
                onClick={() => setConfirm(null)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-md text-xs bg-danger hover:brightness-110 text-white font-medium transition cursor-pointer"
                disabled={busy}
                onClick={() => void handleClose()}
              >
                {t("github.close.confirmSubmit")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
