import { useState } from "react";
import { reloadCliLogs, useGithubStore } from "../../store/useGithubStore";
import * as ghApi from "../../api/github";
import { useI18n } from "../../i18n/useI18n";
import type { PrThread } from "../../types/github";

const taClass =
  "w-full bg-canvas border border-subtle rounded px-2 py-1 text-[11px] text-ink outline-none focus:border-lane-0";
const btnClass =
  "px-2 py-0.5 rounded-[3px] text-[10px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer disabled:opacity-50";

export function InlineCommentBox({
  worktreePath,
  prNumber,
  commitId,
  path,
  line,
  side,
  onDone,
}: {
  worktreePath: string;
  prNumber: number;
  commitId: string;
  path: string;
  line: number;
  side: "RIGHT" | "LEFT";
  onDone: () => void;
}) {
  const { t, errorText } = useI18n();
  const refreshActivePr = useGithubStore((s) => s.refreshActivePr);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!body.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await ghApi.ghPrComment(worktreePath, prNumber, {
        body: body.trim(),
        commitId,
        path,
        line,
        side,
      });
      setBody("");
      await refreshActivePr(worktreePath);
      reloadCliLogs();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="pr-inline-comment"
      className="mx-3 my-1 rounded border border-subtle bg-surface/60 px-2 py-1.5 space-y-1"
    >
      <textarea
        aria-label={t("github.comment.submitAria")}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={2}
        placeholder={t("github.comment.placeholder")}
        className={taClass}
      />
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={busy || !body.trim()}
          onClick={() => void submit()}
          className={btnClass}
        >
          {t("github.comment.submit")}
        </button>
        <button type="button" onClick={onDone} className={btnClass}>
          {t("common.cancel")}
        </button>
      </div>
      {error && (
        <p data-testid="pr-comment-error" className="text-[10px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function PrThreadBlock({
  thread,
  worktreePath,
  prNumber,
}: {
  thread: PrThread;
  worktreePath: string;
  prNumber: number;
}) {
  const { t, errorText } = useI18n();
  const refreshActivePr = useGithubStore((s) => s.refreshActivePr);
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleResolve = async () => {
    setError(null);
    setBusy(true);
    try {
      await ghApi.ghPrResolveThread(worktreePath, thread.id, !thread.isResolved);
      await refreshActivePr(worktreePath);
      reloadCliLogs();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const submitReply = async () => {
    const parent = thread.comments[0]?.databaseId ?? null;
    if (!reply.trim() || parent == null) return;
    setError(null);
    setBusy(true);
    try {
      await ghApi.ghPrComment(worktreePath, prNumber, {
        body: reply.trim(),
        replyToCommentId: parent,
      });
      setReply("");
      setReplyOpen(false);
      await refreshActivePr(worktreePath);
      reloadCliLogs();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="pr-thread"
      className={`mx-3 my-1 rounded border px-2 py-1.5 space-y-1 text-[11px] ${
        thread.isResolved
          ? "border-subtle bg-surface/40 opacity-70"
          : "border-warn/40 bg-warn/5"
      }`}
    >
      {thread.comments.map((comment) => (
        <div key={comment.id}>
          <span className="font-medium text-ink">{comment.author}</span>{" "}
          <span className="text-ink-muted">{comment.body}</span>
        </div>
      ))}
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => setReplyOpen((open) => !open)}
          className={btnClass}
        >
          {t("github.thread.reply")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggleResolve()}
          className={btnClass}
        >
          {thread.isResolved
            ? t("github.thread.unresolve")
            : t("github.thread.resolve")}
        </button>
      </div>
      {replyOpen && (
        <div className="space-y-1">
          <textarea
            aria-label={t("github.thread.replyAria")}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            rows={2}
            className={taClass}
          />
          <button
            type="button"
            disabled={busy || !reply.trim()}
            onClick={() => void submitReply()}
            className={btnClass}
          >
            {t("github.comment.submit")}
          </button>
        </div>
      )}
      {error && (
        <p data-testid="pr-comment-error" className="text-[10px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
