import { GitBranch } from "lucide-react";
import { useEffect, useRef } from "react";
import { useI18n } from "../i18n/useI18n";

export interface BranchSwitchConfirmProps {
  branch: string;
  currentBranch: string | null;
  worktreePath: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirmation shown when a branch is chosen from the command palette. */
export function BranchSwitchConfirm({
  branch,
  currentBranch,
  worktreePath,
  onCancel,
  onConfirm,
}: BranchSwitchConfirmProps) {
  const { t } = useI18n();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        data-testid="branch-switch-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="branch-switch-confirm-title"
        className="linear-popover rounded-[12px] w-full max-w-md p-5 space-y-4"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[8px] bg-wip/15 border border-wip/30 flex items-center justify-center shrink-0">
            <GitBranch className="w-4 h-4 text-wip" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 id="branch-switch-confirm-title" className="text-[14px] font-semibold text-ink">
              {t("sidebar.switchConfirmTitle")}
            </h3>
            <p className="mt-1 text-[12px] text-ink-muted leading-relaxed">
              {t("sidebar.switchConfirmBody", {
                worktree: worktreePath,
                current: currentBranch ?? t("sidebar.detached"),
                branch,
              })}
            </p>
            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-[7px] border border-subtle bg-canvas px-2 py-1 text-[11.5px] text-ink-muted">
              <span>{t("palette.branch.switch", { branch: "" }).replace(/\s+$/, "")}</span>
              <strong className="font-mono font-medium text-ink">{branch}</strong>
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="h-[32px] px-3 rounded-[7px] bg-elevated hover:bg-elevated/80 border border-subtle text-[12px] font-medium text-ink cursor-pointer"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-[32px] px-3 rounded-[7px] bg-accent hover:brightness-110 text-white text-[12px] font-medium cursor-pointer"
          >
            {t("sidebar.switchConfirmAction")}
          </button>
        </div>
      </div>
    </div>
  );
}
