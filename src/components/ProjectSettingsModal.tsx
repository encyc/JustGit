import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";
import { useJustGitStore, projectSettingsFor } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export function ProjectSettingsModal({ isOpen, onClose }: Props) {
  const { repoPath, snapshot, settings, updateProjectSettings } =
    useJustGitStore();
  const { t } = useI18n();
  const commonDir = snapshot?.commonDir ?? repoPath ?? "";
  const current = projectSettingsFor(settings, commonDir);
  const mainRoot =
    snapshot?.worktrees.find((w) => w.isMain)?.path ?? repoPath ?? "~";
  const [root, setRoot] = useState(current.worktreeRoot);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setRoot(projectSettingsFor(settings, commonDir).worktreeRoot);
      setLocalError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, commonDir]);

  if (!isOpen) return null;

  const validate = (value: string): boolean => {
    const trimmed = value.trim().replace(/\\/g, "/");
    if (!trimmed || trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) {
      setLocalError(t("projectSettings.invalidRoot"));
      return false;
    }
    if (trimmed.split("/").some((part) => part === "..")) {
      setLocalError(t("projectSettings.invalidRoot"));
      return false;
    }
    return true;
  };

  const handleSave = async () => {
    if (!validate(root)) return;
    await updateProjectSettings(commonDir, {
      worktreeRoot: root.trim().replace(/\/+$/, ""),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-surface border border-subtle rounded-xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-lane-0" />
            <span>{t("projectSettings.title")}</span>
          </h3>
          <button
            onClick={onClose}
            className="text-xs text-ink-muted hover:text-ink cursor-pointer"
          >
            {t("modal.close")}
          </button>
        </div>

        <div className="space-y-2">
          <label className="text-xs text-ink-muted">
            {t("projectSettings.worktreeRoot")}
          </label>
          <input
            value={root}
            onChange={(e) => {
              setRoot(e.target.value);
              setLocalError(null);
            }}
            placeholder=".worktrees"
            className="w-full bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none focus:border-lane-0"
          />
          <p className="text-[11px] text-ink-dim leading-relaxed">
            {t("projectSettings.worktreeRootHint", {
              example: `${mainRoot}/${root.trim() || ".worktrees"}/feat-login`,
            })}
          </p>
          <p className="text-[11px] text-ink-dim leading-relaxed">
            {t("projectSettings.excludeHint")}
          </p>
          {localError && (
            <p className="text-[11px] text-danger">{localError}</p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={() => void handleSave()}
            className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold transition cursor-pointer"
          >
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
