import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import type { Locale, ThemeMode } from "../../types/git";
import { SegmentedControl, SettingRow } from "./controls";

const THEMES: ThemeMode[] = ["system", "light", "dark"];
const LOCALES: { value: Locale; label: string }[] = [
  { value: "zh-CN", label: "中文" },
  { value: "en-US", label: "English" },
];

export function AppearanceTab() {
  const { settings, updateGlobalSettings } = useJustGitStore();
  const { t } = useI18n();

  return (
    <div className="space-y-5">
      <SettingRow label={t("global.theme")}>
        <SegmentedControl
          value={settings.global.theme}
          options={THEMES.map((mode) => ({
            value: mode,
            label: t(`global.theme.${mode}`),
          }))}
          onChange={(theme) => void updateGlobalSettings({ theme })}
          ariaLabel={t("global.theme")}
        />
      </SettingRow>

      <SettingRow label={t("global.language")}>
        <SegmentedControl
          value={settings.global.locale}
          options={LOCALES}
          onChange={(locale) => void updateGlobalSettings({ locale })}
          ariaLabel={t("global.language")}
        />
      </SettingRow>
    </div>
  );
}
