import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import type { DiffScope, DiffViewMode } from "../../types/git";
import { SegmentedControl, SettingRow } from "./controls";

export function DiffTab() {
  const { settings, updateGlobalSettings } = useJustGitStore();
  const { t } = useI18n();

  const viewOptions: { value: DiffViewMode; label: string }[] = [
    { value: "inline", label: t("settings.diff.view.inline") },
    { value: "split", label: t("settings.diff.view.split") },
  ];
  const scopeOptions: { value: DiffScope; label: string }[] = [
    { value: "diff", label: t("settings.diff.scope.diff") },
    { value: "full", label: t("settings.diff.scope.full") },
  ];

  return (
    <div className="space-y-5">
      <SettingRow label={t("settings.diff.view")}>
        <SegmentedControl
          value={settings.global.diffViewMode}
          options={viewOptions}
          onChange={(diffViewMode) => void updateGlobalSettings({ diffViewMode })}
          ariaLabel={t("settings.diff.view")}
        />
      </SettingRow>

      <SettingRow label={t("settings.diff.scope")}>
        <SegmentedControl
          value={settings.global.diffScope}
          options={scopeOptions}
          onChange={(diffScope) => void updateGlobalSettings({ diffScope })}
          ariaLabel={t("settings.diff.scope")}
        />
      </SettingRow>
    </div>
  );
}
