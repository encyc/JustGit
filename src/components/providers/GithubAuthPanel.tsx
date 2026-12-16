import { useEffect, useState } from "react";
import { reloadCliLogs } from "../../store/usePrStore";
import { usePrStore } from "../../store/usePrStore";
import * as ghApi from "../../api/github";
import { openExternal } from "../../api/tauri";
import { useI18n } from "../../i18n/useI18n";
import type { DictKey } from "../../i18n";

const GH_INSTALL_COMMAND = "brew install gh";
const MIN_REQUIRED = "2.40.0";

export function GithubAuthPanel() {
  const { t, errorText } = useI18n();
  const { status, statusLoading, statusError, loadStatus } = usePrStore();
  const [loginCode, setLoginCode] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [busyAccount, setBusyAccount] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState<{
    host: string;
    login: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void ghApi
      .onGhAuthCode((payload) => {
        setLoginCode(payload.code);
        setCopied(null);
        const host = payload.host || "github.com";
        void openExternal(`https://${host}/login/device`).catch(() => {});
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // 非 Tauri 环境没有事件通道
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const copyText = (text: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setCopied(text))
      .catch(() => {});
  };

  const hosts = status?.auth.hosts ?? [];
  const loginHost =
    hosts.find((h) => h.host === "github.com")?.host ?? hosts[0]?.host ?? "github.com";

  const handleLogin = async (host: string = loginHost) => {
    setError(null);
    setLoginCode(null);
    setLoggingIn(true);
    try {
      await ghApi.ghAuthLogin(host);
      await loadStatus();
      reloadCliLogs();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSwitch = async (host: string, login: string) => {
    setError(null);
    setBusyAccount(login);
    try {
      await ghApi.ghAuthSwitch(host, login);
      await loadStatus();
      reloadCliLogs();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyAccount(null);
    }
  };

  const handleLogoutConfirm = async () => {
    if (!confirmLogout) return;
    setError(null);
    try {
      await ghApi.ghAuthLogout(confirmLogout.host, confirmLogout.login);
      setConfirmLogout(null);
      await loadStatus();
      reloadCliLogs();
    } catch (e) {
      setError(errorText(e));
      setConfirmLogout(null);
    }
  };

  const smallBtn =
    "px-2 py-1 rounded-[3px] text-[11px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer disabled:opacity-50";

  return (
    <div data-testid="gh-auth-panel" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-ink-dim">
          {status?.version ? `${t("github.versionLabel")} ${status.version}` : ""}
        </span>
        <button
          type="button"
          className={smallBtn}
          disabled={statusLoading}
          onClick={() => void loadStatus()}
        >
          {t("github.refresh")}
        </button>
      </div>

      {statusLoading && !status && (
        <p className="text-xs text-ink-dim">{t("github.loading")}</p>
      )}
      {statusError && !status && (
        <p className="text-xs text-danger">{errorText(statusError)}</p>
      )}

      {status && !status.installed && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-ink">{t("github.installTitle")}</p>
          <p className="text-[11px] text-ink-muted leading-relaxed">
            {t("github.installGuide")}
          </p>
          <div className="flex items-center gap-2">
            <code className="text-[11px] font-mono bg-canvas border border-subtle rounded px-2 py-1">
              {GH_INSTALL_COMMAND}
            </code>
            <button
              type="button"
              className={smallBtn}
              onClick={() => copyText(GH_INSTALL_COMMAND)}
            >
              {copied === GH_INSTALL_COMMAND ? t("github.copied") : t("github.copy")}
            </button>
          </div>
        </div>
      )}

      {status?.installed && status.tooOld && (
        <p className="text-xs text-danger">
          {t("github.tooOld", { required: MIN_REQUIRED })}
        </p>
      )}

      {status?.installed && !status.tooOld && (
        <div className="space-y-3">
          {status.auth.hosts.length === 0 && (
            <p className="text-xs text-ink-dim">{t("github.notLoggedIn")}</p>
          )}
          {status.auth.hosts.map((host) => (
            <div key={host.host} className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-ink-dim">{host.host}</span>
                {!loggingIn && (
                  <button
                    type="button"
                    className="px-1.5 py-0.5 rounded-[3px] text-[10px] bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle transition cursor-pointer"
                    aria-label={t("github.loginToHost", { host: host.host })}
                    onClick={() => void handleLogin(host.host)}
                  >
                    {t("github.login")}
                  </button>
                )}
              </div>
              {host.accounts.map((account) => (
                <div
                  key={account.login}
                  data-testid="gh-account-row"
                  className="flex items-start justify-between gap-2 rounded border border-subtle px-2 py-1.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-medium text-ink">{account.login}</span>
                      {account.active && (
                        <span className="rounded bg-lane-2/20 px-1 text-[10px] text-lane-2">
                          {t("github.active")}
                        </span>
                      )}
                      <span className="text-[10px] text-ink-dim">
                        {t(`github.source.${account.source}` as DictKey)}
                      </span>
                    </div>
                    <div className="text-[10px] text-ink-dim font-mono break-all">
                      {t("github.scopesLabel")}:{" "}
                      {account.scopes.join(", ") || "—"}
                      {account.tokenMasked ? ` · ${account.tokenMasked}` : ""}
                    </div>
                    {account.source === "plainText" && (
                      <div data-testid="gh-plaintext-warning" className="text-[10px] text-warn">
                        {t("github.plainTextWarning")}
                      </div>
                    )}
                    {account.missingRepoScope && (
                      <div className="text-[10px] text-warn">
                        {t("github.missingScope", { host: host.host })}
                      </div>
                    )}
                    {account.problem && (
                      <div className="text-[10px] text-danger">{account.problem}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!account.active && (
                      <button
                        type="button"
                        className={smallBtn}
                        disabled={busyAccount === account.login}
                        onClick={() => void handleSwitch(host.host, account.login)}
                      >
                        {t("github.switchAccount")}
                      </button>
                    )}
                    <button
                      type="button"
                      className={smallBtn}
                      onClick={() =>
                        setConfirmLogout({ host: host.host, login: account.login })
                      }
                    >
                      {t("github.logout")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}

          <div className="flex items-center gap-2 pt-1">
            {loggingIn ? (
              <>
                <span className="text-[11px] text-ink-muted">
                  {t("github.loggingIn")}
                </span>
                <button
                  type="button"
                  className={smallBtn}
                  onClick={() => {
                    void ghApi.ghAuthCancel().catch(() => {});
                  }}
                >
                  {t("github.cancel")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="px-3 py-1.5 rounded-md text-xs bg-lane-0 hover:bg-sky-300 text-canvas font-semibold transition cursor-pointer"
                onClick={() => void handleLogin()}
              >
                {t("github.login")}
              </button>
            )}
          </div>

          {loggingIn && loginCode && (
            <div className="rounded border border-subtle bg-surface px-3 py-2 space-y-1">
              <p className="text-[11px] text-ink-muted">
                {t("github.loginCodeHint")}
              </p>
              <div className="flex items-center gap-2">
                <code
                  data-testid="gh-login-code"
                  className="text-sm font-mono text-ink"
                >
                  {loginCode}
                </code>
                <button
                  type="button"
                  className={smallBtn}
                  onClick={() => copyText(loginCode)}
                >
                  {copied === loginCode ? t("github.copied") : t("github.copy")}
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <p className="text-[10px] text-ink-dim">
                  {t("github.loginFallback")}
                </p>
                <button
                  type="button"
                  className={smallBtn}
                  onClick={() => copyText("gh auth login")}
                >
                  {copied === "gh auth login"
                    ? t("github.copied")
                    : t("github.copy")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <p data-testid="gh-auth-error" className="text-xs text-danger">
          {error}
        </p>
      )}

      {confirmLogout && (
        <div
          data-testid="gh-logout-confirm"
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("github.logoutConfirmTitle", { login: confirmLogout.login })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("github.logoutConfirmBody")}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={smallBtn}
                onClick={() => setConfirmLogout(null)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-md text-xs bg-danger hover:brightness-110 text-white font-medium transition cursor-pointer"
                onClick={() => void handleLogoutConfirm()}
              >
                {t("github.confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
