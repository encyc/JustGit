import { useState } from "react";
import { Settings } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import type { Locale, ThemeMode } from "../types/git";

const THEMES: ThemeMode[] = ["system", "light", "dark"];

export function GlobalSettingsPopover() {
  const { settings, updateGlobalSettings } = useJustGitStore();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  const theme = settings.global.theme;
  const locale = settings.global.locale;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title={t("tabbar.settings")}
        aria-label={t("tabbar.settings")}
        className={`h-7 w-7 rounded-md flex items-center justify-center transition cursor-pointer ${
          open
            ? "bg-elevated text-ink"
            : "text-ink-muted hover:text-ink hover:bg-surface"
        }`}
      >
        <Settings className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          data-testid="global-settings-popover"
          className="absolute right-0 top-8 z-50 w-56 rounded-lg border border-subtle bg-surface shadow-2xl p-3 space-y-3"
        >
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-ink-muted">
              {t("global.theme")}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {THEMES.map((mode) => (
                <button
                  key={mode}
                  onClick={() => void updateGlobalSettings({ theme: mode })}
                  className={`h-7 rounded-md text-[11px] border transition cursor-pointer ${
                    theme === mode
                      ? "bg-elevated border-lane-0/50 text-ink"
                      : "bg-canvas border-subtle text-ink-muted hover:text-ink"
                  }`}
                >
                  {t(`global.theme.${mode}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-ink-muted">
              {t("global.language")}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  ["zh-CN", "中文"],
                  ["en-US", "English"],
                ] as [Locale, string][]
              ).map(([code, label]) => (
                <button
                  key={code}
                  onClick={() => void updateGlobalSettings({ locale: code })}
                  className={`h-7 rounded-md text-[11px] border transition cursor-pointer ${
                    locale === code
                      ? "bg-elevated border-lane-0/50 text-ink"
                      : "bg-canvas border-subtle text-ink-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
