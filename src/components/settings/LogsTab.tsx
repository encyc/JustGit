import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import { SegmentedControl, SettingRow, Switch } from "./controls";

const LIMITS = [50, 100, 200, 500];

export function LogsTab() {
  const { settings, updateGlobalSettings } = useJustGitStore();
  const { t } = useI18n();
  const { global } = settings;

  return (
    <div className="space-y-5">
      <SettingRow
        label={t("settings.logs.limit")}
        hint={t("settings.logs.limitHint")}
      >
        <SegmentedControl
          value={global.cliLogLimit}
          options={LIMITS.map((n) => ({ value: n, label: String(n) }))}
          onChange={(cliLogLimit) => void updateGlobalSettings({ cliLogLimit })}
          ariaLabel={t("settings.logs.limit")}
        />
      </SettingRow>

      <SettingRow
        label={t("settings.logs.openOnApply")}
        hint={t("settings.logs.openOnApplyHint")}
      >
        <Switch
          checked={global.openLogOnApply}
          onChange={(openLogOnApply) =>
            void updateGlobalSettings({ openLogOnApply })
          }
          label={t("settings.logs.openOnApply")}
        />
      </SettingRow>
    </div>
  );
}
