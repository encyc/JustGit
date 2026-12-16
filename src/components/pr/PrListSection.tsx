import { useEffect, useState } from "react";
import { useJustGitStore } from "../../store/useJustGitStore";
import { usePrStore } from "../../store/usePrStore";
import { useI18n } from "../../i18n/useI18n";
import type { PrFilter, PrSummary } from "../../types/provider";
import { PrCreateModal } from "./PrCreateModal";
import {
  PR_LIST_MAX_HEIGHT,
  sidebarListBounds,
} from "../sidebarListBounds";

const FILTERS: PrFilter[] = ["open", "closed", "merged", "all"];

function checksAttr(pr: PrSummary): "pass" | "fail" | "pending" | "none" {
  const summary = pr.checksSummary;
  if (!summary || summary.total === 0) return "none";
  if (summary.failing > 0) return "fail";
  if (summary.pending > 0) return "pending";
  return "pass";
}

const DOT_CLASS: Record<string, string> = {
  pass: "bg-[#73c991]",
  fail: "bg-[#f14c4c]",
  pending: "bg-[#e2c08d]",
  none: "bg-ink-dim/40",
};

export function PrListSection({
  worktreePath,
  onOpenGithubSettings,
  onCreatePr,
}: {
  worktreePath: string;
  onOpenGithubSettings?: () => void;
  onCreatePr?: () => void;
}) {
  const { t, errorText } = useI18n();
  const branch = useJustGitStore((s) => s.snapshot?.activeStatus.branch ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  const {
    prs,
    prFilter,
    prsLoading,
    repoError,
    listError,
    branchPr,
    branchPrBranch,
    setPrFilter,
    loadPrs,
    loadBranchPr,
    openPr,
  } = usePrStore();

  useEffect(() => {
    if (!worktreePath) return;
    void loadPrs(worktreePath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktreePath]);

  useEffect(() => {
    if (!worktreePath) return;
    void loadBranchPr(worktreePath, branch);
  }, [worktreePath, branch, loadBranchPr]);

  const chip =
    "h-[18px] px-1.5 rounded-[2px] text-[10px] transition cursor-pointer disabled:opacity-50";

  return (
    <div data-testid="pr-list-section" className="space-y-1.5 px-1.5 pb-1">
      <div
        data-testid="pr-current-branch"
        className="flex items-center justify-between gap-1 rounded-[2px] bg-surface/60 px-1.5 py-1 text-[11px]"
      >
        <span className="truncate text-ink-muted">{branch ?? "HEAD"}</span>
        {branchPr && branchPrBranch === branch ? (
          <button
            type="button"
            className={`${chip} bg-accent/20 text-accent font-mono`}
            onClick={() => void openPr(worktreePath, branchPr.number)}
          >
            {`#${branchPr.number}`}
          </button>
        ) : (
          <button
            type="button"
            data-testid="pr-create-button"
            className={`${chip} bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle`}
            onClick={() => {
              if (onCreatePr) onCreatePr();
              else if (branch) setCreateOpen(true);
            }}
          >
            {t("github.createPr")}
          </button>
        )}
      </div>

      <div className="flex items-center gap-0.5">
        {FILTERS.map((filter) => (
          <button
            key={filter}
            type="button"
            aria-pressed={prFilter === filter}
            onClick={() => void setPrFilter(filter, worktreePath)}
            className={`${chip} ${
              prFilter === filter
                ? "bg-accent text-white"
                : "text-ink-muted hover:text-ink hover:bg-elevated"
            }`}
          >
            {t(`github.filter.${filter}`)}
          </button>
        ))}
        <button
          type="button"
          className={`${chip} ml-auto text-ink-dim hover:text-ink hover:bg-elevated`}
          onClick={() => void loadPrs(worktreePath)}
        >
          {t("github.refresh")}
        </button>
      </div>

      {repoError ? (
        <div className="space-y-1 text-[11px] text-ink-dim px-0.5">
          <p className="leading-relaxed">
            {repoError.code === "gh_not_github_repo"
              ? t("github.notGithubRepo")
              : repoError.code === "gh_not_installed"
                ? t("github.installTitle")
                : errorText(repoError)}
          </p>
          {(repoError.code === "gh_not_installed" ||
            repoError.code === "gh_too_old" ||
            repoError.code === "gh_not_authenticated" ||
            repoError.code === "provider_token_missing" ||
            repoError.code === "provider_token_invalid") &&
            onOpenGithubSettings && (
            <button
              type="button"
              className={`${chip} bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle`}
              onClick={onOpenGithubSettings}
            >
              {t("github.openSettings")}
            </button>
          )}
        </div>
      ) : prsLoading && prs.length === 0 ? (
        <p className="text-[11px] text-ink-dim px-0.5">{t("github.listLoading")}</p>
      ) : prs.length === 0 ? (
        <div className="space-y-1 text-[11px] text-ink-dim px-0.5">
          <p>{listError ? errorText(listError) : t("github.listEmpty")}</p>
          {listError &&
            (listError.code === "gh_not_installed" ||
              listError.code === "gh_too_old" ||
              listError.code === "gh_not_authenticated" ||
              listError.code === "provider_token_missing" ||
              listError.code === "provider_token_invalid") &&
            onOpenGithubSettings && (
              <button
                type="button"
                className={`${chip} bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle`}
                onClick={onOpenGithubSettings}
              >
                {t("github.openSettings")}
              </button>
            )}
        </div>
      ) : (
        <>
        <ul
          data-testid="pr-list"
          className={`space-y-0.5 ${sidebarListBounds(
            PR_LIST_MAX_HEIGHT,
            prs.length
          )}`}
        >
          {prs.map((pr) => (
            <li key={pr.number}>
              <button
                type="button"
                data-testid="pr-list-item"
                data-checks={checksAttr(pr)}
                onClick={() => void openPr(worktreePath, pr.number)}
                className="w-full text-left rounded-[2px] px-1.5 py-1 hover:bg-surface transition cursor-pointer"
              >
                <span className="flex items-center gap-1 text-[11px] text-ink min-w-0">
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                      DOT_CLASS[checksAttr(pr)]
                    }`}
                  />
                  <span className="font-mono text-ink-dim shrink-0">
                    #{pr.number}
                  </span>
                  <span className="truncate">{pr.title}</span>
                  {pr.isDraft && (
                    <span className="shrink-0 rounded bg-elevated px-1 text-[9px] text-ink-dim">
                      {t("github.draft")}
                    </span>
                  )}
                </span>
                <span className="block text-[10px] text-ink-dim truncate">
                  {pr.author} · {pr.headRefName} → {pr.baseRefName}
                </span>
              </button>
            </li>
          ))}
        </ul>
        </>
      )}
      {createOpen && branch && (
        <PrCreateModal
          worktreePath={worktreePath}
          branch={branch}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}
