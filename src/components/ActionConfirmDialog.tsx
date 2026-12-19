import { AlertTriangle } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useI18n } from "../i18n/useI18n";

export interface ActionConfirmDialogProps {
  title: string;
  detail: string;
  confirmLabel: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * A compact confirmation for a consequential action. Focus starts on Cancel
 * and returns to the opener when the dialog unmounts.
 */
export function ActionConfirmDialog({
  title,
  detail,
  confirmLabel,
  danger = false,
  onCancel,
  onConfirm,
}: ActionConfirmDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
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
        data-testid="action-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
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
          <div
            className={`w-9 h-9 rounded-[8px] border flex items-center justify-center shrink-0 ${
              danger
                ? "bg-danger/15 border-danger/30 text-danger"
                : "bg-wip/15 border-wip/30 text-wip"
            }`}
          >
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id={titleId} className="text-[14px] font-semibold text-ink">
              {title}
            </h3>
            <p className="mt-1.5 text-[12px] text-ink-muted leading-relaxed break-words">
              {detail}
            </p>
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
            className={`h-[32px] px-3 rounded-[7px] text-white text-[12px] font-medium cursor-pointer ${
              danger ? "bg-danger hover:brightness-110" : "bg-accent hover:brightness-110"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
