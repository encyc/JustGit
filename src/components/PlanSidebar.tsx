import { useState } from "react";
import { ArrowDown, ArrowUp, Loader2, PanelRightClose, Play, Trash2 } from "lucide-react";
import type { StepStatus } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

const BADGE_CLASS: Record<StepStatus, string> = {
  ready: "bg-lane-2/15 text-lane-2 border-lane-2/30",
  warning: "bg-wip/15 text-wip border-wip/30",
  conflictPredicted: "bg-orange-500/15 text-orange-300 border-orange-400/30",
  blockedByPrevious: "bg-elevated text-ink-muted border-subtle",
  invalid: "bg-danger/15 text-danger border-danger/30",
};

export function PlanSidebar() {
  const {
    planQueue,
    simulation,
    simulating,
    staleWarning,
    removeOperation,
    reorderOperation,
    clearPlan,
    applyPlan,
    setPlanSidebarOpen,
  } = useJustGitStore();
  const { t, pick } = useI18n();

  const [applying, setApplying] = useState(false);

  const canApply =
    planQueue.length > 0 && !simulating && !applying && (simulation?.canApply ?? false);

  const handleApply = async () => {
    if (!canApply) return;
    setApplying(true);
    try {
      await applyPlan();
    } finally {
      setApplying(false);
    }
  };

  return (
    <aside
      data-testid="plan-sidebar"
      className="bg-app flex flex-col h-full min-w-0 pl-1.5"
    >
      <div className="flex-1 min-h-0 flex flex-col rounded-[10px] bg-surface/80 border border-subtle overflow-hidden">
      <div
        className="h-[36px] px-3 border-b border-subtle flex items-center justify-between shrink-0 select-none"
      >
        <div>
          <div className="text-[12px] font-medium text-ink flex items-center gap-2">
            <span>{t("plan.title")}</span>
            <span className="text-[11px] text-ink-dim font-normal tabular-nums">
              ({planQueue.length})
            </span>
          </div>
        </div>
        <button
          onClick={() => setPlanSidebarOpen(false)}
          title={t("plan.collapse")}
          aria-label={t("plan.collapse")}
          className="p-1 rounded-[6px] hover:bg-elevated text-ink-muted hover:text-ink transition cursor-pointer"
        >
          <PanelRightClose className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="px-3 py-1.5 text-[11px] text-ink-dim border-b border-subtle shrink-0">
        {t("plan.subtitle")}
      </div>

      {staleWarning && (
        <div className="mx-2 mt-2 p-2 rounded-md bg-wip/10 border border-wip/40 text-[11px] text-wip">
          {staleWarning}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
        {planQueue.length === 0 && (
          <div className="text-xs text-ink-dim p-4 text-center leading-relaxed">
            {t("plan.empty")}
          </div>
        )}
        {planQueue.map((op, idx) => {
          const stepSim = simulation?.steps.find((s) => s.opId === op.id);
          const badge = stepSim ? BADGE_CLASS[stepSim.status] : null;
          return (
            <div
              key={op.id}
              className="p-2.5 rounded-[8px] border border-subtle bg-canvas/80 space-y-1 text-[12px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink truncate">
                  {idx + 1}.{" "}
                  {stepSim
                    ? pick(stepSim.explanation.title)
                    : op.kind.type}
                </span>
                {stepSim && badge && (
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${badge}`}
                  >
                    {t(`plan.badge.${stepSim.status}`)}
                  </span>
                )}
              </div>
              {stepSim && (
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  {pick(stepSim.message)}
                </p>
              )}
              {op.kind.type === "cherryPick" && op.kind.commits.length > 0 && (
                <div className="space-y-0.5 text-[11px] text-ink-muted">
                  <div className="font-mono break-all">
                    {t("plan.cherryPick.commits", {
                      hashes: op.kind.commits
                        .map((hash) => hash.slice(0, 7))
                        .join(" → "),
                    })}
                  </div>
                  {op.kind.message && (
                    <div className="truncate" title={op.kind.message}>
                      {t("plan.cherryPick.editMessage")}:{" "}
                      <span className="text-ink">{op.kind.message}</span>
                    </div>
                  )}
                </div>
              )}
              {stepSim && (stepSim.warnings ?? []).length > 0 && (
                <div className="space-y-0.5">
                  <div className="text-[10px] uppercase tracking-[0.04em] text-ink-dim">
                    {t("plan.warnings")}
                  </div>
                  {stepSim.warnings!.map((warning, i) => (
                    <p
                      key={`${warning.code}-${i}`}
                      className="text-[11px] text-wip leading-relaxed"
                    >
                      {pick(warning)}
                    </p>
                  ))}
                </div>
              )}
              {stepSim && stepSim.predictedConflicts.length > 0 && (
                <div className="text-[11px] text-orange-300 font-mono break-all">
                  {t("plan.predictedConflicts", {
                    files: stepSim.predictedConflicts.join(", "),
                  })}
                </div>
              )}
              <div className="flex items-center justify-end gap-1 pt-0.5">
                <button
                  onClick={() => reorderOperation(idx, -1)}
                  disabled={idx === 0}
                  aria-label={t("common.moveUp", { index: idx + 1 })}
                  className="p-1 rounded hover:bg-elevated disabled:opacity-30 text-ink-muted hover:text-ink"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  onClick={() => reorderOperation(idx, 1)}
                  disabled={idx === planQueue.length - 1}
                  aria-label={t("common.moveDown", { index: idx + 1 })}
                  className="p-1 rounded hover:bg-elevated disabled:opacity-30 text-ink-muted hover:text-ink"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  onClick={() => removeOperation(op.id)}
                  aria-label={t("common.deleteStep", { index: idx + 1 })}
                  className="p-1 rounded hover:bg-elevated text-ink-muted hover:text-danger"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-2.5 border-t border-subtle bg-surface/60 space-y-2 shrink-0">
        <button
          onClick={() => void handleApply()}
          disabled={!canApply}
          aria-busy={applying}
          className="linear-btn-primary w-full h-[34px] rounded-[7px] disabled:opacity-40 disabled:cursor-not-allowed text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          {applying ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Play className="w-4 h-4" />
          )}
          <span className="tabular-nums">{t("plan.applyPlan", { count: planQueue.length })}</span>
        </button>
        <button
          onClick={clearPlan}
          disabled={planQueue.length === 0}
          className="w-full h-[30px] rounded-[7px] bg-elevated hover:bg-elevated/80 disabled:opacity-40 text-[12px] font-medium text-ink-muted hover:text-ink border border-subtle hover:border-strong transition cursor-pointer"
        >
          {t("plan.clear")}
        </button>
      </div>
      </div>
    </aside>
  );
}
