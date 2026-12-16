import { useEffect, useState } from "react";
import { reloadCliLogs, usePrStore } from "../../store/usePrStore";
import * as prApi from "../../api/provider";
import { useI18n } from "../../i18n/useI18n";

export function PrCreateModal({
  worktreePath,
  branch,
  onClose,
}: {
  worktreePath: string;
  branch: string;
  onClose: () => void;
}) {
  const { t, errorText } = useI18n();
  const { openPr, loadPrs, repoInfo } = usePrStore();
  const canDraft = repoInfo?.capabilities?.draft ?? true;
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [base, setBase] = useState("main");
  const [baseOptions, setBaseOptions] = useState<string[]>(["main"]);
  const [draft, setDraft] = useState(false);
  const [headPushed, setHeadPushed] = useState(false);
  const [prefillFailed, setPrefillFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPrefillFailed(false);
    void prApi
      .prPrefill(worktreePath, branch)
      .then((prefill) => {
        if (cancelled) return;
        setTitle(prefill.title);
        setBody(prefill.body);
        setBase(prefill.base);
        setBaseOptions(
          prefill.baseOptions.includes(prefill.base)
            ? prefill.baseOptions
            : [prefill.base, ...prefill.baseOptions]
        );
        setHeadPushed(prefill.headPushed);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(errorText(e));
        setPrefillFailed(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktreePath, branch, reloadKey]);

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const created = await prApi.prCreate(worktreePath, {
        base,
        head: branch,
        title,
        body,
        draft,
      });
      reloadCliLogs();
      await openPr(worktreePath, created.number);
      void loadPrs(worktreePath);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSubmitting(false);
    }
  };

  const field =
    "w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink outline-none focus:border-lane-0";

  return (
    <div
      data-testid="pr-create-modal"
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
    >
      <div className="bg-surface border border-subtle rounded-md max-w-lg w-full p-5 space-y-3 shadow-2xl">
        <h3 className="text-sm font-semibold text-ink">{t("github.createTitle")}</h3>

        {loading ? (
          <p className="text-xs text-ink-dim">{t("github.createLoading")}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-ink-muted">
                <span>{t("github.createBase")}</span>
                <select
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  className={field}
                >
                  {baseOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[11px] text-ink-muted">
                <span>{t("github.createHead")}</span>
                <input readOnly value={branch} className={`${field} font-mono`} />
              </label>
            </div>

            <label className="block space-y-1 text-[11px] text-ink-muted">
              <span>{t("github.createTitleLabel")}</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={field}
              />
            </label>

            <label className="block space-y-1 text-[11px] text-ink-muted">
              <span>{t("github.createBody")}</span>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={8}
                className={`${field} font-mono leading-relaxed`}
              />
            </label>

            {canDraft && (
              <label className="flex items-center gap-2 text-xs text-ink-muted">
                <input
                  type="checkbox"
                  checked={draft}
                  onChange={(e) => setDraft(e.target.checked)}
                />
                <span>{t("github.createDraft")}</span>
              </label>
            )}

            {!headPushed && (
              <p className="text-[11px] text-warn">{t("github.needPush")}</p>
            )}
            {error && (
              <p data-testid="pr-create-error" className="text-xs text-danger">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              {prefillFailed && (
                <button
                  type="button"
                  data-testid="pr-prefill-retry"
                  onClick={() => {
                    setError(null);
                    setReloadKey((k) => k + 1);
                  }}
                  className="mr-auto px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
                >
                  {t("github.retry")}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={
                  prefillFailed || !headPushed || submitting || !title.trim()
                }
                onClick={() => void handleSubmit()}
                className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t("github.createSubmit")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
