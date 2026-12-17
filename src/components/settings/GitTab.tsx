import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import { SettingRow, Switch } from "./controls";

export function GitTab() {
  const { settings, updateGlobalSettings } = useJustGitStore();
  const { t } = useI18n();
  const { global } = settings;

  return (
    <div className="space-y-5">
      <SettingRow
        label={t("settings.git.fetchPrune")}
        hint={t("settings.git.fetchPruneHint")}
      >
        <Switch
          checked={global.fetchPrune}
          onChange={(fetchPrune) => void updateGlobalSettings({ fetchPrune })}
          label={t("settings.git.fetchPrune")}
        />
      </SettingRow>

      <SettingRow
        label={t("settings.git.pullFfOnly")}
        hint={t("settings.git.pullFfOnlyHint")}
      >
        <Switch
          checked={global.pullFfOnly}
          onChange={(pullFfOnly) => void updateGlobalSettings({ pullFfOnly })}
          label={t("settings.git.pullFfOnly")}
        />
      </SettingRow>

      <SettingRow
        label={t("settings.git.pushSetUpstream")}
        hint={t("settings.git.pushSetUpstreamHint")}
      >
        <Switch
          checked={global.pushSetUpstream}
          onChange={(pushSetUpstream) =>
            void updateGlobalSettings({ pushSetUpstream })
          }
          label={t("settings.git.pushSetUpstream")}
        />
      </SettingRow>

      <SettingRow
        label={t("settings.git.stashIncludeUntracked")}
        hint={t("settings.git.stashIncludeUntrackedHint")}
      >
        <Switch
          checked={global.stashIncludeUntracked}
          onChange={(stashIncludeUntracked) =>
            void updateGlobalSettings({ stashIncludeUntracked })
          }
          label={t("settings.git.stashIncludeUntracked")}
        />
      </SettingRow>
    </div>
  );
}
