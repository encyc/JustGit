import { useEffect, useState } from "react";
import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import { getSettingsPath } from "../../api/tauri";
import { SettingRow } from "./controls";

const APP_VERSION = "0.1.0";

export function AboutTab() {
  const { gitVersion, resetGlobalSettings, settings } = useJustGitStore();
  const { t } = useI18n();
  const [settingsPath, setSettingsPath] = useState("");
  const [confirming, setConfirming] = useState(false);
  // remember the settings object produced by the reset: later edits make it stale
  const [doneFor, setDoneFor] = useState<typeof settings | null>(null);
  const done = doneFor === settings;

  useEffect(() => {
    let cancelled = false;
    void getSettingsPath()
      .then((path) => {
        if (!cancelled) setSettingsPath(path ?? "");
      })
      .catch(() => {
        // the path row falls back to a dash when the command is unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const gitLabel = gitVersion
    ? `${gitVersion.major}.${gitVersion.minor}.${gitVersion.patch}`
    : "—";

  const handleConfirm = async () => {
    const ok = await resetGlobalSettings();
    setConfirming(false);
    setDoneFor(ok ? useJustGitStore.getState().settings : null);
  };

  return (
    <div className="space-y-5">
      <SettingRow label={t("settings.about.gitVersion")}>
        <span className="text-xs text-ink-muted font-mono">{gitLabel}</span>
      </SettingRow>

      <SettingRow label={t("settings.about.settingsPath")}>
        <span className="text-[11px] text-ink-muted font-mono break-all">
          {settingsPath || "—"}
        </span>
      </SettingRow>

      <SettingRow label={t("settings.about.appVersion")}>
        <span className="text-xs text-ink-muted font-mono">{APP_VERSION}</span>
      </SettingRow>

      <div className="pt-4 border-t border-subtle space-y-2">
        {confirming ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConfirm()}
              className="px-3 py-1.5 rounded-md text-xs bg-danger hover:brightness-110 text-white font-medium transition cursor-pointer"
            >
              {t("settings.about.resetConfirm")}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
            >
              {t("common.cancel")}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setConfirming(true);
              setDoneFor(null);
            }}
            className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
          >
            {t("settings.about.reset")}
          </button>
        )}
        {done && (
          <p data-testid="about-reset-done" className="text-[11px] text-lane-2">
            {t("settings.about.resetDone")}
          </p>
        )}
      </div>
    </div>
  );
}
