import { useState } from "react";
import * as prApi from "../../api/provider";
import { useI18n } from "../../i18n/useI18n";
import type {
  ProviderCredentialStatus,
  ProviderKind,
} from "../../types/provider";

interface TokenProviderSectionProps {
  provider: Extract<ProviderKind, "gitee" | "gitlab">;
  title: string;
  defaultHost: string;
  allowCustomHost?: boolean;
  credentials: ProviderCredentialStatus[];
  onUpdated: (next: ProviderCredentialStatus[]) => void;
}

export function TokenProviderSection({
  provider,
  title,
  defaultHost,
  allowCustomHost = false,
  credentials,
  onUpdated,
}: TokenProviderSectionProps) {
  const { t, errorText } = useI18n();
  const [host, setHost] = useState(defaultHost);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const normalizedHost = (allowCustomHost ? host.trim() : defaultHost) || defaultHost;
  const savedForCurrentHost = credentials.find(
    (c) => c.provider === provider && c.host === normalizedHost && c.hasToken
  );

  const handleSave = async () => {
    if (!token.trim()) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const next = await prApi.providerSaveToken(
        provider,
        normalizedHost,
        token.trim()
      );
      onUpdated(next);
      setToken("");
      setMessage(t("providers.savedSuccess", { host: normalizedHost }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async (targetHost: string) => {
    if (!token.trim()) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await prApi.providerTestToken(
        provider,
        targetHost,
        token.trim()
      );
      setMessage(
        t("providers.testSuccess", { host: targetHost, login: res.login })
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async (targetHost: string) => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const next = await prApi.providerClearToken(provider, targetHost);
      onUpdated(next);
      setMessage(t("providers.clearedSuccess", { host: targetHost }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const providerCreds = credentials.filter(
    (c) => c.provider === provider && c.hasToken
  );

  return (
    <section
      data-testid={`provider-section-${provider}`}
      className="rounded-md border border-subtle bg-surface/40 p-3.5 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-ink">{title}</h4>
        <span className="text-[11px] text-ink-dim">
          {savedForCurrentHost
            ? t("providers.configured", {
                masked: savedForCurrentHost.tokenMasked ?? "***",
              })
            : t("providers.notConfigured")}
        </span>
      </div>

      {allowCustomHost && (
        <label className="block space-y-1 text-[11px] text-ink-muted">
          <span>{t("providers.hostLabel")}</span>
          <input
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder={defaultHost}
            className="w-full h-7 bg-canvas border border-subtle focus:border-accent rounded-[3px] px-2 text-xs text-ink outline-none"
          />
        </label>
      )}

      <div className="flex items-center gap-1.5">
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={t("providers.tokenPlaceholder")}
          aria-label={`${title} ${t("providers.tokenPlaceholder")}`}
          className="flex-1 h-7 bg-canvas border border-subtle focus:border-accent rounded-[3px] px-2 text-xs text-ink outline-none"
        />
        <button
          type="button"
          disabled={busy || !token.trim()}
          onClick={() => void handleSave()}
          className="h-7 px-2.5 rounded-[3px] text-[11px] bg-accent hover:brightness-110 disabled:opacity-40 text-white font-medium cursor-pointer"
        >
          {t("providers.save")}
        </button>
        <button
          type="button"
          disabled={busy || !token.trim()}
          onClick={() => void handleTest(normalizedHost)}
          className="h-7 px-2.5 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle disabled:opacity-40 text-ink-muted hover:text-ink border border-subtle cursor-pointer"
        >
          {t("providers.test")}
        </button>
        {savedForCurrentHost && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleClear(normalizedHost)}
            className="h-7 px-2.5 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle disabled:opacity-40 text-danger border border-subtle cursor-pointer"
          >
            {t("providers.clear")}
          </button>
        )}
      </div>

      {allowCustomHost && providerCreds.length > 0 && (
        <ul className="space-y-1 pt-1">
          {providerCreds.map((cred) => (
            <li
              key={cred.host}
              className="flex items-center justify-between gap-2 text-[11px] text-ink-muted bg-canvas/60 border border-subtle/60 rounded-[3px] px-2 py-1"
            >
              <span className="font-mono truncate">
                {cred.host} · {cred.tokenMasked ?? "***"}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleClear(cred.host)}
                  className="text-danger hover:underline cursor-pointer"
                >
                  {t("providers.clear")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {message && (
        <p className="text-[11px] text-lane-2">{message}</p>
      )}
      {error && (
        <p className="text-[11px] text-danger">{error}</p>
      )}
    </section>
  );
}
