import { useEffect, useState } from "react";
import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import type { DictKey } from "../../i18n";
import { fetchLocalConfig } from "../../api/tauri";
import type { ConfigEntry } from "../../types/git";

/** Edits the open repository's `.git/config`. Every write queues a
 *  `configSet` step, so the plan sidebar previews it like any other op. */
export function RepoConfigSection() {
  const { repoPath, activeWorktreePath, executeNow } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [entries, setEntries] = useState<ConfigEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [emailDraft, setEmailDraft] = useState("");
  /** New values keyed by config key; empty means untouched. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!repoPath) {
      setEntries(null);
      return;
    }
    let cancelled = false;
    setError(null);
    fetchLocalConfig(repoPath)
      .then((rows) => {
        if (cancelled) return;
        setEntries(rows);
        setDrafts({});
        setNameDraft(rows.find((r) => r.key === "user.name")?.value ?? "");
        setEmailDraft(rows.find((r) => r.key === "user.email")?.value ?? "");
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoPath]);

  const queue = (key: string, value: string | null) => {
    if (!activeWorktreePath) return;
    void executeNow({
      id: crypto.randomUUID(),
      worktreePath: activeWorktreePath,
      kind: { type: "configSet", key, value },
    });
  };

  if (!repoPath) {
    return <p className="text-xs text-ink-dim">{t("settings.repo.notInRepo")}</p>;
  }

  const valueOf = (key: string) =>
    entries?.find((r) => r.key === key)?.value ?? null;

  const identityRow = (
    labelKey: DictKey,
    key: string,
    draft: string,
    setDraft: (v: string) => void,
    testId: string
  ) => {
    const current = valueOf(key);
    const changed = draft !== (current ?? "");
    return (
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-ink-muted w-[70px] shrink-0">
          {t(labelKey)}
        </span>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={key}
          data-testid={testId}
          className="flex-1 min-w-0 bg-canvas border border-subtle focus:border-accent rounded-[2px] px-1.5 h-[22px] text-[11px] font-mono text-ink placeholder:text-ink-dim outline-none"
        />
        <button
          type="button"
          disabled={!changed && current !== null}
          onClick={() => queue(key, draft.trim() === "" ? null : draft)}
          data-testid={`${testId}-set`}
          className="h-[22px] px-2 rounded-[2px] bg-canvas border border-subtle hover:border-strong disabled:opacity-40 disabled:cursor-not-allowed text-[11px] text-ink cursor-pointer shrink-0"
        >
          {t("settings.repo.saveRow")}
        </button>
        {current !== null && (
          <button
            type="button"
            onClick={() => queue(key, null)}
            data-testid={`${testId}-unset`}
            className="h-[22px] px-2 rounded-[2px] text-[11px] text-ink-dim hover:text-danger cursor-pointer shrink-0"
          >
            {t("settings.repo.unsetRow")}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3" data-testid="repo-config">
      <div>
        <div className="text-xs font-medium text-ink">
          {t("settings.repo.title")}
        </div>
        <p className="text-[11px] text-ink-dim leading-relaxed mt-0.5">
          {t("settings.repo.body")}
        </p>
      </div>
      {error && <div className="text-xs text-danger">{error}</div>}
      {entries !== null && (
        <>
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
              {t("settings.repo.userSection")}
            </div>
            {identityRow(
              "settings.repo.nameLabel",
              "user.name",
              nameDraft,
              setNameDraft,
              "repo-config-name"
            )}
            {identityRow(
              "settings.repo.emailLabel",
              "user.email",
              emailDraft,
              setEmailDraft,
              "repo-config-email"
            )}
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
              {t("settings.repo.rowsTitle")}
            </div>
            {entries.length === 0 && (
              <p className="text-[11px] text-ink-dim">
                {t("settings.repo.empty")}
              </p>
            )}
            {entries.map((row) => (
              <div
                key={`${row.key}=${row.value}`}
                data-testid="repo-config-row"
                className="flex items-center gap-2"
              >
                <span
                  className="w-[140px] shrink-0 truncate font-mono text-[11px] text-ink-muted"
                  title={row.key}
                >
                  {row.key}
                </span>
                <span className="flex-1 min-w-0 truncate font-mono text-[11px] text-ink">
                  {row.value}
                </span>
                <input
                  value={drafts[row.key] ?? ""}
                  onChange={(e) =>
                    setDrafts((prev) => ({ ...prev, [row.key]: e.target.value }))
                  }
                  placeholder={t("settings.repo.valuePlaceholder")}
                  className="w-[120px] bg-canvas border border-subtle focus:border-accent rounded-[2px] px-1.5 h-[22px] text-[11px] font-mono text-ink placeholder:text-ink-dim outline-none"
                />
                <button
                  type="button"
                  disabled={(drafts[row.key] ?? "") === ""}
                  onClick={() => {
                    queue(row.key, drafts[row.key]);
                    setDrafts((prev) => ({ ...prev, [row.key]: "" }));
                  }}
                  className="h-[22px] px-2 rounded-[2px] bg-canvas border border-subtle hover:border-strong disabled:opacity-40 disabled:cursor-not-allowed text-[11px] text-ink cursor-pointer shrink-0"
                >
                  {t("settings.repo.saveRow")}
                </button>
                <button
                  type="button"
                  onClick={() => queue(row.key, null)}
                  className="h-[22px] px-2 rounded-[2px] text-[11px] text-ink-dim hover:text-danger cursor-pointer shrink-0"
                >
                  {t("settings.repo.unsetRow")}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
