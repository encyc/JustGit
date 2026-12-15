import { useEffect, useState } from "react";
import {
  useJustGitStore,
  projectSettingsFor,
} from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";

/**
 * Mirrors Rust `normalize_worktree_root`: trim, `\` → `/`, reject absolute
 * paths and `..`, drop empty and `.` segments. Returns null when invalid.
 */
export function normalizeWorktreeRoot(raw: string): string | null {
  const unified = raw.trim().replace(/\\/g, "/");
  if (!unified) return null;
  if (unified.startsWith("/") || /^[A-Za-z]:/.test(unified)) return null;
  if (unified.split("/").some((part) => part === "..")) return null;
  const cleaned = unified.split("/").filter((part) => part !== "" && part !== ".");
  if (cleaned.length === 0) return null;
  return cleaned.join("/");
}

export function WorktreeTab() {
  const { repoPath, snapshot, settings, updateProjectSettings } =
    useJustGitStore();
  const { t } = useI18n();
  const commonDir = snapshot?.commonDir ?? repoPath ?? "";
  const current = projectSettingsFor(settings, commonDir);
  const mainRoot =
    snapshot?.worktrees.find((w) => w.isMain)?.path ?? repoPath ?? "~";

  const [root, setRoot] = useState(current.worktreeRoot);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setRoot(projectSettingsFor(settings, commonDir).worktreeRoot);
    setError(null);
    setSaved(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commonDir]);

  const handleSave = async () => {
    const normalized = normalizeWorktreeRoot(root);
    if (!normalized) {
      setError(t("projectSettings.invalidRoot"));
      setSaved(false);
      return;
    }
    setError(null);
    const ok = await updateProjectSettings(commonDir, {
      worktreeRoot: normalized,
    });
    setSaved(ok);
  };

  const handleCancel = () => {
    setRoot(current.worktreeRoot);
    setError(null);
    setSaved(false);
  };

  return (
    <div className="space-y-2">
      <label
        htmlFor="worktree-root-input"
        className="text-xs font-medium text-ink block"
      >
        {t("projectSettings.worktreeRoot")}
      </label>
      <input
        id="worktree-root-input"
        value={root}
        onChange={(e) => {
          setRoot(e.target.value);
          setError(null);
          setSaved(false);
        }}
        placeholder=".worktrees"
        className="w-full max-w-sm bg-canvas border border-subtle rounded-md px-2.5 py-1.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none focus:border-lane-0"
      />
      <p className="text-[11px] text-ink-dim leading-relaxed">
        {t("projectSettings.worktreeRootHint", {
          example: `${mainRoot}/${root.trim() || ".worktrees"}/feat-login`,
        })}
      </p>
      <p className="text-[11px] text-ink-dim leading-relaxed">
        {t("projectSettings.excludeHint")}
      </p>
      {error && <p className="text-[11px] text-danger">{error}</p>}
      {saved && (
        <p data-testid="worktree-saved" className="text-[11px] text-lane-2">
          {t("settings.worktree.saved")}
        </p>
      )}
      <div className="flex gap-2 pt-3">
        <button
          type="button"
          onClick={handleCancel}
          className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold transition cursor-pointer"
        >
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}
