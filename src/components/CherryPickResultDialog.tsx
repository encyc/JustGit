import { ArrowRight, CheckCircle2, Copy } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import { useJustGitStore } from "../store/useJustGitStore";
import { copyText } from "../utils/clipboard";
import { ModalShell } from "./GuidedModals";

export function CherryPickResultDialog() {
  const {
    cherryPickResult,
    dismissCherryPickResult,
    selectTarget,
    setSidebarOpen,
  } = useJustGitStore();
  const { t } = useI18n();

  if (!cherryPickResult) return null;

  const { target, commits } = cherryPickResult;
  const applied = commits.filter((c) => c.status === "applied");
  const staged = commits.filter((c) => c.status === "staged");
  const skipped = commits.filter((c) => c.status === "skipped");
  const mappingText = commits
    .map((c) => {
      const to = c.newHash ? c.newHash : c.status === "skipped" ? "(skipped)" : "(staged)";
      return `${c.hash} -> ${to}`;
    })
    .join("\n");

  const handleViewInGraph = () => {
    const firstNew = applied[0]?.newHash ?? staged[0]?.newHash ?? null;
    if (firstNew) selectTarget({ type: "commit", hash: firstNew });
    setSidebarOpen(true);
    dismissCherryPickResult();
  };

  return (
    <ModalShell
      title={t("cherryPickResult.title")}
      onClose={dismissCherryPickResult}
      widthClass="max-w-2xl"
    >
      <div data-testid="cherry-pick-result" className="space-y-4">
        <div className="flex items-start gap-2 p-2.5 rounded-md border border-lane-2/40 bg-lane-2/5">
          <CheckCircle2 className="w-4 h-4 text-lane-2 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            {target && (
              <div className="text-ink font-medium">
                {t("cherryPickResult.target", { branch: target })}
              </div>
            )}
            <div className="text-ink-muted">
              {t("cherryPickResult.summary", {
                applied: applied.length + staged.length,
                total: commits.length,
              })}
              {skipped.length > 0 && (
                <>
                  {" · "}
                  {t("cherryPickResult.skipped", { count: skipped.length })}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="border border-subtle rounded-lg overflow-hidden text-xs">
          <div className="flex items-center justify-between px-2.5 py-1.5 bg-canvas/60 border-b border-subtle">
            <span className="text-[11px] font-medium text-ink-muted">
              {t("cherryPickResult.mapping")}
            </span>
            <button
              onClick={() => void copyText(mappingText)}
              className="flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>{t("cherryPickResult.copyMapping")}</span>
            </button>
          </div>
          <div className="max-h-[260px] overflow-y-auto divide-y divide-subtle/60">
            {commits.map((commit) => (
              <div
                key={commit.hash}
                data-testid="cherry-pick-result-row"
                className="px-2.5 py-1.5 flex items-center gap-2"
              >
                <span className="font-mono text-[11px] text-ink-muted shrink-0">
                  {commit.hash.slice(0, 7)}
                </span>
                <ArrowRight className="w-3 h-3 text-ink-dim shrink-0" />
                {commit.newHash ? (
                  <span className="font-mono text-[11px] text-lane-2 shrink-0">
                    {commit.newHash.slice(0, 7)}
                  </span>
                ) : (
                  <span className="text-[11px] text-wip shrink-0">
                    {commit.status === "skipped"
                      ? t("cherryPickResult.skippedTag")
                      : t("cherryPickResult.staged")}
                  </span>
                )}
                <span className="truncate text-ink min-w-0 flex-1">
                  {commit.subject}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
          <button
            onClick={handleViewInGraph}
            className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink border border-subtle cursor-pointer"
          >
            {t("cherryPickResult.viewInGraph")}
          </button>
          <button
            onClick={dismissCherryPickResult}
            className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold cursor-pointer"
          >
            {t("cherryPickResult.close")}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
