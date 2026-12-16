import { useEffect, useMemo, useState } from "react";
import { usePrStore } from "../../store/usePrStore";
import { openExternal } from "../../api/tauri";
import { useI18n } from "../../i18n/useI18n";
import type { DictKey } from "../../i18n";
import { MarkdownView } from "../MarkdownView";
import { PrFilesPane } from "./PrFilesPane";
import { PrMergeBox } from "./PrMergeBox";
import type { PrDetail, ReviewVerdict } from "../../types/provider";
import { PrReviewModal } from "./PrReviewModal";

type PrTab = "conversation" | "files" | "commits";

const STATE_KEY: Record<string, DictKey> = {
  OPEN: "github.state.open",
  CLOSED: "github.state.closed",
  MERGED: "github.state.merged",
};

function Conversation({ detail }: { detail: PrDetail }) {
  const { t } = useI18n();
  const entries = useMemo(() => {
    const comments = detail.comments.map((comment, i) => ({
      key: `c-${i}`,
      author: comment.author,
      time: comment.createdAt,
      state: null as string | null,
      body: comment.body,
    }));
    const reviews = detail.reviews.map((review, i) => ({
      key: `r-${i}`,
      author: review.author,
      time: review.submittedAt ?? "",
      state: review.state,
      body: review.body,
    }));
    return [...comments, ...reviews].sort((a, b) =>
      a.time < b.time ? -1 : a.time > b.time ? 1 : 0
    );
  }, [detail.comments, detail.reviews]);

  return (
    <div className="p-3 space-y-3">
      {detail.body.trim() && (
        <div data-testid="pr-description" className="text-xs text-ink-muted">
          <MarkdownView content={detail.body} />
        </div>
      )}
      {entries.length > 0 && (
        <ul data-testid="pr-timeline" className="space-y-2">
          {entries.map((entry) => (
            <li
              key={entry.key}
              className="rounded border border-subtle bg-surface/60 px-2 py-1.5 space-y-1"
            >
              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="font-medium text-ink">{entry.author}</span>
                {entry.state && (
                  <span className="rounded bg-elevated px-1 text-[10px] text-ink-dim">
                    {entry.state.toLowerCase()}
                  </span>
                )}
                <span className="text-[10px] text-ink-dim">
                  {entry.time.slice(0, 10)}
                </span>
              </div>
              {entry.body.trim() && (
                <div className="text-xs text-ink-muted">
                  <MarkdownView content={entry.body} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!detail.body.trim() && entries.length === 0 && (
        <p className="text-xs text-ink-dim">{t("github.noConversation")}</p>
      )}
      {detail.checks.length > 0 && (
        <div data-testid="pr-checks" className="space-y-1">
          <div className="text-[10px] uppercase tracking-[0.04em] text-ink-dim">
            {t("github.checks.title")}
          </div>
          <ul className="space-y-0.5">
            {detail.checks.map((check) => (
              <li
                key={`${check.name}-${check.link ?? ""}`}
                className="flex items-center gap-1.5 text-[11px]"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    check.bucket === "pass"
                      ? "bg-[#73c991]"
                      : check.bucket === "fail"
                        ? "bg-[#f14c4c]"
                        : check.bucket === "pending"
                          ? "bg-[#e2c08d]"
                          : "bg-ink-dim/40"
                  }`}
                />
                <span className="text-ink truncate">{check.name}</span>
                <span className="text-[10px] text-ink-dim">
                  {check.state.toLowerCase()}
                </span>
                {check.link && (
                  <button
                    type="button"
                    onClick={() => {
                      void openExternal(check.link!).catch(() => {});
                    }}
                    className="text-[10px] text-lane-0 hover:underline cursor-pointer"
                  >
                    {t("github.checks.open")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Commits({ detail }: { detail: PrDetail }) {
  return (
    <ul data-testid="pr-commits" className="p-2 space-y-1">
      {detail.commits.map((commit) => (
        <li
          key={commit.oid}
          data-testid="pr-commit"
          className="flex items-center gap-2 text-[11px] text-ink-muted px-1.5 py-1 rounded hover:bg-surface"
        >
          <span className="font-mono text-ink-dim shrink-0">
            {commit.oid.slice(0, 7)}
          </span>
          <span className="truncate text-ink">{commit.headline}</span>
          {commit.author && (
            <span className="ml-auto shrink-0 text-[10px] text-ink-dim">
              {commit.author}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function PrView({ worktreePath }: { worktreePath: string }) {
  const { t, errorText } = useI18n();
  const {
    activePrTab,
    detail,
    detailLoading,
    detailError,
    repoInfo,
    openPr,
  } = usePrStore();
  const canReviews = repoInfo?.capabilities?.reviews ?? true;
  const openLabelKey =
    repoInfo?.provider === "gitee"
      ? "providers.openOnGitee"
      : repoInfo?.provider === "gitlab"
        ? "providers.openOnGitlab"
        : "github.openOnGithub";
  const [tab, setTab] = useState<PrTab>("conversation");
  const [reviewVerdict, setReviewVerdict] = useState<ReviewVerdict | null>(null);

  useEffect(() => {
    if (
      activePrTab != null &&
      worktreePath &&
      detail?.number !== activePrTab &&
      !detailLoading &&
      !detailError
    ) {
      void openPr(worktreePath, activePrTab);
    }
  }, [activePrTab, worktreePath, detail, detailLoading, detailError, openPr]);

  if (!detail) {
    return (
      <div data-testid="pr-view" className="flex-1 min-h-0 flex flex-col bg-canvas">
        <div className="px-3 py-2 text-xs text-ink-dim space-y-2">
          {detailLoading ? (
            <p>{t("github.listLoading")}</p>
          ) : detailError ? (
            <>
              <p data-testid="pr-detail-error" className="text-danger">
                {errorText(detailError)}
              </p>
              {activePrTab != null && worktreePath && (
                <button
                  type="button"
                  onClick={() => void openPr(worktreePath, activePrTab)}
                  className="px-2 py-1 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
                >
                  {t("github.retry")}
                </button>
              )}
            </>
          ) : null}
        </div>
      </div>
    );
  }

  const stateKey = STATE_KEY[detail.state] ?? "github.state.open";
  const tabs: { key: PrTab; label: string }[] = [
    { key: "conversation", label: t("github.tab.conversation") },
    { key: "files", label: `${t("github.tab.files")} (${detail.files.length})` },
    { key: "commits", label: `${t("github.tab.commits")} (${detail.commits.length})` },
  ];

  return (
    <section
      data-testid="pr-view"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-canvas"
    >
      <div className="px-3 py-2 border-b border-subtle space-y-1 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[13px] font-semibold text-ink truncate">
            {`#${detail.number} ${detail.title}`}
          </h2>
          <span
            data-testid="pr-state"
            className="shrink-0 rounded bg-elevated px-1.5 py-0.5 text-[10px] text-ink-muted"
          >
            {t(stateKey)}
          </span>
          {detail.isDraft && (
            <span className="shrink-0 rounded bg-elevated px-1.5 py-0.5 text-[10px] text-ink-dim">
              {t("github.draft")}
            </span>
          )}
          <button
            type="button"
            className="ml-auto shrink-0 px-2 py-1 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
            onClick={() => {
              void openExternal(detail.url).catch(() => {});
            }}
          >
            {t(openLabelKey)}
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-ink-dim truncate">
            {`${detail.author} · ${detail.headRefName} → ${detail.baseRefName}`}
          </span>
          {canReviews && (
            <div className="ml-auto flex items-center gap-1 shrink-0">
              {(["comment", "approve", "requestChanges"] as ReviewVerdict[]).map(
                (verdict) => (
                  <button
                    key={verdict}
                    type="button"
                    onClick={() => setReviewVerdict(verdict)}
                    className="px-2 py-1 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
                  >
                    {t(`github.review.${verdict}`)}
                  </button>
                )
              )}
            </div>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label={t("github.tabsAria")}
        className="h-[30px] shrink-0 bg-tabbar border-b border-subtle flex items-stretch select-none"
      >
        {tabs.map((item) => (
          <button
            key={item.key}
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={`px-3 text-[12px] cursor-pointer border-r border-subtle transition ${
              tab === item.key
                ? "bg-canvas text-ink border-t-2 border-t-accent"
                : "bg-transparent text-ink-muted hover:text-ink"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        {tab === "conversation" && <Conversation detail={detail} />}
        {tab === "files" && <PrFilesPane worktreePath={worktreePath} />}
        {tab === "commits" && <Commits detail={detail} />}
      </div>
      <PrMergeBox worktreePath={worktreePath} />
      {reviewVerdict && (
        <PrReviewModal
          worktreePath={worktreePath}
          number={detail.number}
          verdict={reviewVerdict}
          onClose={() => setReviewVerdict(null)}
        />
      )}
    </section>
  );
}
