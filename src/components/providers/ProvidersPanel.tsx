import { useEffect, useState } from "react";
import * as prApi from "../../api/provider";
import { useI18n } from "../../i18n/useI18n";
import type { ProviderCredentialStatus } from "../../types/provider";
import { GithubAuthPanel } from "./GithubAuthPanel";
import { TokenProviderSection } from "./TokenProviderSection";

export function ProvidersPanel() {
  const { t } = useI18n();
  const [credentials, setCredentials] = useState<ProviderCredentialStatus[]>(
    []
  );

  useEffect(() => {
    let cancelled = false;
    void prApi
      .providerCredentials()
      .then((list) => {
        if (!cancelled) setCredentials(list);
      })
      .catch(() => {
        // 忽略非 Tauri 测试环境
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div data-testid="providers-panel" className="space-y-4">
      <p className="text-[11px] text-ink-dim leading-relaxed">
        {t("providers.localTokenNote")}
      </p>

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-ink">GitHub</h4>
        <GithubAuthPanel />
      </div>

      <TokenProviderSection
        provider="gitee"
        title="Gitee"
        defaultHost="gitee.com"
        credentials={credentials}
        onUpdated={setCredentials}
      />

      <TokenProviderSection
        provider="gitlab"
        title="GitLab"
        defaultHost="gitlab.com"
        allowCustomHost
        credentials={credentials}
        onUpdated={setCredentials}
      />
    </div>
  );
}
