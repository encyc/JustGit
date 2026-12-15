import { useState } from "react";
import { reloadCliLogs, useGithubStore } from "../../store/useGithubStore";
import * as ghApi from "../../api/github";
import { useI18n } from "../../i18n/useI18n";
import type { ReviewVerdict } from "../../types/github";

export function PrReviewModal({
  worktreePath,
  number,
  verdict,
  onClose,
}: {
  worktreePath: string;
  number: number;
  verdict: ReviewVerdict;
  onClose: () => void;
}) {
  const { t, errorText } = useI18n();
  const refreshActivePr = useGithubStore((s) => s.refreshActivePr);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await ghApi.ghPrReview(
        worktreePath,
        number,
        verdict,
        body.trim() ? body.trim() : undefined
      );
      await refreshActivePr(worktreePath);
      reloadCliLogs();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="pr-review-modal"
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
    >
      <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
        <h3 className="text-sm font-semibold text-ink">
          {t(`github.review.${verdict}`)}
        </h3>
        <label className="block space-y-1 text-[11px] text-ink-muted">
          <span>{t("github.review.bodyLabel")}</span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={5}
            placeholder={t("github.review.placeholder")}
            className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink outline-none focus:border-lane-0"
          />
        </label>
        {error && (
          <p data-testid="pr-review-error" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            disabled={submitting || (verdict === "requestChanges" && !body.trim())}
            onClick={() => void handleSubmit()}
            className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold transition cursor-pointer disabled:opacity-50"
          >
            {t("github.review.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}
