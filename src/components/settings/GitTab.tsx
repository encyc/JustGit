import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import { SettingRow, Switch } from "./controls";
import { RepoConfigSection } from "./RepoConfigSection";
import type { PullMode } from "../../types/git";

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
        label={t("settings.git.pullMode")}
        hint={t("settings.git.pullModeHint")}
      >
        <select
          value={global.pullMode}
          onChange={(e) =>
            void updateGlobalSettings({
              pullMode: e.target.value as PullMode,
            })
          }
          data-testid="settings-pull-mode"
          className="h-[24px] rounded-[2px] bg-canvas border border-subtle px-1.5 text-xs text-ink outline-none focus:border-lane-0 cursor-pointer"
        >
          {(["merge", "ffOnly", "rebase"] as const).map((m) => (
            <option key={m} value={m}>
              {t(`settings.git.pullMode.${m}`)}
            </option>
          ))}
        </select>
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

      <div className="border-t border-subtle pt-4">
        <RepoConfigSection />
      </div>
    </div>
  );
}
